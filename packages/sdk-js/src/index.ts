export interface ClientOptions {
  baseUrl: string;
  token?: string;
  apiKey?: string;
}

export class NativeOfficeClient {
  constructor(private opts: ClientOptions) {}

  private headers(): HeadersInit {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.token) h.authorization = `Bearer ${this.opts.token}`;
    if (this.opts.apiKey) h["x-api-key"] = this.opts.apiKey;
    return h;
  }

  async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.opts.baseUrl}${path}`, {
      ...init,
      headers: { ...this.headers(), ...(init?.headers ?? {}) },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`API ${res.status}: ${body}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  login(email: string, password: string) {
    return this.request<{ accessToken: string; refreshToken: string }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  }

  listConversations() {
    return this.request<unknown[]>("/api/v1/conversations");
  }

  sendMessage(conversationId: string, text: string, clientMsgId: string) {
    return this.request(`/api/v1/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify({ text, clientMsgId }),
    });
  }
}
