import { getSessionToken } from "@/lib/session";

export const supportApi = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
export type TicketStatus = "open" | "in_progress" | "waiting_customer" | "resolved";
export type Ticket = {
  receipt: string;
  claim_number: number | null;
  kind: "support" | "claim" | "complaint";
  status: TicketStatus;
  created_at: string;
  updated_at: string;
  details: { subject: string; description: string; request?: string };
};
export type TicketMessage = {
  id: string;
  author: "customer" | "support";
  body: string;
  image_count: number;
  created_at: string;
};

export async function supportRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = getSessionToken();
  if (!session) throw new Error("session_required");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${session}`);
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await fetch(supportApi + path, { ...init, headers, cache: "no-store" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export async function readSupportImages(data: FormData): Promise<string[]> {
  const files = data.getAll("images").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (files.length > 3) throw new Error("invalid_images");
  const images: string[] = [];
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) throw new Error("invalid_images");
    const bitmap = await createImageBitmap(file).catch(() => { throw new Error("invalid_images"); });
    try {
      const factor = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * factor));
      canvas.height = Math.max(1, Math.round(bitmap.height * factor));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("invalid_images");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const encoded = canvas.toDataURL("image/jpeg", .75).split(",", 2)[1];
      if (!encoded || encoded.length > 750000) throw new Error("invalid_images");
      images.push(encoded);
    } finally {
      bitmap.close();
    }
  }
  return images;
}
