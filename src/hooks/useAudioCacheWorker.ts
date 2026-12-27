import { useEffect } from "react";

const SERVICE_WORKER_URL = "/sw.js";

/**
 * Chromium browsers (Chrome, Edge, Samsung Internet and the Android app's WebView) are where
 * service-worker range responses for media have been verified; elsewhere the player keeps
 * streaming straight from /api/juz-stream. iOS browsers report "CriOS"/"EdgiOS", not "Chrome/".
 */
function supportsAudioCacheWorker(): boolean {
  return "serviceWorker" in navigator && /\bChrome\/\d+/.test(navigator.userAgent);
}

/**
 * Registers the audio cache service worker (public/sw.js), which keeps recitation audio on the
 * device so replaying and seeking within audio heard before need no network. It serves pages
 * loaded after it is installed, so the very first visit streams straight from the network.
 * Production only, so development builds always stream fresh audio.
 */
export function useAudioCacheWorker(): void {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !supportsAudioCacheWorker()) return;
    navigator.serviceWorker.register(SERVICE_WORKER_URL).catch((err: unknown) => {
      console.warn("[useAudioCacheWorker] Registration failed:", err);
    });
  }, []);
}
