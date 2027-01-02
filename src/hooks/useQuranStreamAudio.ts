import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  JUZ_START_AYAH,
  RECITERS_LIST,
  SURAHS_META,
  getAyahLocation,
  getJuzMetadataUrl,
  type AyahTiming,
  type JuzMetadataResponse,
  type Reciter,
  type SurahMeta,
} from "@/lib/quranStream";

export interface UseQuranStreamAudioOptions {
  initialJuz?: number;
  initialReciterId?: number;
}

export type QuranStreamAudio = ReturnType<typeof useQuranStreamAudio>;

// ─── Metadata Fetching ────────────────────────────────────────────────────────

// In-memory cache for this page; across visits the versioned URL is served from the HTTP cache.
const metadataCache = new Map<string, JuzMetadataResponse>();
const metadataRequests = new Map<string, Promise<JuzMetadataResponse>>();

function fetchJuzMetadata(juz: number, reciterId: number): Promise<JuzMetadataResponse> {
  const key = `${juz}_${reciterId}`;
  const cached = metadataCache.get(key);
  if (cached) return Promise.resolve(cached);

  let request = metadataRequests.get(key);
  if (!request) {
    request = fetch(getJuzMetadataUrl(juz, reciterId))
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const meta = (await res.json()) as JuzMetadataResponse;
        metadataCache.set(key, meta);
        return meta;
      })
      .finally(() => metadataRequests.delete(key));
    metadataRequests.set(key, request);
  }
  return request;
}

/** Index of the last entry whose `startSec` is at or before `time` (entries sorted by time). */
function findIndexAtTime(entries: { startSec: number }[], time: number): number {
  let low = 0;
  let high = entries.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (entries[mid].startSec <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

// ─── Connection Recovery ─────────────────────────────────────────────────────

/** Pauses between connection checks after the stream fails; the last one repeats. */
const RECOVERY_DELAYS_MS = [1500, 3000, 5000, 10000];
/** Stop waiting for the connection after this long. */
const RECOVERY_LIMIT_MS = 10 * 60 * 1000;
/** Times one ayah may be reopened in a row before the failure is treated as permanent. */
const MAX_REOPENS_PER_AYAH = 3;
const CONNECTION_CHECK_TIMEOUT_MS = 10000;

/** Waits `ms`, or less when the device comes back online or the page becomes visible. */
function waitForRetry(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("online", finish);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resolve();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") finish();
    };
    const timer = setTimeout(finish, ms);
    window.addEventListener("online", finish);
    document.addEventListener("visibilitychange", onVisibilityChange);
  });
}

/** Whether the audio server answers. The service worker doesn't handle HEAD requests. */
async function isStreamReachable(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTION_CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the service worker has stored this ayah and the next, so both play without network. */
async function isStoredFrom(meta: JuzMetadataResponse, ayah: AyahTiming): Promise<boolean> {
  try {
    const next = meta.ayahs[meta.ayahs.indexOf(ayah) + 1] ?? ayah;
    const stored = await Promise.all(
      [ayah, next].map((a) => caches.match(`${meta.ayahAudioUrl}&ayah=${a.ayahNumber}`))
    );
    return stored.every(Boolean);
  } catch {
    return false; // Cache Storage is unavailable.
  }
}

// ─── Persisted Selection ──────────────────────────────────────────────────────

const STORAGE_KEY = "peaceful-quran:player";

interface SavedPlayerState {
  juz: number;
  reciterId: number;
  volume: number;
}

function readSavedState(): Partial<SavedPlayerState> {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}"
    ) as Partial<SavedPlayerState>;
    return {
      juz:
        Number.isInteger(saved.juz) && saved.juz! >= 1 && saved.juz! <= 30 ? saved.juz : undefined,
      reciterId: RECITERS_LIST.some((r) => r.id === saved.reciterId) ? saved.reciterId : undefined,
      volume:
        typeof saved.volume === "number" && saved.volume >= 0 && saved.volume <= 1
          ? saved.volume
          : undefined,
    };
  } catch {
    return {};
  }
}

