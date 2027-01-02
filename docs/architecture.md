# System Architecture — Sukoon

[← Back to AGENT.md](../AGENT.md)

---

## 1. Executive Overview

**Sukoon** is a modern, high-performance web application designed to deliver an immersive spiritual experience. It seamlessly blends continuous streaming of the Holy Quran (recitation organized by Juz) with a customizable multi-channel ambient nature sound mixer.

```mermaid
graph TD
    Client[Browser Client: Next.js 16 + React 19]
    PlayerHook[useQuranStreamAudio Hook]
    MixerHook[useAudioMixer Hook]
    SessionHook[usePlaybackMediaSession Hook]
    MediaSession[W3C MediaSession API]
    MetadataAPI[/api/juz-metadata: Juz Timeline/]
    StreamAPI[/api/juz-stream: Byte Range Streamer/]
    AudioCacheSW[Service Worker: public/sw.js + Cache Storage]
    AyahAPI[/api/ayah-audio: Cacheable Ayah Audio/]
    AudioData[(src/data/audioMetadata.json)]
    CDNAudio[(Per-Ayah CDNs: cdn.islamic.network / everyayah.com)]
    NatureSounds[(Local Ambient Nature Audio Files)]

    Client --> PlayerHook
    Client --> MixerHook
    Client --> SessionHook
    SessionHook --> MediaSession
    SessionHook --> PlayerHook
    SessionHook --> MixerHook
    PlayerHook --> MetadataAPI
    PlayerHook -->|no service worker| StreamAPI
    PlayerHook -->|Chromium, after first visit| AudioCacheSW
    AudioCacheSW --> AyahAPI
    MetadataAPI --> AudioData
    StreamAPI --> AudioData
    StreamAPI --> CDNAudio
    AyahAPI --> AudioData
    AyahAPI --> CDNAudio
    MixerHook --> NatureSounds
```

---

## 2. Audio Streaming Architecture

### 2.1 Per-Ayah Sources, One Continuous Stream

Recitation audio comes from per-ayah MP3 files, one URL template per reciter (`ayahAudioTemplate` in `src/lib/quranStream.ts`). The server concatenates the ayahs of a Juz into one continuous MP3 (`/api/juz-stream`), so the browser's native media pipeline plays a whole Juz with no JavaScript between ayahs — the key to surviving a locked screen.

- **5 Reciters**: Mishary Rashid Alafasy (Arabic) plus Urdu (Shamshad Ali Khan, Farhat Hashmi), English (Ibrahim Walk) and French (Youssouf Leclerc) translations (`RECITERS_LIST`).
- **Exact Juz boundaries**: `JUZ_START_AYAH` and `SURAH_AYAH_COUNTS` define the Hafs divisions, so each Juz starts and ends on the correct ayah (whole-surah files cannot do this).

### 2.2 Generated Audio Metadata (`scripts/generateAudioMetadata.mjs`)

`pnpm generate:audio` probes every ayah file of every reciter (HTTP Range reads of the header and tail only) and writes `src/data/audioMetadata.json`:

- One `[firstAudioByte, audioLength, durationMs, formatCode?]` tuple per ayah. ID3 tags, junk bytes and the Xing/Info header are excluded, so ayahs concatenate into a clean MP3 stream.
- **Exact durations**: Xing frame counts, CBR byte math, or a full frame scan for variable-bitrate files. Reciters differ (128 kbps / 44.1 kHz vs 64 kbps / 22.05 kHz), so durations are never derived from file size with an assumed bitrate.
- **Format-uniform segments**: Chrome aborts playback (`Unsupported midstream configuration change`) when the sample rate or channel count changes mid-stream. A file in a different format is replaced by a same-reciter alternate source when one exists; otherwise the Juz is split into segments at each format change.
- A content `version` is appended to stream URLs, so caches are bypassed whenever the metadata is regenerated.

Re-run the script after changing a reciter's `ayahAudioTemplate` or adding a reciter. Probe results are cached between runs (`--cache=<file>`).

### 2.3 Server-Side Streaming Engine

Powered by `src/lib/streamServer.ts`:

