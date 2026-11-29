const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

export type Profile = {
  full_name: string;
  email: string | null;
  phone: string;
  address: string;
  avatar: string;
};

export async function requestProfile(options: RequestInit = {}): Promise<Profile> {
  const token = localStorage.getItem("audionet_access_token");
  if (!token) throw new Error("Sesión expirada");

  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${apiUrl}/auth/profile`, { ...options, headers, cache: "no-store" });
  if (!response.ok) throw new Error(response.status === 401 ? "Sesión expirada" : "No se pudo acceder al perfil.");
  return response.json();
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const token = localStorage.getItem("audionet_access_token");
  if (!token) throw new Error("Sesión expirada");
  const response = await fetch(`${apiUrl}/auth/change-password`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    cache: "no-store",
  });
  if (response.status === 401) throw new Error("Sesión expirada");
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(typeof data?.detail === "string" ? data.detail : "No se pudo cambiar la contraseña.");
  }
}
