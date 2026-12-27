/** Tailwind class tokens for the app's theme (Mint); the matching CSS variables are in globals.css. */
export interface ThemeConfig {
  gradient: string;
  primary: string;
  cardBg: string;
  border: string;
  text: string;
  textMuted: string;
  textAccent: string;
  bgMuted: string;
  activeBorder: string;
}

export const theme: ThemeConfig = {
  gradient: "from-teal-50 via-cyan-50/30 to-teal-50",
  primary: "from-teal-600 to-cyan-600",
  cardBg: "bg-white/70",
  border: "border-teal-200",
  text: "text-slate-900",
  textMuted: "text-teal-700",
  textAccent: "text-teal-800",
  bgMuted: "bg-teal-50/50",
  activeBorder: "border-teal-500",
};
