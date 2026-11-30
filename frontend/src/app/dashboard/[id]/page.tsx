"use client";

import { useEffect, useState, useRef, Suspense } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import AppHeader from "@/components/AppHeader";
import { useSiteDialogs } from "@/components/SiteInteractions";
import AppIcon from "@/components/Icon";
import ExportDialog, { type ExportOptions } from "@/components/ExportDialog";

interface Segment {
  id: string;
  segment_order: number;
  speaker?: string | null;
  speaker_name?: string | null;
  start_time: number;
  end_time: number;
  text: string;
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
  character_count?: number;
  character_count_no_whitespace?: number;
  word_count?: number;
  paragraph_count?: number;
  segment_count?: number;
  preview_limit_seconds?: number | null;
  cancelled_at?: string | null;
  processing_speed?: number;
  segments: Segment[];
}

type TranscriptRow = { text: string; segment?: Segment };

function getTranscriptRows(data: Transcription): TranscriptRow[] {
  const segments = data.segments ?? [];
  const text = data.transcript_text;
  if (!segments.length) return [{ text: text ?? "" }];

  // Timed edits are stored with one line per segment, including empty rows.
  const lines = text?.split(/\r?\n/);
  if (lines?.length === segments.length) {
    return segments.map((segment, index) => ({ text: lines[index], segment }));
  }

  const normalize = (value: string) => value.trim().replace(/\s+/g, " ");
  if (text == null || normalize(text) === normalize(segments.map((segment) => segment.text).join(" "))) {
    return segments.map((segment) => ({ text: segment.text, segment }));
  }

  // Keep legacy free-text edits intact if the timing alignment is unknown.
  return [{ text }];
}

function capitalizeFirstRow(rows: TranscriptRow[]): TranscriptRow[] {
  const firstRow = rows.findIndex(({ text }) => /\p{L}/u.test(text));
  if (firstRow < 0) return rows;

  return rows.map((row, index) => index === firstRow
    ? { ...row, text: row.text.replace(/\p{L}/u, (letter) => letter.toUpperCase()) }
    : row);
}

function subtitleTime(milliseconds: number, separator: string) {
  const seconds = Math.floor(milliseconds / 1000);
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
  return clock + separator + String(milliseconds % 1000).padStart(3, "0");
}

function subtitleCues(rows: TranscriptRow[]) {
  return rows.flatMap(({ segment, text }) => {
    if (!segment || !text.trim()) return [];
    const start = Math.round(segment.start_time * 1000);
    const end = Math.round(segment.end_time * 1000);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return [];
    return [{ start, end, text: text.split(/\r?\n/).filter((line) => line.trim()).join("\n") }];
  }).sort((left, right) => left.start - right.start);
}

function highlightSpokenWord(text: string, segment: Segment, currentTime: number) {
  // Existing segments only contain start and end times. Estimate word positions within that interval.
  const parts = text.split(/(\s+)/);
  const wordPositions = parts.flatMap((part, index) => /[\p{L}\p{N}]/u.test(part) ? [index] : []);
  if (!wordPositions.length || segment.end_time <= segment.start_time) return text;

  const progress = (currentTime - segment.start_time) / (segment.end_time - segment.start_time);
  const word = wordPositions[Math.min(wordPositions.length - 1, Math.max(0, Math.floor(progress * wordPositions.length)))];
  return parts.map((part, index) => index === word
    ? <mark key={index} className="rounded-sm bg-tint-amber-200 text-copy-950">{part}</mark>
    : part);
}

interface TranscriptionVersion {
  id: string;
  transcription_id: string;
  user_id: string;
  version_number: number;
  transcript_text: string;
  change_type: string;
  created_at: string;
}

const inputClass =
  "w-full min-w-0 rounded-lg border border-edge-slate-200 bg-surface px-3 py-2.5 text-sm text-copy-800 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-edge-indigo-100";

const buttonClass =
  "inline-flex min-h-10 items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50";

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--";

  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const remainder = total % 60;
  const parts = hours > 0 ? [hours, minutes, remainder] : [minutes, remainder];

  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

const compactActionClass = "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg px-2.5 text-sm font-semibold disabled:opacity-50 sm:px-3";

