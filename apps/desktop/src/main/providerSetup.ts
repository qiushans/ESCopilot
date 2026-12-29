export interface GroqConnectionCheck {
  configured: boolean;
  ok: boolean;
  message: string;
  latencyMs: number;
  statusCode?: number;
}

export async function checkGroqConnection(apiKey?: string, fetcher: typeof fetch = fetch): Promise<GroqConnectionCheck> {
  const key = apiKey?.trim();
  if (!key) return { configured: false, ok: false, message: "Groq API key is not configured.", latencyMs: 0 };
  const started = Date.now();
  try {
    const response = await fetcher("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    const message = response.ok ? "Groq API connected."
      : response.status === 401 || response.status === 403 ? "Groq rejected the saved API key. Check the key in Settings."
      : response.status === 429 ? "Groq rate limit reached. Retry later."
      : `Groq connection failed (HTTP ${response.status}).`;
    return { configured: true, ok: response.ok, message, statusCode: response.status, latencyMs: Date.now() - started };
  } catch {
    // Never include upstream response bodies or exception text, which can contain credentials.
    return { configured: true, ok: false, message: "Groq could not be reached. Check your network and retry.", latencyMs: Date.now() - started };
  }
}