function savePlayerState(patch: Partial<SavedPlayerState>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readSavedState(), ...patch }));
  } catch {
    // Storage unavailable (private mode or a WebView without DOM storage).
  }
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useQuranStreamAudio(options: UseQuranStreamAudioOptions = {}) {
  const { initialJuz = 1, initialReciterId = 1 } = options;

  // ─── State ──────────────────────────────────────────────────────────────────
  const [juz, setJuz] = useState<number>(initialJuz);
  const [reciterId, setReciterId] = useState<number>(initialReciterId);
  const [metadata, setMetadata] = useState<JuzMetadataResponse | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [volume, setVolumeState] = useState<number>(0.8);
  const [isMuted, setIsMuted] = useState<boolean>(false);

  // ─── Refs (read by audio event handlers, which outlive any single render) ────
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /**
   * Whether the user wants to hear the recitation. Unlike `isPlaying` this survives the
   * `pause` event browsers fire right before `ended`, so playback continues into the next
   * segment or Juz.
   */
  const wantsPlaybackRef = useRef<boolean>(false);
  const juzRef = useRef<number>(initialJuz);
  const reciterIdRef = useRef<number>(initialReciterId);
  const metadataRef = useRef<JuzMetadataResponse | null>(null);
  const segmentIndexRef = useRef<number>(0);
  /** Juz time (seconds) at which the element's current source begins. */
  const sourceOffsetRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  /** Incremented per load so late metadata responses for an old selection are ignored. */
  const loadIdRef = useRef<number>(0);
  /** Incremented to cancel a running recovery: a new source was loaded or the user paused. */
  const recoveryIdRef = useRef<number>(0);
  /** The ayah at which the stream last failed, and how often it was reopened there in a row. */
  const lastFailureRef = useRef({ ayahNumber: 0, reopens: 0 });

  const cancelRecovery = useCallback(() => {
    recoveryIdRef.current++;
  }, []);

  // ─── Playback Primitives ────────────────────────────────────────────────────

  /** Points the audio element at one segment of the Juz, optionally starting at an ayah. */
  const loadSegment = useCallback(
    (meta: JuzMetadataResponse, index: number, fromAyah?: AyahTiming) => {
      const audio = audioRef.current;
      const segment = meta.segments[index];
      if (!audio || !segment) return;
      cancelRecovery();
      segmentIndexRef.current = index;
      sourceOffsetRef.current = fromAyah ? fromAyah.startSec : segment.startSec;
      audio.src = fromAyah ? `${segment.url}&from=${fromAyah.ayahNumber}` : segment.url;
    },
    [cancelRecovery]
  );

  /** Loads the segment containing `ayah`, starting the stream at that ayah. */
  const loadFromAyah = useCallback(
    (meta: JuzMetadataResponse, ayah: AyahTiming) => {
      const index = findIndexAtTime(meta.segments, ayah.startSec);
      const startsSegment = ayah.startSec <= meta.segments[index].startSec;
      loadSegment(meta, index, startsSegment ? undefined : ayah);
      currentTimeRef.current = ayah.startSec;
      setCurrentTime(ayah.startSec);
    },
    [loadSegment]
  );

  /** Starts the loaded source if the listener wants audio. */
  const startAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !wantsPlaybackRef.current || !audio.getAttribute("src")) return;
    setIsLoading(true);
    audio.preload = "auto";
    audio.play().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "AbortError") return; // Source changed.
      if (audio.error) return; // The `error` event handles failed streams.
      wantsPlaybackRef.current = false;
      setIsLoading(false);
      // NotAllowedError: autoplay was blocked; the play button simply stays available.
      if (!(err instanceof DOMException && err.name === "NotAllowedError")) {
        setError("Unable to start playback. Please check your connection.");
      }
    });
  }, []);

  const pause = useCallback(() => {
    wantsPlaybackRef.current = false;
    cancelRecovery();
    setIsLoading(false);
    audioRef.current?.pause();
  }, [cancelRecovery]);

  /**
   * Loads a Juz for a reciter and keeps playing if the user was listening.
   * `startAyahNumber` continues from that ayah (used when switching reciters mid-Juz).
   */
  const loadJuz = useCallback(
    (targetJuz: number, targetReciterId: number, startAyahNumber?: number) => {
      const loadId = ++loadIdRef.current;
      cancelRecovery();
      juzRef.current = targetJuz;
      reciterIdRef.current = targetReciterId;
      setJuz(targetJuz);
      setReciterId(targetReciterId);
      setError(null);
      currentTimeRef.current = 0;
      setCurrentTime(0);
      savePlayerState({ juz: targetJuz, reciterId: targetReciterId });

      const apply = (meta: JuzMetadataResponse) => {
        if (loadId !== loadIdRef.current) return;
        metadataRef.current = meta;
        setMetadata(meta);
        const startAyah = meta.ayahs.find((a) => a.ayahNumber === startAyahNumber);
        if (startAyah) {
          loadFromAyah(meta, startAyah);
        } else {
          loadSegment(meta, 0);
        }
        startAudio();
        // Warm the next Juz so continuous playback switches without a network round trip.
        if (targetJuz < 30) fetchJuzMetadata(targetJuz + 1, targetReciterId).catch(() => {});
      };

      const cached = metadataCache.get(`${targetJuz}_${targetReciterId}`);
      if (cached) {
        apply(cached);
        return;
      }

      // Silence the previous selection while the new timeline loads.
      const audio = audioRef.current;
      if (audio?.getAttribute("src")) {
        audio.removeAttribute("src");
        audio.load();
      }
      metadataRef.current = null;
      setMetadata(null);
      if (wantsPlaybackRef.current) setIsLoading(true);

      fetchJuzMetadata(targetJuz, targetReciterId).then(apply, (err: unknown) => {
        if (loadId !== loadIdRef.current) return;
        console.error("[useQuranStreamAudio] Metadata load error:", err);
        wantsPlaybackRef.current = false;
        setIsLoading(false);
        setError("Failed to load this Juz. Please check your connection and retry.");
      });
    },
    [cancelRecovery, loadFromAyah, loadSegment, startAudio]
  );

  const play = useCallback(() => {
    if (!audioRef.current) return;
    wantsPlaybackRef.current = true;
    lastFailureRef.current = { ayahNumber: 0, reopens: 0 };
    setError(null);
    setIsLoading(true);

    const meta = metadataRef.current;
    if (!meta?.ayahs.length) {
      // The timeline is loading (playback starts when it arrives) or failed (load it again).
      loadJuz(juzRef.current, reciterIdRef.current);
      return;
    }
    if (audioRef.current.error || !audioRef.current.getAttribute("src")) {
      // A failed stream can't resume in place; reopen it at the current ayah.
      loadFromAyah(meta, meta.ayahs[findIndexAtTime(meta.ayahs, currentTimeRef.current)]);
    }
    startAudio();
  }, [loadFromAyah, loadJuz, startAudio]);

  /** Reopens the stream at the ayah that was playing (or reloads the Juz timeline) and plays. */
  const retry = useCallback(() => {
    const meta = metadataRef.current;
    if (meta?.ayahs.length) {
      loadFromAyah(meta, meta.ayahs[findIndexAtTime(meta.ayahs, currentTimeRef.current)]);
    }
    play();
  }, [loadFromAyah, play]);

  /**
   * Continues after the stream failed: from stored audio if there is enough of it, otherwise
   * once the audio server can be reached again.
   *
   * The start of the current ayah is usually cached on the device, so reopening it without a
   * connection would play those few words, fail again, and repeat them for as long as the
   * connection is gone.
   */
  const recover = useCallback(async () => {
    const recoveryId = ++recoveryIdRef.current;
    const isCancelled = () => recoveryId !== recoveryIdRef.current;
    const giveUp = () => {
      wantsPlaybackRef.current = false;
      setIsLoading(false);
      setIsPlaying(false);
      setError(`Audio stream connection error for Juz ${juzRef.current}.`);
    };

    const meta = metadataRef.current;
    if (!meta?.ayahs.length) return giveUp();
    const ayah = meta.ayahs[findIndexAtTime(meta.ayahs, currentTimeRef.current)];
    const last = lastFailureRef.current;
    const reopens = last.ayahNumber === ayah.ayahNumber ? last.reopens + 1 : 1;
    if (reopens > MAX_REOPENS_PER_AYAH) return giveUp();
    lastFailureRef.current = { ayahNumber: ayah.ayahNumber, reopens };

    setIsLoading(true);
    const url = meta.segments[segmentIndexRef.current].url;
    const deadline = Date.now() + RECOVERY_LIMIT_MS;
    for (let attempt = 0; Date.now() < deadline; attempt++) {
      await waitForRetry(RECOVERY_DELAYS_MS[Math.min(attempt, RECOVERY_DELAYS_MS.length - 1)]);
      if (isCancelled()) return;
      // Stored audio gets one try per ayah; if that fails too, only the network can help.
      const playable =
        (attempt === 0 && reopens === 1 && (await isStoredFrom(meta, ayah))) ||
        (await isStreamReachable(url));
      if (isCancelled()) return;
      if (playable) {
        setError(null);
        loadFromAyah(meta, ayah);
        startAudio();
        return;
      }
      setError("Connection lost. Playback continues when you are back online.");
    }
    giveUp();
  }, [loadFromAyah, startAudio]);

  // ─── Persistent HTMLAudioElement Setup ────────────────────────────────────
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "metadata";
    audioRef.current = audio;

    audio.ontimeupdate = () => {
      const time = sourceOffsetRef.current + (audio.currentTime || 0);
      currentTimeRef.current = time;
      setCurrentTime(time);
    };

    audio.onwaiting = () => {
      if (wantsPlaybackRef.current) setIsLoading(true);
    };
    audio.onplaying = () => {
      setIsLoading(false);
      setIsPlaying(true);
    };
    audio.onpause = () => setIsPlaying(false);

    // Continue with the next segment of this Juz, then the next Juz.
    audio.onended = () => {
      const meta = metadataRef.current;
      if (!meta || !wantsPlaybackRef.current) return;
      const nextSegment = segmentIndexRef.current + 1;
      if (nextSegment < meta.segments.length) {
        loadSegment(meta, nextSegment);
        startAudio();
      } else if (juzRef.current < 30) {
        loadJuz(juzRef.current + 1, reciterIdRef.current);
      } else {
        wantsPlaybackRef.current = false;
        setIsLoading(false);
        setIsPlaying(false);
      }
    };

    audio.onerror = () => {
      if (!audio.getAttribute("src")) return; // Source was cleared on purpose.
      console.warn("[useQuranStreamAudio] Media error:", audio.error?.code, audio.error?.message);
      if (wantsPlaybackRef.current) {
        void recover();
      } else {
        setIsLoading(false);
        setIsPlaying(false);
        setError(`Audio stream connection error for Juz ${juzRef.current}.`);
      }
    };

    // Restore the last session's selection. localStorage is only readable after hydration,
    // so this has to happen in an effect rather than in the initial state.
    const saved = readSavedState();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved.volume !== undefined) setVolumeState(saved.volume);
    loadJuz(saved.juz ?? initialJuz, saved.reciterId ?? initialReciterId);

    return () => {
      cancelRecovery();
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audio.ontimeupdate = null;
      audio.onwaiting = null;
      audio.onplaying = null;
      audio.onpause = null;
      audio.onended = null;
      audio.onerror = null;
      audioRef.current = null;
    };
  }, [initialJuz, initialReciterId, loadJuz, loadSegment, startAudio, recover, cancelRecovery]);

  // ─── Volume Sync ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  // ─── Derived Display State ────────────────────────────────────────────────
  const activeReciter: Reciter = useMemo(() => {
    return RECITERS_LIST.find((r) => r.id === reciterId) || RECITERS_LIST[0];
  }, [reciterId]);

  /** The ayah playing at `time` seconds into the Juz (used to preview a seek). */
  const ayahAtTime = useCallback(
    (time: number): AyahTiming | null =>
      metadata?.ayahs.length ? metadata.ayahs[findIndexAtTime(metadata.ayahs, time)] : null,
    [metadata]
  );

  const activeAyah: AyahTiming | null = useMemo(
    () => ayahAtTime(currentTime),
    [ayahAtTime, currentTime]
  );

  const activeSurahMeta: SurahMeta = useMemo(() => {
    const surah = activeAyah?.surahNumber ?? getAyahLocation(JUZ_START_AYAH[juz - 1]).surah;
    return SURAHS_META[surah];
  }, [activeAyah, juz]);

  // ─── Player Controls ──────────────────────────────────────────────────────

  const togglePlay = useCallback(() => {
    if (wantsPlaybackRef.current) {
      pause();
    } else {
      play();
    }
  }, [pause, play]);

  const handleJuzChange = useCallback(
    (newJuz: number) => {
      const clamped = Math.max(1, Math.min(30, newJuz));
      if (clamped !== juzRef.current) loadJuz(clamped, reciterIdRef.current);
    },
    [loadJuz]
  );

  const handleNextJuz = useCallback(() => {
    if (juzRef.current < 30) loadJuz(juzRef.current + 1, reciterIdRef.current);
  }, [loadJuz]);

  const handlePrevJuz = useCallback(() => {
    if (juzRef.current > 1) loadJuz(juzRef.current - 1, reciterIdRef.current);
  }, [loadJuz]);

  const handleReciterChange = useCallback(
    (newReciterId: number) => {
      if (newReciterId === reciterIdRef.current) return;
      // Continue from the current ayah when the listener is already part-way through the Juz.
      const meta = metadataRef.current;
      const resumeAyah =
        meta?.ayahs.length && currentTimeRef.current > 0
          ? meta.ayahs[findIndexAtTime(meta.ayahs, currentTimeRef.current)].ayahNumber
          : undefined;
      loadJuz(juzRef.current, newReciterId, resumeAyah);
    },
    [loadJuz]
  );

  /**
   * Jumps to the ayah playing at `time` seconds into the Juz, keeping the play/pause state.
   * Playback starts at the beginning of that ayah: byte offsets are only exact at ayah
   * boundaries, and the stream reopens there with `from` (cached audio plays instantly).
   */
  const seekTo = useCallback(
    (time: number) => {
      const meta = metadataRef.current;
      if (!meta?.ayahs.length) return;
      setError(null);
      loadFromAyah(meta, meta.ayahs[findIndexAtTime(meta.ayahs, time)]);
      startAudio();
    },
    [loadFromAyah, startAudio]
  );

  /** Moves to the previous (`-1`) or next (`1`) ayah within the Juz. */
  const seekByAyah = useCallback(
    (delta: number) => {
      const meta = metadataRef.current;
      if (!meta?.ayahs.length) return;
      const index = findIndexAtTime(meta.ayahs, currentTimeRef.current) + delta;
      seekTo(meta.ayahs[Math.max(0, Math.min(meta.ayahs.length - 1, index))].startSec);
    },
    [seekTo]
  );

  const setVolume = useCallback((newVolume: number) => {
    const clamped = Math.max(0, Math.min(1, newVolume));
    setVolumeState(clamped);
    if (clamped > 0) setIsMuted(false);
    savePlayerState({ volume: clamped });
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  return {
    juz,
    reciterId,
    isPlaying,
    isLoading,
    totalJuzDuration: metadata?.totalDuration ?? 0,
    totalJuzElapsedTime: currentTime,
    activeSurahMeta,
    activeReciter,
    activeAyah,
    ayahAtTime,
    error,
    volume,
    isMuted,
    play,
    pause,
    togglePlay,
    seekTo,
    seekByAyah,
    handleJuzChange,
    handleNextJuz,
    handlePrevJuz,
    handleReciterChange,
    setVolume,
    toggleMute,
    retry,
  };
}
