"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import Icon from "@/components/Icon";
import { pendingSignupKey } from "@/lib/session";
import { useLanguage } from "@/components/LanguageProvider";

export default function Home() {
  const { t } = useLanguage();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  const API_URL =
    process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (fragment.get("type") !== "signup") return;

    const accessToken = fragment.get("access_token");
    const refreshToken = fragment.get("refresh_token");
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);

    async function finishSignup() {
      setLoading(true);
      try {
        const pendingEmail = localStorage.getItem(pendingSignupKey);
        if (!accessToken || !refreshToken || !pendingEmail) {
          throw new Error();
        }

        const response = await fetch(`${API_URL}/auth/me`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const account = await response.json();
        if (account.email?.toLowerCase() !== pendingEmail || localStorage.getItem(pendingSignupKey) !== pendingEmail) {
          throw new Error();
        }

        localStorage.setItem("audionet_access_token", accessToken);
        localStorage.setItem("audionet_refresh_token", refreshToken);
        localStorage.removeItem(pendingSignupKey);
        window.location.replace("/dashboard");
      } catch {
        setError("No pudimos iniciar sesión desde el enlace. Si tu correo ya está confirmado, ingresa con tu contraseña.");
      } finally {
        setLoading(false);
      }
    }

    void finishSignup();
  }, [API_URL]);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setError("");
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "No se pudo iniciar sesión");
      }

      localStorage.setItem("audionet_access_token", data.access_token);
      localStorage.setItem("audionet_refresh_token", data.refresh_token);
      if (localStorage.getItem(pendingSignupKey) === email.trim().toLowerCase()) {
        localStorage.removeItem(pendingSignupKey);
      }

      window.location.href = data.account_state && data.account_state !== "active" ? "/estado-de-cuenta" : "/dashboard";
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Error de conexión con el servidor"
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <AppHeader />

      <main className="min-h-[calc(100vh-4.25rem)] bg-page font-sans text-ink">
        <div className="mx-auto grid w-full max-w-7xl items-center gap-6 px-4 py-6 sm:px-6 sm:py-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-10 lg:px-8 lg:py-12">
          <section className="relative isolate overflow-hidden rounded-3xl bg-linear-to-br from-[#101C36] via-indigo-950 to-indigo-800 p-6 text-white shadow-xl shadow-indigo-950/10 sm:p-9 lg:p-11 xl:p-14">
            <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 -z-10 size-72 rounded-full bg-indigo-400/25 blur-3xl" />
            <h1 className="max-w-xl text-3xl font-bold leading-tight tracking-tight sm:text-4xl xl:text-6xl">
              {t("Tus audios.")} <span className="text-indigo-200">{t("En texto.")}</span>
            </h1>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-indigo-50/85 sm:mt-4 sm:text-base">
              {t("Convierte tus grabaciones en transcripciones precisas. Organiza, edita y exporta todo desde una sola plataforma.")}
            </p>

            <figure className="mt-8 hidden max-w-lg rounded-2xl border border-white/15 bg-white/10 p-5 sm:block">
              <figcaption className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-semibold">
                  {t("Ejemplo de transcripción")}
                </span>
                <span className="rounded-full bg-emerald-300/15 px-2.5 py-1 text-xs font-semibold text-emerald-100">
                  {t("Completado")}
                </span>
              </figcaption>
              <div aria-hidden="true" className="my-4 flex h-12 items-center gap-1 rounded-xl bg-indigo-950/45 px-4">
                {[16, 28, 19, 35, 24, 13, 22, 30, 17, 32, 25, 36, 20, 11, 23, 30, 17, 26, 34, 19, 10, 18, 28, 15, 23, 12].map((height, index) => (
                  <span key={index} style={{ height }} className="max-w-2 min-w-0 flex-1 rounded-full bg-indigo-300 odd:bg-tint-indigo-200/75" />
                ))}
                <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-indigo-100">00:18</span>
              </div>
              <blockquote className="text-sm leading-6 text-indigo-50/90">
                {t("«Hoy revisamos el proyecto y acordamos los próximos pasos».")}
              </blockquote>
            </figure>
          </section>

          <section id="sign-in" aria-labelledby="sign-in-title" className="scroll-mt-24 rounded-3xl border border-edge-slate-200 bg-surface p-6 shadow-sm sm:p-9 lg:p-10 xl:p-12">
            <div className="mb-6">
              <h2 id="sign-in-title" className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint-indigo-50 text-copy-indigo-700"><Icon name="login" size={20} /></span>{t("Iniciar sesión")}
              </h2>
              <p className="mt-2 text-sm leading-6 text-copy-600">
                {t("Ingresa tus credenciales para acceder a tu cuenta.")}
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-5">
              <div>
                <label htmlFor="login-email" className="mb-2 block text-sm font-semibold text-copy-700">
                  {t("Correo electrónico")}
                </label>

                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("nombre@correo.com")}
                  className="w-full h-12 sm:h-13 px-4 rounded-xl border border-edge-slate-200 bg-surface text-copy-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="mb-2 block text-sm font-semibold text-copy-700">
                  {t("Contraseña")}
                </label>

                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t("Ingresa tu contraseña")}
                    className="w-full h-12 sm:h-13 px-4 pr-24 rounded-xl border border-edge-slate-200 bg-surface text-copy-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-medium text-copy-indigo-600 hover:text-copy-indigo-800"
                  >
                    {showPassword ? t("Ocultar") : t("Mostrar")}
                  </button>
                </div>
              </div>

              {error && (
                <div role="alert" className="audionet-feedback rounded-xl bg-tint-red-50 border border-edge-red-200 p-4 text-sm text-copy-red-700 break-words">
                  {t(error)}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-12 sm:h-13 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-lg shadow-indigo-600/20 transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading
                  ? t("Verificando acceso...")
                  : t("Ingresar a AudioNet")}
              </button>
            </form>

            <div className="mt-8 text-center text-sm text-copy-500">
              {t("¿No tienes una cuenta?")}{" "}
              <Link
                href="/register"
                className="font-semibold text-copy-indigo-600 hover:text-copy-indigo-800"
              >
                {t("Regístrate gratis")}
              </Link>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}