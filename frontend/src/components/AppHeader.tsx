"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSupportUnread, type Unread } from "@/lib/support-notifications";
import { useLanguage } from "@/components/LanguageProvider";
import Icon from "@/components/Icon";
import { requestProfile, type Profile } from "@/lib/profile";
import { getServerSessionToken, getSessionToken, subscribeToSession } from "@/lib/session";

const accountLinks = [
  { href: "/dashboard", label: "Dashboard", icon: "panel" },
  { href: "/dashboard#history", label: "Historial", icon: "history" },
] as const;

const publicLinks = [
  { href: "/", label: "Inicio", icon: "home" },
  { href: "/#sign-in", label: "Iniciar sesión", icon: "user" },
  { href: "/register", label: "Crear cuenta", icon: "arrow" },
] as const;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";

export default function AppHeader({ accountLabel, supportUnread }: { accountLabel?: string; supportUnread?: Unread } = {}) {
  const { t, locale, setLocale, localeBusy, localeError, theme, setTheme } = useLanguage();
  const pathname = usePathname();
  const token = useSyncExternalStore(subscribeToSession, getSessionToken, getServerSessionToken);
  const authenticated = Boolean(token);
  const polledSupport = useSupportUnread(supportUnread ? null : token);
  const unreadSupport = (supportUnread ?? polledSupport).reduce((total, ticket) => total + ticket.unread, 0);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const menuButton = useRef<HTMLButtonElement>(null);
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const accountSummary = useRef<HTMLElement>(null);
  const [identity, setIdentity] = useState<(Pick<Profile, "full_name" | "email" | "avatar"> & { token: string }) | null>(null);
  const currentIdentity = identity?.token === token ? identity : null;
  const userLabel = currentIdentity?.full_name || currentIdentity?.email || accountLabel || t("Usuario");
  const avatar = currentIdentity?.avatar;
  const menuOpen = menuPath === pathname;
  const links = authenticated ? accountLinks : publicLinks;

  useEffect(() => {
    function syncLocation() {
      setLocation(window.location.pathname + window.location.hash);
    }

    syncLocation();
    window.addEventListener("hashchange", syncLocation);
    window.addEventListener("popstate", syncLocation);
    return () => {
      window.removeEventListener("hashchange", syncLocation);
      window.removeEventListener("popstate", syncLocation);
    };
  }, [pathname]);

  useEffect(() => {
    if (!token) return;
    let controller: AbortController | undefined;

    const refreshProfile = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      requestProfile({ signal: request.signal }).then((profile) => {
        if (!request.signal.aborted) {
          const { full_name, email, avatar } = profile;
          setIdentity({ full_name, email, avatar, token });
        }
      }).catch(() => {
        if (!request.signal.aborted) setIdentity(null);
      });
    };

    refreshProfile();
    window.addEventListener("audionet-profile-updated", refreshProfile);
    return () => {
      controller?.abort();
      window.removeEventListener("audionet-profile-updated", refreshProfile);
    };
  }, [token]);

  function closeAccountMenu() {
    if (accountMenu.current) accountMenu.current.open = false;
  }

  useEffect(() => {
    function dismissOnOutsidePress(event: PointerEvent) {
      const menu = accountMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const account = accountMenu.current;
      if (account?.open) {
        account.open = false;
        accountSummary.current?.focus();
      } else if (menuOpen) {
        setMenuPath(null);
        if (menuButton.current?.offsetParent) menuButton.current.focus();
      }
    }

    window.addEventListener("pointerdown", dismissOnOutsidePress);
    window.addEventListener("keydown", dismissOnEscape);
    return () => {
      window.removeEventListener("pointerdown", dismissOnOutsidePress);
      window.removeEventListener("keydown", dismissOnEscape);
    };
  }, [menuOpen]);

  function handleLogout() {
    localStorage.removeItem("audionet_access_token");
    localStorage.removeItem("audionet_refresh_token");
    window.location.href = "/";
  }

  const currentLink = links.find(({ href }) => href === location)?.href
    ?? (pathname.startsWith("/dashboard/") && pathname !== "/dashboard/account" ? "/dashboard" : pathname);

  return (
    <header className="sticky top-0 z-40 w-full border-b border-edge-indigo-100 bg-surface/95 font-sans text-ink shadow-sm backdrop-blur-md">
      <div className="relative mx-auto flex h-[4.25rem] w-full max-w-7xl items-center justify-between gap-1 px-3 sm:gap-4 sm:px-6 lg:px-8">
        <Link
          href={authenticated ? "/dashboard" : "/"}
          onNavigate={() => {
            closeAccountMenu();
            setMenuPath(null);
            setLocation(authenticated ? "/dashboard" : "/");
          }}
          className={`flex shrink-0 items-center gap-2.5 rounded-xl ${focusRing}`}
        >
          <span className="grid size-10 place-items-center rounded-xl bg-linear-to-br from-indigo-500 to-indigo-700 text-white shadow-sm shadow-indigo-200">
            <Icon name="wave" size={22} />
          </span>
          <span className="text-xl font-extrabold tracking-tight max-[440px]:sr-only">AudioNet</span>
        </Link>

        <div className="ml-auto flex shrink-0 items-center gap-2 lg:order-last">
          <label className="relative flex min-h-10 items-center gap-1 rounded-xl border border-edge-slate-200 bg-surface px-1.5 text-copy-600 sm:px-2">
            <span className="hidden sm:block"><Icon name="language" /></span>
            <select
              aria-label={t("Seleccionar idioma")}
              value={locale}
              disabled={localeBusy}
              onChange={(event) => setLocale(event.target.value as "es" | "en")}
              className={`min-h-9 rounded-md bg-surface text-xs font-semibold text-copy-700 ${focusRing}`}
            >
              <option value="es" aria-label="Español">ES</option>
              <option value="en" aria-label="English">EN</option>
            </select>
            {localeError && <span role="alert" className="absolute right-0 top-full z-10 mt-2 w-52 rounded-xl border border-edge-red-200 bg-surface p-2 text-sm text-copy-red-800 shadow-md">{t(localeError)}</span>}
          </label>

          <button
            type="button"
            aria-label={t("Tema oscuro")}
            aria-pressed={theme === "dark"}
            data-tooltip={t(theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro")}
            disabled={localeBusy}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className={`grid size-10 shrink-0 place-items-center rounded-xl border border-edge-slate-200 bg-surface text-copy-700 hover:bg-tint-indigo-50 disabled:opacity-60 ${focusRing}`}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
          </button>

          {authenticated && (
            <Link href="/dashboard/soporte" onNavigate={closeAccountMenu}
              aria-label={unreadSupport ? `${t("Respuestas de soporte sin leer")}: ${unreadSupport}` : t("Notificaciones de soporte")}
              aria-current={pathname === "/dashboard/soporte" ? "page" : undefined}
              data-tooltip={t("Notificaciones de soporte")}
              className={`relative grid size-10 shrink-0 place-items-center rounded-xl border border-edge-slate-200 bg-surface text-copy-indigo-700 hover:bg-tint-indigo-50 ${focusRing}`}>
              <Icon name="bell" size={18} />
              <span aria-live="polite" className={unreadSupport ? "absolute -right-1 -top-1 min-w-5 rounded-full bg-red-700 px-1 text-center text-xs font-bold text-white" : "sr-only"}>
                {unreadSupport > 99 ? "99+" : unreadSupport || ""}
              </span>
            </Link>
          )}

          {authenticated && (
            <details
              ref={accountMenu}
              className="lg:relative"
              onToggle={(event) => {
                if (event.currentTarget.open) setMenuPath(null);
              }}
            >
              <summary
                ref={accountSummary}
                data-tooltip={userLabel}
                aria-label={`${t("Mi perfil")}: ${userLabel}`}
                className={`flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-xl border border-edge-indigo-100 bg-tint-indigo-50 px-2 text-sm font-semibold text-copy-indigo-950 hover:bg-tint-indigo-100 [&::-webkit-details-marker]:hidden sm:gap-2 sm:px-3 ${focusRing}`}
              >
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element -- Private JPEG data URL from the profile API.
                  <img src={avatar} alt="" width={32} height={32} className="size-8 shrink-0 rounded-full object-cover" />
                ) : (
                  <>
                    <Icon name="user" />
                    <span className="hidden max-w-36 truncate sm:block">{userLabel}</span>
                  </>
                )}
                <span className="hidden min-[390px]:inline-flex"><Icon name="chevron" size={14} /></span>
              </summary>

              <div data-audionet-popover className="absolute inset-x-3 top-full z-10 mt-2 rounded-2xl border border-edge-indigo-100 bg-surface p-2 shadow-xl shadow-indigo-950/10 sm:inset-x-auto sm:right-6 sm:w-72 lg:right-0">
                <div className="border-b border-edge-slate-100 px-3 py-2.5">
                  <p className="break-words text-sm font-semibold text-copy-900">{userLabel}</p>
                  {identity?.email && identity.email !== userLabel && (
                    <p className="mt-1 break-all text-xs text-copy-600">{identity.email}</p>
                  )}
                </div>
                <Link
                  href="/dashboard/account"
                  aria-current={pathname === "/dashboard/account" ? "page" : undefined}
                  onNavigate={() => {
                    accountSummary.current?.focus({ preventScroll: true });
                    closeAccountMenu();
                    setLocation("/dashboard/account");
                  }}
                  className={`mt-1 flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-copy-700 hover:bg-tint-indigo-50 hover:text-copy-indigo-800 ${focusRing}`}
                >
                  <Icon name="user" />
                  {t("Créditos y consumo")}
                </Link>
                <Link
                  href="/dashboard/profile"
                  aria-current={pathname === "/dashboard/profile" ? "page" : undefined}
                  onNavigate={() => {
                    accountSummary.current?.focus({ preventScroll: true });
                    closeAccountMenu();
                    setLocation("/dashboard/profile");
                  }}
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-copy-700 hover:bg-tint-indigo-50 hover:text-copy-indigo-800 ${focusRing}`}
                >
                  <Icon name="user" />
                  {t("Mi perfil")}
                </Link>
                <Link href="/dashboard/soporte" onNavigate={closeAccountMenu}
                  aria-current={pathname === "/dashboard/soporte" ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-copy-700 hover:bg-tint-indigo-50 ${focusRing}`}>
                  <Icon name="mail" />
                  {t("Mis solicitudes")}
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold text-copy-red-700 hover:bg-tint-red-50 ${focusRing}`}
                >
                  <Icon name="logout" />
                  {t("Cerrar sesión")}
                </button>
              </div>
            </details>
          )}
        </div>

        <button
          ref={menuButton}
          type="button"
          onClick={() => {
            closeAccountMenu();
            setMenuPath(menuOpen ? null : pathname);
          }}
          aria-label={t(menuOpen ? "Cerrar menú" : "Abrir menú")}
          aria-expanded={menuOpen}
          aria-controls="audionet-navigation"
          className={`grid size-11 shrink-0 place-items-center rounded-xl border border-edge-indigo-100 bg-tint-indigo-50 text-copy-indigo-800 hover:bg-tint-indigo-100 lg:hidden ${focusRing}`}
        >
          <Icon name={menuOpen ? "close" : "menu"} size={22} />
        </button>

        <div
          id="audionet-navigation"
          className={`${menuOpen ? "flex" : "hidden"} absolute inset-x-3 top-full mt-2 max-h-[calc(100dvh-5.5rem)] flex-col gap-3 overflow-auto rounded-2xl border border-edge-indigo-100 bg-surface p-3 shadow-xl shadow-indigo-950/10 sm:inset-x-6 lg:static lg:mt-0 lg:flex lg:max-h-none lg:flex-1 lg:flex-row lg:items-center lg:justify-between lg:overflow-visible lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none`}
        >
          <nav className="flex flex-col gap-1 lg:mx-auto lg:flex-row lg:items-center lg:rounded-xl lg:bg-tint-slate-50 lg:p-1">
            {links.map(({ href, label, icon }) => {
              const active = currentLink === href;
              const primary = href === "/register";

              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? (href.includes("#") || href !== pathname ? "location" : "page") : undefined}
                  onNavigate={() => {
                    if (menuOpen) menuButton.current?.focus({ preventScroll: true });
                    closeAccountMenu();
                    setMenuPath(null);
                    setLocation(href);
                  }}
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors lg:min-h-9 lg:whitespace-nowrap ${focusRing} ${
                    primary ? "bg-indigo-600 text-white hover:bg-indigo-700"
                    : active ? "bg-tint-indigo-100 text-copy-indigo-900"
                    : "text-copy-600 hover:bg-tint-indigo-50 hover:text-copy-indigo-800"
                  }`}
                >
                  <Icon name={icon} />
                  {t(label)}
                </Link>
              );
            })}
          </nav>

        </div>
      </div>
    </header>
  );
}
