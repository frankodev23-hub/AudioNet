"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import Icon from "@/components/Icon";
import { useLanguage } from "@/components/LanguageProvider";
import { requestProfile, type Profile } from "@/lib/profile";

const fieldStyle = "mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50";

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
    <div className="min-h-screen bg-[#F6F7FB] font-sans text-[#101C36]">
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 pb-12 pt-6 sm:px-6">
        <Link href="/dashboard/account" className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-indigo-700 hover:underline">
          <Icon name="back" size={16} />{t("Créditos y consumo")}
        </Link>
        <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{t("Mi perfil")}</h1>
        {loading && <p role="status" className="mt-4 text-sm text-slate-600">{t("Cargando...")}</p>}
        {error && <p role="alert" className="audionet-feedback mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{t(error)}</p>}
        {notice && <p role="status" className="audionet-feedback mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{t(notice)}</p>}
        {profile && (
          <form onSubmit={save} className="mt-6 grid items-start gap-4 md:grid-cols-[310px_minmax(0,1fr)]">
            <section aria-labelledby="profile-photo-title" className="overflow-hidden rounded-3xl border border-indigo-100 bg-white shadow-sm">
              <div className="bg-linear-to-br from-indigo-100 via-violet-50 to-white px-5 pb-5 pt-6 text-center">
                <h2 id="profile-photo-title" className="inline-flex items-center gap-2 font-bold text-indigo-950">
                  {t("Fotografía")}
                </h2>
                <div className="relative mx-auto mt-5 size-36 rounded-full bg-white p-1.5 shadow-sm ring-1 ring-indigo-200">
                  {profile.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- Local JPEG data URL.
                    <img src={profile.avatar} alt={t("Fotografía")} className="size-full rounded-full object-cover" />
                  ) : (
                    <span aria-hidden="true" className="grid size-full place-items-center rounded-full bg-indigo-100 text-5xl font-bold text-indigo-800">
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
                <label htmlFor="profile-photo" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-sm font-semibold text-indigo-900 hover:bg-indigo-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-600 peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                  <Icon name="upload" size={17} />
                  {t(preparing ? "Procesando..." : profile.avatar ? "Cambiar fotografía" : "Elegir fotografía")}
                </label>
                <p className="text-center text-xs text-slate-600">JPG, PNG, WebP · 8 MB</p>
                {profile.avatar && (
                  <button type="button" disabled={saving || preparing} onClick={() => update("avatar", "")} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                    <Icon name="trash" size={16} />{t("Quitar fotografía")}
                  </button>
                )}
              </div>
            </section>
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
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
                {phoneInvalid && <span id="profile-phone-error" role="alert" className="audionet-feedback mt-2 block text-xs text-red-700">{t("Escribe un teléfono sin letras o deja el campo vacío.")}</span>}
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
      </main>
    </div>
  );
}
