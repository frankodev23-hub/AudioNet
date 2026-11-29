"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import Icon from "@/components/Icon";
import { useLanguage } from "@/components/LanguageProvider";
import { changePassword, requestProfile, type Profile } from "@/lib/profile";
import { sessionChangedEvent } from "@/lib/session";

const fieldStyle = "mt-2 w-full rounded-xl border border-edge-slate-200 bg-surface px-3 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-edge-indigo-100 disabled:bg-tint-slate-50";

async function prepareAvatar(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
    throw new Error("Formato inválido");
  }
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(256 / image.width, 256 / image.height, 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar la foto");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    image.close();
  }
}

function PasswordSettings({ onChanged, changed }: { onChanged: () => void; changed: boolean }) {
  const { t } = useLanguage();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const current = String(data.get("current_password") ?? "");
    const password = String(data.get("new_password") ?? "");
    setError("");
    if (password !== data.get("confirmation")) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    if (password === current) {
      setError("La contraseña nueva debe ser diferente.");
      return;
    }

    setSaving(true);
    try {
      await changePassword(current, password);
      form.reset();
      onChanged();
    } catch (error) {
      setError(error instanceof Error && error.name !== "TypeError" ? error.message : "No se pudo cambiar la contraseña.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-5 space-y-4 rounded-2xl border border-edge-slate-200 bg-surface p-5 shadow-sm sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Icon name="lock" />{t("Cambiar contraseña")}</h2>
      {changed ? (
        <div className="space-y-3">
          <p role="status" className="audionet-feedback rounded-xl bg-tint-emerald-50 p-3 text-sm text-copy-emerald-800">{t("Contraseña actualizada. Vuelve a iniciar sesión.")}</p>
          <Link href="/" className="inline-flex min-h-11 items-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white">{t("Iniciar sesión")}</Link>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={save}>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-semibold">{t("Contraseña actual")}
              <input className={fieldStyle} name="current_password" type="password" autoComplete="current-password" required disabled={saving} />
            </label>
            <label className="block text-sm font-semibold">{t("Nueva contraseña")}
              <input className={fieldStyle} name="new_password" type="password" autoComplete="new-password" required disabled={saving} />
            </label>
            <label className="block text-sm font-semibold">{t("Confirma tu contraseña nueva")}
              <input className={fieldStyle} name="confirmation" type="password" autoComplete="new-password" required disabled={saving} />
            </label>
          </div>
          {error && <p role="alert" className="audionet-feedback rounded-xl bg-tint-red-50 p-3 text-sm text-copy-red-800">{t(error)}</p>}
          <button type="submit" disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
            <Icon name="check" size={17} />{t(saving ? "Guardando..." : "Cambiar contraseña")}
          </button>
        </form>
      )}
    </section>
  );
}

export default function ProfilePage() {
  const { t } = useLanguage();
  const photoInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const [phoneInvalid, setPhoneInvalid] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [passwordChanged, setPasswordChanged] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem("audionet_access_token")) {
      window.location.replace("/");
      return;
    }
    const controller = new AbortController();
    requestProfile({ signal: controller.signal }).then(setProfile).catch(() => {
      if (!controller.signal.aborted) setError("No se pudo cargar el perfil.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  function update(field: "full_name" | "phone" | "address" | "avatar", value: string) {
    setNotice("");
    if (field === "phone") setPhoneInvalid(false);
    setProfile((current) => current && { ...current, [field]: value });
  }

  async function chooseAvatar(file?: File) {
    if (!file) return;
    setError("");
    setPreparing(true);
    try {
      update("avatar", await prepareAvatar(file));
    } catch {
      setError("Elige una foto JPG, PNG o WebP de hasta 8 MB.");
    } finally {
      setPreparing(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || saving || preparing) return;
    const phone = profile.phone.trim();
    if (phone && (!/^\+?[0-9(). -]+$/.test(phone) || !/[0-9]/.test(phone))) {
      setPhoneInvalid(true);
      phoneInput.current?.focus();
      return;
    }
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const { full_name, address, avatar } = profile;
      if (!full_name.trim()) {
        setError("Escribe tu nombre completo.");
        return;
      }
      const saved = await requestProfile({
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name, phone, address, avatar }),
      });
      setProfile(saved);
      setNotice("Perfil guardado.");
      window.dispatchEvent(new Event("audionet-profile-updated"));
    } catch {
      setError("No se pudo guardar el perfil.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-page font-sans text-ink">
      <AppHeader key={passwordChanged ? "signed-out" : "profile"} />
      <main className="mx-auto max-w-5xl px-4 pb-12 pt-6 sm:px-6">
        <Link href="/dashboard/account" className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-copy-indigo-700 hover:underline">
          <Icon name="back" size={16} />{t("Créditos y consumo")}
        </Link>
        <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{t("Mi perfil")}</h1>
        {loading && <p role="status" className="mt-4 text-sm text-copy-600">{t("Cargando...")}</p>}
        {error && <p role="alert" className="audionet-feedback mt-4 rounded-xl border border-edge-red-200 bg-tint-red-50 p-3 text-sm text-copy-red-800">{t(error)}</p>}
        {notice && <p role="status" className="audionet-feedback mt-4 rounded-xl border border-edge-emerald-200 bg-tint-emerald-50 p-3 text-sm text-copy-emerald-800">{t(notice)}</p>}
        {profile && !passwordChanged && (
          <form onSubmit={save} className="mt-6 grid items-start gap-4 md:grid-cols-[310px_minmax(0,1fr)]">
            <section aria-labelledby="profile-photo-title" className="overflow-hidden rounded-3xl border border-edge-indigo-100 bg-surface shadow-sm">
              <div className="bg-linear-to-br from-tint-indigo-100 via-tint-violet-50 to-surface px-5 pb-5 pt-6 text-center">
                <h2 id="profile-photo-title" className="inline-flex items-center gap-2 font-bold text-copy-indigo-950">
                  {t("Fotografía")}
                </h2>
                <div className="relative mx-auto mt-5 size-36 rounded-full bg-surface p-1.5 shadow-sm ring-1 ring-edge-indigo-200">
                  {profile.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- Local JPEG data URL.
                    <img src={profile.avatar} alt={t("Fotografía")} className="size-full rounded-full object-cover" />
                  ) : (
                    <span aria-hidden="true" className="grid size-full place-items-center rounded-full bg-tint-indigo-100 text-5xl font-bold text-copy-indigo-800">
                      {(profile.full_name.trim() || profile.email || "?").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <button type="button" aria-label={t(profile.avatar ? "Cambiar fotografía" : "Elegir fotografía")}
                    data-tooltip={t(profile.avatar ? "Cambiar fotografía" : "Elegir fotografía")}
                    disabled={saving || preparing} onClick={() => photoInput.current?.click()}
                    className="absolute bottom-0 right-0 grid size-11 cursor-pointer place-items-center rounded-full border-2 border-white bg-indigo-600 text-white transition-colors hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-50">
                    <Icon name="camera" size={18} />
                  </button>
                </div>
                {profile.full_name.trim() && <p className="mt-4 break-words text-lg font-bold">{profile.full_name.trim()}</p>}
              </div>
              <div className="space-y-3 px-5 pb-5 pt-2">
                <input ref={photoInput} id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={saving || preparing} className="peer sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void chooseAvatar(file);
                  }}
                />
                <label htmlFor="profile-photo" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-edge-indigo-200 bg-tint-indigo-50 px-3 text-sm font-semibold text-copy-indigo-900 hover:bg-tint-indigo-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-600 peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                  <Icon name="upload" size={17} />
                  {t(preparing ? "Procesando..." : profile.avatar ? "Cambiar fotografía" : "Elegir fotografía")}
                </label>
                <p className="text-center text-xs text-copy-600">JPG, PNG, WebP · 8 MB</p>
                {profile.avatar && (
                  <button type="button" disabled={saving || preparing} onClick={() => update("avatar", "")} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-copy-red-700 hover:bg-tint-red-50 disabled:opacity-50">
                    <Icon name="trash" size={16} />{t("Quitar fotografía")}
                  </button>
                )}
              </div>
            </section>
            <section className="space-y-4 rounded-2xl border border-edge-slate-200 bg-surface p-5 shadow-sm sm:p-6">
              <h2 className="flex items-center gap-2 text-lg font-bold"><Icon name="profile" />{t("Datos personales")}</h2>
              <label className="block text-sm font-semibold"><span className="flex items-center gap-2"><Icon name="user" size={16} />{t("Nombre completo")}</span>
                <input className={fieldStyle} value={profile.full_name} autoComplete="name" required maxLength={100} disabled={saving} onChange={(event) => update("full_name", event.target.value)} />
              </label>
              <label className="block text-sm font-semibold"><span className="flex items-center gap-2"><Icon name="mail" size={16} />{t("Correo electrónico")}</span>
                <input className={fieldStyle} type="email" value={profile.email || ""} readOnly />
              </label>
              <label className="block text-sm font-semibold"><span className="flex items-center gap-2"><Icon name="phone" size={16} />{t("Teléfono")}</span>
                <input ref={phoneInput} aria-invalid={phoneInvalid} aria-describedby={phoneInvalid ? "profile-phone-error" : undefined}
                  className={fieldStyle} type="tel" inputMode="tel" value={profile.phone} autoComplete="tel" maxLength={40} disabled={saving} onChange={(event) => update("phone", event.target.value)} />
                {phoneInvalid && <span id="profile-phone-error" role="alert" className="audionet-feedback mt-2 block text-xs text-copy-red-700">{t("Escribe un teléfono sin letras o deja el campo vacío.")}</span>}
              </label>
              <label className="block text-sm font-semibold"><span className="flex items-center gap-2"><Icon name="pin" size={16} />{t("Dirección")}</span>
                <textarea className={fieldStyle} rows={3} value={profile.address} autoComplete="street-address" placeholder={t("Calle, número y apartamento (opcional)")} maxLength={300} disabled={saving} onChange={(event) => update("address", event.target.value)} />
              </label>
              <button type="submit" disabled={saving || preparing} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                <Icon name="check" size={17} />{t(saving ? "Guardando..." : "Guardar cambios")}
              </button>
            </section>
          </form>
        )}
        {profile && !passwordChanged && <Link href="/estado-de-cuenta" className="mt-5 inline-flex min-h-11 items-center rounded-xl border border-edge-slate-200 bg-surface px-4 text-sm font-semibold text-copy-indigo-700">
          {t("Estado de la cuenta")}
        </Link>}
        {profile?.email && <PasswordSettings changed={passwordChanged} onChanged={() => {
          localStorage.removeItem("audionet_access_token");
          localStorage.removeItem("audionet_refresh_token");
          window.dispatchEvent(new Event(sessionChangedEvent));
          setPasswordChanged(true);
        }} />}
      </main>
    </div>
  );
}
