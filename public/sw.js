/**
 * Peaceful Quran service worker: keeps recitation audio on the device.
 *
 * The player streams each Juz segment from /api/juz-stream with HTTP range requests. Range (206)
 * responses can't be stored by the CDN or the Cache API, so this worker answers those requests
 * itself, assembling the same bytes from per-ayah pieces (/api/ayah-audio: plain 200 responses
 * that the CDN caches as well). Each ayah is downloaded once and kept in Cache Storage, so audio
 * that has played before replays, and can be seeked to, without the network.
 *
 * Requests it can't answer go to the network unchanged. Registered by useAudioCacheWorker.
 */

const CACHE_PREFIX = "pq-audio-";
/** Audio kept on the device; the ayahs stored first are removed first. */
const MAX_CACHE_BYTES = 400 * 1024 * 1024;
/** Stored ayahs between checks of the cache size. */
const TRIM_EVERY = 20;
/** Open-ended range requests are answered with about this much; the browser asks for more. */
const RESPONSE_BYTES = 1024 * 1024;
/** Ayahs downloaded ahead of the one being read, to hide request latency. */
const READ_AHEAD = 2;
/** Juz timelines kept in memory. */
const MAX_TIMELINES = 8;

// No clients.claim(): an open page keeps streaming from the network until its next load. Chrome
// fails playback when one audio resource mixes network and service-worker range responses.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname !== "/api/juz-stream") return;
  const range = parseRange(request.headers.get("range"));
  if (!range || !url.searchParams.has("v")) return;

  // Promises the worker must stay alive for: the response body and the downloads it starts.
  const work = new Set();
  const response = respondFromAyahs(url, range, work).catch(() => fetch(request));
  event.respondWith(response);
  event.waitUntil(settle(response, work));
});

/** Resolves once the response exists and every promise in `work` (which may grow) has settled. */
async function settle(response, work) {
  await response.catch(() => {});
  while (work.size > 0) {
    const pending = [...work];
    await Promise.allSettled(pending);
    pending.forEach((promise) => work.delete(promise));
  }
}

/** Parses `bytes=<start>-[<end>]`. Other forms (suffix or multiple ranges) go to the network. */
function parseRange(header) {
  const match = /^bytes=(\d+)-(\d*)$/.exec((header || "").trim());
  return match ? { start: Number(match[1]), end: match[2] ? Number(match[2]) : null } : null;
}

// ─── Juz Timelines ────────────────────────────────────────────────────────────

const timelines = new Map();

