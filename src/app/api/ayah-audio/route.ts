import { NextRequest, NextResponse } from "next/server";
import { TOTAL_AYAHS } from "@/lib/quranStream";
import {
  IMMUTABLE_CACHE_CONTROL,
  createMultiAudioStream,
  getAyahSlice,
  resolveReciter,
} from "@/lib/streamServer";

export const dynamic = "force-dynamic";

/**
 * GET /api/ayah-audio?reciter=1&ayah=54&v=<version>
 * One ayah's audio frames, byte for byte as they appear inside the Juz streams, as a plain 200
 * response. Unlike the range responses of /api/juz-stream, the CDN and the service worker
 * (public/sw.js) can store these, so each ayah is fetched from the source CDNs only once. Seeks
 * always start at an ayah, so a seek never has to wait for the audio before that point.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const reciter = resolveReciter(searchParams.get("reciter"));
  const ayahNumber = parseInt(searchParams.get("ayah") || "", 10);

  try {
    const found =
      ayahNumber >= 1 && ayahNumber <= TOTAL_AYAHS ? await getAyahSlice(ayahNumber, reciter) : null;
    if (!found) {
      return NextResponse.json({ error: "No audio for this ayah." }, { status: 404 });
    }
    const { map, ayah } = found;

    // An upstream failure aborts the response instead of padding it, so silence is never cached.
    const body = createMultiAudioStream([ayah], request.signal, { padFailures: false });
    return new Response(body, {
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(ayah.length),
        "Cache-Control":
          searchParams.get("v") === map.version ? IMMUTABLE_CACHE_CONTROL : "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (error) {
    console.error("[api/ayah-audio] Error:", error);
    return NextResponse.json({ error: "Internal audio error" }, { status: 500 });
  }
}
