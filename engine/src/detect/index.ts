import type { DetectRequest, DetectResponse, EntityType, Span } from '../contracts';
import { detectRules, hasUnprotectableSecret } from './rules';

/** Layer 2 behind one interface, so the PII model can be swapped. */
export interface ContextDetector {
  name: string;
  isModel: boolean;
  detect(text: string): Promise<Span[]>;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** When spans overlap, keep the most reliable reading of the text. */
const PRIORITY: Partial<Record<EntityType, number>> = { API_KEY: 1, SECRET: 3, ORG: 4, PERSON: 5 };
/** CUSTOM is the user's own word in Layer 1, but only an unnamed identifier in Layer 2. */
const rank = (s: Span) =>
  s.type === 'CUSTOM' ? (s.layer === 1 ? 0 : 6) : (PRIORITY[s.type] ?? (s.layer === 1 ? 2 : 4));

/** Overlapping spans are merged so that no part of either value can slip through. */
export function mergeSpans(text: string, spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s.start < last.end) {
      const winner = rank(s) < rank(last) ? s : last;
      const end = Math.max(last.end, s.end);
      out[out.length - 1] = { ...winner, start: last.start, end, text: text.slice(last.start, end) };
    } else out.push({ ...s });
  }
  return out;
}

const NOT_NAME = new Set(['dr', 'doç', 'prof', 'uzm', 'mr', 'mrs', 'ms', 'sayın', 'av']);
export const nameTokens = (value: string): string[] =>
  value.split(/[\s.]+/).filter((t) => t.length > 1 && !NOT_NAME.has(t.toLocaleLowerCase('tr')));

/** Once "Elif Kaya" is known, "Elif" or "Kaya" alone is found everywhere else in the text. */
function propagateNames(text: string, spans: Span[]): Span[] {
  const tokens = new Set(
    spans
      .filter((s) => s.type === 'PERSON')
      .flatMap((s) => nameTokens(s.text))
      .filter((t) => t.length > 2 && /^\p{Lu}/u.test(t)),
  );
  if (tokens.size === 0) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[...tokens].map(esc).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
  return [...text.matchAll(re)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    text: m[0],
    type: 'PERSON' as const,
    layer: 2 as const,
    confidence: 0.7,
  }));
}

function findCustom(text: string, terms: string[]): Span[] {
  return terms
    .map((t) => t.trim())
    .filter(Boolean)
    .flatMap((term) =>
      [...text.matchAll(new RegExp(esc(term), 'giu'))].map((m) => ({
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        type: 'CUSTOM' as const,
        layer: 1 as const,
        confidence: 1,
      })),
    );
}

/** Runs both layers. A failing layer throws: callers must fail closed, never send. */
export async function detect(req: DetectRequest, layer2: ContextDetector): Promise<DetectResponse> {
  const found = [
    ...detectRules(req.text),
    ...findCustom(req.text, req.customTerms ?? []),
    ...(await layer2.detect(req.text)),
  ];
  const spans = mergeSpans(req.text, [...found, ...propagateNames(req.text, found)]);
  return { spans, unprotectable: hasUnprotectableSecret(req.text) };
}

/**
 * The PII model has no label for organisations and can miss a first name in a short question, so
 * the name, date and organisation rules run next to it.
 */
export function withRules(model: ContextDetector, rules: ContextDetector): ContextDetector {
  return {
    name: `${model.name} + rules`,
    isModel: true,
    async detect(text) {
      return (await Promise.all([model.detect(text), rules.detect(text)])).flat();
    },
  };
}
