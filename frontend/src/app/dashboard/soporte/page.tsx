"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import Icon from "@/components/Icon";
import { getServerSessionToken, getSessionToken, subscribeToSession } from "@/lib/session";
import { supportReadEvent, useSupportUnread } from "@/lib/support-notifications";
import { useLanguage } from "@/components/LanguageProvider";
import { readSupportImages, supportRequest, type Ticket, type TicketMessage } from "@/lib/support";

const panel = "rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm sm:p-6";
const field = "w-full rounded-xl border border-edge-slate-200 bg-surface px-3 py-2.5 text-sm";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white disabled:opacity-50";
const secondary = "inline-flex min-h-11 items-center justify-center rounded-xl border border-edge-slate-200 px-4 text-sm font-semibold text-copy-indigo-700 disabled:opacity-50";
const basePath = "/support/my-requests";
const statusColors = {
  open: "bg-tint-indigo-50 text-copy-indigo-700",
  in_progress: "bg-tint-blue-100 text-copy-blue-800",
  waiting_customer: "bg-tint-amber-50 text-copy-amber-700",
  resolved: "bg-tint-emerald-50 text-copy-emerald-800",
};

function Attachments({ receipt, message, label, errorText }: {
  receipt: string; message: TicketMessage; label: string; errorText: string;
}) {
  const [images, setImages] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  async function load() {
    setLoading(true);
    setError(false);
    try {
      const data = await supportRequest<{images: string[]}>(`${basePath}/${receipt}/images/${message.id}`);
      setImages(data.images);
    } catch {
      setError(true);
    } finally { setLoading(false); }
  }
  if (!message.image_count) return null;
  return <div className="flex flex-wrap gap-3">
    {!images.length && <button type="button" className={secondary} disabled={loading} onClick={() => void load()}>
      {label} ({message.image_count})
    </button>}
    {error && <p role="alert" className="text-sm text-copy-red-700">{errorText}</p>}
    {images.map((image, index) => <a key={index} href={`data:image/jpeg;base64,${image}`} download={`AudioNet-${message.id}-${index+1}.jpg`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Privately fetched and normalized JPEG. */}
      <img className="h-24 w-32 rounded-lg border border-edge-slate-200 object-contain" src={`data:image/jpeg;base64,${image}`} alt={`${label} ${index+1}`} />
    </a>)}
  </div>;
}

