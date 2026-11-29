import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { LanguageProvider } from "@/components/LanguageProvider";
import SiteFooter from "@/components/SiteFooter";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AudioNet | Audio Transcription",
  description: "Transcribe, edit, organize, and export your audio with AudioNet.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            if (localStorage.getItem("audionet_access_token") ||
                localStorage.getItem("audionet_theme") === "dark" ||
                (localStorage.getItem("audionet_locale") ||
                  (navigator.language.toLowerCase().startsWith("es") ? "es" : "en")) === "en") {
              document.documentElement.dataset.preferencesLoading = "";
            }
          } catch {}
        ` }} />
      </head>
      <body className="min-h-full flex flex-col">
        <LanguageProvider>{children}<SiteFooter /></LanguageProvider>
      </body>
    </html>
  );
}
