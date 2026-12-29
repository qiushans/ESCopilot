import type { ProviderConfig } from "./config";

type Message = { role: "system" | "user" | "assistant"; content: string };

export interface ChatCallOptions {
  provider: ProviderConfig;
  messages: Message[];
  temperature: number;
  maxTokens: number;
  thinking: boolean;
}

export async function callOpenAICompatible(options: ChatCallOptions): Promise<string> {
  const { provider } = options;
  if (!provider.baseUrl || !provider.model) throw new Error(`Provider ${provider.id} is not configured`);
  const host = new URL(provider.baseUrl).hostname.toLowerCase().replace(/\.$/, "");
  if (host === "api.openai.com" || host.endsWith(".api.openai.com") ||
      (provider.apiKey && provider.apiKey === process.env.OPENAI_API_KEY?.trim())) {
    throw new Error("Paid OpenAI text calls are disabled. Use Codex / ChatGPT login or Home Qwen; the metered API key is for transcription only.");
  }
  const body: Record<string, unknown> = {
    model: provider.model,
    messages: options.messages,
    temperature: options.temperature,
    top_p: 0.8,
    max_tokens: options.maxTokens,
    stream: false,
  };
  if (provider.supportsJsonMode) body.response_format = { type: "json_object" };
  if (provider.supportsThinkingToggle) body.chat_template_kwargs = { enable_thinking: options.thinking };
  const headers: HeadersInit = { "Content-Type": "application/json" };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  const response = await fetch(`${provider.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(provider.timeoutMs),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`);
  }
  const json = (await response.json()) as { choices?: Array<{ message?: { content?: string }; text?: string }> };
  return json.choices?.[0]?.message?.content ?? json.choices?.[0]?.text ?? "";
}
