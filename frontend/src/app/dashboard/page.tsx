"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import { useSiteDialogs } from "@/components/SiteInteractions";
import Icon, { type IconName } from "@/components/Icon";
import { useLanguage } from "@/components/LanguageProvider";

interface Tag {
  id: string;
  name: string;
  color?: string;
}

interface Folder {
  id: string;
  name: string;
  description?: string | null;
  glossary?: string[];
  color?: string;
}

interface Transcription {
  id: string;
  filename: string;
  status: string;
  language?: string;
  duration?: number;
  transcript_text?: string;
  created_at?: string;
  completed_at?: string;
  processing_time_seconds?: number;
  word_count?: number;
  folder_id?: string | null;
  preview_limit_seconds?: number | null;
  cancellation_available?: boolean;
  cancel_requested_at?: string | null;
  cancelled_at?: string | null;
  tags?: Tag[];
}

interface User {
  id: string;
  email: string;
}

interface Usage {
  total_seconds: number;
  total_minutes: number;
  current_month_seconds: number;
  transcription_count: number;
}

const audioExtensions = [".mp3", ".wav", ".m4a", ".flac", ".ogg", ".mp4"];

type OrganizerType = "folder" | "tag";
type ViewMode = "all" | "trash" | OrganizerType;

const organizerConfig = {
  folder: { endpoint: "/folders", label: "Carpetas", create: "Nueva carpeta", remove: "Eliminar carpeta", icon: "folder" },
  tag: { endpoint: "/tags", label: "Etiquetas", create: "Nueva etiqueta", remove: "Eliminar etiqueta", icon: "tag" },
} as const;

