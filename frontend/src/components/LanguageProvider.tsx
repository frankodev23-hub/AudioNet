"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { translations, type Locale } from "@/i18n/translations";
import { getServerSessionToken, getSessionToken, subscribeToSession } from "@/lib/session";

const guestLocaleKey = "audionet_locale";
const guestThemeKey = "audionet_theme";
type Theme = "light" | "dark";
type Preferences = { locale: Locale; theme: Theme };
const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

interface LanguageContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  localeBusy: boolean;
  localeError: string;
  t: (text: string) => string;
}

type Selection = Preferences & { token: string | null };
const LanguageContext = createContext<LanguageContextValue | null>(null);

function isLocale(value: unknown): value is Locale {
  return value === "es" || value === "en";
}

function defaultLocale(guest: boolean): Locale {
  const saved = guest ? localStorage.getItem(guestLocaleKey) : null;
  if (isLocale(saved)) return saved;
  return navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const token = useSyncExternalStore(subscribeToSession, getSessionToken, getServerSessionToken);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [loadError, setLoadError] = useState<{ token: string; locale: Locale } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saveError, setSaveError] = useState<{ token: string; message: string } | null>(null);
  const [savingToken, setSavingToken] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const currentSelection = selection?.token === token ? selection : null;
  const locale = currentSelection?.locale ?? "es";
  const theme = currentSelection?.theme ?? "light";

  useEffect(() => {
    if (token === undefined) return;
    const controller = new AbortController();

    async function loadPreference(session: string | null) {
      const fallback = defaultLocale(!session);
      let next = fallback;
      let nextTheme: Theme = !session && localStorage.getItem(guestThemeKey) === "dark" ? "dark" : "light";
      if (session) {
        try {
          const response = await fetch(`${apiUrl}/auth/preferences`, {
            headers: { Authorization: `Bearer ${session}` },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
            cache: "no-store",
          });
          if (response.status === 401 && !controller.signal.aborted && getSessionToken() === session) {
            localStorage.removeItem("audionet_access_token");
            localStorage.removeItem("audionet_refresh_token");
            window.location.replace("/");
            return;
          }
          if (!response.ok) throw new Error("Preference request failed");
          const { locale, theme } = await response.json();
          if (isLocale(locale)) next = locale;
          if (theme === "light" || theme === "dark") nextTheme = theme;
        } catch {
          if (!controller.signal.aborted && getSessionToken() === session) {
            setLoadError({ token: session, locale: fallback });
          }
          return;
        }
      }
      if (!controller.signal.aborted && getSessionToken() === session) {
        setSelection({ token: session, locale: next, theme: nextTheme });
      }
    }

    void loadPreference(token);
    return () => controller.abort();
  }, [token, attempt]);

  const savePreference = useCallback(async (change: Partial<Preferences>) => {
    if (token === undefined || !currentSelection || getSessionToken() !== token) return;
    if (!token) {
      if (change.locale) localStorage.setItem(guestLocaleKey, change.locale);
      if (change.theme) localStorage.setItem(guestThemeKey, change.theme);
      setSelection({ ...currentSelection, ...change });
      return;
    }
    if (pending.current === token) return;
    pending.current = token;
    setSavingToken(token);
    setSaveError(null);
    try {
      const response = await fetch(`${apiUrl}/auth/preferences`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(change),
        keepalive: true,
      });
      if (!response.ok) throw new Error("Preference update failed");
      if (getSessionToken() === token) setSelection({ ...currentSelection, ...change });
    } catch {
      if (getSessionToken() === token) setSaveError({ token, message: change.theme ? "No se pudo guardar el tema." : "No se pudo guardar el idioma." });
    } finally {
      if (pending.current === token) pending.current = null;
      setSavingToken((active) => active === token ? null : active);
    }
  }, [token, currentSelection]);

  const setLocale = useCallback((locale: Locale) => void savePreference({ locale }), [savePreference]);
  const setTheme = useCallback((theme: Theme) => void savePreference({ theme }), [savePreference]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (token === undefined) return;
    if (!currentSelection) {
      root.dataset.preferencesLoading = "";
      return;
    }
    root.dataset.theme = currentSelection.theme;
    root.lang = currentSelection.locale;
    delete root.dataset.preferencesLoading;
  }, [token, currentSelection]);

  const t = useCallback((text: string) => translations[locale][text] || text, [locale]);
  const failure = loadError && loadError.token === token ? loadError : null;
  const failureText = failure ? translations[failure.locale] : null;

  return (
    <LanguageContext.Provider value={{
      locale,
      setLocale,
      theme,
      setTheme,
      localeBusy: !currentSelection || (Boolean(token) && savingToken === token),
      localeError: saveError && saveError.token === token ? saveError.message : "",
      t,
    }}>
      <div className="audionet-preferences-loading" role={failureText ? "alert" : "status"} aria-label="AudioNet">
        <div className="space-y-4 text-center">
          <span className="text-xl font-bold">AudioNet</span>
          {failureText ? (
            <>
              <p>{failureText["No se pudieron cargar tus preferencias."]}</p>
              <div className="flex justify-center gap-3">
                <button type="button" className="rounded-lg border border-white/40 px-3 py-2" onClick={() => {
                  setLoadError(null);
                  setAttempt((value) => value + 1);
                }}>
                  {failureText["Reintentar"]}
                </button>
                <button type="button" className="rounded-lg border border-white/40 px-3 py-2" onClick={() => {
                  localStorage.removeItem("audionet_access_token");
                  localStorage.removeItem("audionet_refresh_token");
                  window.location.replace("/");
                }}>
                  {failureText["Cerrar sesión"]}
                </button>
              </div>
            </>
          ) : <span aria-hidden="true" className="audionet-preferences-spinner" />}
        </div>
      </div>
      <div className="audionet-app flex min-h-full flex-1 flex-col">{children}</div>
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used inside LanguageProvider");
  return context;
}
