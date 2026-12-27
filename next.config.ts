import fs from "fs";
import path from "path";
import type { NextConfig } from "next";

// Timeline and audio URLs carry this version, so browsers and the CDN can keep them for good.
const { version: audioMetadataVersion } = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/audioMetadata.json"), "utf-8")
) as { version: string };

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_AUDIO_METADATA_VERSION: audioMetadataVersion,
  },
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        // The ambient loops rarely change: reuse them across visits instead of revalidating.
        source: "/sounds/:file*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=604800, stale-while-revalidate=2592000",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
