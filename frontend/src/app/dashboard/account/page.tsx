"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import Icon from "@/components/Icon";
import { useLanguage } from "@/components/LanguageProvider";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

type Movement = { id: number; kind: string; label: string; seconds: number; amount_cents: number; created_at: string };
type Pack = { id: string; label: string; seconds: number; amount_cents: number };
type Wallet = {
  mode: "disabled" | "simulated" | "stripe_test" | "stripe_live" | "square_test" | "square_live";
  available_seconds: number;
  reserved_seconds: number;
  used_seconds: number;
  packs: Pack[];
  recharges: Movement[];
  usage: Movement[];
  more_recharges?: boolean;
  more_usage?: boolean;
};

const rechargesUnavailable = "Las recargas no están disponibles en este momento.";

async function creditRequest(path: string, options: RequestInit = {}) {
  const accessToken = localStorage.getItem("audionet_access_token");
  if (!accessToken) {
    window.location.replace("/");
    throw new Error("Sesión expirada");
  }
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  const response = await fetch(`${API_URL}/credits${path}`, { ...options, cache: "no-store", headers });
  if (response.status === 401) {
    localStorage.removeItem("audionet_access_token");
    localStorage.removeItem("audionet_refresh_token");
    window.location.replace("/");
    throw new Error("Sesión expirada");
  }
  if (path === "/recharges" && response.status === 503) throw new Error(rechargesUnavailable);
  if (!response.ok) throw new Error("No se pudo acceder a tu cuenta de créditos.");
  return response.json();
}

