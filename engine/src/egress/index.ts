import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import type { CloudProvider, SendRequest } from '../contracts';
import { EgressError, guardedFetch } from './guard';
import { OllamaModel } from './ollama';
import { simulatedCloud } from './simulated';

export { ALLOWED_HOSTS, assertAllowed, EgressError, installNetworkGuard } from './guard';
export { listOllamaModels, OllamaModel } from './ollama';

export type KeySource = (provider: CloudProvider) => string | undefined;

async function* anthropic(req: SendRequest, apiKey: string, signal?: AbortSignal): AsyncIterable<string> {
  const client = new Anthropic({
    apiKey,
    fetch: guardedFetch,
    baseURL: 'https://api.anthropic.com',
    maxRetries: 1,
  });
  const stream = client.messages.stream(
    {
      model: req.model,
      max_tokens: 4096,
      system: req.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n'),
      messages: req.messages.flatMap((m) =>
        m.role === 'system' ? [] : [{ role: m.role, content: m.content }],
      ),
    },
    { signal },
  );
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
  }
}

async function* openai(req: SendRequest, apiKey: string, signal?: AbortSignal): AsyncIterable<string> {
  const client = new OpenAI({
    apiKey,
    fetch: guardedFetch,
    baseURL: 'https://api.openai.com/v1',
    maxRetries: 1,
  });
  const stream = await client.chat.completions.create(
    { model: req.model, messages: req.messages, stream: true, store: false },
    { signal },
  );
  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta.content;
    if (text) yield text;
  }
}

async function* google(req: SendRequest, apiKey: string, signal?: AbortSignal): AsyncIterable<string> {
  // This SDK has no fetch option: it uses the global fetch that installNetworkGuard replaced.
  const client = new GoogleGenAI({ apiKey });
  const stream = await client.models.generateContentStream({
    model: req.model,
    contents: req.messages.flatMap((m) =>
      m.role === 'system'
        ? []
        : [{ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }],
    ),
    config: {
      systemInstruction: req.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n'),
      ...(signal ? { abortSignal: signal } : {}),
    },
  });
  for await (const chunk of stream) if (chunk.text) yield chunk.text;
}

const adapters = { anthropic, openai, google };

/** The only way out of the computer. */
export class Egress {
  private readonly localOnly = new Set<string>();

  constructor(private readonly keyFor: KeySource) {}

  /** After this call, nothing can be sent for the request, whatever the caller does. */
  markLocalOnly(requestId: string): void {
    this.localOnly.add(requestId);
  }

  async *send(req: SendRequest, signal?: AbortSignal): AsyncIterable<string> {
    if (this.localOnly.has(req.requestId))
      throw new EgressError('This request is Local only. Nothing was sent.');
    if (req.provider === 'simulated') {
      yield* simulatedCloud(req);
      return;
    }
    if (req.provider === 'standin') {
      yield* new OllamaModel(req.model).answer(req.messages, signal);
      return;
    }
    const key = this.keyFor(req.provider);
    if (!key) throw new EgressError('No API key is set for this provider. Add one in Settings.');
    yield* adapters[req.provider](req, key, signal);
  }
}
