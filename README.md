# Peaceful Quran (web)

Juz-by-Juz Quran recitation streamed as one continuous audio track, with an ambient nature-sound mixer. Built with Next.js 16, React 19 and Tailwind CSS v4.

```bash
pnpm install
pnpm dev             # http://localhost:3000
pnpm type-check && pnpm lint
pnpm generate:audio  # regenerate src/data/audioMetadata.json after changing reciters
```

After regenerating the audio metadata, restart `pnpm dev`: the server and the client both read the metadata version at startup.

See [AGENT.md](./AGENT.md) for the project guide, and [docs/](./docs) for architecture, design and engineering rules.