export default function DashboardPage() {
  const { t, locale } = useLanguage();
  const dialogs = useSiteDialogs();
  const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
  const backgroundTranscription = process.env.NEXT_PUBLIC_ASYNC_TRANSCRIPTION === "true";

  const [showWelcome, setShowWelcome] = useState(false);
  const welcomeDialogRef = useRef<HTMLDialogElement>(null);
  const [availableSeconds, setAvailableSeconds] = useState<number | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [transcriptions, setTranscriptions] = useState<Transcription[]>([]);
  const [trashItems, setTrashItems] = useState<Transcription[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [needsCredits, setNeedsCredits] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [language, setLanguage] = useState("es");
  const [uploadFolder, setUploadFolder] = useState<string | null>(null);
  const [identifySpeakers, setIdentifySpeakers] = useState(false);
  const speakersAvailable = process.env.NEXT_PUBLIC_SPEAKER_DIARIZATION === "true";
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [uploadReceipt, setUploadReceipt] = useState<{ id: string; status: string; preview_limit_seconds?: number | null } | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("all");
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [search, setSearch] = useState("");
  const [activeItemControl, setActiveItemControl] = useState<{ itemId: string; type: OrganizerType } | null>(null);
  const [organizer, setOrganizer] = useState<{ type: OrganizerType; itemId?: string; editId?: string } | null>(null);
  const [creatingOrganizer, setCreatingOrganizer] = useState(false);
  const [organizerError, setOrganizerError] = useState("");
  const [groupResult, setGroupResult] = useState<{ key: string; items: Transcription[]; failed?: boolean } | null>(null);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newGlossary, setNewGlossary] = useState("");
  const [newColor, setNewColor] = useState("#64748b");
  const [cancellingId, setCancellingId] = useState("");
  const [busyId, setBusyId] = useState("");
  const hasProcessing = transcriptions.some((item) => item.status === "processing");
  const uploadStatus = uploadReceipt && (
    transcriptions.find((item) => item.id === uploadReceipt.id)?.status ?? uploadReceipt.status
  );

  const apiRequest = useCallback(async (endpoint: string, options: RequestInit = {}): Promise<Response> => {
    const token = localStorage.getItem("audionet_access_token");
    if (!token) {
      window.location.href = "/";
      throw new Error("Sesión no válida");
    }
    const headers = new Headers(options.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(`${API_URL}${endpoint}`, { ...options, headers });
    if (response.status === 401) {
      localStorage.removeItem("audionet_access_token");
      localStorage.removeItem("audionet_refresh_token");
      window.location.href = "/";
      throw new Error("Sesión expirada");
    }
    return response;
  }, [API_URL]);

  async function requestJson(endpoint: string, options: RequestInit = {}) {
    const response = await apiRequest(endpoint, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof data.detail === "string" ? data.detail : "No se pudo completar la operación.");
    }
    return data;
  }

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const results = await Promise.allSettled([
        apiRequest("/auth/me"),
        apiRequest("/transcriptions?limit=100&offset=0"),
        apiRequest("/usage/me"),
        apiRequest("/folders"),
        apiRequest("/tags"),
      ]);
      const [u, h, us, f, tg] = results;
      let hasErrors = false;
      if (u.status === "fulfilled" && u.value.ok) setUser(await u.value.json()); else { setUser(null); hasErrors = true; }
      if (h.status === "fulfilled" && h.value.ok) {
        const d = await h.value.json();
        setTranscriptions(Array.isArray(d.transcriptions) ? d.transcriptions : []);
      } else { setTranscriptions([]); hasErrors = true; }
      if (us.status === "fulfilled" && us.value.ok) setUsage(await us.value.json()); else { setUsage(null); hasErrors = true; }
      if (f.status === "fulfilled" && f.value.ok) { const d = await f.value.json(); setFolders(Array.isArray(d.folders) ? d.folders : []); } else hasErrors = true;
      if (tg.status === "fulfilled" && tg.value.ok) { const d = await tg.value.json(); setTags(Array.isArray(d.tags) ? d.tags : []); } else hasErrors = true;
      if (hasErrors) setError("Algunos datos no pudieron cargarse. Puedes intentarlo nuevamente.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de conexión con el servidor.");
    } finally { setLoading(false); }
  }, [apiRequest]);

  const loadTrash = useCallback(async () => {
    try {
      const data = await requestJson("/transcriptions/trash?limit=100&offset=0");
      setTrashItems(Array.isArray(data.transcriptions) ? data.transcriptions : []);
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo cargar la papelera."); }
  }, [API_URL]);

  useEffect(() => {
    if (!localStorage.getItem("audionet_access_token")) { window.location.href = "/"; return; }
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => { if (viewMode === "trash") loadTrash(); }, [viewMode, loadTrash]);

  useEffect(() => {
    if (loading || !user) return;
    const controller = new AbortController();
    const welcomeKey = `audionet_welcome_seen_${user.id}`;

    async function refreshBalance() {
      try {
        const response = await apiRequest("/credits/me", { signal: controller.signal, cache: "no-store" });
        const wallet = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) {
          setShowWelcome(Boolean(wallet?.welcome_credit_granted) && !localStorage.getItem(welcomeKey));
          setAvailableSeconds(Number.isFinite(wallet?.available_seconds) ? wallet.available_seconds : null);
        }
      } catch {
        if (!controller.signal.aborted) setAvailableSeconds(null);
      }
    }

    void refreshBalance();
    return () => controller.abort();
  }, [apiRequest, loading, user, hasProcessing]);

  useEffect(() => {
    if (!hasProcessing) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const controller = new AbortController();

    async function refreshProcessing() {
      try {
        const [history, consumption] = await Promise.all([
          apiRequest("/transcriptions?limit=100&offset=0", { signal: controller.signal }),
          apiRequest("/usage/me", { signal: controller.signal }),
        ]);
        if (history.ok) {
          const { transcriptions: items } = await history.json();
          if (active && Array.isArray(items)) {
            setTranscriptions(items);
            const byId = new Map<string, Transcription>(items.map((item: Transcription) => [item.id, item]));
            setGroupResult((current) => current && {
              ...current,
              items: current.items.map((item) => byId.get(item.id) ?? item),
            });
          }
        }
        if (consumption.ok) {
          const usage = await consumption.json();
          if (active) setUsage(usage);
        }
      } catch {
        // Se vuelve a consultar si se interrumpe la conexión.
      } finally {
        if (active) timer = setTimeout(refreshProcessing, 7000);
      }
    }

    timer = setTimeout(refreshProcessing, 7000);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [apiRequest, hasProcessing]);

  useEffect(() => {
    const dialog = welcomeDialogRef.current;
    if (!showWelcome || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [showWelcome]);

  function dismissWelcome(startTranscribing = false) {
    if (!user) return;
    localStorage.setItem(`audionet_welcome_seen_${user.id}`, "1");
    welcomeDialogRef.current?.close();
    setShowWelcome(false);
    if (startTranscribing) document.getElementById("audio-file")?.focus();
  }

  async function handleUpload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedFile) { setError("Selecciona un archivo de audio."); return; }
    setUploading(true);
    setError("");
    setMessage("");
    setUploadReceipt(null);
    setNeedsCredits(false);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      const options = new URLSearchParams({ language, background: String(backgroundTranscription), allow_partial: "true" });
      const folder = uploadFolder ?? (viewMode === "folder" ? selectedGroupId : "");
      if (folder) options.set("folder_id", folder);
      if (speakersAvailable && identifySpeakers) options.set("identify_speakers", "true");
      const response = await apiRequest(`/upload-and-transcribe?${options}`, { method: "POST", body: formData });
      if (response.status === 402) {
        setNeedsCredits(true);
        return;
      }
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "No se pudo procesar el audio.");
      setUploadReceipt({ id: result.id, status: result.status, preview_limit_seconds: result.preview_limit_seconds });
      setSelectedFile(null);
      const input = document.getElementById("audio-file") as HTMLInputElement | null;
      if (input) input.value = "";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al procesar el audio.");
      return;
    } finally {
      setUploading(false);
    }
    await loadDashboard();
  }

  async function handleCancel(item: Transcription) {
    if (cancellingId || !await dialogs.confirm({
      message: t("Se detendrá la transcripción. Se guardará el texto disponible y solo se cobrarán los segundos de audio guardados."),
      label: t("Cancelar transcripción"),
    })) return;
    setCancellingId(item.id);
    try {
      await requestJson(`/transcriptions/${item.id}/cancel`, { method: "POST" });
      const markCancelling = (row: Transcription) =>
        row.id === item.id && row.status === "processing"
          ? { ...row, cancel_requested_at: new Date().toISOString() } : row;
      setTranscriptions((rows) => rows.map(markCancelling));
      setGroupResult((current) => current && { ...current, items: current.items.map(markCancelling) });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No se pudo cancelar la transcripción."));
    } finally {
      setCancellingId("");
    }
  }

  async function handleDelete(id: string) {
    if (!await dialogs.confirm({ message: t("¿Estás seguro de enviar esta transcripción a la papelera?"), label: t("Papelera"), danger: true })) return;
    try {
      await requestJson(`/transcriptions/${id}`, { method: "DELETE" });
      setTranscriptions((current) => current.filter((item) => item.id !== id));
      setMessage("Transcripción enviada a la papelera.");
    } catch (err) { setError(err instanceof Error ? err.message : "Error al eliminar."); }
  }

  async function handleDownload(id: string) {
    try {
      const data = await requestJson(`/transcriptions/${id}/download`);
      if (!data.download_url) throw new Error("No se recibió el enlace de descarga.");
      window.open(data.download_url, "_blank", "noopener,noreferrer");
    } catch (err) { setError(err instanceof Error ? err.message : "Error de descarga."); }
  }

  async function handleDuplicate(item: Transcription) {
    const title = await dialogs.prompt(t("Nombre de la copia:"), t("Copia de {name}").replace("{name}", () => item.filename));
    if (title === null) return;
    try {
      await requestJson(`/transcriptions/${item.id}/duplicate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim() || null }),
      });
      setMessage("Transcripción duplicada correctamente.");
      await loadDashboard();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo duplicar."); }
  }

  function selectGroup(type: OrganizerType, id: string) {
    setViewMode(type);
    setSelectedGroupId(id);
    setSearch("");
  }

  function openOrganizer(type: OrganizerType, itemId?: string, existing?: Folder) {
    if (creatingOrganizer) return;
    setNewName(existing?.name ?? "");
    setNewDescription(existing?.description ?? "");
    setNewGlossary(existing?.glossary?.join("\n") ?? "");
    setNewColor(existing?.color ?? "#64748b");
    setOrganizerError("");
    setOrganizer({ type, itemId, editId: existing?.id });
  }

  async function createOrganizer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizer || !newName.trim() || creatingOrganizer) return;
    const { type, itemId, editId } = organizer;
    const payload = type === "folder"
      ? { name: newName.trim(), description: newDescription.trim() || null, color: newColor, glossary: newGlossary.split("\n").map((term) => term.trim()).filter(Boolean) }
      : { name: newName.trim(), color: newColor };
    setCreatingOrganizer(true);
    setOrganizerError("");

    try {
      const endpoint = organizerConfig[type].endpoint + (editId ? `/${editId}` : "");
      const data = await requestJson(endpoint, {
        method: editId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const created = data[type] as Folder | undefined;
      const createdId = created?.id;
      if (created?.id) {
        const updateItems = (items: Folder[]) => editId
          ? items.map((item) => item.id === editId ? created : item)
          : [...items, created];
        if (type === "folder") setFolders(updateItems);
        else setTags(updateItems);
      }
      setMessage(editId ? "Cambios guardados." : "Elemento creado correctamente.");
      setOrganizer(null);

      if (itemId && createdId) {
        if (type === "folder") await assignFolder(itemId, createdId);
        else await toggleTag(itemId, createdId, false);
      } else {
        if (createdId && !editId) selectGroup(type, createdId);
        await loadDashboard();
      }
    } catch (err) {
      setOrganizerError(err instanceof Error ? err.message : "No se pudo crear.");
    } finally {
      setCreatingOrganizer(false);
    }
  }

  async function deleteOrganizer(type: OrganizerType, id: string, name: string) {
    if (!await dialogs.confirm({ message: t('¿Eliminar "{name}"?').replace("{name}", () => name), label: t("Eliminar"), danger: true })) return;
    const endpoint = `${organizerConfig[type].endpoint}/${id}`;
    try {
      await requestJson(endpoint, { method: "DELETE" });
      setMessage("Elemento eliminado.");
      if (type === "folder" && uploadFolder === id) setUploadFolder(null);
      if (viewMode === type && selectedGroupId === id) {
        setViewMode("all");
        setSelectedGroupId("");
      }
      await loadDashboard();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo eliminar."); }
  }

  async function assignFolder(transcriptionId: string, folderId: string) {
    try {
      await requestJson(`/transcriptions/${transcriptionId}/folder`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_id: folderId || null }),
      });
      await loadDashboard();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo mover de carpeta."); }
  }

  async function toggleTag(transcriptionId: string, tagId: string, assigned: boolean) {
    try {
      if (assigned) await requestJson(`/transcriptions/${transcriptionId}/tags/${tagId}`, { method: "DELETE" });
      else await requestJson(`/transcriptions/${transcriptionId}/tags`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tag_id: tagId }),
      });
      await loadDashboard();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo actualizar la etiqueta."); }
  }

  async function restoreItem(id: string) {
    try {
      await requestJson(`/transcriptions/${id}/restore`, { method: "POST" });
      setMessage("Transcripción restaurada.");
      await loadTrash(); await loadDashboard();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo restaurar."); }
  }

  async function permanentlyDelete(id: string) {
    if (!await dialogs.confirm({ message: t("Esta acción eliminará definitivamente la transcripción y su audio. ¿Continuar?"), label: t("Eliminar definitivamente"), danger: true })) return;
    try {
      await requestJson(`/transcriptions/${id}/permanent`, { method: "DELETE" });
      setMessage("Transcripción eliminada definitivamente.");
      await loadTrash();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo eliminar definitivamente."); }
  }

  async function emptyTrash() {
    if (!trashItems.length) return;
    if (!await dialogs.confirm({ message: t("Se eliminarán definitivamente {count} elementos y sus audios. ¿Continuar?").replace("{count}", new Intl.NumberFormat(locale).format(trashItems.length)), label: t("Vaciar papelera"), danger: true })) return;
    try {
      await requestJson("/transcriptions/trash/empty", { method: "POST" });
      setTrashItems([]);
      setMessage("Papelera vaciada.");
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo vaciar la papelera."); }
  }

  function formatDuration(seconds?: number) {
    if (seconds === undefined || seconds === null) return "--";
    return `${Math.floor(seconds / 60)}${t("m")} ${Math.floor(seconds % 60)}${t("s")}`;
  }
  function formatDate(date?: string) {
    if (!date) return "--";
    return new Date(date).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", { day: "2-digit", month: "short", year: "numeric" });
  }
  function getStatus(item: Transcription): { label: string; className: string; icon: IconName } {
    if (item.cancelled_at) return { label: t(item.status === "completed" ? "Cancelada con avance" : "Cancelada"), className: "bg-tint-amber-50 text-copy-amber-700 border-edge-amber-100", icon: "clock" };
    if (item.status === "processing" && item.cancel_requested_at) return { label: t("Cancelando..."), className: "bg-tint-amber-50 text-copy-amber-700 border-edge-amber-100", icon: "clock" };
    if (item.status === "completed") return { label: t("Completado"), className: "bg-tint-emerald-50 text-copy-emerald-700 border-edge-emerald-100", icon: "check" };
    if (item.status === "processing") return { label: t("Procesando"), className: "bg-tint-amber-50 text-copy-amber-700 border-edge-amber-100", icon: "clock" };
    return { label: t("Error"), className: "bg-tint-red-50 text-copy-red-700 border-edge-red-100", icon: "alert" };
  }

  const cancelled = transcriptions.filter((x) => x.cancelled_at || x.status === "cancelled").length;
  const completed = transcriptions.filter((x) => x.status === "completed" && !x.cancelled_at).length;
  const processing = transcriptions.filter((x) => x.status === "processing").length;
  const failed = transcriptions.filter((x) => x.status === "failed" && !x.cancelled_at).length;
  const transcriptionStats: { label: string; value: number; color: string; bg: string; icon: IconName }[] = [
    { label: "Total de audios", value: transcriptions.length, color: "text-copy-indigo-600", bg: "bg-tint-indigo-50", icon: "wave" },
    { label: "Completados", value: completed, color: "text-copy-emerald-600", bg: "bg-tint-emerald-50", icon: "check" },
    { label: "En proceso", value: processing, color: "text-copy-amber-600", bg: "bg-tint-amber-50", icon: "clock" },
    { label: "Cancelados", value: cancelled, color: "text-copy-600", bg: "bg-tint-slate-100", icon: "close" },
    { label: "Con errores", value: failed, color: "text-copy-red-600", bg: "bg-tint-red-50", icon: "alert" },
  ];

  const groupType = viewMode !== "all" && viewMode !== "trash" ? viewMode : null;
  const groupKey = groupType && selectedGroupId ? `${groupType}:${selectedGroupId}` : null;

  useEffect(() => {
    if (!groupType || !groupKey || loading) return;
    const controller = new AbortController();

    async function fetchGroup() {
      const files: Transcription[] = [];
      const pageSize = 100;
      for (let offset = 0; ; offset += pageSize) {
        const response = await apiRequest(
          `/transcriptions?limit=${pageSize}&offset=${offset}&${groupType}_id=${encodeURIComponent(selectedGroupId)}`,
          { signal: controller.signal }
        );
        if (!response.ok) throw new Error("History retrieval error");
        const { transcriptions: page } = await response.json();
        if (!Array.isArray(page)) throw new Error("History retrieval error");
        files.push(...page);
        if (page.length < pageSize) break;
      }
      if (!controller.signal.aborted && groupKey) setGroupResult({ key: groupKey, items: files });
    }

    void fetchGroup().catch(() => {
      if (!controller.signal.aborted && groupKey) setGroupResult({ key: groupKey, items: [], failed: true });
    });
    return () => controller.abort();
  }, [apiRequest, groupKey, groupType, loading, selectedGroupId, transcriptions]);

  const selectedGroup = groupResult?.key === groupKey ? groupResult : null;
  const sourceItems = groupKey ? selectedGroup?.items ?? [] : viewMode === "trash" ? trashItems : transcriptions;
  const visibleItems = sourceItems.filter((item) =>
    item.filename.toLowerCase().includes(search.toLowerCase())
  );
  const selectedTitle = viewMode === "trash" ? "Papelera"
    : viewMode === "folder" ? folders.find((x) => x.id === selectedGroupId)?.name || "Carpeta"
    : viewMode === "tag" ? tags.find((x) => x.id === selectedGroupId)?.name || "Etiqueta"
    : "Transcripciones recientes";

  function organizerForm(type: OrganizerType, itemId?: string) {
    if (!organizer || organizer.type !== type || organizer.itemId !== itemId) return null;

    return (
      <form onSubmit={createOrganizer} className="space-y-2 rounded-xl border border-edge-indigo-100 bg-tint-indigo-50/70 p-3">
        <label className="block text-xs font-semibold text-copy-700">
          {t("Nombre")}
          <input autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={80} required
            className="mt-1 min-h-10 w-full rounded-lg border border-edge-slate-200 bg-surface px-2 text-sm" />
        </label>
        {type === "folder" ? (
          <label className="block text-xs text-copy-600">
            {t("Descripción (opcional)")}
            <input value={newDescription} onChange={(event) => setNewDescription(event.target.value)}
              className="mt-1 min-h-10 w-full rounded-lg border border-edge-slate-200 bg-surface px-2 text-sm" />
          </label>
        ) : null}
        {type === "folder" && (
          <label className="block text-xs text-copy-600">
            {t("Glosario de transcripción")}
            <textarea value={newGlossary} onChange={(event) => setNewGlossary(event.target.value)}
              rows={3} maxLength={1829} className="mt-1 w-full rounded-lg border border-edge-slate-200 bg-surface p-2 text-sm" />
            <span>{t("Hasta 30 términos, uno por línea y hasta 60 caracteres cada uno.")}</span>
          </label>
        )}
        <label className="flex items-center gap-2 text-xs text-copy-600">
          {t("Color")}
          <input type="color" value={newColor} onChange={(event) => setNewColor(event.target.value)} className="h-8 w-10 cursor-pointer" />
        </label>
        {organizerError && <p role="alert" className="text-xs text-copy-red-700">{t(organizerError)}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={creatingOrganizer} className="min-h-9 rounded-lg bg-indigo-600 px-2.5 text-xs font-semibold text-white disabled:opacity-50">{t(organizer.editId ? "Guardar cambios" : "Crear")}</button>
          <button type="button" disabled={creatingOrganizer} onClick={() => setOrganizer(null)} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-copy-600 hover:bg-surface">{t("Cancelar")}</button>
        </div>
      </form>
    );
  }

  return (
    <>
      <AppHeader accountLabel={user?.email || t(loading ? "Cargando..." : "Usuario")} />
      <main className="min-h-[calc(100vh-4.25rem)] w-full bg-library font-sans text-ink">
        <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
          <div id="dashboard" className="mb-6">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("Transcripciones")}</h1>
            <p className="mt-1 text-sm text-copy-500">{t("Administra tus audios y transcripciones desde un solo lugar.")}</p>
          </div>

          {showWelcome && (
            <dialog ref={welcomeDialogRef} className="audionet-dialog audionet-welcome-dialog"
              aria-labelledby="welcome-title" aria-describedby="welcome-summary"
              onCancel={(event) => {
                event.preventDefault();
                dismissWelcome();
              }}>
              <div className="relative rounded-2xl bg-linear-to-br from-indigo-700 via-indigo-600 to-violet-700 px-5 pb-7 pt-8 text-center text-white sm:px-7">
                <button type="button" onClick={() => dismissWelcome()} aria-label={t("Cerrar")}
                  className="absolute right-3 top-3 grid size-10 place-items-center rounded-full bg-white/15 hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2">
                  <Icon name="close" size={18} />
                </button>
                <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-white/25 bg-white/15">
                  <Icon name="wave" size={28} />
                </span>
                <h2 id="welcome-title" className="text-2xl font-bold tracking-tight">{t("¡Bienvenido a AudioNet!")}</h2>
                <p className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{t("10 minutos gratis")}</p>
              </div>
              <div className="space-y-5 px-2 pb-2 pt-5 text-center sm:px-4">
                <p id="welcome-summary" className="text-sm leading-relaxed text-copy-700">
                  {t("Sube tu primer audio, revisa la transcripción y descárgala en Word, PDF o TXT. No necesitas registrar una tarjeta.")}
                </p>
                <button type="button" autoFocus onClick={() => dismissWelcome(true)}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 text-sm font-semibold text-white hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">
                  <Icon name="upload" size={18} />{t("Comenzar a transcribir")}
                </button>
              </div>
            </dialog>
          )}

          {error && <div role="alert" className="audionet-feedback mb-4 flex flex-col gap-3 rounded-xl border border-edge-red-200 bg-tint-red-50 px-4 py-3 text-sm text-copy-red-700 sm:flex-row sm:items-center sm:justify-between"><span className="break-words">{t(error)}</span><button type="button" onClick={loadDashboard} disabled={loading} className="inline-flex min-h-9 items-center gap-2 self-start rounded-lg px-3 font-semibold hover:bg-tint-red-100 disabled:opacity-50 sm:self-auto"><Icon name="refresh" size={15} />{t("Reintentar")}</button></div>}
          {message && <div role="status" className="audionet-feedback mb-4 rounded-xl border border-edge-emerald-200 bg-tint-emerald-50 px-4 py-3 text-sm text-copy-emerald-700">{t(message)}</div>}

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_224px] xl:grid-cols-[minmax(0,1fr)_248px]">
            <div className="min-w-0 space-y-5">
              <section className="min-w-0 rounded-2xl border border-edge-indigo-200 bg-gradient-to-br from-tint-indigo-50 to-surface p-4 shadow-sm sm:p-6">
                {availableSeconds !== null && (
                  <p className="mb-3 text-sm text-copy-600">{t("Si el audio supera tu saldo, se transcribirá desde el inicio hasta los minutos disponibles.")}</p>
                )}
                <form onSubmit={handleUpload} className="space-y-4" aria-busy={uploading}>
                  <div
                    className={selectedFile
                      ? "flex min-w-0 flex-col gap-3 rounded-xl border border-edge-emerald-200 bg-tint-emerald-50 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
                      : "flex min-w-0 flex-col items-center gap-2 rounded-xl border border-dashed border-edge-indigo-300 bg-surface/70 px-4 py-5 text-center"}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = uploading ? "none" : "copy";
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (uploading) return;
                      const file = event.dataTransfer.files[0];
                      if (!file) return;
                      if (event.dataTransfer.files.length !== 1 || !audioExtensions.some((extension) => file.name.toLowerCase().endsWith(extension))) {
                        setError("Arrastra un solo archivo en un formato compatible.");
                        return;
                      }
                      const input = event.currentTarget.querySelector("input");
                      if (input) input.value = "";
                      setError("");
                      setSelectedFile(file);
                    }}
                  >
                    {selectedFile ? (
                      <div className="flex min-w-0 items-center gap-3" role="status">
                        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface text-copy-emerald-800"><Icon name="wave" size={20} /></span>
                        <div className="min-w-0">
                          <p className="flex items-center gap-1 text-xs font-semibold text-copy-emerald-800">
                            <Icon name="check" size={14} />{t(uploading ? (backgroundTranscription ? "Subiendo audio..." : "Procesando audio...") : "Audio seleccionado")}
                          </p>
                          <p className="break-words text-sm font-semibold text-ink">{selectedFile.name}</p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="text-copy-indigo-600"><Icon name="upload" size={26} /></span>
                        <p className="hidden text-sm font-semibold sm:block">{t("Arrastra tu archivo aquí")}</p>
                      </>
                    )}
                    <input id="audio-file" type="file" accept={audioExtensions.join(",")} disabled={uploading}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (!file) return;
                        setError("");
                        setSelectedFile(file);
                      }} className="peer sr-only" />
                    <label htmlFor="audio-file" className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-600 peer-disabled:pointer-events-none peer-disabled:opacity-50 ${selectedFile
                      ? "border border-edge-emerald-200 bg-surface text-copy-emerald-800 sm:self-center"
                      : "bg-indigo-600 text-white hover:bg-indigo-700"}`}>
                      <Icon name={selectedFile ? "refresh" : "file"} size={16} />
                      {t(selectedFile ? "Reemplazar audio" : "Seleccionar archivo")}
                    </label>
                    {!selectedFile && <p className="text-xs text-copy-600">MP3, WAV, M4A, FLAC, OGG, MP4</p>}
                  </div>
                  <fieldset disabled={uploading} className="min-w-0 rounded-xl border border-edge-slate-200 bg-surface p-3 sm:p-4">
                    <legend className="px-1 text-sm font-semibold">{t("Opciones de transcripción")}</legend>
                    <div className={`grid min-w-0 gap-3 ${folders.length > 0 || speakersAvailable ? "sm:grid-cols-2" : ""}`}>
                      <label className="grid min-w-0 gap-1 text-xs font-semibold text-copy-700">
                        {t("Idioma")}
                        <select value={language} onChange={(event) => setLanguage(event.target.value)}
                          className="min-h-11 w-full rounded-lg border border-edge-slate-200 bg-surface px-3 text-sm">
                          <option value="es">{t("Español")}</option><option value="en">{t("Inglés")}</option><option value="pt">{t("Portugués")}</option><option value="fr">{t("Francés")}</option><option value="de">{t("Alemán")}</option><option value="it">{t("Italiano")}</option><option value="auto">{t("Automático")}</option>
                        </select>
                      </label>
                      {folders.length > 0 && (
                        <label className="grid min-w-0 gap-1 text-xs font-semibold text-copy-700">
                          {t("Carpeta para esta transcripción")}
                          <select value={uploadFolder ?? (viewMode === "folder" ? selectedGroupId : "")}
                            onChange={(event) => setUploadFolder(event.target.value)}
                            className="min-h-11 w-full rounded-lg border border-edge-slate-200 bg-surface px-3 text-sm">
                            <option value="">{t("Sin carpeta")}</option>
                            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
                          </select>
                        </label>
                      )}
                      {speakersAvailable && (
                        <label className={`flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-edge-indigo-200 bg-tint-indigo-50 px-3 py-2 has-disabled:cursor-not-allowed has-disabled:opacity-60 ${folders.length > 0 ? "sm:col-span-2" : ""}`}>
                          <span className="shrink-0 text-copy-indigo-600"><Icon name="user" size={18} /></span>
                          <span className="min-w-0 flex-1">
                            <span id="identify-speakers-label" className="block text-sm font-semibold">{t("Identificar hablantes")}</span>
                            <span id="identify-speakers-hint" className="block text-xs text-copy-600">{t("Distingue las voces en la transcripción.")}</span>
                          </span>
                          <span className="relative shrink-0">
                            <input type="checkbox" role="switch" checked={identifySpeakers} onChange={(event) => setIdentifySpeakers(event.target.checked)}
                              aria-labelledby="identify-speakers-label" aria-describedby="identify-speakers-hint" className="peer sr-only" />
                            <span aria-hidden="true" className="block h-6 w-10 rounded-full bg-slate-500 transition-colors peer-checked:bg-indigo-600 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-600 peer-focus-visible:ring-offset-2 motion-reduce:transition-none" />
                            <span aria-hidden="true" className="absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4 motion-reduce:transition-none" />
                          </span>
                        </label>
                      )}
                    </div>
                  </fieldset>
                  <div className="flex justify-end">
                    <button type="submit" disabled={uploading || !selectedFile} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
                      {uploading ? <><span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" />{t(backgroundTranscription ? "Subiendo audio..." : "Procesando audio...")}</> : <><Icon name="wave" size={17} />{t("Transcribir audio")}</>}
                    </button>
                  </div>
                </form>
                {uploading && <div className="mt-4"><div className="mb-2 flex flex-col gap-1 text-xs text-copy-500 sm:flex-row sm:justify-between"><span>{t(backgroundTranscription ? "Subiendo audio..." : "Procesando tu archivo...")}</span><span>{t(backgroundTranscription ? "Mantén esta página abierta hasta que termine la subida." : "Esto puede tardar varios minutos.")}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-tint-slate-100"><div className="h-full w-1/2 animate-pulse rounded-full bg-indigo-600" /></div></div>}
                {needsCredits && (
                  <p role="alert" className="audionet-feedback mt-4 rounded-lg bg-tint-amber-50 px-3 py-2 text-sm text-copy-amber-900">
                    {t("No tienes saldo suficiente para este audio.")} {" "}
                    <Link href="/dashboard/account" className="font-semibold underline">{t("Ir a recargar")}</Link>
                  </p>
                )}
                {!!uploadReceipt?.preview_limit_seconds && uploadStatus !== "failed" && (
                  <p role="status" className="mt-4 rounded-lg bg-tint-amber-50 px-3 py-2 text-sm text-copy-amber-900">
                    {t("Límite por saldo: primeros {duration} del audio.").replace("{duration}", formatDuration(uploadReceipt.preview_limit_seconds))}{" "}
                    <Link href="/dashboard/account" className="font-semibold underline">{t("Comprar minutos para transcribir el audio completo")}</Link>
                  </p>
                )}
                <div role="status">
                  {uploadStatus === "processing" && (
                    <p className="audionet-feedback mt-4 rounded-lg bg-tint-emerald-50 px-3 py-2 text-sm font-medium text-copy-emerald-800">
                      {t("Audio recibido. Puedes cerrar esta página mientras se transcribe.")}
                    </p>
                  )}
                  {uploadStatus === "completed" && uploadReceipt && (
                    <div className="audionet-feedback mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-tint-emerald-50 px-3 py-2 text-sm text-copy-emerald-800">
                      <span>{t("Audio transcrito correctamente. El reporte está disponible.")}</span>
                      <Link href={`/dashboard/${uploadReceipt.id}`} className="font-semibold underline">
                        {t("Ver reporte")}
                      </Link>
                    </div>
                  )}
                  {uploadStatus === "failed" && !transcriptions.find((item) => item.id === uploadReceipt?.id)?.cancelled_at && (
                    <p className="audionet-feedback mt-4 rounded-lg bg-tint-red-50 px-3 py-2 text-sm text-copy-red-800">
                      {t("No se pudo transcribir el audio. Revisa su estado en el historial.")}
                    </p>
                  )}
                  {!uploadReceipt && hasProcessing && (
                    <p className="mt-4 rounded-lg bg-tint-indigo-50 px-3 py-2 text-sm text-copy-indigo-800">
                      {t("Hay audios en proceso. Puedes volver más tarde.")}
                    </p>
                  )}
                </div>
              </section>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[190px_minmax(0,1fr)]">
                <aside className="self-start overflow-hidden rounded-2xl border border-edge-slate-200 bg-surface shadow-sm">
                  <h2 className="flex items-center gap-2.5 border-b border-edge-indigo-100 bg-tint-indigo-50 px-3 py-2.5 text-sm font-bold text-copy-indigo-950">
                    <span className="grid size-8 place-items-center rounded-lg bg-tint-indigo-100 text-copy-indigo-700"><Icon name="layers" size={17} /></span>{t("Biblioteca")}
                  </h2>
                  <div className="space-y-2 p-2.5">
                    <button onClick={() => setViewMode("all")} className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${viewMode === "all" ? "bg-indigo-600 font-semibold text-white" : "bg-quiet font-semibold text-copy-800 hover:bg-tint-slate-100"}`}><Icon name="wave" size={16} />{t("Todos los audios")}<span className="ml-auto rounded-md bg-black/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums">{transcriptions.length}</span></button>
                    {([
                      { type: "folder", items: folders },
                      { type: "tag", items: tags },
                    ] as const).map(({ type, items }) => (
                      <details key={type} className="group rounded-xl border border-edge-slate-200 bg-subtle">
                        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl px-2.5 text-sm font-semibold text-copy-900 hover:bg-tint-slate-50 group-open:rounded-b-none group-open:bg-quiet [&::-webkit-details-marker]:hidden">
                          <span className={type === "folder" ? "text-copy-indigo-700" : "text-copy-teal-700"}><Icon name={organizerConfig[type].icon} size={16} /></span>
                          {t(organizerConfig[type].label)}
                          <span className="ml-auto text-copy-500 group-open:rotate-180"><Icon name="chevron" size={14} /></span>
                        </summary>
                        <div className="space-y-1 border-t border-edge-slate-200 bg-surface p-1.5">
                          <button type="button" disabled={creatingOrganizer} onClick={() => openOrganizer(type)}
                            className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-tint-indigo-50 px-2 text-left text-xs font-semibold text-copy-indigo-800 hover:bg-tint-indigo-100">
                            <Icon name="plus" size={15} />{t(organizerConfig[type].create)}
                          </button>
                          {organizerForm(type)}
                          {items.map((item) => (
                            <div key={item.id} className="flex min-w-0 items-center gap-1">
                              <button type="button" aria-pressed={viewMode === type && selectedGroupId === item.id}
                                onClick={() => selectGroup(type, item.id)}
                                className="min-h-9 min-w-0 flex-1 truncate rounded-lg px-2 text-left text-sm text-copy-700 hover:bg-tint-slate-50 aria-pressed:bg-tint-indigo-50 aria-pressed:font-semibold aria-pressed:text-copy-indigo-800">
                                <span className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: item.color ?? "#64748b" }} />
                                {item.name}
                              </button>
                              <button type="button" data-tooltip={t("Editar grupo")} aria-label={t("Editar grupo")} disabled={creatingOrganizer}
                                onClick={() => openOrganizer(type, undefined, item)}
                                className="grid size-8 shrink-0 place-items-center rounded-lg text-copy-500 hover:bg-tint-indigo-50 hover:text-copy-indigo-700">
                                <Icon name="edit" size={14} />
                              </button>
                              <button type="button" aria-label={t(organizerConfig[type].remove)} data-tooltip={t(organizerConfig[type].remove)}
                                onClick={() => deleteOrganizer(type, item.id, item.name)}
                                className="grid size-9 shrink-0 place-items-center rounded-lg text-copy-500 hover:bg-tint-red-50 hover:text-copy-red-700">
                                <Icon name="trash" size={15} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </details>
                    ))}
                    <button onClick={() => setViewMode("trash")} className={`flex w-full border border-edge-red-100 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${viewMode === "trash" ? "bg-tint-red-100 font-semibold text-copy-red-900" : "bg-tint-red-50/60 font-medium text-copy-red-800 hover:bg-tint-red-100"}`}><Icon name="trash" size={16} />{t("Papelera")}</button>
                  </div>
                </aside>

                <section id="history" className="min-w-0 scroll-mt-24 overflow-hidden rounded-2xl border border-edge-slate-200 bg-library shadow-sm">
                  <div className="flex flex-col gap-3 border-b border-edge-indigo-100 bg-tint-indigo-50 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tint-indigo-100 text-copy-indigo-800"><Icon name={viewMode === "trash" ? "trash" : "history"} size={18} /></span>
                      <div className="min-w-0"><h2 className="break-words text-lg font-bold tracking-tight text-copy-indigo-950">{t(selectedTitle)}</h2><p className="mt-0.5 text-xs text-copy-600">{viewMode === "trash" ? t("Los elementos aquí pueden restaurarse o eliminarse definitivamente.") : t("Consulta y administra tus archivos.")}</p></div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Buscar archivo...")} className="min-h-10 min-w-0 flex-1 rounded-lg border border-edge-indigo-200 bg-surface px-3 text-sm text-copy-900 placeholder:text-copy-500 focus-visible:outline-2 focus-visible:outline-indigo-600 sm:w-44" />
                      {viewMode === "trash" && <button onClick={emptyTrash} disabled={!trashItems.length} className="min-h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40">{t("Vaciar papelera")}</button>}
                      <button type="button" onClick={() => viewMode === "trash" ? loadTrash() : loadDashboard()} disabled={loading} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-edge-slate-200 bg-surface px-3 py-2 text-xs sm:min-h-9 font-semibold text-copy-600 hover:bg-tint-slate-50 disabled:opacity-50"><Icon name="refresh" size={17} /><span className="sr-only sm:not-sr-only">{t("Actualizar")}</span></button>
                    </div>
                  </div>

                  {selectedGroup?.failed && <p className="p-4 text-sm text-copy-red-700" role="alert">{t("No se pudo cargar esta colección.")}</p>}
                  {(loading || (groupKey && !selectedGroup)) && viewMode !== "trash" ? <div className="px-4 py-10 text-center text-sm text-copy-400">{t("Cargando transcripciones...")}</div>
                    : selectedGroup?.failed ? null
                    : visibleItems.length === 0 ? <div className="px-4 py-10 text-center"><div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-tint-slate-50 text-copy-400"><Icon name={viewMode === "trash" ? "trash" : "wave"} size={22} /></div><p className="text-sm font-medium text-copy-600">{t(viewMode === "trash" ? "La papelera está vacía." : "No hay transcripciones en esta vista.")}</p></div>
                    : <div className="space-y-3 p-3 sm:p-4">
                      {visibleItems.map((item) => {
                        const status = getStatus(item);
                        const itemTags = Array.isArray(item.tags) ? item.tags : [];
                        const itemControl = activeItemControl?.itemId === item.id ? activeItemControl.type : null;
                        const firstTag = itemTags[0];
                        const currentTag = tags.find((tag) => tag.id === firstTag?.id) ?? firstTag;
                        const currentFolder = folders.find(({ id }) => id === item.folder_id);
                        const chips = [
                          { type: "folder", label: "Carpeta", value: currentFolder?.name, color: currentFolder?.color },
                          { type: "tag", label: "Etiquetas", value: currentTag?.name, color: currentTag?.color, extra: itemTags.length - 1 },
                        ] as const;
                        const controlsId = `organize-${item.id}`;
                        return <article key={item.id} className="space-y-3 overflow-hidden rounded-2xl border border-edge-slate-200 bg-surface shadow-sm transition-colors hover:border-edge-indigo-200">
                          <div className="space-y-3 px-3 pt-3 sm:px-4 sm:pt-4">
                            <div className="flex min-w-0 items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint-indigo-100 text-copy-indigo-800"><Icon name="wave" size={18} /></span>
                                <div className="min-w-0">
                                  <p className="break-words text-base font-bold leading-snug text-copy-950">{item.filename}</p>
                                  <p className="mt-1 flex items-center gap-1 text-xs text-copy-600"><Icon name="calendar" size={12} />{formatDate(item.created_at)}</p>
                                </div>
                              </div>
                              <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-xs font-semibold ${status.className}`}><Icon name={status.icon} size={11} />{status.label}</span>
                            </div>

                            {viewMode !== "trash" && item.status !== "failed" && (
                              <div className="flex flex-wrap items-center gap-2">
                                {chips.map(({ type, label, value, color: storedColor, ...metadata }) => {
                                  const extra = "extra" in metadata ? metadata.extra : 0;
                                  const candidate = storedColor?.trim();
                                  const color = candidate && /^#[\da-f]{6}$/i.test(candidate) ? candidate : undefined;
                                  const selected = itemControl === type;
                                  const colorStyle = color ? {
                                    backgroundColor: `color-mix(in srgb, ${color} ${selected ? 20 : 12}%, var(--audionet-surface, white))`,
                                    borderColor: `color-mix(in srgb, ${color} ${selected ? 65 : 34}%, var(--audionet-surface, white))`,
                                    color: `color-mix(in srgb, ${color} 45%, var(--collection-ink))`,
                                  } : undefined;
                                  const description = value ? `${t(label)}: ${type === "tag" ? itemTags.map((tag) => tag.name).join(", ") : value}` : t(label);
                                  return (
                                    <button key={type} type="button" data-tooltip={description} aria-label={description}
                                      aria-expanded={itemControl === type} aria-controls={itemControl === type ? controlsId : undefined}
                                      disabled={creatingOrganizer}
                                      onClick={() => {
                                        if (organizer?.itemId) setOrganizer(null);
                                        setActiveItemControl(itemControl === type ? null : { itemId: item.id, type });
                                      }}
                                      style={colorStyle}
                                      className={`inline-flex min-h-10 min-w-10 max-w-full items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 sm:min-h-8 sm:min-w-8 ${color ? "hover:brightness-95" : selected ? "border-edge-indigo-300 bg-tint-indigo-100 text-copy-indigo-900" : value ? "border-edge-indigo-100 bg-tint-indigo-50 text-copy-indigo-800 hover:bg-tint-indigo-100" : "border-edge-slate-200 bg-surface text-copy-600 hover:bg-tint-slate-50"}`}>
                                      <Icon name={organizerConfig[type].icon} size={16} />
                                      {value && <span className="max-w-28 truncate">{value}</span>}
                                      {extra > 0 && <span className="shrink-0 text-[10px] tabular-nums">+{extra}</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {viewMode !== "trash" && item.status !== "failed" && itemControl && (
                            <div id={controlsId} className="mx-3 space-y-2 rounded-xl border border-edge-indigo-200 bg-tint-indigo-50/70 p-3 sm:mx-4">
                              {itemControl === "folder" && (
                                <>
                                  <h3 className="flex items-center gap-2 px-1 text-sm font-semibold text-copy-indigo-950">
                                    <Icon name="folder" size={16} />{t("Carpeta")}
                                  </h3>
                                  <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-xl border border-edge-slate-200 bg-surface p-1.5">
                                    {[{ id: "", name: t("Sin carpeta"), color: "#64748b" }, ...folders].map((folder) => {
                                      const selected = (item.folder_id || "") === folder.id;
                                      return (
                                        <li key={folder.id}>
                                          <button type="button" aria-pressed={selected} disabled={creatingOrganizer}
                                            onClick={() => { if (!selected) void assignFolder(item.id, folder.id); }}
                                            className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50 ${selected ? "bg-tint-indigo-50 font-semibold text-copy-indigo-950" : "text-copy-700 hover:bg-tint-slate-50"}`}>
                                            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-tint-slate-100" style={{ color: folder.color ?? "#64748b" }}>
                                              <Icon name={folder.id ? "folder" : "close"} size={16} />
                                            </span>
                                            <span className="min-w-0 flex-1 break-words">{folder.name}</span>
                                            {selected && <span className="text-copy-indigo-700"><Icon name="check" size={16} /></span>}
                                          </button>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                  <button type="button" disabled={creatingOrganizer} onClick={() => openOrganizer("folder", item.id)}
                                    className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-edge-indigo-200 bg-surface px-3 text-sm font-semibold text-copy-indigo-800 hover:bg-tint-indigo-100 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50 sm:w-auto">
                                    <Icon name="plus" size={17} />{t(organizerConfig.folder.create)}
                                  </button>
                                  {organizerForm("folder", item.id)}
                                </>
                              )}
                              {itemControl === "tag" && (
                                <>
                                  <p className="text-xs font-semibold text-copy-700">{t("Etiquetas")}</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {tags.map((tag) => {
                                      const assigned = itemTags.some((entry) => entry.id === tag.id);
                                      return (
                                        <button key={tag.id} type="button" aria-pressed={assigned} onClick={() => toggleTag(item.id, tag.id, assigned)}
                                          className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${assigned ? "border-edge-indigo-200 bg-tint-indigo-100 text-copy-indigo-900" : "border-edge-slate-200 bg-surface text-copy-700 hover:bg-tint-slate-50"}`}>
                                          <span className="size-2 rounded-full" style={{ backgroundColor: tag.color ?? "#64748b" }} />
                                          <Icon name={assigned ? "check" : "plus"} size={13} />{tag.name}
                                        </button>
                                      );
                                    })}
                                    <button type="button" disabled={creatingOrganizer} onClick={() => openOrganizer("tag", item.id)}
                                      className="inline-flex min-h-9 items-center gap-1 rounded-full border border-edge-indigo-200 bg-surface px-2.5 text-xs font-semibold text-copy-indigo-800 hover:bg-tint-indigo-50">
                                      <Icon name="plus" size={13} />{t("Nueva etiqueta")}
                                    </button>
                                  </div>
                                  {organizerForm("tag", item.id)}
                                </>
                              )}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 text-xs font-medium text-copy-800 sm:px-4"><span><span className="text-copy-600">{t("Idioma")}: </span>{item.language || "--"}</span><span><span className="text-copy-600">{t("Duración")}: </span>{formatDuration(item.duration)}</span></div>
                          <div className="flex flex-wrap items-center gap-2 border-t border-edge-slate-200 bg-subtle px-3 py-2 sm:px-4">
                            {viewMode === "trash" ? <>
                              <button onClick={() => restoreItem(item.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 sm:min-h-9 rounded-lg bg-tint-emerald-50 px-3 text-xs font-semibold text-copy-emerald-700 hover:bg-tint-emerald-100"><Icon name="restore" size={18} /><span className="sr-only sm:not-sr-only">{t("Restaurar")}</span></button>
                              <button onClick={() => permanentlyDelete(item.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 sm:min-h-9 rounded-lg px-3 text-xs font-semibold text-copy-red-600 hover:bg-tint-red-50"><Icon name="binClear" size={18} /><span className="sr-only sm:not-sr-only">{t("Eliminar definitivamente")}</span></button>
                            </> : <>
                              {item.status === "completed" && <Link href={`/dashboard/${item.id}`} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 sm:min-h-9 rounded-lg bg-indigo-700 px-3 text-xs font-semibold text-white hover:bg-indigo-800"><Icon name="eye" size={18} /><span className="sr-only sm:not-sr-only">{t("Ver reporte")}</span></Link>}
                              {item.status === "completed" && <button onClick={() => handleDownload(item.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 sm:min-h-9 rounded-lg border border-edge-slate-200 bg-surface px-2 text-xs font-semibold text-copy-700 hover:bg-tint-slate-100"><Icon name="download" size={18} /><span className="sr-only sm:not-sr-only">{t("Descargar")}</span></button>}
                              {item.status === "completed" && <button onClick={() => handleDuplicate(item)} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 sm:min-h-9 rounded-lg border border-edge-slate-200 bg-surface px-2 text-xs font-semibold text-copy-700 hover:bg-tint-slate-100"><Icon name="copy" size={18} /><span className="sr-only sm:not-sr-only">{t("Duplicar")}</span></button>}
                              {item.status === "processing" && item.cancellation_available && (
                                <button type="button" onClick={() => void handleCancel(item)}
                                  disabled={!!item.cancel_requested_at || !!cancellingId}
                                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-edge-amber-100 bg-tint-amber-50 px-3 text-xs font-semibold text-copy-amber-900 disabled:opacity-60 sm:min-h-9">
                                  <Icon name="close" size={16} />{t(item.cancel_requested_at || cancellingId === item.id ? "Cancelando..." : "Cancelar transcripción")}
                                </button>
                              )}
                              {(item.status === "completed" || item.status === "failed" || item.status === "cancelled") && <button onClick={() => handleDelete(item.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 sm:min-h-9 rounded-lg border border-edge-red-200 bg-surface px-2 text-xs font-semibold text-copy-red-700 hover:bg-tint-red-50"><Icon name="trash" size={18} /><span className="sr-only sm:not-sr-only">{t("Papelera")}</span></button>}
                            </>}
                          </div>
                        </article>;
                      })}
                    </div>}
                </section>
              </div>
            </div>

            <aside className="min-w-0 space-y-4">
              <section aria-labelledby="dashboard-balance" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm lg:flex-col lg:items-start">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-tint-indigo-100 text-copy-indigo-700"><Icon name="clock" size={20} /></span>
                  <div>
                    <h2 id="dashboard-balance" className="text-sm font-semibold text-copy-600">{t("Saldo disponible")}</h2>
                    <p className="mt-1 text-xl font-bold tabular-nums lg:text-3xl">{loading ? "…" : formatDuration(availableSeconds ?? undefined)}</p>
                  </div>
                </div>
                <Link href="/dashboard/account" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-edge-indigo-200 px-4 text-sm font-semibold text-copy-indigo-700 hover:bg-tint-indigo-50 lg:w-full">
                  <Icon name="plus" size={16} />{t("Recargar créditos")}
                </Link>
              </section>
              <section id="statistics" aria-labelledby="dashboard-statistics" className="scroll-mt-24 rounded-2xl border border-edge-slate-200 bg-surface p-4 shadow-sm">
                <h2 id="dashboard-statistics" className="mb-4 text-base font-bold">{t("Estadísticas")}</h2>
                <div className="grid grid-cols-1 gap-2">
                  {transcriptionStats.map((stat) => <div key={stat.label} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-edge-slate-100 bg-subtle p-2.5"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${stat.bg} ${stat.color}`}><Icon name={stat.icon} size={18} /></div><div className="min-w-0"><p className="text-[11px] font-medium text-copy-500 sm:text-xs">{t(stat.label)}</p><p className={`mt-0.5 text-xl font-bold leading-tight ${stat.color}`}>{loading ? "..." : stat.value}</p></div></div>)}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 border-t border-edge-slate-100 pt-3">
                  <div className="rounded-xl border border-edge-slate-100 bg-subtle px-3 py-2.5"><p className="text-xs font-medium text-copy-500">{t("Consumo total")}</p><p className="mt-1 text-xl font-bold text-copy-indigo-600">{loading ? "..." : `${Number(usage?.total_minutes || 0).toFixed(2)} ${t("min")}`}</p><p className="mt-1 text-[11px] text-copy-400">{t("Desde la creación de tu cuenta")}</p></div>
                  <div className="rounded-xl border border-edge-slate-100 bg-subtle px-3 py-2.5"><p className="text-xs font-medium text-copy-500">{t("Consumo este mes")}</p><p className="mt-1 text-xl font-bold text-copy-indigo-600">{loading ? "..." : `${(Number(usage?.current_month_seconds || 0) / 60).toFixed(2)} ${t("min")}`}</p><p className="mt-1 text-[11px] text-copy-400">{t("Minutos procesados durante este mes")}</p></div>
                  <div className="rounded-xl border border-edge-slate-100 bg-subtle px-3 py-2.5"><p className="text-xs font-medium text-copy-500">{t("Audios contabilizados")}</p><p className="mt-1 text-xl font-bold text-copy-emerald-600">{loading ? "..." : usage?.transcription_count ?? 0}</p><p className="mt-1 text-[11px] text-copy-400">{t("Transcripciones procesadas correctamente")}</p></div>
                </div>
              </section>
            </aside>
          </div>

          <footer className="pb-3 pt-6 text-center text-[11px] text-copy-400">© 2026 AudioNet. {t("Todos los derechos reservados.")}</footer>
        </div>
      </main>
    </>
  );
}