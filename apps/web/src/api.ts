const TOKEN_KEY = "no_access_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (!token) localStorage.removeItem(TOKEN_KEY);
  else localStorage.setItem(TOKEN_KEY, token);
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    if (res.status === 401 && token && token === getToken() && path !== "/api/v1/auth/login") {
      setToken(null);
      if (location.pathname !== "/login") location.replace("/login");
    }
    throw new Error(await res.text());
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}