- **`/api/juz-metadata?juz&reciter&v`**: the Juz timeline — total duration, segment stream URLs, per-ayah start/end times and byte offsets — used for progress display, the current surah/ayah, seeking and the service worker. With the current `v` it is cached as immutable.
- **`/api/ayah-audio?reciter&ayah&v`**: one ayah's bytes of the segment stream as a plain 200 response, which the CDN and the service worker can store (see 2.6).
- **`/api/juz-stream?juz&reciter&segment[&from][&v]`**: HTTP 206 range streaming of one segment. Byte ranges are mapped onto per-ayah slices, fetched from the CDN with `Range` requests.
- **Backpressure**: bytes are pulled from the CDN only as fast as the client reads them; the next slice is requested ahead of time to hide CDN latency.
- **Exact lengths**: every slice contributes exactly its expected byte count (short upstream reads are resumed once, then zero-padded), so `Content-Length` and later offsets never drift.
- **Bounded responses**: open-ended `bytes=N-` requests (Chrome, Android WebView) are answered with at most 2 MiB; the browser requests the next range itself, so no function invocation streams a whole Juz.
- **`from=<ayahNumber>`** starts a segment stream at an ayah — used to resume after a network failure and when switching reciters mid-Juz.

### 2.4 Client Playback (`useQuranStreamAudio`)

- One persistent `HTMLAudioElement`. A Juz's segments, then the next Juz, are chained in the `ended` handler. The next Juz's timeline is prefetched, so the switch happens synchronously inside `ended` (no network round trip while the screen is locked).
- **Intent vs. state**: `wantsPlaybackRef` records whether the listener wants audio. Browsers fire `pause` right before `ended`, so `isPlaying` alone cannot decide whether to continue.
- **Recovery** (`recover`): after a media error the stream is reopened at the current ayah, but only once it can play: from stored audio (one try per ayah) or when a `HEAD` request shows that the server is reachable. Reopening without that check replays the few cached words of the ayah in a loop for as long as the connection is gone. Checks run for up to 10 minutes, then an inline error with Retry remains.
- Juz, reciter and volume persist in `localStorage` (`peaceful-quran:player`).
- **Ayah-snapped seeking** (`seekTo`, `seekByAyah`): the seek bar, the arrow keys and the lock-screen seek bar (`seekto`) reopen the stream at the beginning of the ayah under the chosen time, with `from=<ayahNumber>`. Never set `audio.currentTime` on the concatenated stream: browsers can only estimate byte offsets inside it, while ayah offsets are exact.

### 2.5 Lock-Screen & Background Playback Survival

1. **W3C MediaSession API**: `usePlaybackMediaSession` (built on `useMediaSession`) is the single owner of the page-wide session for both the recitation and the ambient mixer. It provides play/pause, previous/next Juz, position state and artwork; pause silences both players and play resumes what was paused.
2. **Synchronous Ref Delegation**: audio event handlers read mutable refs (`wantsPlaybackRef`, `juzRef`, `metadataRef`, …) so lock-screen events never act on stale state.
3. **Android app**: the WebView has no Media Session API, and Android cuts the network of apps that play in the background without a foreground service. The app injects its own `navigator.mediaSession` (`app/lib/mediaSessionScript.ts`), which drives a `mediaPlayback` foreground service (`app/modules/background-audio`) with the lock-screen controls. `useMediaSession` listens for `sukoonmediasession` in case it is injected after the page has started.

### 2.6 Caching

Durations and byte layouts are never fetched at runtime: they are generated once into `src/data/audioMetadata.json` (2.2). Its `version` is inlined into the client by `next.config.ts` (`NEXT_PUBLIC_AUDIO_METADATA_VERSION`) and carried by every timeline and audio URL, so those responses are cached as immutable (`IMMUTABLE_CACHE_CONTROL`); regenerating the metadata changes every URL.

| Layer                         | What is cached                                            | Where                                                                         |
| :---------------------------- | :-------------------------------------------------------- | :---------------------------------------------------------------------------- |
| Juz timelines                 | `/api/juz-metadata?…&v`                                   | CDN (`s-maxage`) and browser HTTP cache                                       |
| Ayah audio for every listener | `/api/ayah-audio?…&v` (fetched from the source CDNs once) | Vercel CDN, until the next deployment                                         |
| Audio a listener has heard    | Each ayah, per reciter                                    | Service worker Cache Storage (`pq-audio-<version>`, 400 MB, oldest first out) |
| Ambient sounds                | `/sounds/*`                                               | Browser HTTP cache (7 days)                                                   |

