import type { ChatMessage, Inference } from '../contracts';
import {
  editSystem,
  editUser,
  guessSystem,
  guessUser,
  parseEdits,
  parseGuesses,
  sentencesWithClues,
} from '../minimize/prompts';
import type { EditProposal, LocalModel } from '../models/local-model';
import { EgressError, guardedFetch, OLLAMA_ORIGIN } from './guard';

/** The same for every call: another size would make Ollama load the model again. */
const CONTEXT = 8192;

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

/** Only the question is judged, never file text, so a file cannot influence the choice. */
const GENERAL_SYSTEM = `You sort messages for an app that can search the user's own files. Answer with one word, FILES or GENERAL.
GENERAL means: a stranger who knows nothing about the user could do it well. For example: what a word means, how something works in general, advice, writing a poem or new code, small talk.
FILES means: it is about one particular person, document, project, function, event, amount or rule that only the user's files can explain. A message that is only a name or keywords is also FILES. If you are not sure, answer FILES.`;

/** Gemma through Ollama, on this computer only. */
export class OllamaModel implements LocalModel {
  readonly isMock = false;

  constructor(readonly name: string) {}

  private async ask(system: string, user: string, maxTokens: number): Promise<string> {
    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
    const options = { temperature: 0, num_ctx: CONTEXT, num_predict: maxTokens };
    const res = await chat(this.name, messages, { stream: false, options }, AbortSignal.timeout(90_000));
    return ((await res.json()) as { message: { content: string } }).message.content;
  }

  /** Loads the model into memory, so that the first question does not wait for it. */
  async warm(): Promise<void> {
    const extra = { stream: false, options: { num_ctx: CONTEXT } };
    await (await chat(this.name, [], extra, AbortSignal.timeout(90_000))).body?.cancel();
  }

  async isGeneral(question: string): Promise<boolean> {
    return /^\W*general/i.test(await this.ask(GENERAL_SYSTEM, `Message: ${question}`, 4));
  }

  async guess(text: string, disclosed: string[]): Promise<Inference[]> {
    const answer = await this.ask(guessSystem, guessUser(text, disclosed), 300);
    // An answer that ignores the form is a failure, not "nothing to guess".
    if ((answer.match(/:/g)?.length ?? 0) < 5) throw new Error('The local model gave no usable preview.');
    return parseGuesses(answer, text);
  }

  async proposeEdits(_task: string, text: string, open: Inference[]): Promise<EditProposal> {
    const found = sentencesWithClues(text, open);
    const edits = found.length ? parseEdits(await this.ask(editSystem, editUser(found), 900), found) : [];
    return { edits, keep: [] };
  }

  async *answer(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<string> {
    const limit = AbortSignal.timeout(180_000);
    const res = await chat(
      this.name,
      messages,
      { stream: true, options: { temperature: 0, num_ctx: CONTEXT } },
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
