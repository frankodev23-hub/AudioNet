"use client";

import {
  createContext, useContext, useEffect, useId, useRef, useState,
  type FormEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Icon from "@/components/Icon";
import { useLanguage } from "@/components/LanguageProvider";

type Confirmation = { message: string; label?: string; danger?: boolean };
type DialogRequest =
  | { kind: "confirm"; options: Confirmation }
  | { kind: "prompt"; message: string; initial: string };
type DialogApi = {
  confirm: (options: Confirmation) => Promise<boolean>;
  prompt: (message: string, initial: string) => Promise<string | null>;
};

const DialogContext = createContext<DialogApi | null>(null);

export function useSiteDialogs() {
  const context = useContext(DialogContext);
  if (!context) throw new Error("useSiteDialogs requires SiteInteractions");
  return context;
}

export default function SiteInteractions({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const resolver = useRef<((value: string | null) => void) | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!request || !dialog || dialog.open) return;
    dialog.showModal();
    if (request.kind === "prompt") {
      promptRef.current?.focus();
      promptRef.current?.select();
    }
  }, [request]);

  useEffect(() => () => {
    resolver.current?.(null);
    resolver.current = null;
  }, []);

  function ask(next: DialogRequest): Promise<string | null> {
    if (resolver.current) return Promise.resolve(null);
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return new Promise((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }

  function finish(value: string | null) {
    const resolve = resolver.current;
    if (!resolve) return;
    resolver.current = null;
    dialogRef.current?.close();
    setRequest(null);
    previousFocus.current?.focus({ preventScroll: true });
    resolve(value);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    finish(request?.kind === "prompt" ? promptRef.current?.value ?? "" : "");
  }

  const isPrompt = request?.kind === "prompt";
  const danger = request?.kind === "confirm" && request.options.danger;
  const heading = isPrompt ? t("Duplicar") : danger ? t("Confirmar eliminación") : t("Confirmar acción");
  const submitLabel = isPrompt ? t("Duplicar") : request?.kind === "confirm" ? request.options.label ?? t("Confirmar") : t("Confirmar");

  return (
    <DialogContext.Provider value={{
      confirm: async (options) => (await ask({ kind: "confirm", options })) !== null,
      prompt: (message, initial) => ask({ kind: "prompt", message, initial }),
    }}>
      {children}
      <dialog ref={dialogRef} className="audionet-dialog" aria-labelledby={titleId} aria-describedby={messageId}
        onCancel={(event) => { event.preventDefault(); finish(null); }}
        onClose={() => finish(null)}>
        {request && (
          <form onSubmit={handleSubmit}>
            <div className="flex items-start gap-3">
              <span className={`grid size-11 shrink-0 place-items-center rounded-xl ${danger ? "bg-tint-red-100 text-copy-red-800" : "bg-tint-indigo-100 text-copy-indigo-800"}`}>
                <Icon name={danger ? "trash" : isPrompt ? "copy" : "alert"} size={21} />
              </span>
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-bold text-copy-950">{heading}</h2>
                <p id={messageId} className="mt-1 break-words text-sm leading-6 text-copy-700">
                  {request.kind === "prompt" ? request.message : request.options.message}
                </p>
              </div>
            </div>
            {request.kind === "prompt" && (
              <input ref={promptRef} type="text" defaultValue={request.initial} aria-labelledby={messageId}
                className="mt-4 w-full rounded-xl border border-edge-slate-200 bg-surface px-3 py-2.5 text-sm text-copy-900 focus-visible:outline-2 focus-visible:outline-indigo-600" />
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-edge-slate-100 pt-4">
              <button type="button" onClick={() => finish(null)}
                className="min-h-11 rounded-xl border border-edge-slate-200 bg-surface px-4 text-sm font-semibold text-copy-700 hover:bg-tint-slate-50">
                {t("Cancelar")}
              </button>
              <button type="submit" className={`min-h-11 rounded-xl px-4 text-sm font-semibold text-white ${danger ? "bg-red-700 hover:bg-red-800" : "bg-indigo-600 hover:bg-indigo-700"}`}>
                {submitLabel}
              </button>
            </div>
          </form>
        )}
      </dialog>
      <SiteTooltip />
    </DialogContext.Provider>
  );
}

function SiteTooltip() {
  const [tooltip, setTooltip] = useState<{ text: string; left: number; top: number; below: boolean } | null>(null);

  useEffect(() => {
    let anchor: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function hide() {
      clearTimeout(timer);
      anchor = null;
      setTooltip(null);
    }

    function show(event: Event, fromFocus = false) {
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>("[data-tooltip], button[aria-label], a[aria-label], button, a");
      if (!target || target === anchor || (fromFocus && !target.matches(":focus-visible"))) return;
      hide();
      const hiddenLabel = target.querySelector(".sr-only");
      const text = target.dataset.tooltip || target.getAttribute("aria-label")
        || (hiddenLabel?.getBoundingClientRect().width === 1 ? hiddenLabel.textContent?.trim() : "");
      if (!text) return;
      anchor = target;
      timer = setTimeout(() => {
        if (!target.isConnected) return;
        const rect = target.getBoundingClientRect();
        const below = rect.top < 76;
        const center = rect.left + rect.width / 2;
        setTooltip({ text, left: center, top: below ? rect.bottom + 8 : rect.top - 8, below });
      }, fromFocus ? 120 : 380);
    }

    const pointerOver = (event: PointerEvent) => {
      if (event.pointerType !== "touch") show(event);
    };
    const focusIn = (event: FocusEvent) => show(event, true);
    function leave(event: PointerEvent | FocusEvent) {
      if (anchor && event.target instanceof Node && anchor.contains(event.target) &&
        (!(event.relatedTarget instanceof Node) || !anchor.contains(event.relatedTarget))) hide();
    }
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };

    document.addEventListener("pointerover", pointerOver);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", focusIn);
    document.addEventListener("focusout", leave);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", pointerOver);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("focusout", leave);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  if (!tooltip) return null;
  return createPortal(
    <span aria-hidden="true" className="audionet-tooltip" data-below={tooltip.below}
      style={{
        left: `clamp(min(8.25rem, 45vw), ${tooltip.left}px, max(calc(100vw - 8.25rem), 55vw))`,
        top: tooltip.top,
      }}>
      {tooltip.text}
    </span>,
    document.body
  );
}
