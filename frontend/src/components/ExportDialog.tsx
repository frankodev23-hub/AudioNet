"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import ExportPreviewPages, { type PreviewParagraph } from "./ExportPreviewPages";
import { useLanguage } from "./LanguageProvider";

const formats = [
  { key: "docx", label: "Word", icon: "file", color: "bg-tint-blue-100 text-copy-blue-800" },
  { key: "pdf", label: "PDF", icon: "layers", color: "bg-tint-rose-100 text-copy-rose-800" },
  { key: "txt", label: "Texto", icon: "menu", color: "bg-tint-slate-200 text-copy-800" },
] as const;

const templates = {
  standard: { label: "General", fields: ["title", "header"], size: 11, spacing: 1.35 },
  academic: { label: "Académico", fields: ["title", "subtitle", "author"], size: 12, spacing: 2 },
  poem: { label: "Canción o poema", fields: ["title", "author"], size: 12, spacing: 1.7 },
  judicial: { label: "Documento judicial", fields: ["title", "header"], size: 12, spacing: 1.5 },
} as const;

const labels = { title: "Título", header: "Encabezado", subtitle: "Subtítulo", author: "Autor / responsable" };
const caseFields = {
  country: "País",
  jurisdiction: "Jurisdicción",
  court: "Tribunal / juzgado",
  case_number: "Número de expediente / causa",
  proceeding_type: "Tipo de procedimiento",
  parties: "Partes involucradas",
  judge: "Juez / magistrado",
  prosecutor: "Fiscal",
  attorneys: "Abogados / defensores",
  clerk: "Secretario / funcionario",
  hearing_date: "Fecha de audiencia",
  hearing_location: "Lugar de audiencia",
  hearing_number: "Número de audiencia / sesión",
  transcriber: "Transcriptor",
} as const;

type Format = (typeof formats)[number]["key"];
type Template = keyof typeof templates;
type Field = keyof typeof labels | keyof typeof caseFields;

export interface ExportOptions extends Partial<Record<Field, string>> {
  format: Format;
  document_type: Template;
  include_date: boolean;
  include_audio_info: boolean;
  include_timestamps: boolean;
  include_speakers: boolean;
  include_page_numbers: boolean;
  participants: string[];
  include_line_numbers: boolean;
  include_participant_index: boolean;
}

interface Props {
  open: boolean;
  filename: string;
  text: string;
  rows: { text: string; segment?: { start_time: number }; speakerName?: string }[];
  exporting: boolean;
  error: string;
  onClose: () => void;
  onExport: (options: ExportOptions) => void;
}

const inputClass = "w-full rounded-xl border border-edge-slate-200 bg-surface px-3 py-2 text-sm text-copy-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-edge-indigo-100";
const actionClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold disabled:opacity-50";

