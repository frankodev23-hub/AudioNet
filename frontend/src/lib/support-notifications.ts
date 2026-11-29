"use client";

import { useEffect, useState } from "react";
import { supportRequest } from "@/lib/support";

export const supportReadEvent = "audionet-support-read";
export type Unread = { receipt: string; unread: number }[];

export function useSupportUnread(token: string | null | undefined) {
  const [snapshot, setSnapshot] = useState<{ token: string; rows: Unread } | null>(null);

  useEffect(() => {
    if (!token) return;
    const session = token;
    let active = true;
    let controller: AbortController | undefined;

    async function refresh() {
      if (document.visibilityState === "hidden") return;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const rows = await supportRequest<Unread>("/support/unread", { signal: current.signal });
        if (active && !current.signal.aborted) setSnapshot({ token: session, rows });
      } catch {
        // Keep the last count when the connection is temporarily unavailable.
      }
    }

    void refresh();
    const timer = window.setInterval(refresh, 20000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(supportReadEvent, refresh);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(supportReadEvent, refresh);
    };
  }, [token]);

  return token && snapshot?.token === token ? snapshot.rows : [];
}
