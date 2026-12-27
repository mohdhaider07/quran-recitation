import type { Metadata, Viewport } from "next";
import { Amiri, Outfit } from "next/font/google";
import "./globals.css";
import { theme } from "@/lib/themes";
import { cn } from "@/lib/utils";

const outfit = Outfit({ subsets: ["latin"] });

const amiri = Amiri({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-amiri",
  display: "swap",
  // Only used for a few Arabic names; don't compete with the initial page load.
  preload: false,
});

export const viewport: Viewport = {
  themeColor: "#f0fdfa",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false, // Prevent zooming issues on inputs
  viewportFit: "cover", // Enables the safe-area insets used by the body padding
};

// Icons come from the app/icon.png and app/apple-icon.png file conventions,
// and the web app manifest from app/manifest.ts.
export const metadata: Metadata = {
  title: "Peaceful Quran",
  description: "Listen to Quran with peaceful ambient sounds",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Peaceful Quran",
  },
  applicationName: "Peaceful Quran",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={amiri.variable}>
      <body
        className={cn(
          outfit.className,
          "min-h-screen bg-gradient-to-br bg-cover",
          theme.gradient,
          theme.text
        )}
      >
        {children}
      </body>
    </html>
  );
}