Range (206) responses are cached by neither the Vercel CDN nor the Cache API, so audio is also offered per ayah as plain 200 responses. The **service worker** (`public/sw.js`, registered by `useAudioCacheWorker`) answers the player's `/api/juz-stream` range requests itself: it maps the requested bytes onto ayahs using the timeline, serves stored ayahs from Cache Storage, downloads missing ones from `/api/ayah-audio` (two ayahs ahead) and stores them once complete. A seek always starts at an ayah, so it never waits for audio before that point. When the worker can't answer (timeline unavailable, unknown segment), it forwards the request to the network unchanged.

- **Chromium only** (Chrome, Edge, Samsung Internet, the Android app's WebView), where it is verified; other browsers stream from `/api/juz-stream` as before.
- **No `clients.claim()`**: Chrome fails playback when one audio resource mixes network and service-worker range responses, so a page is only served by the worker from its next load (the first visit streams directly).
- Cached responses must never contain padding: `/api/ayah-audio` uses `createMultiAudioStream(…, { padFailures: false })`, which aborts the response instead.

---

## 3. Ambient Sound Mixer Architecture

The ambient mixer (`src/hooks/useAudioMixer.ts` & `src/components/AmbianceMixer.tsx`) operates in parallel with Quran recitation:

- **3 Looping Sound Channels**: Rain, Thunder and Birds (`SOUNDS`). Files are only downloaded once a sound is turned up.
- **Independent Volume Control**: Each track maintains an independent gain level between 0% and 100%.
- **Presets**: `Calm`, `Storm` and `Forest`, plus Reset.
- **Independent Audio Instances**: Managed independently so adjusting ambient sound volumes never interrupts or distorts recitation.

---

## 4. State Management & Data Flow

```
[page.tsx]  (container: owns both players)
       │
       ├── useQuranStreamAudio ───► HTMLAudioElement ◄── /api/juz-stream
       │         ▲                        timeline ◄──── /api/juz-metadata
       │         │
       ├── useAudioMixer ─────────► Multi-channel Audio Pool
       │         ▲
       └── usePlaybackMediaSession (lock screen / headset controls for both)

[QuranPlayer] [AmbianceMixer]  ◄── presentation components, receive hook state as props
```

- **Audio State**: Encapsulated within custom hooks (`useQuranStreamAudio`, `useAudioMixer`) called by the page and passed to presentation components as props. `AmbianceMixer` is memoized, so playback progress ticks don't re-render it.
- **Theme**: A single fixed theme: class tokens in `src/lib/themes.ts`, CSS variables in `globals.css`. There is no global store.

---

## 5. Directory Structure & Key Responsibilities

```
web/
├── public/
│   └── sw.js                        # Audio cache service worker (2.6)
├── scripts/
│   └── generateAudioMetadata.mjs    # Probes CDN audio → src/data/audioMetadata.json
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── juz-metadata/route.ts # Juz timeline (segments, ayah times and byte offsets)
│   │   │   ├── juz-stream/route.ts   # Byte-range audio stream server
│   │   │   └── ayah-audio/route.ts   # One ayah's stream bytes as a cacheable 200 response
│   │   ├── layout.tsx               # Root Next.js layout & font setup
│   │   ├── manifest.ts              # Web app manifest
│   │   └── page.tsx                 # Main application page (/)
│   ├── components/
│   │   ├── QuranPlayer.tsx          # Main glassmorphic player card
│   │   ├── AmbianceMixer.tsx        # Nature sounds mixer card
│   │   └── ui/                      # Atomic UI design components
│   ├── data/
│   │   └── audioMetadata.json       # Generated per-ayah audio map (do not edit by hand)
│   ├── hooks/
│   │   ├── useQuranStreamAudio.ts   # Core stream playback hook
│   │   ├── useAudioMixer.ts         # Multi-channel ambient mixer hook
│   │   ├── usePlaybackMediaSession.ts # Single Media Session owner for both players
│   │   ├── useMediaSession.ts       # W3C MediaSession API primitive
│   │   ├── useAudioCacheWorker.ts   # Registers the audio cache service worker
│   │   └── useDrawerDismiss.ts      # Escape / back-button dismissal for drawers
│   └── lib/
│       ├── quranStream.ts           # Reciters, Quran structure, shared API types, formatters
│       ├── streamServer.ts          # Server-side byte mapping & stream pipe
│       ├── themes.ts                # Theme class tokens
│       └── utils.ts                 # ClassName merging (cn) utility
└── docs/                            # Architectural, design, & rule specs
```

---

[← Back to AGENT.md](../AGENT.md)