function TranscriptionContent({ id }: { id: string }) {
  const API_URL =
    process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

  const { t, locale } = useLanguage();
  const dialogs = useSiteDialogs();

  const [data, setData] = useState<Transcription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editing, setEditing] = useState(false);
  const [draftRows, setDraftRows] = useState<TranscriptRow[]>([]);
  const [saving, setSaving] = useState(false);

  const [versions, setVersions] = useState<TranscriptionVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [selectedVersion, setSelectedVersion] =
    useState<TranscriptionVersion | null>(null);
  const [compareVersionId, setCompareVersionId] = useState("");
  const [comparison, setComparison] = useState<{
    version_a: TranscriptionVersion;
    version_b: TranscriptionVersion;
  } | null>(null);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const [showVersionContent, setShowVersionContent] = useState(false);

  const [showExport, setShowExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [speakerSaving, setSpeakerSaving] = useState(false);
  const [speakerError, setSpeakerError] = useState("");

  const [findText, setFindText] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const searchCursor = useRef(-1);
  const [loopSegment, setLoopSegment] = useState<Segment | null>(null);

  const [audioUrl, setAudioUrl] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hasPlayedAudio, setHasPlayedAudio] = useState(false);
  const [isAudioLoading, setIsAudioLoading] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const transcriptListRef = useRef<HTMLOListElement>(null);
  const activeRowRef = useRef<HTMLLIElement>(null);
  const activeSegment = audioUrl && hasPlayedAudio
    ? data?.segments?.find((segment) => currentTime >= segment.start_time && currentTime < segment.end_time)
    : undefined;

  useEffect(() => {
    const list = transcriptListRef.current;
    const row = activeRowRef.current;
    if (editing || !activeSegment || !list || !row) return;

    const listTop = list.getBoundingClientRect().top + list.clientTop;
    const target = Math.max(0, list.scrollTop + row.getBoundingClientRect().top - listTop);
    const lastRow = list.lastElementChild;
    if (target > 0 && lastRow) {
      // Leave enough room below the final segment for it to reach the top.
      const contentEnd = list.scrollTop + lastRow.getBoundingClientRect().bottom - listTop;
      const viewportHeight = parseFloat(window.getComputedStyle(list).maxHeight) || list.clientHeight;
      const requiredPadding = Math.max(0, Math.ceil(target + viewportHeight - contentEnd));
      const existingPadding = parseFloat(list.style.paddingBottom) || 0;
      if (requiredPadding > existingPadding) list.style.paddingBottom = `${requiredPadding}px`;
    }

    list.scrollTo({
      top: target,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [activeSegment, editing]);


  const [exportError, setExportError] = useState("");

  async function loadVersions() {
    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return;
    }

    setLoadingVersions(true);

    try {
      const response = await fetch(
        `${API_URL}/transcriptions/${id}/versions`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (response.status === 401) {
        localStorage.removeItem("audionet_access_token");
        localStorage.removeItem("audionet_refresh_token");
        window.location.href = "/";
        return;
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result.detail === "string"
            ? result.detail
            : t("No se pudo cargar el historial")
        );
      }

      setVersions(Array.isArray(result.versions) ? result.versions : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Error al cargar versiones")
      );
    } finally {
      setLoadingVersions(false);
    }
  }

  useEffect(() => {
    async function loadTranscription() {
      const token = localStorage.getItem("audionet_access_token");

      if (!token) {
        window.location.href = "/";
        return;
      }

      try {
        const response = await fetch(`${API_URL}/transcriptions/${id}`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (response.status === 401) {
          localStorage.removeItem("audionet_access_token");
          localStorage.removeItem("audionet_refresh_token");
          window.location.href = "/";
          return;
        }

        const result = await response.json();

        if (!response.ok) {
          throw new Error(
            typeof result.detail === "string"
              ? result.detail
              : t("No se pudo cargar la transcripción")
          );
        }

        setData(result);
        await loadVersions();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : t("Error de conexión")
        );
      } finally {
        setLoading(false);
      }
    }

    loadTranscription();
    // loadVersions is intentionally called after the transcription is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, API_URL, t]);

  async function saveTranscription() {
    if (!data || saving || !draftRows.length) return;
    if (hasContinuousEdit && !await dialogs.confirm({
      message: t("¿Guardar estos segmentos en lugar de la edición continua? La edición anterior quedará en el historial."),
      label: t("Guardar cambios"),
    })) return;


    const editedText = draftRows.map(({ text, segment }) =>
      segment ? text.replace(/\r\n|[\r\n]/g, " ") : text
    ).join("\n");

    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return;
    }

    setSaving(true);
    setError("");

    try {
      const response = await fetch(`${API_URL}/transcriptions/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          transcript_text: editedText,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result.detail === "string"
            ? result.detail
            : t("No se pudo guardar la transcripción")
        );
      }

      setData((current) =>
        current
          ? {
              ...current,
              transcript_text:
                result.transcription?.transcript_text ?? editedText,
            }
          : current
      );

      setDraftRows([]);
      setEditing(false);
      await loadVersions();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Error al guardar la transcripción")
      );
    } finally {
      setSaving(false);
    }
  }

  async function viewVersion(versionId: string) {
    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return;
    }

    try {
      const response = await fetch(
        `${API_URL}/transcriptions/${id}/versions/${versionId}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (response.status === 401) {
        localStorage.removeItem("audionet_access_token");
        localStorage.removeItem("audionet_refresh_token");
        window.location.href = "/";
        return;
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result.detail === "string"
            ? result.detail
            : t("No se pudo consultar la versión")
        );
      }

      setSelectedVersion(result);
      setShowVersionContent(true);
      setComparison(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Error al consultar versión")
      );
    }
  }

  async function compareVersions() {
    if (!compareVersionId || versions.length < 2) return;

    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return;
    }

    try {
      const response = await fetch(
        `${API_URL}/transcriptions/${id}/versions/compare`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            version_a_id: compareVersionId,
            version_b_id: versions[0].id,
          }),
        }
      );

      if (response.status === 401) {
        localStorage.removeItem("audionet_access_token");
        localStorage.removeItem("audionet_refresh_token");
        window.location.href = "/";
        return;
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result.detail === "string"
            ? result.detail
            : t("No se pudieron comparar las versiones")
        );
      }

      setComparison(result);
      setShowVersionContent(false);
      setSelectedVersion(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Error al comparar versiones")
      );
    }
  }

  async function restoreVersion(versionId: string) {
    const confirmed = await dialogs.confirm({
      message: t("¿Restaurar esta versión? El texto actual se conservará en el historial."),
      label: t("Restaurar"),
    });

    if (!confirmed) return;

    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return;
    }

    setRestoringVersion(true);
    setError("");

    try {
      const response = await fetch(
        `${API_URL}/transcriptions/${id}/versions/restore`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            version_id: versionId,
          }),
        }
      );

      if (response.status === 401) {
        localStorage.removeItem("audionet_access_token");
        localStorage.removeItem("audionet_refresh_token");
        window.location.href = "/";
        return;
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result.detail === "string"
            ? result.detail
            : t("No se pudo restaurar la versión")
        );
      }

      const restoredText =
        result.transcription?.transcript_text ??
        result.transcription?.text ??
        "";

      setData((current) =>
        current
          ? {
              ...current,
              transcript_text: restoredText,
            }
          : current
      );

      setDraftRows([]);
      setEditing(false);
      setSelectedVersion(null);
      setComparison(null);
      setShowVersionContent(false);

      await loadVersions();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Error al restaurar versión")
      );
    } finally {
      setRestoringVersion(false);
    }
  }

  function formatDuration(seconds?: number) {
    if (seconds === undefined || seconds === null) return "--";

    const minutes = Math.floor(seconds / 60);
    const remaining = Math.floor(seconds % 60);

    return `${minutes}${t("m")} ${remaining}${t("s")}`;
  }

  function formatProcessingTime(seconds?: number) {
    if (seconds === undefined || seconds === null) return "--";

    if (seconds < 60) {
      return `${seconds.toFixed(2)} ${t("s")}`;
    }

    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;

    return `${minutes} ${t("min")} ${remaining.toFixed(2)} ${t("s")}`;
  }

  function formatDateTime(value?: string) {
    if (!value) return "--";

    return new Date(value).toLocaleString(
      locale === "en" ? "en-US" : "es-ES",
      {
        dateStyle: "medium",
        timeStyle: "short",
      }
    );
  }

  function formatNumber(value: number) {
    return value.toLocaleString(locale === "en" ? "en-US" : "es-ES");
  }

  async function getAudioDownloadUrl() {
    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return null;
    }

    const response = await fetch(
      `${API_URL}/transcriptions/${id}/download`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const result = await response.json();

    if (response.status === 401) {
      localStorage.removeItem("audionet_access_token");
      localStorage.removeItem("audionet_refresh_token");
      window.location.href = "/";
      return null;
    }

    if (!response.ok) {
      throw new Error(
        typeof result.detail === "string"
          ? result.detail
          : t("No se pudo cargar el audio")
      );
    }

    return result.download_url as string;
  }

  async function downloadAudio() {
    try {
      setError("");
      const url = await getAudioDownloadUrl();

      if (url) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Error de descarga")
      );
    }
  }

  async function loadAudioPlayer() {
    setIsAudioLoading(true);
    setError("");

    try {
      const url = await getAudioDownloadUrl();

      if (url) {
        setAudioUrl(url);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Error al cargar el audio")
      );
    } finally {
      setIsAudioLoading(false);
    }
  }

  function closeAudioPlayer() {
    audioRef.current?.pause();
    setLoopSegment(null);
    setAudioUrl("");
    setCurrentTime(0);
    setMediaDuration(null);
    setIsPlaying(false);
    setHasPlayedAudio(false);
    setMuted(false);
    setVolume(1);
    setPlaybackRate(1);
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }

    audio.play().catch(() => setError("No se pudo reproducir el audio."));
  }

  function seekToSegment(segment: Segment, repeat = false) {
    const audio = audioRef.current;

    if (!audio || !audioUrl) return;

    setLoopSegment(repeat ? segment : null);
    audio.currentTime = segment.start_time;
    setCurrentTime(segment.start_time);

    audio.play().catch(() => {
      setError(t("No se pudo reproducir el audio."));
    });
  }

  async function saveSpeakerName(speaker: string, name: string) {
    const token = localStorage.getItem("audionet_access_token");
    if (!token || speakerSaving) return;
    setSpeakerSaving(true);
    setSpeakerError("");
    try {
      const response = await fetch(`${API_URL}/transcriptions/${id}/speakers/${encodeURIComponent(speaker)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error();
      const result: { name: string | null } = await response.json();
      setData((current) => current && ({
        ...current,
        segments: current.segments.map((segment) => segment.speaker === speaker
          ? { ...segment, speaker_name: result.name } : segment),
      }));
    } catch {
      setSpeakerError(t("No se pudo guardar el nombre del hablante."));
    } finally {
      setSpeakerSaving(false);
    }
  }

  async function exportTranscription(exportOptions: ExportOptions) {
    const token = localStorage.getItem("audionet_access_token");

    if (!token) {
      window.location.href = "/";
      return;
    }

    setExporting(true);
    setExportError("");

    try {
      const response = await fetch(
        `${API_URL}/transcriptions/${id}/export`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ ...exportOptions, locale }),
        }
      );

      if (response.status === 401) {
        localStorage.removeItem("audionet_access_token");
        localStorage.removeItem("audionet_refresh_token");
        window.location.href = "/";
        return;
      }

      if (!response.ok) {
        let message = t("No se pudo exportar la transcripción");

        try {
          const result = await response.json();

          if (typeof result.detail === "string") {
            message = result.detail;
          }
        } catch {}

        throw new Error(message);
      }

      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = `transcription_${id}.${exportOptions.format}`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      window.URL.revokeObjectURL(downloadUrl);
      setShowExport(false);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : t("Error al exportar el documento")
      );
    } finally {
      setExporting(false);
    }
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <p className="text-base text-copy-500">
          {t("Cargando transcripción...")}
        </p>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="min-h-screen bg-background p-5 sm:p-8">
        <div className="mx-auto max-w-4xl">
          <p className="mb-5 text-sm text-copy-red-600">
            {error ? t(error) : t("Transcripción no encontrada")}
          </p>

          <Link
            href="/dashboard"
            className="text-sm font-semibold text-copy-indigo-600 hover:underline"
          >
            {t("Volver al dashboard")}
          </Link>
        </div>
      </main>
    );
  }

  const savedRows = getTranscriptRows(data);
  const originalSegments = data.segments ?? [];
  const speakers = new Map<string, { number: number; name: string | null }>();
  for (const segment of originalSegments) {
    if (segment.speaker && !speakers.has(segment.speaker)) {
      speakers.set(segment.speaker, { number: speakers.size + 1, name: segment.speaker_name ?? null });
    }
  }
  const speakerLabel = (speaker: string) => {
    const entry = speakers.get(speaker);
    return entry ? `${t("Hablante")} ${entry.number}` : t("Hablante");
  };
  const hasContinuousEdit = originalSegments.length > 0 && !savedRows.some((row) => row.segment);
  const rows = capitalizeFirstRow(hasContinuousEdit
    ? originalSegments.map((segment) => ({ text: segment.text, segment }))
    : savedRows);
  const visibleRows = editing ? draftRows : rows;
  const timedRows = rows.some((row) => row.segment);
  const hasEdits = draftRows.some((row, index) => row.text !== rows[index]?.text);

  const searchPattern = findText
    ? new RegExp(findText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "gu" : "giu")
    : null;
  const matches = searchPattern
    ? visibleRows.reduce((count, row) => count + [...row.text.matchAll(searchPattern)].length, 0)
    : 0;
  const cues = subtitleCues(capitalizeFirstRow(savedRows));

  function downloadSubtitles(format: "srt" | "vtt") {
    const vtt = format === "vtt";
    const separator = vtt ? "." : ",";
    const content = cues.map(({ start, end, text }, index) => {
      const timing = `${subtitleTime(start, separator)} --> ${subtitleTime(end, separator)}`;
      const body = vtt ? text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") : text;
      return [vtt ? null : index + 1, timing, body].filter((line) => line !== null).join("\n");
    }).join("\n\n");
    const blob = new Blob([vtt ? "WEBVTT\n\n" : "", content, "\n"], {
      type: vtt ? "text/vtt;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data?.filename.replace(/\.[^.]+$/, "") || "transcription"}.${format}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const totalPlaybackTime = mediaDuration ?? data.duration ?? 0;

  const reportCards = [
    {
      label: "Procesamiento",
      value: formatProcessingTime(data.processing_time_seconds),
      color: "text-copy-indigo-600",
    },
    {
      label: "Duración",
      value: formatDuration(data.duration),
      color: "text-copy-indigo-600",
    },
    {
      label: "Palabras",
      value: data.word_count ?? "--",
      color: "text-copy-800",
    },
    {
      label: "Caracteres",
      value: data.character_count ?? "--",
      color: "text-copy-800",
    },
    {
      label: "Sin espacios",
      value: data.character_count_no_whitespace ?? "--",
      color: "text-copy-800",
    },
    {
      label: "Párrafos",
      value: data.paragraph_count ?? "--",
      color: "text-copy-800",
    },
    {
      label: "Segmentos",
      value: data.segment_count ?? data.segments?.length ?? "--",
      color: "text-copy-800",
    },
    {
      label: "Velocidad",
      value:
        data.processing_speed != null
          ? `${data.processing_speed.toFixed(2)}×`
          : "--",
      color: "text-copy-green-600",
    },
  ];

  return (
    <main className="min-h-screen w-full bg-page font-sans text-ink">
      <AppHeader />

      <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
        <Link href="/dashboard#history" className="mb-4 inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-copy-indigo-700 hover:underline">
          <AppIcon name="back" size={16} />{t("Volver a transcripciones")}
        </Link>
        {/* ERROR */}
        {error && (
          <div role="alert" className="audionet-feedback mb-5 flex items-start justify-between gap-3 rounded-xl border border-edge-red-200 bg-tint-red-50 px-4 py-3 text-sm text-copy-red-600">
            <span className="break-words">{t(error)}</span>
            <button
              type="button"
              onClick={() => setError("")}
              className="shrink-0 rounded px-1 text-lg font-bold leading-none"
              aria-label={t("Cerrar")}
            >
              ×
            </button>
          </div>
        )}

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-5">
            {data.cancelled_at && (
              <p className="mb-3 rounded-xl bg-tint-amber-50 p-3 text-sm text-copy-amber-900">
                {t("Transcripción cancelada. Se conservó el avance disponible al detener el proceso.")}
              </p>
            )}
            {!!data.preview_limit_seconds && (
              <p className="mb-3 rounded-xl bg-tint-amber-50 p-3 text-sm text-copy-amber-900">
                {t("Límite por saldo: primeros {duration} del audio.").replace("{duration}", formatTime(data.preview_limit_seconds))}{" "}
                <Link href="/dashboard/account" className="font-semibold underline">{t("Comprar minutos para transcribir el audio completo")}</Link>
              </p>
            )}
            <section aria-labelledby="report-segments" className="overflow-hidden rounded-3xl border border-edge-indigo-100 bg-surface shadow-sm">
              <div className="flex flex-col gap-3 border-b border-edge-indigo-100 bg-tint-indigo-50/60 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p id="report-segments" className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-copy-indigo-700">
                    <AppIcon name="wave" size={18} />{t("Segmentos originales")}
                  </p>

                  <h1 className="break-words text-lg font-bold leading-tight tracking-tight sm:text-xl">
                    {data.filename}
                  </h1>

                  <p className="mt-2 text-sm text-copy-500">
                    {t("Idioma")}: {data.language || "--"} <span className="mx-1">·</span>
                    {t("Duración")}: {formatDuration(data.duration)}{" "}
                    <span className="mx-1">·</span>
                    {t("Segmentos")}:{" "}
                    {data.segment_count ?? data.segments?.length ?? 0}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={downloadAudio}
                    className={`${compactActionClass} border border-edge-slate-200 bg-surface text-copy-700 hover:bg-tint-slate-50`}
                  >
                    <span className="inline-flex items-center justify-center gap-2"><AppIcon name="download" size={18} /><span className="sr-only sm:not-sr-only">{t("Descargar audio")}</span></span>
                  </button>

                  <button
                    onClick={() => {
                      setError("");
                      setExportError("");
                      setShowExport(true);
                    }}
                    disabled={editing}
                    className={`${compactActionClass} bg-indigo-600 text-white hover:bg-indigo-700`}
                  >
                    <span className="inline-flex items-center justify-center gap-2"><AppIcon name="exportFile" size={18} /><span className="sr-only sm:not-sr-only">{t("Exportar documento")}</span></span>
                  </button>
                  <div className="flex flex-wrap gap-2">
                    {editing ? (
                      <>
                        <button type="button" disabled={saving} onClick={() => {
                          setDraftRows([]);
                          setEditing(false);
                          setError("");
                        }} className={`${compactActionClass} border border-edge-indigo-200 bg-surface text-copy-indigo-800 hover:bg-tint-indigo-50`}>
                          <AppIcon name="close" size={18} /><span className="sr-only sm:not-sr-only">{t("Cancelar")}</span>
                        </button>
                        <button type="button" onClick={saveTranscription} disabled={saving || !hasEdits}
                          className={`${compactActionClass} inline-flex items-center justify-center gap-2 bg-indigo-600 text-white hover:bg-indigo-700`}>
                          <AppIcon name="check" size={18} /><span className="sr-only sm:not-sr-only">{t(saving ? "Guardando..." : "Guardar cambios")}</span>
                        </button>
                      </>
                    ) : (
                      <button type="button" disabled={restoringVersion || exporting} onClick={() => {
                        setDraftRows(rows);
                        setEditing(true);
                        setError("");
                      }} className={`${compactActionClass} inline-flex items-center gap-2 border border-edge-indigo-200 bg-surface text-copy-indigo-800 hover:bg-tint-indigo-50`}>
                        <AppIcon name="edit" size={18} /><span className="sr-only sm:not-sr-only">{t("Editar texto")}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="border-b border-edge-slate-100 bg-surface px-4 py-3 sm:px-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-bold text-copy-indigo-950">
                    <AppIcon name="headphones" />{t("Reproductor de audio")}
                  </h2>

                  <p className="mt-1 text-sm text-copy-500">
                    {t(timedRows ? "Pulsa una marca de tiempo para escuchar ese segmento." : "Escucha y navega por los segmentos.")}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={audioUrl ? closeAudioPlayer : loadAudioPlayer}
                  disabled={isAudioLoading}
                  data-tooltip={audioUrl ? t("Cerrar reproductor") : undefined}
                  className={`${compactActionClass} gap-2 border border-edge-indigo-200 bg-surface text-copy-indigo-800 hover:bg-tint-indigo-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600`}
                >
                  <AppIcon name={audioUrl ? "close" : isAudioLoading ? "clock" : "play"} size={18} />
                  <span className="sr-only sm:not-sr-only">{t(audioUrl ? "Cerrar reproductor" : isAudioLoading ? "Cargando audio..." : "Cargar reproductor")}</span>
                </button>
              </div>

                {audioUrl && (
                  <div className="mt-3 rounded-2xl border border-edge-indigo-100 bg-linear-to-br from-surface to-tint-indigo-50 p-3 sm:p-4">
                    <audio
                      ref={audioRef}
                      src={audioUrl}
                      preload="metadata"
                      onDurationChange={(event) => {
                        const duration = event.currentTarget.duration;
                        setMediaDuration(Number.isFinite(duration) ? duration : null);
                      }}
                      onTimeUpdate={(event) => {
                        const audio = event.currentTarget;
                        if (loopSegment && !audio.paused && !audio.seeking && audio.currentTime >= loopSegment.end_time) {
                          audio.currentTime = loopSegment.start_time;
                        }
                        setCurrentTime(audio.currentTime);
                      }}
                      onSeeked={(event) => setCurrentTime(event.currentTarget.currentTime)}
                      onPlay={() => {
                        setHasPlayedAudio(true);
                        setIsPlaying(true);
                      }}
                      onPause={() => setIsPlaying(false)}
                      onVolumeChange={(event) => {
                        setMuted(event.currentTarget.muted);
                        setVolume(event.currentTarget.volume);
                      }}
                      onRateChange={(event) => setPlaybackRate(event.currentTarget.playbackRate)}
                      onEnded={(event) => {
                        if (loopSegment) {
                          seekToSegment(loopSegment, true);
                          return;
                        }
                        setHasPlayedAudio(false);
                        setIsPlaying(false);
                        setCurrentTime(event.currentTarget.currentTime);
                      }}
                      onError={() => {
                        setIsPlaying(false);
                        setError("No se pudo cargar el audio");
                      }}
                    />

                    <div className="flex items-center gap-3 sm:gap-4">
                      <button type="button" onClick={togglePlayback}
                        aria-label={t(isPlaying ? "Pausar audio" : "Reproducir audio")}
                        className="grid size-11 shrink-0 place-items-center rounded-xl bg-indigo-600 text-white shadow-sm transition-colors hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">
                        <AppIcon name={isPlaying ? "pause" : "play"} size={22} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <input
                          type="range"
                          aria-label={t("Posición del audio")}
                          aria-valuetext={formatTime(currentTime)}
                          min={0}
                          max={totalPlaybackTime || 1}
                          step={0.01}
                          value={Math.min(currentTime, totalPlaybackTime || 1)}
                          disabled={!totalPlaybackTime}
                          onChange={(event) => {
                            if (!audioRef.current) return;
                            setLoopSegment(null);
                            const time = Number(event.target.value);
                            audioRef.current.currentTime = time;
                            setCurrentTime(time);
                          }}
                          className="block h-5 w-full cursor-pointer accent-indigo-600 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed"
                        />
                        <div className="flex justify-between text-xs font-medium tabular-nums text-copy-600">
                          <span>{formatTime(currentTime)}</span>
                          <span>{totalPlaybackTime ? formatTime(totalPlaybackTime) : "--:--"}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-end gap-3 border-t border-edge-indigo-100/80 pt-2">
                      <div className="flex items-center gap-2">
                        <button type="button"
                          aria-label={t(muted ? "Activar sonido" : "Silenciar audio")}
                          onClick={() => { if (audioRef.current) audioRef.current.muted = !muted; }}
                          className="grid size-9 place-items-center rounded-lg text-copy-indigo-800 hover:bg-tint-indigo-100 focus-visible:outline-2 focus-visible:outline-indigo-600">
                          <AppIcon name={muted || volume === 0 ? "mute" : "volume"} size={18} />
                        </button>
                        <input type="range" aria-label={t("Volumen")} min={0} max={1} step={0.05} value={muted ? 0 : volume}
                          onChange={(event) => {
                            if (!audioRef.current) return;
                            audioRef.current.volume = Number(event.target.value);
                            audioRef.current.muted = false;
                          }}
                          className="w-16 cursor-pointer accent-indigo-600 focus-visible:outline-2 focus-visible:outline-indigo-600 sm:w-20"
                        />
                      </div>
                      <select aria-label={t("Velocidad")} value={playbackRate}
                        onChange={(event) => {
                          if (audioRef.current) audioRef.current.playbackRate = Number(event.target.value);
                        }}
                        className="min-h-9 rounded-lg border border-edge-indigo-100 bg-surface px-2 text-sm font-semibold text-copy-indigo-900 focus-visible:outline-2 focus-visible:outline-indigo-600">
                        {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
                      </select>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-b border-edge-slate-100 px-4 py-3 sm:px-6">
                <label className="min-w-40 flex-1">
                  <span className="sr-only">{t("Buscar en la transcripción")}</span>
                  <input type="search" className={inputClass} value={findText}
                    placeholder={t("Buscar en la transcripción")} onChange={(event) => {
                      searchCursor.current = -1;
                      setFindText(event.target.value);
                    }} />
                </label>
                <label className="flex items-center gap-1.5 text-xs text-copy-700">
                  <input type="checkbox" checked={matchCase} onChange={(event) => {
                    searchCursor.current = -1;
                    setMatchCase(event.target.checked);
                  }} />
                  {t("Distinguir mayúsculas")}
                </label>
                {findText && <span role="status" className="text-xs text-copy-600">{matches} {t("coincidencias")}</span>}
                {!editing && matches > 0 && (
                  <button type="button" className={`${compactActionClass} border border-edge-indigo-200 text-copy-indigo-800`}
                    onClick={() => {
                      const marks = transcriptListRef.current?.querySelectorAll<HTMLElement>("mark[data-search-hit]");
                      if (!marks?.length) return;
                      searchCursor.current = (searchCursor.current + 1) % marks.length;
                      const mark = marks[searchCursor.current];
                      mark.scrollIntoView({ block: "nearest" });
                      mark.focus({ preventScroll: true });
                    }}>{t("Siguiente coincidencia")}</button>
                )}
                {editing ? (
                  <>
                    <label className="min-w-36 flex-1">
                      <span className="sr-only">{t("Reemplazar con")}</span>
                      <input className={inputClass} value={replacement} disabled={saving}
                        placeholder={t("Reemplazar con")} onChange={(event) => setReplacement(event.target.value)} />
                    </label>
                    <button type="button" disabled={saving || !matches} className={`${compactActionClass} border border-edge-indigo-200 text-copy-indigo-800`}
                      onClick={() => {
                        if (!searchPattern) return;
                        setDraftRows((current) => current.map((row) => ({
                          ...row, text: row.text.replace(searchPattern, () => replacement),
                        })));
                      }}>{t("Reemplazar todo")}</button>
                  </>
                ) : cues.length > 0 && (
                  <div role="group" aria-label={t("Exportar subtítulos")} className="flex gap-1">
                    {(["srt", "vtt"] as const).map((format) => (
                      <button key={format} type="button" className={`${compactActionClass} border border-edge-indigo-200 text-copy-indigo-800`}
                        aria-label={`${t("Exportar subtítulos")} ${format.toUpperCase()}`}
                        onClick={() => downloadSubtitles(format)}>{format.toUpperCase()}</button>
                    ))}
                  </div>
                )}
              </div>
              {speakers.size > 0 && (
                <details className="border-b border-edge-slate-100 px-4 py-3 text-sm sm:px-6">
                  <summary className="cursor-pointer font-semibold text-copy-indigo-800">{t("Editar nombres de hablantes")}</summary>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {Array.from(speakers, ([speaker, { name }]) => (
                      <form key={speaker} className="flex items-end gap-2" onSubmit={(event) => {
                        event.preventDefault();
                        const values = new FormData(event.currentTarget);
                        void saveSpeakerName(speaker, String(values.get("name") ?? ""));
                      }}>
                        <label className="min-w-0 flex-1">
                          <span className="text-xs text-copy-600">{speakerLabel(speaker)}</span>
                          <input name="name" defaultValue={name ?? ""} maxLength={80} className={inputClass}
                            placeholder={speakerLabel(speaker)} disabled={speakerSaving || editing} />
                        </label>
                        <button disabled={speakerSaving || editing} className={`${compactActionClass} border border-edge-indigo-200 text-copy-indigo-800`}>
                          {t("Guardar")}
                        </button>
                      </form>
                    ))}
                  </div>
                  {speakerError && <p role="alert" className="mt-2 text-copy-red-700">{speakerError}</p>}
                </details>
              )}
              {hasContinuousEdit && (
                <p className="border-b border-edge-amber-100 bg-tint-amber-50 px-4 py-2.5 text-xs text-copy-amber-900 sm:px-6">
                  {t("Mostramos los segmentos con sus tiempos originales. La edición continua sigue disponible en el historial.")}
                </p>
              )}
              <div className="px-3 sm:px-6">
                <ol ref={transcriptListRef} id="report-transcript-rows" className="max-h-[58vh] min-w-0 divide-y divide-edge-slate-100 overflow-y-auto">
                  {visibleRows.map(({ text, segment }, index) => {
                    const active = Boolean(segment && segment === activeSegment);
                    const hits = searchPattern ? [...text.matchAll(searchPattern)] : [];
                    return (
                      <li key={segment?.id || index} ref={active ? activeRowRef : undefined} className={`grid min-w-0 items-start gap-2 py-3 sm:gap-3 ${segment ? "grid-cols-[5.25rem_minmax(0,1fr)] sm:grid-cols-[6rem_minmax(0,1fr)]" : "grid-cols-1"} ${active ? "bg-tint-indigo-50" : ""}`}>
                        {segment && (
                          <div className="flex flex-wrap gap-1">
                          <button type="button" disabled={!audioUrl} onClick={() => seekToSegment(segment)}
                            className={`min-h-9 w-full rounded-lg px-1 font-mono text-xs font-semibold tabular-nums enabled:hover:ring-2 enabled:hover:ring-edge-indigo-200 disabled:cursor-default ${active ? "bg-indigo-700 text-white" : "bg-tint-indigo-50 text-copy-indigo-900"}`}>
                            {formatTime(segment.start_time)}
                          </button>
                          {audioUrl && segment.end_time > segment.start_time && (
                            <button type="button" aria-pressed={loopSegment === segment}
                              aria-label={`${t("Repetir fragmento")} ${formatTime(segment.start_time)}`}
                              title={t("Repetir fragmento")}
                              onClick={() => loopSegment === segment ? setLoopSegment(null) : seekToSegment(segment, true)}
                              className={`grid size-8 place-items-center rounded-lg border border-edge-indigo-200 ${loopSegment === segment ? "bg-indigo-700 text-white" : "text-copy-indigo-800"}`}>
                              <AppIcon name="refresh" size={15} />
                            </button>
                          )}
                          </div>
                        )}
                        <div className="min-w-0">
                        {segment?.speaker && (
                          <span className="text-xs font-semibold text-copy-indigo-700">
                            {segment.speaker_name || speakerLabel(segment.speaker)}
                          </span>
                        )}
                        {editing ? (
                          <textarea
                            aria-label={segment ? `${t("Segmento")} ${index + 1}, ${formatTime(segment.start_time)}` : t("Texto transcrito")}
                            value={text}
                            onChange={(event) => {
                              const value = event.target.value;
                              setDraftRows((current) => current.map((row, position) =>
                                index === position ? { ...row, text: value } : row
                              ));
                            }}
                            rows={segment ? 2 : 9}
                            disabled={saving}
                            className={`${inputClass} min-w-0 resize-y`}
                          />
                        ) : (
                          <p className="min-w-0 whitespace-pre-wrap break-words py-1.5 text-sm leading-6 text-copy-700">
                            {hits.length ? (
                              <>
                                {hits.map((hit, position) => (
                                  <span key={hit.index}>
                                    {text.slice(position ? hits[position - 1].index + hits[position - 1][0].length : 0, hit.index)}
                                    <mark data-search-hit tabIndex={-1} className="rounded bg-tint-amber-50 text-copy-amber-900 ring-1 ring-edge-amber-100 focus:outline-2 focus:outline-indigo-600">{hit[0]}</mark>
                                  </span>
                                ))}
                                {text.slice(hits[hits.length - 1].index + hits[hits.length - 1][0].length)}
                              </>
                            ) : active && segment
                              ? highlightSpokenWord(text, segment, currentTime)
                              : text || (!segment ? t("No hay texto disponible.") : "")}
                          </p>
                        )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
              </section>

            {/* HISTORIAL DE VERSIONES */}
            <section className="overflow-hidden rounded-2xl border border-edge-slate-200 bg-surface shadow-sm">
              <div className="flex flex-col gap-3 border-b border-edge-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    {t("Historial de versiones")}
                  </h2>
                  <p className="mt-1 text-xs text-copy-400">
                    {t("Consulta, compara y restaura versiones anteriores.")}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={loadVersions}
                  disabled={loadingVersions}
                  className={`${compactActionClass} border border-edge-slate-200 bg-surface text-copy-700 hover:bg-tint-slate-50`}
                >
                  <AppIcon name="refresh" size={18} /><span className="sr-only sm:not-sr-only">{loadingVersions
                    ? t("Cargando...")
                    : t("Actualizar historial")}</span>
                </button>
              </div>

              <div className="p-4 sm:p-5">
                {hasContinuousEdit && (
                  <details className="mb-4 rounded-xl border border-edge-slate-200 bg-tint-slate-50 px-3 py-2">
                    <summary className="cursor-pointer text-sm font-semibold text-copy-indigo-800">{t("Ver edición anterior")}</summary>
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-copy-700">{data.transcript_text}</p>
                  </details>
                )}
                {loadingVersions && versions.length === 0 ? (
                  <p className="py-5 text-center text-sm text-copy-400">
                    {t("Cargando historial...")}
                  </p>
                ) : versions.length === 0 ? (
                  <p className="py-5 text-center text-sm text-copy-400">
                    {t("Todavía no hay versiones guardadas.")}
                  </p>
                ) : (
                  <>
                    {versions.length > 1 && (
                      <div className="mb-4 flex items-center gap-2">
                        <select
                          value={compareVersionId}
                          onChange={(e) => setCompareVersionId(e.target.value)}
                          className={inputClass}
                        >
                          <option value="">
                            {t("Seleccionar versión para comparar")}
                          </option>

                          {versions.slice(1).map((version) => (
                            <option key={version.id} value={version.id}>
                              {`V${version.version_number} · ${formatDateTime(
                                version.created_at
                              )}`}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={compareVersions}
                          disabled={!compareVersionId}
                          className={`${compactActionClass} bg-indigo-600 text-white hover:bg-indigo-700`}
                        >
                          <AppIcon name="compare" size={18} /><span className="sr-only sm:not-sr-only">{t("Comparar")}</span>
                        </button>
                      </div>
                    )}

                    <div className="space-y-2">
                      {versions.map((version, index) => (
                        <div
                          key={version.id}
                          className="flex flex-col gap-3 rounded-lg border border-edge-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-tint-indigo-50 px-2 py-1 text-xs font-bold text-copy-indigo-700">
                                V{version.version_number}
                              </span>

                              {index === 0 && (
                                <span className="rounded-md bg-tint-green-50 px-2 py-1 text-xs font-semibold text-copy-green-700">
                                  {t("Última versión guardada")}
                                </span>
                              )}

                              <span className="text-xs text-copy-400">
                                {t(version.change_type)}
                              </span>
                            </div>

                            <p className="mt-1.5 text-xs text-copy-500">
                              {formatDateTime(version.created_at)}
                            </p>

                            <p className="mt-1 text-xs text-copy-400">
                              {formatNumber(
                                version.transcript_text?.length || 0
                              )}{" "}
                              {t("caracteres")}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => viewVersion(version.id)}
                              className={`${compactActionClass} border border-edge-slate-200 text-copy-700 hover:bg-tint-slate-50`}
                            >
                              <AppIcon name="eye" size={18} /><span className="sr-only sm:not-sr-only">{t("Ver")}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => restoreVersion(version.id)}
                              disabled={restoringVersion || editing}
                              className={`${compactActionClass} bg-amber-500 text-white hover:bg-amber-600`}
                            >
                              <AppIcon name="restore" size={18} />
                              <span className="sr-only sm:not-sr-only">{t(restoringVersion ? "Restaurando..." : "Restaurar")}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>
          <aside aria-labelledby="processing-report" className="overflow-hidden rounded-2xl border border-edge-slate-200 bg-surface shadow-sm">
            <div className="flex flex-col gap-1.5 border-b border-edge-slate-100 bg-tint-indigo-50/50 px-4 py-3.5">
              <h2 id="processing-report" className="flex items-center gap-2 text-base font-bold text-copy-indigo-950">
                <AppIcon name="chart" size={18} />
                {t("Reporte de procesamiento")}
              </h2>

              <p className="text-xs text-copy-400">
                {t("Finalizado")}: {formatDateTime(data.completed_at)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-3">
              {reportCards.map((card) => (
                <div
                  key={card.label}
                  className="min-w-0 rounded-xl bg-tint-slate-50 px-3 py-3"
                >
                  <p className="break-words text-xs text-copy-600">
                    {t(card.label)}
                  </p>

                  <p
                    className={`mt-1.5 break-words text-lg font-bold ${card.color}`}
                  >
                    {typeof card.value === "number"
                      ? formatNumber(card.value)
                      : card.value}
                  </p>
                </div>
              ))}
            </div>
          </aside>
        </div>

        <div className="mt-5 pb-3 text-center text-xs text-copy-400">
          AudioNet · {t("Transcripción")} {data.id}
        </div>
      </div>

      {/* MODAL DE VERSIONES */}
      {(showVersionContent || comparison) && (
        <div className="audionet-overlay fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[2px] sm:p-5">
          <div className="audionet-modal-panel flex max-h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-edge-slate-200 px-4 py-4 sm:px-6">
              <h2 className="text-lg font-bold text-foreground">
                {comparison
                  ? t("Comparación de versiones")
                  : `${t("Versión")} ${
                      selectedVersion?.version_number ?? ""
                    }`}
              </h2>

              <button
                type="button"
                onClick={() => {
                  setShowVersionContent(false);
                  setSelectedVersion(null);
                  setComparison(null);
                }}
                aria-label={t("Cerrar")}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-2xl text-copy-400 hover:bg-tint-slate-100"
              >
                ×
              </button>
            </div>

            <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
              {comparison ? (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {[comparison.version_a, comparison.version_b].map(
                    (version) => (
                      <div key={version.id} className="min-w-0">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-bold text-copy-700">
                            V{version.version_number}
                          </h3>

                          <span className="text-xs text-copy-400">
                            {formatDateTime(version.created_at)}
                          </span>
                        </div>

                        <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-edge-slate-200 bg-tint-slate-50 p-4 text-sm leading-7 text-copy-700">
                          {version.transcript_text}
                        </pre>
                      </div>
                    )
                  )}
                </div>
              ) : selectedVersion ? (
                <>
                  <div className="mb-3 text-xs text-copy-400">
                    {formatDateTime(selectedVersion.created_at)}
                  </div>

                  <pre className="whitespace-pre-wrap break-words rounded-lg border border-edge-slate-200 bg-tint-slate-50 p-4 text-sm leading-7 text-copy-700">
                    {selectedVersion.transcript_text}
                  </pre>

                  <button
                    type="button"
                    onClick={() => restoreVersion(selectedVersion.id)}
                    disabled={restoringVersion || editing}
                    className={`${buttonClass} mt-4 bg-amber-500 text-white hover:bg-amber-600`}
                  >
                    {restoringVersion
                      ? t("Restaurando...")
                      : t("Restaurar esta versión")}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <ExportDialog
        open={showExport}
        filename={data.filename}
        text={data.transcript_text ?? ""}
        rows={showExport ? savedRows.map((row) => ({
          ...row,
          speakerName: row.segment?.speaker
            ? row.segment.speaker_name || speakerLabel(row.segment.speaker)
            : undefined,
        })) : []}
        exporting={exporting}
        error={exportError}
        onClose={() => setShowExport(false)}
        onExport={exportTranscription}
      />
    </main>
  );
}

export default function TranscriptionPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useLanguage();

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <p className="text-sm text-copy-500">
            {t("Cargando transcripción...")}
          </p>
        </div>
      }
    >
      <TranscriptionContent key={id} id={id} />
    </Suspense>
  );
}
