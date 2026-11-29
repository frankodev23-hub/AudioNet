"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { getServerSessionToken, getSessionToken, subscribeToSession } from "@/lib/session";
import { readSupportImages, supportApi } from "@/lib/support";
import AppHeader from "@/components/AppHeader";
import { useLanguage } from "@/components/LanguageProvider";
import { information, providerAddress, type InformationPage } from "@/lib/customer-information";

const fieldClass = "mt-1 w-full rounded-xl border border-edge-slate-200 bg-surface px-3 py-2.5 text-sm text-foreground";
type Receipt = { receipt: string; claim_number: number | null; created_at: string; values: [string, string][] };

function SupportForm({ formal }: { formal: boolean }) {
  const { locale } = useLanguage();
  const es = locale === "es";
  const token = useSyncExternalStore(subscribeToSession, getSessionToken, getServerSessionToken);
  const words = es ? {
    name: "Nombre completo", email: "Correo electrónico", subject: "Servicio o asunto", description: "Describe lo sucedido",
    address: "Domicilio del proveedor", phone: "Teléfono (opcional)",
    amount: "Monto y moneda, si aplica", request: "Qué solución solicitas",
    kind: "Tipo de solicitud", claim: "Reclamo sobre el servicio", complaint: "Queja sobre la atención", send: "Enviar solicitud",
    sending: "Enviando…", images: "Adjuntar hasta 3 imágenes JPG, PNG o WebP", imageError: "Elige hasta 3 imágenes válidas de hasta 8 MB cada una.", emailError: "Usa el correo de tu cuenta de AudioNet.", track: "Ver mis solicitudes",
    error: "No se pudo registrar la solicitud. Inténtalo de nuevo o escribe a support@audionet.site.", received: "Solicitud registrada", reference: "Referencia",
    date: "Fecha", number: "Hoja de reclamación", download: "Descargar comprobante", provider: "Proveedor", observations: "Observaciones del proveedor", pending: "Pendiente de atención",
  } : {
    name: "Full name", email: "Email address", subject: "Service or subject", description: "Describe what happened",
    address: "Provider address", phone: "Phone (optional)",
    amount: "Amount and currency, if applicable", request: "Requested resolution",
    kind: "Request type", claim: "Claim about the service", complaint: "Complaint about customer care", send: "Submit request",
    sending: "Sending…", images: "Attach up to 3 JPG, PNG, or WebP images", imageError: "Choose up to 3 valid images, up to 8 MB each.", emailError: "Use the email address on your AudioNet account.", track: "View my requests",
    error: "Could not record your request. Try again or email support@audionet.site.", received: "Request recorded", reference: "Reference",
    date: "Date", number: "Complaint record", download: "Download receipt", provider: "Provider", observations: "Provider observations", pending: "Pending review",
  };
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError("");
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(data);
    delete values.images;
    if (!formal) values.kind = "support";
    try {
      const images = token ? await readSupportImages(data) : [];
      const response = await fetch(`${supportApi}/support/requests`, {
        method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ ...values, images }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(typeof result?.detail === "string" ? result.detail : "submission_failed");
      }
      const row = await response.json();
      const copy: [string, string][] = Object.entries(values)
        .filter(([key, value]) => key !== "website" && String(value).trim())
        .map(([key, value]) => [words[key as keyof typeof words] ?? key, key === "kind" ? (words[String(value) as keyof typeof words] ?? (es ? "Soporte" : "Support")) : String(value)]);
      if (formal) {
        copy.unshift([words.provider, "FRANKO QUEVEDO LLC"], [words.address, providerAddress]);
        copy.push([words.observations, words.pending]);
      }
      setReceipt({ ...row, values: copy });
      form.reset();
    } catch (error) {
      setError(error instanceof Error ? error.message : "submission_failed");
    } finally {
      setSending(false);
    }
  }

  function input(name: keyof typeof words, maximum: number, required = false, type = "text") {
    return <label className="text-sm font-medium">{words[name]}<input name={name} type={type} maxLength={maximum} required={required} className={fieldClass} /></label>;
  }

  if (receipt) {
    const details = [
      [words.reference, receipt.receipt], [words.date, new Date(receipt.created_at).toLocaleString(locale)], ...(receipt.claim_number ? [[words.number, String(receipt.claim_number)]] : []),
      ...receipt.values,
    ];
    function download() {
      const body = details.map(([key, value]) => `${key}: ${value}`).join("\n\n");
      const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `AudioNet-${receipt!.receipt}.txt`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return <div className="space-y-3">
      <p role="status" className="font-semibold">{words.received}</p>
      <dl className="grid gap-2">{details.map(([key, value], index) => <div key={index}><dt className="text-sm font-semibold">{key}</dt><dd className="wrap-anywhere whitespace-pre-wrap text-sm text-copy-600">{value}</dd></div>)}</dl>
      {token && <Link href="/dashboard/soporte" className="block text-sm font-semibold text-copy-indigo-700 underline">{words.track}</Link>}
      <button className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white" onClick={download}>{words.download}</button>
    </div>;
  }

  return <form onSubmit={submit} className="space-y-4">
    {formal && <div className="rounded-xl border border-edge-slate-200 bg-subtle p-3 text-sm">
      <p className="font-semibold">FRANKO QUEVEDO LLC</p><p>{providerAddress}</p>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      {input("name", 150, true)}{input("email", 254, true, "email")}
      {formal && input("phone", 50, false, "tel")}
      {input("subject", 150, true)}
      {formal && <>{input("amount", 50)}
        <label className="text-sm font-medium">{words.kind}<select name="kind" className={fieldClass}><option value="claim">{words.claim}</option><option value="complaint">{words.complaint}</option></select></label>
      </>}
    </div>
    <label className="block text-sm font-medium">{words.description}<textarea name="description" rows={5} maxLength={4000} required className={fieldClass} /></label>
    {formal && <label className="block text-sm font-medium">{words.request}<textarea name="request" rows={3} maxLength={2000} required className={fieldClass} /></label>}
    {token && <label className="block text-sm font-medium">{words.images}<input type="file" name="images" multiple accept="image/jpeg,image/png,image/webp" className={fieldClass} /></label>}
    <input name="website" type="text" hidden tabIndex={-1} autoComplete="off" />
    {error && <p role="alert" className="text-sm text-copy-red-700">{error === "invalid_images" ? words.imageError : error === "account_email_required" ? words.emailError : words.error}</p>}
    <button disabled={sending} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{sending ? words.sending : words.send}</button>
  </form>;
}

export default function CustomerInformation({ page }: { page: InformationPage }) {
  const { locale } = useLanguage();
  const { title, sections } = information[page][locale];
  const support = page === "contacto" || page === "libro-de-reclamaciones";
  return <>
    <AppHeader />
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-8">
      <h1 className="mb-7 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <div className="space-y-6 rounded-2xl border border-edge-slate-200 bg-surface p-5 shadow-sm sm:p-7">
        {sections.map(([heading, content]) => <section key={heading} className="space-y-2"><h2 className="text-lg font-bold">{heading}</h2><p className="leading-relaxed text-copy-600">{content}</p></section>)}
        {support && <SupportForm formal={page === "libro-de-reclamaciones"} />}
      </div>
    </main>
  </>;
}
