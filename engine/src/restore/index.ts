import { ENTITY_TYPES, type RestoreResponse, type RestoreSegment } from '../contracts';

const TYPES = ENTITY_TYPES.map((t) => t.replace('_', '[_ -]?')).join('|');
/**
 * Accepts small changes models make: PERSON_1, [PERSON_1], `PERSON_1`, PERSON\_1, PERSON 1, person_1.
 * Lower case is accepted only with an underscore, because "person 1" is also ordinary English.
 */
const TOLERANT = `[[<{]?\\b(?:(${TYPES})(?:\\\\?_|[ -])?(\\d{1,4})|(${TYPES.toLowerCase()}|${ENTITY_TYPES.map(
  (t) => t[0] + t.slice(1).toLowerCase(),
).join('|')})\\\\?_(\\d{1,4}))(?!\\d)[\\]>}]?`;

/** Markdown link targets and HTML tags. Nothing is ever restored inside these. */
const LINK_TARGET = /\]\([^)\n]*\)?|\]:[ \t]*\S+|<[a-z!/][^>\n]*>?/gi;
/** A word containing any of these is, or could become, a link. The whole word is left alone. */
const LINK_WORD =
  /\/\/|www\.|(?:mailto|tel|data|javascript|file):|[a-z0-9-]\.(?:[a-z]{2,}|\d{1,3})(?::\d+)?[/?#]/i;

type Lookup = (placeholder: string) => string | undefined;

function placeholderOf(m: RegExpMatchArray): string {
  const type = (m[1] ?? m[3]!)
    .toUpperCase()
    .replace(/[ -]/g, '_')
    .replace(/^APIKEY$/, 'API_KEY');
  return `${type}_${Number(m[2] ?? m[4])}`;
}

/**
 * The address itself may be a protected value. "CUSTOM_1=EMAIL_1" looks harmless, but it turns
 * into "files.example/view?ref=name@company" when both are restored.
 */
function becomesLink(word: string, lookup: Lookup): boolean {
  const found = [...word.matchAll(new RegExp(TOLERANT, 'g'))];
  const rest = word.replace(new RegExp(TOLERANT, 'g'), '');
  if (found.length === 0 || (found.length === 1 && !/[\p{L}\p{N}=/?&#%@]/u.test(rest))) return false;
  return LINK_WORD.test(
    word.replace(
      new RegExp(TOLERANT, 'g'),
      (...m) => lookup(placeholderOf(m as unknown as RegExpMatchArray)) ?? '',
    ),
  );
}

function urlRegions(text: string, lookup: Lookup): [number, number][] {
  const regions = [...text.matchAll(LINK_TARGET)].map((m): [number, number] => [
    m.index,
    m.index + m[0].length,
  ]);
  for (const m of text.matchAll(/\S+/g))
    if (LINK_WORD.test(m[0]) || becomesLink(m[0], lookup)) regions.push([m.index, m.index + m[0].length]);
  return regions;
}

/**
 * Restores placeholders in a streamed answer. Text is held back until it is certain that no
 * placeholder or link is cut in half, then released with the real values put back.
 */
export class StreamRestorer {
  private buffer = '';

  constructor(private readonly lookup: Lookup) {}

  push(delta: string, final = false): RestoreResponse {
    this.buffer += delta;
    const cut = final ? this.buffer.length : this.safeCut();
    const ready = this.buffer.slice(0, cut);
    this.buffer = this.buffer.slice(cut);
    return this.restore(ready);
  }

  /** Index up to which the buffer can be released. */
  private safeCut(): number {
    const b = this.buffer;
    let cut = 0;
    for (const m of b.matchAll(/\s+/g)) cut = m.index + m[0].length;
    // "PERSON" + space could still become "PERSON 1".
    const pending = new RegExp(`\\S*(?:${TYPES})\\s+$`).exec(b.slice(0, cut));
    if (pending) cut = pending.index;
    // An open link target or tag may continue after the space.
    const head = b.slice(0, cut);
    const open = /\]\([^)\n]*$|\]:\s*$|<[a-z!/][^>\n]*$/i.exec(head);
    return open ? open.index : cut;
  }

  private restore(text: string): RestoreResponse {
    const segments: RestoreSegment[] = [];
    const add = (s: RestoreSegment) => {
      const last = segments.at(-1);
      if (!s.text) return;
      if (last && !last.placeholder && !last.unrestored && !s.placeholder && !s.unrestored)
        last.text += s.text;
      else segments.push({ ...s });
    };
    const regions = urlRegions(text, this.lookup);
    const unrestored: string[] = [];
    let at = 0;
    for (const m of text.matchAll(new RegExp(TOLERANT, 'g'))) {
      const placeholder = placeholderOf(m);
      const end = m.index + m[0].length;
      add({ text: text.slice(at, m.index) });
      at = end;
      const inUrl = regions.some(([from, to]) => m.index < to && end > from);
      const value = inUrl ? undefined : this.lookup(placeholder);
      if (value !== undefined) add({ text: value, placeholder });
      else {
        unrestored.push(placeholder);
        add({ text: m[0], unrestored: inUrl ? 'url' : 'unknown' });
      }
    }
    add({ text: text.slice(at) });
    return { text: segments.map((s) => s.text).join(''), unrestored, segments };
  }
}

export function restoreAll(text: string, lookup: Lookup): RestoreResponse {
  return new StreamRestorer(lookup).push(text, true);
}