function timestamp(value: number) {
  const seconds = Math.trunc(value || 0);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

export default function ExportDialog({ open, filename, text, rows, exporting, error, onClose, onExport }: Props) {
  const { t } = useLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [format, setFormat] = useState<Format>("docx");
  const [template, setTemplate] = useState<Template>("standard");
  const [fields, setFields] = useState<Partial<Record<Field, string>>>({ title: t("Transcripción"), header: "AudioNet" });
  const [people, setPeople] = useState("");
  const [options, setOptions] = useState({
    include_date: true, include_audio_info: true, include_timestamps: false, include_speakers: false,
    include_page_numbers: true, include_line_numbers: false, include_participant_index: false,
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open) dialog?.showModal();
    return () => dialog?.close();
  }, [open]);

  if (!open) return null;

  const plain = format === "txt";
  const availableTemplates = (Object.keys(templates) as Template[]).filter((key) => !plain || key === "standard" || key === "judicial");
  const kind = plain && template !== "judicial" ? "standard" : template;
  const judicial = kind === "judicial";
  const activeTemplate = templates[kind];
  const activeFormat = formats.find(({ key }) => key === format)!;
  const participants = judicial ? people.split("\n").map((person) => person.trim()).filter(Boolean) : [];
  const canTime = rows.some(({ segment, text }) => segment && text.trim());
  const canShowSpeakers = rows.some(({ speakerName, text }) => speakerName && text.trim());
  const visibleFields: Field[] = [...activeTemplate.fields];
  if (judicial) visibleFields.push(...Object.keys(caseFields) as (keyof typeof caseFields)[]);
  const payload: ExportOptions = {
    format, document_type: kind, ...options,
    title: "",
    ...Object.fromEntries(visibleFields.map((key) => [key, fields[key]?.trim() ?? ""])),
    include_timestamps: options.include_timestamps && canTime,
    include_speakers: options.include_speakers && canShowSpeakers,
    include_page_numbers: options.include_page_numbers && !plain,
    include_line_numbers: options.include_line_numbers && judicial,
    include_participant_index: options.include_participant_index && judicial && !plain && participants.length > 0,
    participants,
  };

  let capitalize = true;
  const body = (payload.include_timestamps || payload.include_speakers
    ? rows.flatMap(({ segment, text, speakerName }) => {
        let line = text.trim();
        if (!segment || !line) return [];
        if (capitalize && /\p{L}/u.test(line)) {
          line = line.replace(/\p{L}/u, (letter) => letter.toUpperCase());
          capitalize = false;
        }
        const time = payload.include_timestamps ? `[${timestamp(segment.start_time)}] ` : "";
        const speaker = payload.include_speakers && speakerName ? `${speakerName}: ` : "";
        return [time + speaker + line];
      })
    : [text.trim().replace(/\p{L}/u, (letter) => letter.toUpperCase())])
    .join("\n")
    .split(/\r\n|\r|\n/);
  const numbered = payload.include_line_numbers && body.some(Boolean)
    ? body.map((line, index) => `${String(index + 1).padStart(4, "0")}  ${line}`)
    : body;
  const now = new Date();
  const date = `${now.toLocaleDateString("en-GB")} ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  const metadata = [
    payload.header, payload.title, payload.subtitle,
    payload.author ? `${t("Autor")}: ${payload.author}` : "",
    payload.include_date ? date : "",
    payload.include_audio_info ? `${t("Archivo de audio")}: ${filename}` : "",
  ].filter((line): line is string => Boolean(line));
  const caseDetails = judicial ? Object.entries(caseFields).flatMap(([key, label]) => {
    const value = payload[key as keyof typeof caseFields];
    const exportLabel = key === "case_number" ? "Expediente / causa" : key === "parties" ? "Partes" : label;
    return value ? [`${t(exportLabel)}: ${value}`] : [];
  }) : [];
  const closing = t("Fin de la transcripción.");
  const disclaimer = t("Documento generado a partir de una grabación. No constituye por sí mismo una transcripción oficial o certificada.");
  const plainText = [
    ...metadata,
    ...(caseDetails.length ? ["", t("Datos de identificación").toUpperCase(), ...caseDetails] : []),
    ...(participants.length ? ["", t("Participantes").toUpperCase(), ...participants.map((person) => `- ${person}`)] : []),
    "", t("Transcripción").toUpperCase(), "", ...numbered,
    ...(judicial ? ["", closing.slice(0, -1).toUpperCase(), t("Documento generado a partir de una grabación; no constituye por sí mismo una transcripción oficial o certificada.")] : []),
  ].join("\n");

  const word = format === "docx";
  const justified = kind === "academic" || judicial;
  const margin = (justified ? 0.85 : 0.75) * 72;
  const bodyStyle: Omit<PreviewParagraph, "text"> = {
    font: justified ? '"Times New Roman", serif' : word && kind === "poem" ? "Georgia, serif" : "Arial, sans-serif",
    size: activeTemplate.size,
    leading: activeTemplate.size * activeTemplate.spacing,
    after: word ? 6 : 7,
  };
  const paragraphs: PreviewParagraph[] = metadata.map((line) => {
    const large = line === payload.title;
    return {
      ...(word ? bodyStyle : { font: "Arial, sans-serif", size: 10, leading: 14, after: 6 }),
      text: line, align: "center",
      ...(large ? { bold: true, size: word ? 20 : 19, leading: word ? 20 * activeTemplate.spacing : 23, after: word ? 6 : 10 } : {}),
    };
  });

  if (judicial && !plain) {
    const sections = [
      { label: "Datos de identificación", lines: caseDetails },
      { label: "Participantes", lines: participants.map((person) => `• ${person}`) },
      { label: "Índice de participantes", lines: payload.include_participant_index ? participants : [] },
    ];
    const heading = { ...bodyStyle, size: 12, leading: 15, before: 10, after: 6, bold: true };
    for (const { label, lines } of sections) {
      if (!lines.length) continue;
      paragraphs.push({ ...heading, text: word ? t(label) : t(label).toUpperCase() });
      paragraphs.push(...lines.map((line) => ({ ...bodyStyle, text: line })));
    }
    const hearing = t("Transcripción de la audiencia");
    paragraphs.push({ ...heading, text: word ? hearing : hearing.toUpperCase() });
  }

  if (!plain && (numbered.length > 1 || numbered[0])) {
    paragraphs.push(...numbered.map((line, index): PreviewParagraph => ({
      ...bodyStyle,
      text: line,
      before: !word && !judicial && index === 0 ? 12 : 0,
      align: justified ? "justify" : undefined,
      firstLineIndent: word && kind === "academic" ? 36 : 0,
      indent: word && kind === "poem" ? 36 : 0,
    })));
  }
  if (judicial && !plain) {
    paragraphs.push(
      { ...bodyStyle, text: closing, before: word ? 16 : 12, italic: true },
      { ...bodyStyle, text: disclaimer, size: word ? 9 : 8, leading: 11, italic: true },
    );
  }

  function field(key: Field, label: string) {
    return (
      <label key={key} className="grid gap-1.5 text-sm font-medium text-copy-700">
        {t(label)}
        <input className={inputClass} value={fields[key] ?? ""} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />
      </label>
    );
  }

  function toggle(key: keyof typeof options, label: string) {
    return (
      <label key={key} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-xl border border-edge-slate-200 bg-surface px-3 py-2 text-sm text-copy-700 hover:border-edge-indigo-200">
        <input type="checkbox" checked={options[key]} onChange={(event) => setOptions({ ...options, [key]: event.target.checked })} className="size-4 shrink-0 accent-indigo-600" />
        {t(label)}
      </label>
    );
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="export-dialog-title"
      onCancel={(event) => { event.preventDefault(); if (!exporting) onClose(); }}
      className="audionet-export-dialog fixed inset-x-0 bottom-0 top-auto m-0 max-h-[94dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-surface text-copy-900 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm sm:inset-0 sm:m-auto sm:max-h-[90dvh] sm:w-[calc(100%_-_2rem)] sm:max-w-5xl sm:rounded-3xl">
      <form onSubmit={(event) => { event.preventDefault(); if (!exporting) onExport(payload); }} className="flex max-h-[94dvh] flex-col sm:max-h-[90dvh]">
        <header className="flex shrink-0 items-center gap-3 border-b border-edge-slate-200 px-4 py-3 sm:px-6 sm:py-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tint-indigo-50 text-copy-indigo-700"><Icon name="exportFile" /></span>
          <h2 id="export-dialog-title" className="grow text-lg font-bold tracking-tight sm:text-xl">{t("Exportar transcripción")}</h2>
          <button type="button" aria-label={t("Cerrar")} data-tooltip={t("Cerrar")} onClick={onClose} disabled={exporting} className="grid size-10 shrink-0 place-items-center rounded-xl text-copy-500 hover:bg-tint-slate-100 disabled:opacity-50">
            <Icon name="close" />
          </button>
        </header>

        <div className="min-h-0 grow overflow-y-auto overscroll-contain md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:overflow-hidden">
          <fieldset disabled={exporting} className="min-w-0 space-y-5 p-4 overscroll-contain md:overflow-y-auto md:p-6">
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t("Formato del documento")}</legend>
              <div className="grid grid-cols-3 gap-2">
                {formats.map(({ key, label, icon, color }) => (
                  <label key={key} className="flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-xl border border-edge-slate-200 px-1 py-2 text-sm font-semibold hover:border-edge-indigo-300 has-checked:border-indigo-500 has-checked:bg-tint-indigo-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-indigo-500">
                    <input className="sr-only" type="radio" name="export-format" value={key} checked={format === key} onChange={() => setFormat(key)} />
                    <span className={`grid size-8 place-items-center rounded-lg ${color}`}><Icon name={icon} size={15} /></span>
                    {t(label)} <span className="text-[11px] font-normal text-copy-500">.{key}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="grid gap-2 text-sm font-semibold">
              {t("Plantilla")}
              <select className={inputClass} value={kind} onChange={(event) => setTemplate(event.target.value as Template)}>
                {availableTemplates.map((key) => <option key={key} value={key}>{t(templates[key].label)}</option>)}
              </select>
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              {activeTemplate.fields.map((key) => field(key, labels[key]))}
            </div>

            {judicial && (
              <div className="space-y-3 rounded-xl border border-edge-indigo-100 bg-tint-indigo-50/50 p-3">
                <h3 className="text-sm font-semibold">{t("Identificación judicial")}</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {field("court", caseFields.court)}
                  {field("case_number", caseFields.case_number)}
                </div>
                <details>
                  <summary className="cursor-pointer text-sm font-semibold text-copy-indigo-700">{t("Más datos judiciales")}</summary>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {Object.entries(caseFields).filter(([key]) => key !== "court" && key !== "case_number").map(([key, label]) => field(key as keyof typeof caseFields, label))}
                  </div>
                </details>
                <label className="grid gap-1.5 text-sm font-medium text-copy-700">
                  {t("Participantes")}
                  <textarea className={inputClass} value={people} rows={3} placeholder={t("Un participante por línea.")} onChange={(event) => setPeople(event.target.value)} />
                </label>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("Opciones adicionales")}</h3>
              {canTime && toggle("include_timestamps", "Incluir marcas de tiempo")}
              {canShowSpeakers && toggle("include_speakers", "Mostrar hablantes")}
              {!plain && toggle("include_page_numbers", "Numerar páginas")}
              {judicial && toggle("include_line_numbers", "Numerar las líneas de la transcripción")}
              {judicial && !plain && participants.length > 0 && toggle("include_participant_index", "Incluir índice de participantes")}
              {toggle("include_date", "Incluir fecha y hora")}
              {toggle("include_audio_info", "Incluir nombre del archivo de audio")}
            </div>
          </fieldset>

          <section aria-labelledby="export-preview-title" className="flex min-h-0 min-w-0 flex-col border-t border-edge-slate-200 bg-tint-slate-50 md:border-l md:border-t-0">
            <div className="flex shrink-0 items-center gap-2 border-b border-edge-slate-200 px-4 py-3 text-copy-700 sm:px-6">
              <Icon name="eye" size={17} />
              <h3 id="export-preview-title" className="grow text-sm font-semibold">{t("Vista previa")}</h3>
              <span className={`rounded-md px-2 py-1 text-xs font-semibold ${activeFormat.color}`}>.{format}</span>
            </div>
            <div className="min-h-0 overscroll-contain md:overflow-y-auto p-4 sm:p-6" tabIndex={0} aria-label={t("Vista previa")}>
              {plain ? (
                <pre className="min-h-56 whitespace-pre-wrap wrap-anywhere rounded-xl border border-edge-slate-200 bg-surface p-4 font-mono text-xs leading-relaxed shadow-sm">{plainText}</pre>
              ) : (
                <ExportPreviewPages
                  paragraphs={paragraphs}
                  margin={margin + (word ? 0 : 6)}
                  bottomMargin={word ? margin : 0.7 * 72 + 6}
                  showNumbers={payload.include_page_numbers}
                  pageLabel={t("Página")}
                />
              )}
              {!plain && <p className="mt-3 text-center text-xs text-copy-600">{t("La paginación final puede variar.")}</p>}
            </div>
          </section>
        </div>

        <footer className="shrink-0 border-t border-edge-slate-200 bg-surface px-4 py-3 sm:px-6">
          {error && <p role="alert" className="audionet-feedback mb-3 rounded-xl bg-tint-red-50 p-3 text-sm text-copy-red-800">{error}</p>}
          <div className="grid grid-cols-[auto_1fr] gap-2 sm:flex sm:justify-end">
            <button type="button" className={`${actionClass} border border-edge-slate-200 text-copy-700 hover:bg-tint-slate-50`} disabled={exporting} onClick={onClose}>{t("Cancelar")}</button>
            <button type="submit" disabled={exporting} className={`${actionClass} bg-indigo-600 text-white hover:bg-indigo-700`}>
              <Icon name="download" size={17} />{t(exporting ? "Generando documento..." : "Descargar documento")}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
