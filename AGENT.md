# Peaceful Quran — Project Context & AI Agent Guide

Welcome to the **Peaceful Quran** project context. This document serves as the central index and operating guide for AI agents and human developers working on this codebase.

---

## 📚 Core Project Documentation

Quick access to in-depth architectural and design documentation:

| Document                  | Description                                                                             | Direct Link                                                                                               |
| :------------------------ | :-------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| **System Architecture**   | Audio streaming engine, CDN failovers, lock-screen survival, server-side range streamer | 👉 [docs/architecture.md](./docs/architecture.md) _(or [docs/architechture.md](./docs/architechture.md))_ |
| **Design System & UI/UX** | Glassmorphic visual tokens, theme system, Arabic typography, responsive grid            | 👉 [docs/design.md](./docs/design.md) _(or [docs/desing.md](./docs/desing.md))_                           |
| **Engineering Rules**     | Strict TypeScript standards, DRY principles, React 19/Next.js 16 best practices         | 👉 [docs/rules.md](./docs/rules.md) _(or [docs/rule.md](./docs/rule.md))_                                 |

---

## 1. Project Overview

**Peaceful Quran** is a serene web application combining continuous high-speed audio recitation of the Holy Quran with a customizable ambient nature sound mixer.

### Key Capabilities

- **Juz-Based Streaming**: Listen to any of the 30 Juz with automatic multi-surah sequencing.
- **5 Reciters**: Per-ayah audio (`cdn.islamic.network`, `everyayah.com`) concatenated server-side into one continuous stream per Juz, with exact durations from generated metadata.
- **Lock-Screen Playback**: Background audio survival on mobile devices via W3C MediaSession API and synchronous ref patterns.
- **Ayah-Snapped Seeking**: Seek anywhere in a Juz from the seek bar, the arrow keys or the lock screen; playback starts at the beginning of the chosen ayah.
- **Layered Caching**: Immutable versioned timelines, per-ayah audio cached by the CDN, and a service worker that keeps heard audio on the device (`docs/architecture.md` §2.6).
- **Interactive Ambient Mixer**: 3 nature sound tracks (Rain, Thunder, Birds) with presets (Calm, Storm, Forest) and quick-reset.
- **Glassmorphic Design**: A calm mint/teal theme with subtle micro-animations.

---

## 2. Technology Stack

- **Framework**: [Next.js 16.1](https://nextjs.org/) (App Router)
- **UI Library**: [React 19.2](https://react.dev/)
- **Language**: [TypeScript 5](https://www.typescriptlang.org/) (Strict Mode)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/) with Vanilla CSS variables
- **State Management**: Custom React hooks (no global store)
- **Icons**: [Lucide React](https://lucide.dev/)
- **Media Controls**: W3C MediaSession API (single owner: `usePlaybackMediaSession`)
- **Tooling**: ESLint 9, Prettier, Husky, Lint-Staged

---

## 3. High-Level Repository Map

```
web/
├── AGENT.md                         # Central agent context and navigation (this file)
├── docs/
│   ├── architecture.md              # Complete system architecture specification
│   ├── design.md                    # Design tokens, typography, and UI guidelines
│   └── rules.md                     # Engineering rules, TypeScript & DRY standards
├── public/
│   └── sw.js                        # Audio cache service worker
├── scripts/
│   └── generateAudioMetadata.mjs    # Probes CDN audio → src/data/audioMetadata.json
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── juz-metadata/route.ts # Juz timeline (segments, ayah times and byte offsets)
│   │   │   ├── juz-stream/route.ts  # Byte-range audio streaming server
│   │   │   └── ayah-audio/route.ts  # One ayah's audio as a cacheable response
│   │   ├── layout.tsx               # Root layout, fonts and themed <body>
│   │   ├── manifest.ts              # Web app manifest
│   │   └── page.tsx                 # Main application page (/)
│   ├── components/
│   │   ├── QuranPlayer.tsx          # Main glassmorphic player component
│   │   ├── AmbianceMixer.tsx        # Ambient sound mixer component
│   │   └── ui/                      # GlassCard, Slider, IconButton, SectionHeader, Button
│   ├── data/
│   │   └── audioMetadata.json       # Generated per-ayah audio map (do not edit by hand)
│   ├── hooks/
│   │   ├── useQuranStreamAudio.ts   # Core audio stream hook (Juz sequencing & controls)
│   │   ├── useAudioMixer.ts         # Multi-track nature sound mixer hook
│   │   ├── usePlaybackMediaSession.ts # Single Media Session owner for both players
│   │   ├── useMediaSession.ts       # W3C MediaSession lock-screen primitive
│   │   ├── useAudioCacheWorker.ts   # Registers the audio cache service worker (public/sw.js)
│   │   └── useDrawerDismiss.ts      # Escape / back-button dismissal for drawers
│   └── lib/
│       ├── quranStream.ts           # 5 Reciters, Quran structure, 114 Surahs, shared API types
│       ├── streamServer.ts          # Server-side byte mapping & stream pipe
│       ├── themes.ts                # Theme class tokens
│       └── utils.ts                 # ClassName merger (cn)
```

---

## 4. Essential Development Commands

All commands should be executed from the `web/` directory using `pnpm`:

```bash
# Start local development server
pnpm dev

# Perform TypeScript compilation check (Strict, zero errors)
pnpm type-check

# Run linter
pnpm lint

# Format code with Prettier
pnpm format

# Regenerate src/data/audioMetadata.json (after changing reciters / audio URLs)
pnpm generate:audio

# Verify formatting without modifying files
pnpm format:check

# Create production build
pnpm build
```

---

## 5. Instructions for AI Coding Assistants

When adding features or modifying code in this codebase:

1. **Check Documentation First**: Consult [docs/architecture.md](./docs/architecture.md) and [docs/rules.md](./docs/rules.md) before altering audio playback or data models.
2. **Follow the DRY Principle**: Use centralized constants from [`src/lib/quranStream.ts`](./src/lib/quranStream.ts) and server helpers from [`src/lib/streamServer.ts`](./src/lib/streamServer.ts). Never duplicate reciter arrays or CDN URLs.
3. **Strict TypeScript Only**: No `any`. Explicitly type props, return signatures, and event arguments.
4. **Preserve Aesthetics**: Adhere to the glassmorphic theme system outlined in [docs/design.md](./docs/design.md). Use `GlassCard`, semantic Tailwind classes, and theme variables.
5. **Verify Before Completion**: Always run `pnpm type-check` and `pnpm lint` before marking any task as complete.