function formatDuration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function AccountPage() {
  const { locale, t } = useLanguage();
  const [wallet, setWallet] = useState<Wallet>();
  const [loading, setLoading] = useState(true);
  const [rechargeOffset, setRechargeOffset] = useState(0);
  const [usageOffset, setUsageOffset] = useState(0);
  const [pending, setPending] = useState<string>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const lastAttempt = useRef<{ pack_id: string; request_id: string } | null>(null);
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay: "code" });
  const minutes = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const refresh = useCallback(async (signal?: AbortSignal, recharges = 0, usage = 0) => {
    const data: Wallet = await creditRequest(`/me?recharge_offset=${recharges}&usage_offset=${usage}`, { signal });
    if (signal?.aborted) return;
    setWallet(data);
    setRechargeOffset(recharges);
    setUsageOffset(usage);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const checkout = new URLSearchParams(window.location.search).get("checkout");
    if (checkout === "success") {
      setNotice("Volviste del pago. Actualiza el saldo para confirmar la recarga.");
    } else if (checkout === "cancelled") {
      setNotice("Recarga cancelada.");
    }
    refresh(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError("No se pudo acceder a tu cuenta de créditos.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [refresh]);

  const hasReservedTime = Boolean(wallet?.reserved_seconds);
  useEffect(() => {
    if (!hasReservedTime || loading || pending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function checkBalance() {
      try {
        await refresh(controller.signal, rechargeOffset, usageOffset);
      } catch {
        // Keep the displayed balance if a temporary refresh fails.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(checkBalance, 8000);
      }
    }
    timer = setTimeout(checkBalance, 8000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [hasReservedTime, loading, pending, rechargeOffset, refresh, usageOffset]);

  async function recharge(packId: string) {
    setPending(packId);
    setError("");
    setNotice("");
    if (lastAttempt.current?.pack_id !== packId) {
      lastAttempt.current = { pack_id: packId, request_id: crypto.randomUUID() };
    }
    try {
      const result = await creditRequest("/recharges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(lastAttempt.current),
      });
      if (result.checkout_url && ["stripe_test", "stripe_live", "square_test", "square_live"].includes(result.mode)) {
        window.location.assign(result.checkout_url);
        return;
      }
      lastAttempt.current = null;
      setNotice("Recarga simulada acreditada.");
      await refresh();
    } catch (error) {
      setError(error instanceof Error && error.message === rechargesUnavailable
        ? rechargesUnavailable
        : "No se pudo confirmar la recarga. Puedes volver a intentarlo.");
    } finally {
      setPending(undefined);
    }
  }

  async function reloadWallet(recharges = rechargeOffset, usage = usageOffset) {
    setLoading(true);
    setError("");
    try {
      await refresh(undefined, recharges, usage);
    } catch {
      setError("No se pudo acceder a tu cuenta de créditos.");
    } finally {
      setLoading(false);
    }
  }

  function pagination(isRecharge: boolean) {
    const offset = isRecharge ? rechargeOffset : usageOffset;
    const hasNext = isRecharge ? wallet?.more_recharges : wallet?.more_usage;
    if (!offset && !hasNext) return null;
    const changePage = (next: number) => isRecharge ? reloadWallet(next, usageOffset) : reloadWallet(rechargeOffset, next);
    const style = "min-h-10 rounded-lg border border-edge-slate-200 px-3 text-sm font-semibold text-copy-700 hover:bg-tint-indigo-50 disabled:cursor-not-allowed disabled:opacity-40";
    return (
      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-edge-slate-100 pt-3">
        <button className={style} disabled={loading || !!pending || offset === 0} onClick={() => changePage(offset - 25)}>{t("Anterior")}</button>
        <button className={style} disabled={loading || !!pending || !hasNext} onClick={() => changePage(offset + 25)}>{t("Siguiente")}</button>
      </div>
    );
  }

  function history(entries: Movement[], isRecharge: boolean) {
    if (!entries.length) return <p className="mt-4 rounded-xl border border-dashed border-edge-slate-200 bg-tint-slate-50 px-4 py-6 text-center text-sm text-copy-600">{t("Aún no hay movimientos.")}</p>;
    return (
      <ul className="mt-3 divide-y divide-edge-slate-100">
        {entries.map((entry) => (
          <li key={entry.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-32">
              <p className="break-words text-sm font-semibold text-copy-800">{isRecharge ? t(entry.label) : entry.label}</p>
              <p className="text-xs text-copy-500">{date.format(new Date(entry.created_at))}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className={`text-sm font-semibold tabular-nums ${isRecharge ? "text-copy-emerald-700" : "text-copy-700"}`}>
                {isRecharge ? "+" : "−"}{formatDuration(Math.abs(entry.seconds))}
              </p>
              {isRecharge && <p className="mt-1 text-xs text-copy-600">
                {money.format(entry.amount_cents / 100)}
                {["simulated", "stripe_test", "square_test"].includes(entry.kind) && (
                  <span className="ml-1.5 rounded-md bg-tint-indigo-50 px-1.5 py-0.5 font-semibold text-copy-indigo-800">{t("Prueba")}</span>
                )}
              </p>}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="min-h-screen bg-page font-sans text-ink">
      <AppHeader />
      <main className="mx-auto w-full max-w-7xl px-4 pb-12 pt-6 sm:px-6 lg:px-8">
        <a href="/reembolsos" className="mb-4 inline-block text-sm font-semibold text-copy-indigo-700 underline">{t("Pagos y reembolsos")}</a>
        <Link href="/dashboard" className="inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-semibold text-copy-indigo-700 hover:text-copy-indigo-900 hover:underline">
          <Icon name="back" size={16} />{t("Volver a transcripciones")}
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("Créditos y consumo")}</h1>
          <button type="button" disabled={loading || !!pending} onClick={() => reloadWallet()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-edge-indigo-200 bg-surface px-4 text-sm font-semibold text-copy-indigo-700 hover:bg-tint-indigo-50 disabled:cursor-not-allowed disabled:opacity-50">
            <Icon name="refresh" size={18} /><span className="sr-only sm:not-sr-only">{t(loading ? "Cargando..." : "Actualizar")}</span>
          </button>
        </div>
        {error && <p role="alert" className="audionet-feedback mt-4 rounded-xl border border-edge-red-200 bg-tint-red-50 px-4 py-3 text-sm text-copy-red-800">{t(error)}</p>}
        {notice && <p role="status" className="audionet-feedback mt-4 rounded-xl border border-edge-emerald-200 bg-tint-emerald-50 px-4 py-3 text-sm text-copy-emerald-800">{t(notice)}</p>}
        {loading && !wallet && <p role="status" className="mt-5 rounded-2xl border border-edge-slate-200 bg-surface p-5 text-sm text-copy-600">{t("Cargando...")}</p>}
        {wallet?.mode === "disabled" && <p className="mt-5 rounded-2xl border border-edge-slate-200 bg-surface p-5 text-sm text-copy-700">{t("Las recargas están desactivadas en este entorno.")}</p>}
        {wallet && wallet.mode !== "disabled" && (
          <>
            <section aria-label={t("Saldo disponible")} className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,1fr))] sm:gap-4">
              <div className="col-span-2 rounded-2xl bg-linear-to-br from-[#101C36] via-indigo-950 to-indigo-800 p-5 text-white shadow-sm sm:col-span-1 sm:p-6">
                <p className="text-sm font-medium text-indigo-200"><span className="flex items-center gap-2"><Icon name="wallet" size={17} />{t("Saldo disponible")}</span></p>
                <p className="mt-2 text-4xl font-bold tracking-tight tabular-nums sm:text-5xl">{formatDuration(wallet.available_seconds)}</p>
                <p className="mt-2 text-xs text-slate-300">{t("Minutos y segundos de audio")}</p>
              </div>
              <div className="min-w-0 rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm sm:p-6">
                <p className="text-sm font-semibold text-copy-600"><span className="flex items-center gap-2"><Icon name="clock" size={17} />{t("Tiempo reservado")}</span></p>
                <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl">{formatDuration(wallet.reserved_seconds)}</p>
                <p className="mt-2 text-xs text-copy-500">{t("Audios pendientes de transcripción")}</p>
              </div>
              <div className="min-w-0 rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm sm:p-6">
                <p className="text-sm font-semibold text-copy-600"><span className="flex items-center gap-2"><Icon name="chart" size={17} />{t("Tiempo consumido")}</span></p>
                <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl">{formatDuration(wallet.used_seconds)}</p>
                <p className="mt-2 text-xs text-copy-500">{t("Desde la activación de los créditos")}</p>
              </div>
            </section>
            <section aria-labelledby="recharge-title" className="mt-8">
              <div className="flex items-center gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-tint-indigo-100 text-copy-indigo-700"><Icon name="plus" size={22} /></span>
                <h2 id="recharge-title" className="text-xl font-bold tracking-tight sm:text-2xl">{t("Recargar créditos")}</h2>
              </div>
              {wallet.packs.length === 0 ? (
                <p className="mt-4 rounded-2xl border border-dashed border-edge-slate-200 bg-surface p-5 text-sm text-copy-600">{t(rechargesUnavailable)}</p>
              ) : (
                <>
                  {wallet.mode === "simulated" && (
                    <p className="mt-2 text-sm text-copy-600">{t("Modo simulado. Las recargas no generan cargos.")}</p>
                  )}
                  {(wallet.mode === "square_test" || wallet.mode === "stripe_test") && (
                    <p className="mt-2 text-sm text-copy-amber-900">{t("Estás en modo de prueba.")}</p>
                  )}
                  <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {wallet.packs.map((pack) => (
                      <article key={pack.id} className="group flex min-w-0 flex-col overflow-hidden rounded-3xl border border-edge-indigo-100 bg-surface p-2 shadow-sm transition-shadow hover:shadow-md">
                        <div className="flex-1 rounded-[1.15rem] bg-linear-to-br from-promo via-tint-indigo-50 to-tint-slate-50 p-5 sm:p-6">
                          <div className="flex items-center gap-3">
                            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-copy-indigo-700 shadow-sm">
                              <Icon name="layers" size={20} />
                            </span>
                            <h3 className="break-words text-base font-semibold">{t(pack.label)}</h3>
                          </div>
                          <div className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <span className="text-4xl font-bold tracking-tight tabular-nums text-copy-indigo-950">{minutes.format(pack.seconds / 60)}</span>
                            <span className="text-sm font-medium text-copy-indigo-900">{t("minutos de audio")}</span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:px-4 sm:py-4">
                          <p className="text-xl font-bold tracking-tight tabular-nums">{money.format(pack.amount_cents / 100)}</p>
                          <button type="button" disabled={loading || !!pending} onClick={() => recharge(pack.id)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50">
                            <Icon name="card" size={17} />
                            {t(pending === pack.id ? "Procesando..." : wallet.mode === "simulated" ? "Simular recarga" : "Pagar")}
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </section>
            <div className="mt-6 grid items-start gap-4 lg:grid-cols-2">
              <section className="min-w-0 rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm sm:p-6">
                <h2 className="flex items-center gap-2.5 text-lg font-bold"><span className="grid size-9 place-items-center rounded-lg bg-tint-indigo-50 text-copy-indigo-700"><Icon name="history" /></span>{t("Recargas recientes")}</h2>
                {history(wallet.recharges, true)}
                {pagination(true)}
              </section>
              <section className="min-w-0 rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm sm:p-6">
                <h2 className="flex items-center gap-2.5 text-lg font-bold"><span className="grid size-9 place-items-center rounded-lg bg-tint-indigo-50 text-copy-indigo-700"><Icon name="chart" /></span>{t("Consumo reciente")}</h2>
                {history(wallet.usage, false)}
                {pagination(false)}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
