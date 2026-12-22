import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { EntityType, Span } from '../contracts';
import type { ContextDetector } from '../detect';

const EMBEDDER = 'onnx-community/embeddinggemma-300m-ONNX';
const FILTER = 'openai/privacy-filter';

export interface Embedder {
  name: string;
  dimensions: number;
  embed(texts: string[], kind: 'query' | 'document'): Promise<number[][]>;
}

/** Files only: the library is told never to download anything. */
async function library(modelsDir: string) {
  const lib = await import('@huggingface/transformers');
  lib.env.allowRemoteModels = false;
  lib.env.allowLocalModels = true;
  lib.env.localModelPath = modelsDir;
  return lib;
}

const installed = (dir: string, id: string) => existsSync(join(dir, id, 'onnx', 'model_q4.onnx_data'));

/** EmbeddingGemma 300M, or undefined when it is not installed (search then uses keywords only). */
export async function loadEmbedder(modelsDir: string): Promise<Embedder | undefined> {
  if (!installed(modelsDir, EMBEDDER)) return undefined;
  const { AutoModel, AutoTokenizer } = await library(modelsDir);
  const tokenizer = await AutoTokenizer.from_pretrained(EMBEDDER);
  const model = await AutoModel.from_pretrained(EMBEDDER, { dtype: 'q4' });
  return {
    name: 'EmbeddingGemma 300M',
    dimensions: 768,
    async embed(texts, kind) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 8) {
        // Prefixes from the model card.
        const batch = texts
          .slice(i, i + 8)
          .map((t) => (kind === 'query' ? `task: search result | query: ${t}` : `title: none | text: ${t}`));
        const inputs = tokenizer(batch, { padding: true, truncation: true, max_length: 1024 });
        const { sentence_embedding } = (await model(inputs)) as { sentence_embedding: { tolist(): number[][] } };
        out.push(...sentence_embedding.tolist());
      }
      return out;
    },
  };
}

const LABELS: Record<string, EntityType> = {
  private_person: 'PERSON',
  private_address: 'ADDRESS',
  private_date: 'DATE',
  private_email: 'EMAIL',
  private_phone: 'PHONE',
  private_url: 'CUSTOM',
  account_number: 'CUSTOM',
  secret: 'SECRET',
};

interface Token {
  entity: string;
  score: number;
  word: string;
}

/** Cleans the borders of a model span. Small mistakes there would cut words the task needs. */
function tidy(text: string, span: Span): Span | undefined {
  let { start, end } = span;
  const trim = (head: RegExp, tail: RegExp) => {
    start += head.exec(text.slice(start, end))?.[0].length ?? 0;
    end -= tail.exec(text.slice(start, end))?.[0].length ?? 0;
  };
  trim(/^\s+/, /[\s.,;:]+$/);
  // "Elif approving" is the name "Elif" and a word of the sentence.
  if (span.type === 'PERSON' && /\p{Lu}/u.test(text.slice(start, end))) trim(/^(?:\p{Ll}[^\s]*\s+)+/u, /(?:\s+\p{Ll}[^\s]*)+$/u);
  const value = text.slice(start, end);
  if (value.length < 2 || /^\d{1,2}$/.test(value) || (span.type === 'DATE' && !/\d/.test(value))) return undefined;
  // Doubtful pieces of links are left in the text. Identifiers inside them are found by other rules.
  if (span.type === 'CUSTOM' && (span.confidence ?? 1) < 0.6) return undefined;
  return { ...span, start, end, text: value };
}

/** Puts tokens back at their place in the text. The pipeline gives words but no offsets. */
export function tokensToSpans(text: string, tokens: Token[]): Span[] {
  const spans: Span[] = [];
  let at = 0;
  let open: { label: string; start: number; end: number; score: number } | undefined;
  const close = () => {
    const type = open && LABELS[open.label];
    if (open && type) {
      const span = tidy(text, { start: open.start, end: open.end, text: '', type, layer: 2, confidence: open.score });
      if (span) spans.push(span);
    }
    open = undefined;
  };
  for (const t of tokens) {
    const start = t.word ? text.indexOf(t.word, at) : -1;
    if (start < 0) continue; // part of a multi-byte character: covered by the neighbouring tokens
    at = start + t.word.length;
    const [prefix, label] = t.entity === 'O' ? ['O', ''] : [t.entity[0]!, t.entity.slice(2)];
    if (prefix === 'O') {
      close();
      continue;
    }
    if (open && (open.label !== label || prefix === 'B' || prefix === 'S')) close();
    open = open ? { ...open, end: at, score: Math.min(open.score, t.score) } : { label, start, end: at, score: t.score };
    if (prefix === 'E' || prefix === 'S') close();
  }
  close();
  return spans;
}

/** OpenAI Privacy Filter, or undefined when it is not installed. */
export async function loadPrivacyFilter(modelsDir: string): Promise<ContextDetector | undefined> {
  if (!installed(modelsDir, FILTER)) return undefined;
  const { pipeline } = await library(modelsDir);
  const classify = await pipeline('token-classification', FILTER, { dtype: 'q4' });
  return {
    name: 'OpenAI Privacy Filter',
    isModel: true,
    async detect(text) {
      if (!text.trim()) return [];
      return tokensToSpans(text, (await classify(text, { ignore_labels: [] })) as unknown as Token[]);
    },
  };
}
