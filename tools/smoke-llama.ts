import { resolve } from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), '.env')) });

const baseUrl = process.env.HOME_LLAMA_BASE_URL ?? 'http://127.0.0.1:8080/v1';
const apiKey = process.env.HOME_LLAMA_API_KEY ?? '';
const model = process.env.HOME_LLAMA_MODEL ?? 'qwen36-q4km';

async function main(): Promise<void> {
  console.log('baseUrl', baseUrl);
  console.log('model', model);
  console.log('apiKey exists', apiKey.length > 0);

  const headers: HeadersInit = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'Return valid JSON only.' },
        { role: 'user', content: 'Return {"summary_zh":"测试成功","key_terms":[],"risk_level":"none","risk_notes_zh":"","reply_options":[]} as JSON.' }
      ],
      temperature: 0,
      max_tokens: 200,
      response_format: { type: 'json_object' },
      chat_template_kwargs: { enable_thinking: false }
    })
  });
  console.log('status', res.status);
  const text = await res.text();
  if (!res.ok) {
    console.log(text);
    throw new Error(`llama.cpp chat smoke failed with HTTP ${res.status}`);
  }
  const json = JSON.parse(text) as { choices?: Array<{ message?: { content?: string }; text?: string }> };
  const content = json.choices?.[0]?.message?.content ?? json.choices?.[0]?.text ?? '';
  console.log('content', content);
}
main().catch((err) => { console.error(err); process.exit(1); });
