"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import Icon from "@/components/Icon";
import { requestProfile, type Profile } from "@/lib/profile";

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

function subscribeToSession(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function hasSession() {
  return Boolean(localStorage.getItem("audionet_access_token"));
}

export default function AppHeader({ accountLabel }: { accountLabel?: string } = {}) {
  const { t, locale, setLocale } = useLanguage();
  const pathname = usePathname();
  const authenticated = useSyncExternalStore(subscribeToSession, hasSession, () => false);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const menuButton = useRef<HTMLButtonElement>(null);
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const accountSummary = useRef<HTMLElement>(null);
  const [identity, setIdentity] = useState<Pick<Profile, "full_name" | "email" | "avatar"> | null>(null);
  const userLabel = identity?.full_name || identity?.email || accountLabel || t("Usuario");
  const avatar = identity?.avatar;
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
    if (!authenticated) return;
    let controller: AbortController | undefined;

    function refreshProfile() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      requestProfile({ signal: request.signal }).then((profile) => {
        if (!request.signal.aborted) {
          const { full_name, email, avatar } = profile;
          setIdentity({ full_name, email, avatar });
        }
      }).catch(() => {
        if (!request.signal.aborted) setIdentity(null);
      });
    }

    refreshProfile();
    window.addEventListener("audionet-profile-updated", refreshProfile);
    return () => {
      controller?.abort();
      window.removeEventListener("audionet-profile-updated", refreshProfile);
    };
  }, [authenticated]);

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
    <header className="sticky top-0 z-40 w-full border-b border-indigo-100 bg-white/95 font-sans text-[#101C36] shadow-sm backdrop-blur-md">
      <div className="relative mx-auto flex h-[4.25rem] w-full max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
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
          <span className="text-xl font-extrabold tracking-tight">AudioNet</span>
        </Link>

        <div className="ml-auto flex shrink-0 items-center gap-2 lg:order-last">
          <label className="flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-1.5 text-slate-600 sm:px-2">
            <span className="hidden sm:block"><Icon name="language" /></span>
            <select
              aria-label={t("Seleccionar idioma")}
              value={locale}
              onChange={(event) => setLocale(event.target.value as "es" | "en")}
              className={`min-h-9 rounded-md bg-white text-xs font-semibold text-slate-700 ${focusRing}`}
            >
              <option value="es" aria-label="Español">ES</option>
              <option value="en" aria-label="English">EN</option>
            </select>
          </label>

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
                className={`flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-xl border border-indigo-100 bg-indigo-50 px-2 text-sm font-semibold text-indigo-950 hover:bg-indigo-100 [&::-webkit-details-marker]:hidden sm:gap-2 sm:px-3 ${focusRing}`}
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
                <Icon name="chevron" size={14} />
              </summary>

              <div data-audionet-popover className="absolute inset-x-3 top-full z-10 mt-2 rounded-2xl border border-indigo-100 bg-white p-2 shadow-xl shadow-indigo-950/10 sm:inset-x-auto sm:right-6 sm:w-72 lg:right-0">
                <div className="border-b border-slate-100 px-3 py-2.5">
                  <p className="break-words text-sm font-semibold text-slate-900">{userLabel}</p>
                  {identity?.email && identity.email !== userLabel && (
                    <p className="mt-1 break-all text-xs text-slate-600">{identity.email}</p>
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
                  className={`mt-1 flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-800 ${focusRing}`}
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
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-800 ${focusRing}`}
                >
                  <Icon name="user" />
                  {t("Mi perfil")}
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold text-red-700 hover:bg-red-50 ${focusRing}`}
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
          className={`grid size-11 shrink-0 place-items-center rounded-xl border border-indigo-100 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 lg:hidden ${focusRing}`}
        >
          <Icon name={menuOpen ? "close" : "menu"} size={22} />
        </button>

        <div
          id="audionet-navigation"
          className={`${menuOpen ? "flex" : "hidden"} absolute inset-x-3 top-full mt-2 max-h-[calc(100dvh-5.5rem)] flex-col gap-3 overflow-auto rounded-2xl border border-indigo-100 bg-white p-3 shadow-xl shadow-indigo-950/10 sm:inset-x-6 lg:static lg:mt-0 lg:flex lg:max-h-none lg:flex-1 lg:flex-row lg:items-center lg:justify-between lg:overflow-visible lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none`}
        >
          <nav className="flex flex-col gap-1 lg:mx-auto lg:flex-row lg:items-center lg:rounded-xl lg:bg-slate-50 lg:p-1">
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
                    : active ? "bg-indigo-100 text-indigo-900"
                    : "text-slate-600 hover:bg-indigo-50 hover:text-indigo-800"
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
