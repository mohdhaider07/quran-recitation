import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard } from "@/components/ui/GlassCard";
import { theme } from "@/lib/themes";

export const metadata: Metadata = {
  title: "Privacy Policy · Sukoon",
  description: "How Sukoon handles your information.",
};

const EFFECTIVE_DATE = "27 December 2026";
// TODO: replace with the email address users should write to about privacy.
const CONTACT_EMAIL = "mohdhaider.altide@gmail.com";

const SECTIONS: { heading: string; body: React.ReactNode }[] = [
  {
    heading: "Summary",
    body: (
      <p>
        Sukoon does not collect, store, sell or share any personal information. There are no
        accounts, no sign-in, no advertising and no analytics or tracking.
      </p>
    ),
  },
  {
    heading: "Information we do not collect",
    body: (
      <ul className="pl-5 space-y-1 list-disc">
        <li>No name, email address, phone number or other contact details.</li>
        <li>No location, contacts, photos, files, microphone or camera access.</li>
        <li>No device identifiers or advertising IDs.</li>
        <li>No usage analytics, crash reporting or behavioural tracking.</li>
        <li>No payment information. Sukoon is completely free.</li>
      </ul>
    ),
  },
  {
    heading: "Information stored only on your device",
    body: (
      <>
        <p>To make the app work smoothly, a few things are saved on your own device:</p>
        <ul className="pl-5 space-y-1 list-disc">
          <li>Your player preferences, such as the selected reciter, Juz and volume.</li>
          <li>
            Recitation audio you have already played (up to about 400 MB), so it can replay without
            downloading again.
          </li>
        </ul>
        <p>
          This data never leaves your device and is not sent to us. You can remove it at any time by
          clearing the app&apos;s storage or uninstalling the app.
        </p>
      </>
    ),
  },
  {
    heading: "Audio and hosting",
    body: (
      <p>
        Recitation audio is delivered through our server from public Quran audio sources
        (islamic.network and everyayah.com). The website is hosted on Vercel. Like any web server,
        the hosting provider may briefly process technical information such as your IP address to
        deliver content and protect against abuse. We do not use this information to identify you,
        and we do not combine it with any other data.
      </p>
    ),
  },
  {
    heading: "Permissions",
    body: (
      <p>
        The Android app uses internet access to stream audio, and a background playback permission
        so recitation can continue when the screen is off or the app is in the background. It does
        not request any other permissions.
      </p>
    ),
  },
  {
    heading: "Children",
    body: (
      <p>
        Sukoon is suitable for all ages and does not knowingly collect personal information from
        anyone, including children.
      </p>
    ),
  },
  {
    heading: "Your rights",
    body: (
      <p>
        Because we do not collect personal data, there is no personal data held by us to access,
        correct or delete. This policy is provided in line with India&apos;s Information Technology
        Act, 2000 and the Digital Personal Data Protection Act, 2023.
      </p>
    ),
  },
  {
    heading: "Changes to this policy",
    body: (
      <p>
        If this policy changes, the updated version will be posted on this page with a new effective
        date.
      </p>
    ),
  },
  {
    heading: "Contact",
    body: (
      <p>
        For any questions or concerns about privacy, write to{" "}
        <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>
          {CONTACT_EMAIL}
        </a>
        .
      </p>
    ),
  },
];

export default function PrivacyPolicy() {
  return (
    <main className={`min-h-screen px-4 py-8 sm:px-6 md:px-12 flex justify-center ${theme.text}`}>
      <div className="w-full max-w-3xl space-y-6">
        <header className="space-y-2">
          <Link href="/" className={`text-sm underline ${theme.textMuted}`}>
            ← Back to Sukoon
          </Link>
          <h1
            className={`text-3xl sm:text-4xl font-bold tracking-tight bg-linear-to-r ${theme.primary} bg-clip-text text-transparent`}
          >
            Privacy Policy
          </h1>
          <p className={`text-sm ${theme.textMuted}`}>Effective date: {EFFECTIVE_DATE}</p>
        </header>

        <GlassCard className={`p-6 sm:p-8 space-y-6 ${theme.cardBg} ${theme.border}`}>
          {SECTIONS.map(({ heading, body }) => (
            <section key={heading} className="space-y-2">
              <h2 className={`text-lg font-semibold ${theme.textAccent}`}>{heading}</h2>
              <div className="space-y-2 text-sm leading-relaxed text-slate-700">{body}</div>
            </section>
          ))}
        </GlassCard>
      </div>
    </main>
  );
}
