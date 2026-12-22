import type { ChatMessage, Inference } from '../contracts';
import { EDIT_SCHEMA, editSystem, editUser, GUESS_SCHEMA, guessSystem, guessUser } from '../minimize/prompts';
import type { EditProposal, LocalModel } from '../models/local-model';
import { EgressError, guardedFetch, OLLAMA_ORIGIN } from './guard';

/** Models that Ollama would run on its own servers. They are never local, so they are refused. */
const isCloud = (name: string) => /[:-]cloud$/i.test(name);

export async function listOllamaModels(): Promise<{ running: boolean; models: string[] }> {
  try {
    const res = await guardedFetch(`${OLLAMA_ORIGIN}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { models?: { name: string }[] };
    return { running: res.ok, models: (body.models ?? []).map((m) => m.name).filter((n) => !isCloud(n)) };
  } catch {
    return { running: false, models: [] };
  }
}

async function chat(
  model: string,
  messages: ChatMessage[],
  extra: object,
  signal: AbortSignal,
): Promise<Response> {
  if (isCloud(model))
    throw new EgressError(`${model} runs in the cloud and cannot be used as a local model.`);
  const res = await guardedFetch(`${OLLAMA_ORIGIN}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, think: false, keep_alive: '30m', ...extra }),
    signal,
  });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

/** Gemma through Ollama, on this computer only. */
export class OllamaModel implements LocalModel {
  readonly isMock = false;

  constructor(readonly name: string) {}

  private async json<T>(system: string, user: string, format: object): Promise<T> {
    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
    const options = { temperature: 0, num_ctx: 8192, num_predict: 900 };
    const res = await chat(
      this.name,
      messages,
      { stream: false, format, options },
      AbortSignal.timeout(90_000),
    );
    const body = (await res.json()) as { message: { content: string } };
    return JSON.parse(body.message.content) as T;
  }

  async guess(text: string, disclosed: string[]): Promise<Inference[]> {
    return (
      await this.json<{ inferences: Inference[] }>(guessSystem, guessUser(text, disclosed), GUESS_SCHEMA)
    ).inferences;
  }

  proposeEdits(task: string, text: string, open: Inference[]): Promise<EditProposal> {
    return this.json<EditProposal>(editSystem, editUser(task, text, open), EDIT_SCHEMA);
  }

  async *answer(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<string> {
    const limit = AbortSignal.timeout(180_000);
    const res = await chat(
      this.name,
      messages,
      { stream: true, options: { temperature: 0.3, num_ctx: 8192 } },
      signal ? AbortSignal.any([signal, limit]) : limit,
    );
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(part, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as { message?: { content?: string }; error?: string };
        if (event.error) throw new Error(event.error);
        if (event.message?.content) yield event.message.content;
      }
    }
  }
}
