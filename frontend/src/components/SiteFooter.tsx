"use client";

import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { information, type InformationPage } from "@/lib/customer-information";

export default function SiteFooter() {
  const { locale } = useLanguage();
  return <footer className="border-t border-edge-slate-200 bg-surface px-4 py-5 text-sm text-copy-600">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
      <span>© FRANKO QUEVEDO LLC</span>
      <nav aria-label={locale === "es" ? "Información de AudioNet" : "AudioNet information"} className="flex flex-wrap gap-x-4 gap-y-2">
        {(Object.keys(information) as InformationPage[]).map((page) => <Link key={page} href={`/${page}`} className="hover:underline">{information[page][locale].title}</Link>)}
      </nav>
    </div>
  </footer>;
}