/** A Juz timeline with byte offsets. Its URL is immutable, so it is usually an HTTP cache hit. */
function getTimeline(params) {
  // Same URL and parameter order as getJuzMetadataUrl, so the page's own request is reused.
  const url = `/api/juz-metadata?juz=${params.get("juz")}&reciter=${params.get("reciter")}&v=${params.get("v")}`;
  let timeline = timelines.get(url);
  if (!timeline) {
    if (timelines.size >= MAX_TIMELINES) timelines.delete(timelines.keys().next().value);
    timeline = fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Timeline request failed: ${res.status}`);
      return res.json();
    });
    timeline.catch(() => timelines.delete(url));
    timelines.set(url, timeline);
  }
  return timeline;
}

// ─── Range Responses ──────────────────────────────────────────────────────────

/** Answers a range request on a segment stream from cached or downloading ayah audio. */
async function respondFromAyahs(url, range, work) {
  const params = url.searchParams;
  const timeline = await getTimeline(params);
  const segmentIndex = Number(params.get("segment") || 0);
  const segment = timeline.segments[segmentIndex];
  if (!segment || !timeline.ayahAudioUrl) throw new Error("Unknown segment");
  const ayahs = timeline.ayahs.filter((a) => a.segment === segmentIndex);

  // A `from` stream begins at that ayah; like /api/juz-stream, an unknown ayah is ignored.
  const fromAyah = ayahs.find((a) => a.ayahNumber === Number(params.get("from")));
  const base = fromAyah ? fromAyah.byteOffset : 0;
  const size = segment.byteLength - base;
  if (range.start >= size) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }

  const first = base + range.start;
  const last =
    range.end === null
      ? Math.min(segment.byteLength, first + RESPONSE_BYTES) - 1
      : Math.min(base + range.end, segment.byteLength - 1);
  if (last < first) throw new Error("Unsatisfiable range");

  // The ayahs covering [first, last], each with the part of it this response needs.
  const parts = ayahs
    .filter((a) => a.byteOffset <= last && a.byteOffset + a.byteLength > first)
    .map((a) => ({
      url: `${timeline.ayahAudioUrl}&ayah=${a.ayahNumber}`,
      length: a.byteLength,
      from: Math.max(first, a.byteOffset) - a.byteOffset,
      to: Math.min(last, a.byteOffset + a.byteLength - 1) - a.byteOffset,
    }));

  const cache = await openCache(timeline.version);
  const pieces = readParts(cache, parts, work);
  // Wait for the first bytes, so that a failure can still fall back to the network.
  const head = await pieces.next();

  return new Response(bodyStream(head, pieces, work), {
    status: 206,
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": String(last - first + 1),
      "Content-Range": `bytes ${first - base}-${last - base}/${size}`,
      "Accept-Ranges": "bytes",
    },
  });
}

/** The response body: the first result, already read, then the rest of `pieces`. */
function bodyStream(head, pieces, work) {
  let next = head;
  let finish;
  work.add(new Promise((resolve) => (finish = resolve)));
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = next || (await pieces.next());
        next = null;
        if (done) {
          controller.close();
          finish();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
        finish();
      }
    },
    cancel() {
      pieces.return().catch(() => {});
      finish();
    },
  });
}

/** Yields the requested bytes of each part in order, downloading the next few ahead. */
async function* readParts(cache, parts, work) {
  for (let i = 0; i < parts.length; i++) {
    parts.slice(i + 1, i + 1 + READ_AHEAD).forEach((part) => getAyah(cache, part, work));
    const ayah = await getAyah(cache, parts[i], work);
    const { from, to } = parts[i];
    if (ayah.bytes) yield ayah.bytes.subarray(from, to + 1);
    else yield* ayah.download.read(from, to);
  }
}

// ─── Ayah Audio ───────────────────────────────────────────────────────────────

/** Ayahs being looked up or downloaded, so each is only fetched once. */
const ayahSources = new Map();

/** An ayah's stored bytes, or its download (which stores it once complete). */
function getAyah(cache, { url, length }, work) {
  let source = ayahSources.get(url);
  if (!source) {
    source = (async () => {
      const cached = await cache.match(url);
      if (cached) {
        const bytes = new Uint8Array(await cached.arrayBuffer());
        if (bytes.length === length) return { bytes };
      }
      return { download: new AyahDownload(url, length, cache) };
    })();
    ayahSources.set(url, source);
    source
      .then((s) => s.download && s.download.finished)
      .finally(() => ayahSources.delete(url))
      .catch(() => {});
  }
  source.then((s) => s.download && work.add(s.download.finished)).catch(() => {});
  return source;
}

/**
 * One ayah being downloaded. Any number of responses read it while it arrives; once complete it
 * is stored. `finished` never rejects.
 */
class AyahDownload {
  constructor(url, length, cache) {
    this.parts = [];
    this.received = 0;
    this.ended = false;
    this.error = null;
    this.wakers = [];
    this.finished = this.run(url, length, cache);
  }

  async run(url, length, cache) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok || !res.body) throw new Error(`Ayah request failed: ${res.status}`);
      const reader = res.body.getReader();
      for (let result = await reader.read(); !result.done; result = await reader.read()) {
        this.parts.push(result.value);
        this.received += result.value.length;
        this.wake();
      }
      if (this.received !== length) throw new Error("Ayah audio has the wrong size");
    } catch (err) {
      this.error = err;
    }
    this.ended = true;
    this.wake();
    if (!this.error) await store(cache, url, new Blob(this.parts, { type: "audio/mpeg" }));
  }

  wake() {
    this.wakers.splice(0).forEach((resolve) => resolve());
  }

  /** Yields bytes [from, to] as soon as they have arrived. */
  async *read(from, to) {
    let position = from;
    let partIndex = 0;
    let partStart = 0;
    while (position <= to) {
      if (partIndex < this.parts.length) {
        const part = this.parts[partIndex];
        const partEnd = partStart + part.length;
        if (position < partEnd) {
          const piece = part.subarray(position - partStart, Math.min(partEnd, to + 1) - partStart);
          position += piece.length;
          yield piece;
        }
        if (position >= partEnd) {
          partStart = partEnd;
          partIndex++;
        }
      } else if (this.ended) {
        throw this.error || new Error("Ayah audio ended early");
      } else {
        await new Promise((resolve) => this.wakers.push(resolve));
      }
    }
  }
}

// ─── Cache Storage ────────────────────────────────────────────────────────────

let activeCache = null;
let storedSinceTrim = 0;

/** The cache for one metadata version; caches left by other versions are deleted. */
function openCache(version) {
  const name = CACHE_PREFIX + version;
  if (!activeCache || activeCache.name !== name) {
    const cache = caches.keys().then(async (names) => {
      const stale = names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== name);
      await Promise.all(stale.map((n) => caches.delete(n)));
      return caches.open(name);
    });
    cache.catch(() => {
      if (activeCache && activeCache.cache === cache) activeCache = null;
    });
    activeCache = { name, cache };
  }
  return activeCache.cache;
}

/** Stores a downloaded ayah; when full, the audio stored first is removed. */
async function store(cache, url, blob) {
  try {
    const headers = { "Content-Type": "audio/mpeg", "Content-Length": String(blob.size) };
    await cache.put(url, new Response(blob, { headers }));
    if (++storedSinceTrim < TRIM_EVERY) return;
    storedSinceTrim = 0;
    const [keys, responses] = await Promise.all([cache.keys(), cache.matchAll()]);
    let total = responses.reduce((sum, r) => sum + Number(r.headers.get("Content-Length") || 0), 0);
    // Both lists are in insertion order, oldest first.
    for (let i = 0; total > MAX_CACHE_BYTES && i < keys.length; i++) {
      total -= Number(responses[i].headers.get("Content-Length") || 0);
      await cache.delete(keys[i]);
    }
  } catch {
    // Storage is full or unavailable: the audio still played, it just isn't kept.
  }
}
