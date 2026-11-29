"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import { useLanguage } from "@/components/LanguageProvider";
import { useSiteDialogs } from "@/components/SiteInteractions";
import { getSessionToken, sessionChangedEvent } from "@/lib/session";

const api = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
type Action = "deactivated" | "reactivate" | "deleting";
type Status = {
  state: "active" | "deactivated" | "deleting" | "completed";
  receipt?: string;
  requested_at?: string;
  target_at?: string;
  completed_at?: string;
};

export default function AccountStatusPage() {
  const { locale } = useLanguage();
  const dialogs = useSiteDialogs();
  const [status, setStatus] = useState<Status | null>(null);
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const es = locale === "es";
  const words = es ? {
    title: "Estado de la cuenta", loading: "Consultando tu cuenta…", unavailable: "No se pudo consultar el estado. Inicia sesión o verifica tu comprobante.",
    active: "Cuenta activa", deactivated: "Cuenta desactivada", pending: "Eliminación en proceso", completed: "Eliminación completada",
    deactivation: "Desactivar bloquea tu acceso y conserva audios, transcripciones y saldo. Para volver, inicia sesión y elige Reactivar cuenta.",
    deletion: "Eliminar revoca el acceso y borra los datos activos, archivos y saldo de AudioNet. Es irreversible. Descarga lo que necesites antes. El plazo objetivo es de 24 horas. Los registros obligatorios y los del proveedor de pagos pueden conservarse.",
    delayed: "Si la eliminación sigue en proceso después del plazo, escribe a soporte con tu comprobante.",
    request: "Solicitud recibida", target: "Plazo previsto", finish: "Borrado completado", evidence: "Comprobante", save: "Abrir enlace de seguimiento",
    password: "Contraseña actual", deactivate: "Desactivar cuenta", reactivate: "Reactivar cuenta", delete: "Eliminar cuenta",
    confirmDelete: "Se revocará el acceso y se iniciará la eliminación irreversible de tus archivos y datos activos. ¿Quieres continuar?",
    confirmDeactivate: "Se bloqueará el acceso hasta que reactives la cuenta. ¿Quieres continuar?",
    wrong: "La contraseña actual es incorrecta.", disabled: "La eliminación automática aún no está disponible. Escribe a support@audionet.site.", failed: "No se pudo completar la acción. Vuelve a intentar.", home: "Ir a inicio",
  } : {
    title: "Account status", loading: "Checking your account…", unavailable: "Could not check the status. Sign in or check your receipt.",
    active: "Active account", deactivated: "Deactivated account", pending: "Deletion in progress", completed: "Deletion completed",
    deactivation: "Deactivation blocks access and keeps your audio, transcripts, and balance. To return, sign in and choose Reactivate account.",
    deletion: "Deletion revokes access and removes your active AudioNet data, files, and balance. It is permanent. Download what you need first. The target is 24 hours. Required records and payment-provider records may be retained.",
    delayed: "If deletion is still pending after the target time, email support with your receipt.",
    request: "Request received", target: "Target time", finish: "Deletion completed", evidence: "Receipt", save: "Open tracking link",
    password: "Current password", deactivate: "Deactivate account", reactivate: "Reactivate account", delete: "Delete account",
    confirmDelete: "Your access will be revoked and permanent removal of your files and active data will begin. Continue?",
    confirmDeactivate: "Access will be blocked until you reactivate your account. Continue?",
    wrong: "The current password is incorrect.", disabled: "Automatic deletion is not available yet. Email support@audionet.site.", failed: "Could not complete the action. Try again.", home: "Go to home",
  };

  useEffect(() => {
    const controller = new AbortController();
    const queryReceipt = new URLSearchParams(window.location.search).get("comprobante");
    const token = getSessionToken();
    let timer: ReturnType<typeof setTimeout>;
    if (queryReceipt) setReceipt(queryReceipt);

    async function load() {
      if (!queryReceipt && !token) {
        setError("load");
        return;
      }
      try {
        const path = queryReceipt ? `/account/deletion-receipt/${encodeURIComponent(queryReceipt)}` : "/account/lifecycle";
        const response = await fetch(api + path, {
          headers: !queryReceipt && token ? { Authorization: `Bearer ${token}` } : {},
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Unavailable");
        const data: Status = await response.json();
        if (controller.signal.aborted) return;
        setStatus(data);
        setError("");
        if (data.receipt) setReceipt(data.receipt);
        if (data.state === "deleting") timer = setTimeout(load, 20000);
      } catch {
        if (!controller.signal.aborted) setError("load");
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const action = button?.value as Action | undefined;
    const token = getSessionToken();
    if (!action || !token) return;
    const password = new FormData(form).get("password");
    setBusy(true);
    setError("");
    try {
      if (action !== "reactivate" && !await dialogs.confirm({
        message: action === "deleting" ? words.confirmDelete : words.confirmDeactivate,
        label: action === "deleting" ? words.delete : words.deactivate,
        danger: action === "deleting",
      })) return;
      const response = await fetch(`${api}/account/lifecycle`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action, password }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) { setError(result?.detail === "invalid_password" ? "password" : result?.detail === "deletion_unavailable" ? "disabled" : "action"); return; }
      if (result.state === "deleting" && result.receipt) {
        localStorage.removeItem("audionet_access_token");
        localStorage.removeItem("audionet_refresh_token");
        window.dispatchEvent(new Event(sessionChangedEvent));
        window.location.replace(`/estado-de-cuenta?comprobante=${result.receipt}`);
      } else if (action === "reactivate" && result.state === "active") {
        window.location.replace("/dashboard");
      } else {
        form.reset();
        setStatus(result);
      }
    } catch {
      setError("action");
    } finally {
      setBusy(false);
    }
  }

  const currentState = status && ({ active: words.active, deactivated: words.deactivated, deleting: words.pending, completed: words.completed }[status.state]);
  return <>
    <AppHeader />
    <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-8 sm:px-8">
      <h1 className="text-3xl font-bold tracking-tight">{words.title}</h1>
      <section className="space-y-4 rounded-2xl border border-edge-slate-200 bg-surface p-5 sm:p-7">
        {currentState && <h2 className="text-xl font-semibold" role="status">{currentState}</h2>}
        {error && <p role="alert" className="rounded-xl bg-tint-red-50 p-3 text-sm text-copy-red-700">{error === "password" ? words.wrong : error === "load" ? words.unavailable : error === "disabled" ? words.disabled : words.failed}</p>}
        {!status && !error && <p role="status">{words.loading}</p>}
        {(status?.state === "active" || status?.state === "deactivated") && <form onSubmit={update} className="space-y-4">
          <p className="text-sm text-copy-600">{words.deactivation}</p>
          <p className="text-sm text-copy-600">{words.deletion}</p>
          <label className="block max-w-sm text-sm font-semibold">{words.password}
            <input name="password" type="password" required disabled={busy} autoComplete="current-password" className="mt-1 w-full rounded-xl border border-edge-slate-200 bg-surface px-3 py-2" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button value={status.state === "active" ? "deactivated" : "reactivate"} disabled={busy} className="rounded-xl border border-edge-indigo-200 px-4 py-2 text-sm font-semibold text-copy-indigo-700 disabled:opacity-50">{status.state === "active" ? words.deactivate : words.reactivate}</button>
            <button value="deleting" disabled={busy} className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{words.delete}</button>
          </div>
        </form>}
        {receipt && <div className="space-y-2 text-sm text-copy-600">
          <p>{words.evidence}: <span className="break-all font-mono">{receipt}</span></p>
          {status?.requested_at && <p>{words.request}: {new Date(status.requested_at).toLocaleString(locale)}</p>}
          {status?.target_at && <p>{words.target}: {new Date(status.target_at).toLocaleString(locale)}</p>}
          {status?.completed_at && <p>{words.finish}: {new Date(status.completed_at).toLocaleString(locale)}</p>}
          {status?.state === "deleting" && <p>{words.delayed}</p>}
          <a className="text-copy-indigo-700 underline" href={`/estado-de-cuenta?comprobante=${encodeURIComponent(receipt)}`}>{words.save}</a>
        </div>}
        {(!status || status.state === "completed") && <Link className="text-sm font-semibold text-copy-indigo-700" href="/">{words.home}</Link>}
      </section>
    </main>
  </>;
}