export default function CustomerSupport() {
  const { locale } = useLanguage();
  const es = locale === "es";
  const token = useSyncExternalStore(subscribeToSession, getSessionToken, getServerSessionToken);
  const unread = useSupportUnread(token);
  const copy = es ? {
    title: "Mis solicitudes", subtitle: "Consulta el estado de tus formularios y conversa con el equipo de AudioNet.",
    fresh: "Tienes respuestas nuevas en esta conversación.", unread: "Sin leer",
    new: "Nueva solicitud", book: "Libro de Reclamaciones", history: "Historial", refresh: "Actualizar", empty: "Todavía no hay solicitudes vinculadas a tu cuenta.",
    claim: "Vincular un formulario anterior", receipt: "Referencia del comprobante", claimAction: "Vincular", claimError: "No pudimos vincular la referencia. Verifica el comprobante y que usaste el correo confirmado de tu cuenta.",
    load: "No pudimos cargar tus solicitudes. Vuelve a intentar.", sendError: "No pudimos enviar el mensaje. Vuelve a intentar.", loading: "Cargando…",
    imagesError: "Elige hasta 3 imágenes JPG, PNG o WebP de hasta 8 MB cada una.", images: "Adjuntar imágenes", details: "Formulario original",
    message: "Tu mensaje", reply: "Enviar mensaje", reopen: "Responder y reabrir", thread: "Conversación",
    you: "Tú", support: "AudioNet", back: "Volver a solicitudes", next: "Siguiente", previous: "Anterior", older: "Ver mensajes anteriores",
    noMessages: "Las respuestas del equipo aparecerán aquí.", attach: "Ver imágenes", reference: "Referencia",
    signIn: "Inicia sesión para consultar tus solicitudes.",
    status: {open:"Abierta",in_progress:"En revisión",waiting_customer:"Esperando tu respuesta",resolved:"Resuelta"},
    kind: {support:"Consulta",claim:"Reclamo",complaint:"Queja"},
  } : {
    title: "My requests", subtitle: "Track your submissions and talk with the AudioNet team.",
    fresh: "There are new replies in this conversation.", unread: "Unread",
    new: "New request", book: "Complaints book", history: "History", refresh: "Refresh", empty: "No requests are linked to your account yet.",
    claim: "Link an earlier submission", receipt: "Receipt reference", claimAction: "Link request", claimError: "We could not link this reference. Check the receipt and make sure you used your verified account email.",
    load: "Could not load your requests. Try again.", sendError: "Could not send the message. Try again.", loading: "Loading…",
    imagesError: "Choose up to 3 JPG, PNG, or WebP images, up to 8 MB each.", images: "Attach images", details: "Original submission",
    message: "Your message", reply: "Send message", reopen: "Reply and reopen", thread: "Conversation",
    you: "You", support: "AudioNet", back: "Back to requests", next: "Next", previous: "Previous", older: "View older messages",
    noMessages: "Replies from our team will appear here.", attach: "View images", reference: "Reference",
    signIn: "Sign in to view your requests.",
    status: {open:"Open",in_progress:"In review",waiting_customer:"Waiting for you",resolved:"Resolved"},
    kind: {support:"Support",claim:"Claim",complaint:"Complaint"},
  };

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [offset, setOffset] = useState(0);
  const [moreMessages, setMoreMessages] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<"" | "session" | "load" | "send" | "claim" | "images">("");
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (receipt?: string, messageOffset = 0) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      if (receipt) {
        const result = await supportRequest<{ticket: Ticket; messages: TicketMessage[]}>(`${basePath}/${receipt}?offset=${messageOffset}`, {signal:controller.signal});
        if (controller.signal.aborted) return;
        setSelected(result.ticket);
        setMessages((current) => messageOffset ? [...current, ...result.messages] : result.messages);
        setMoreMessages(result.messages.length === 10);
        const read = result.messages.filter((message) => message.author === "support").map((message) => message.id);
        if (read.length && document.visibilityState === "visible") {
          void supportRequest(`${basePath}/${receipt}/read`, {
            method: "POST", body: JSON.stringify({ messages: read }), signal: controller.signal,
          }).then(() => window.dispatchEvent(new Event(supportReadEvent))).catch(() => {});
        }
      } else {
        const result = await supportRequest<Ticket[]>(`${basePath}?offset=${offset}`, {signal:controller.signal});
        if (!controller.signal.aborted) setTickets(result);
      }
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error && error.message === "session_required" ? "session" : "load");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [offset]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>, claim: boolean) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const receipt = claim ? String(values.get("receipt") ?? "").trim() : selected?.receipt;
    if (!receipt) return;
    setSending(true);
    setError("");
    try {
      const path = `${basePath}/${encodeURIComponent(receipt)}/${claim ? "claim" : "messages"}`;
      const body = claim ? undefined : JSON.stringify({body: values.get("body"), images: await readSupportImages(values)});
      await supportRequest(path, {method:"POST",body});
      form.reset();
      await load(receipt);
    } catch (error) {
      setError(error instanceof Error && error.message === "invalid_images" ? "images" : claim ? "claim" : "send");
    } finally { setSending(false); }
  }

  function formatDate(value: string) {
    return new Date(value).toLocaleString(locale, {dateStyle:"medium",timeStyle:"short"});
  }

  function pill(ticket: Ticket) {
    return <span className={`w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${statusColors[ticket.status]}`}>{copy.status[ticket.status]}</span>;
  }

  return <>
    <AppHeader supportUnread={unread} />
    <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 py-8 sm:px-6">
      <header className={`${panel} flex flex-wrap items-center justify-between gap-4`}>
        <div><h1 className="text-2xl font-bold sm:text-3xl">{copy.title}</h1><p className="mt-1 text-sm text-copy-600">{copy.subtitle}</p></div>
        <div className="flex flex-wrap gap-2">
          <Link href="/contacto" className={primary}><Icon name="plus" size={17} />{copy.new}</Link>
          <Link href="/libro-de-reclamaciones" className={secondary}>{copy.book}</Link>
        </div>
      </header>
      {error && <p role="alert" className="audionet-feedback bg-tint-red-50 text-sm text-copy-red-700">{({session:copy.signIn,load:copy.load,send:copy.sendError,claim:copy.claimError,images:copy.imagesError})[error]}</p>}
      {loading && <p role="status" className="text-sm text-copy-600">{copy.loading}</p>}
      {selected ? <section className={`${panel} space-y-5`}>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={sending} onClick={() => { setSelected(null); void load(); }}>{copy.back}</button>
          <button type="button" className={secondary} disabled={loading || sending} onClick={() => void load(selected.receipt)}>{copy.refresh}</button>
        </div>
        <div className="space-y-2">
          <h2 className="break-words text-xl font-bold">{selected.details.subject}</h2>
          {pill(selected)}
          <p className="break-all text-xs text-copy-600">{copy.reference}: {selected.receipt}</p>
          <time className="text-xs text-copy-600" dateTime={selected.created_at}>{formatDate(selected.created_at)}</time>
        </div>
        <div className="space-y-2 rounded-xl bg-subtle p-4">
          <h3 className="font-semibold">{copy.details}</h3>
          <p className="wrap-anywhere whitespace-pre-wrap text-sm">{selected.details.description}</p>
          {selected.details.request && <p className="wrap-anywhere whitespace-pre-wrap text-sm text-copy-600">{selected.details.request}</p>}
        </div>
        <div className="space-y-3">
          <h3 className="font-semibold">{copy.thread}</h3>
          {unread.some((row) => row.receipt === selected.receipt) && !loading && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-edge-indigo-200 bg-tint-indigo-50 p-3 text-sm font-semibold text-copy-indigo-950">
              <p role="status">{copy.fresh}</p>
              <button type="button" disabled={sending} className={secondary} onClick={() => void load(selected.receipt)}>{copy.refresh}</button>
            </div>
          )}
          {moreMessages && <button type="button" className={secondary} disabled={loading} onClick={() => void load(selected.receipt, messages.length)}>{copy.older}</button>}
          {!messages.length && <p className="text-sm text-copy-600">{copy.noMessages}</p>}
          {[...messages].reverse().map((message) => {
            const fromSupport = message.author === "support";
            return <article key={message.id} className={`w-full max-w-[min(100%,44rem)] space-y-3 rounded-2xl border-s-4 p-4 text-foreground sm:max-w-[88%] ${
              fromSupport ? "mr-auto border-indigo-500 bg-tint-indigo-50" : "ml-auto border-slate-500 bg-tint-slate-100"
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs ${fromSupport ? "bg-indigo-700 text-white" : "bg-surface text-copy-900"}`}>
                  <Icon name={fromSupport ? "mail" : "user"} size={15} />{fromSupport ? copy.support : copy.you}
                </strong>
                <time className="text-xs text-copy-600" dateTime={message.created_at}>{formatDate(message.created_at)}</time>
              </div>
              {message.body && <p className="wrap-anywhere whitespace-pre-wrap text-sm leading-relaxed">{message.body}</p>}
              <Attachments receipt={selected.receipt} message={message} label={copy.attach} errorText={copy.load} />
            </article>;
          })}
        </div>
        <form className="space-y-3 rounded-2xl border border-edge-slate-200 bg-subtle p-4" onSubmit={(event) => void submit(event, false)}>
          <label className="block text-sm font-semibold">{copy.message}<textarea name="body" maxLength={4000} rows={4} className={`mt-1 ${field}`} /></label>
          <label className="block text-sm">{copy.images}<input type="file" name="images" multiple accept="image/jpeg,image/png,image/webp" className={`mt-1 ${field}`} /></label>
          <p className="text-xs text-copy-600">{copy.imagesError}</p>
          <button type="submit" className={primary} disabled={sending}>{selected.status === "resolved" ? copy.reopen : copy.reply}</button>
        </form>
      </section> : <>
        <section className={`${panel} space-y-3`}>
          <div className="flex items-center justify-between"><h2 className="text-xl font-bold">{copy.history}</h2><button type="button" className={secondary} disabled={loading} onClick={() => void load()}>{copy.refresh}</button></div>
          {!tickets.length && !loading && <p className="text-sm text-copy-600">{copy.empty}</p>}
          <ul className="space-y-2">{tickets.map((ticket) => <li key={ticket.receipt}>
            <button type="button" disabled={loading || sending} onClick={() => void load(ticket.receipt)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-edge-slate-200 p-3 text-left hover:bg-tint-indigo-50 disabled:opacity-70">
              <span className="min-w-0"><strong className="block break-words">{ticket.details.subject}</strong><span className="text-xs text-copy-600">{copy.kind[ticket.kind]} · {formatDate(ticket.updated_at)}</span></span>
              <span className="flex flex-wrap items-center gap-2">
                {pill(ticket)}
                {unread.some((row) => row.receipt === ticket.receipt) && (
                  <span className="rounded-full bg-red-700 px-2.5 py-1 text-xs font-bold text-white">
                    {unread.find((row) => row.receipt === ticket.receipt)?.unread} {copy.unread}
                  </span>
                )}
              </span>
            </button>
          </li>)}</ul>
          {(offset > 0 || tickets.length === 25) && <div className="flex gap-2">
            <button className={secondary} disabled={!offset || loading} onClick={() => setOffset(offset - 25)}>{copy.previous}</button>
            <button className={secondary} disabled={tickets.length < 25 || loading} onClick={() => setOffset(offset + 25)}>{copy.next}</button>
          </div>}
        </section>
        <form className={`${panel} space-y-3`} onSubmit={(event) => void submit(event, true)}>
          <h2 className="text-lg font-semibold">{copy.claim}</h2>
          <label className="block text-sm font-medium">{copy.receipt}<input className={`mt-1 ${field}`} name="receipt" required maxLength={36} /></label>
          <button type="submit" className={secondary} disabled={sending}>{copy.claimAction}</button>
        </form>
      </>}
    </main>
  </>;
}
