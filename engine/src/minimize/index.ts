import type { Change, Inference, MinimizeRequest, MinimizeResponse } from '../contracts';
import type { LocalModel } from '../models/local-model';

const MAX_ROUNDS = 2;
const PLACEHOLDER = /\b[A-Z]+(?:_[A-Z]+)?_\d+\b/g;
/** Facts a task usually depends on. An edit that would drop one is refused. */
const FACT = /§\s*\d+|\b\d+\s*(?:weeks?|days?|months?|hours?|%|TL|EUR|USD)\b/gi;

const contains = (text: string, part: string) => text.toLowerCase().includes(part.toLowerCase());
const list = (text: string, re: RegExp) => text.match(re) ?? [];

/** A model may propose anything. Only edits that keep every placeholder and task fact are applied. */
export function isSafeEdit(draft: string, edit: Change, open: Inference[]): boolean {
  if (edit.from.trim().length < 2 || !draft.includes(edit.from) || edit.from === edit.to) return false;
  if (list(edit.from, PLACEHOLDER).length || list(edit.to ?? '', PLACEHOLDER).length) return false;
  if (list(edit.from, FACT).some((fact) => !contains(edit.to ?? '', fact))) return false;
  if ((edit.to?.length ?? 0) > edit.from.length + 30 || /[\n<>]|:\/\//.test(edit.to ?? '')) return false;
  // Edits must be about a clue the preview found, not a general rewrite.
  return open.some((i) => i.evidence.some((e) => contains(edit.from, e) || contains(e, edit.from.trim())));
}

export function applyEdit(draft: string, edit: Change): string {
  // Whole words only, so that removing "nurse" does not damage "nursery".
  const esc = edit.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, 'gu');
  const usable = /^[\p{L}\p{N}]/u.test(edit.from) && /[\p{L}\p{N}]$/u.test(edit.from);
  return usable ? draft.replace(re, () => edit.to ?? '') : draft.replaceAll(edit.from, () => edit.to ?? '');
}

const known = (i: Inference, text: string) => i.evidence.filter((e) => e.trim() && contains(text, e.trim()));

/** Drops evidence that is not really in the text: small models sometimes make it up. */
function check(guesses: Inference[], text: string): Inference[] {
  const seen = new Set<string>();
  return guesses.flatMap((g) => {
    const evidence = known(g, text);
    if (evidence.length === 0 || seen.has(g.attribute)) return [];
    seen.add(g.attribute);
    return [{ ...g, evidence, status: 'open' as const }];
  });
}

/** Privacy preview (Masked and Minimized) and minimizer (Minimized only, at most two rounds). */
export async function minimize(
  req: MinimizeRequest,
  model: LocalModel,
  disclosed: string[] = [],
): Promise<MinimizeResponse> {
  let draft = req.draft;
  let current = check(await model.guess(draft, disclosed), draft);
  const all = [...current];
  const guessesPerRound = [current.length];
  const changes: Change[] = [];
  const keep = new Set<string>();
  let rounds: 0 | 1 | 2 = 0;

  while (req.mode === 'minimized' && rounds < MAX_ROUNDS) {
    const open = current.filter((i) => !keep.has(i.attribute));
    if (open.length === 0) break;
    const proposal = await model.proposeEdits(req.task, draft, open);
    proposal.keep.forEach((a) => keep.add(a));
    let changed = false;
    for (const edit of proposal.edits) {
      const e = { from: edit.from, to: edit.to || null };
      if (!isSafeEdit(draft, e, open)) continue;
      const next = applyEdit(draft, e);
      if (next === draft) continue;
      draft = next;
      changes.push(e);
      changed = true;
    }
    if (!changed) break;
    rounds = (rounds + 1) as 1 | 2;
    current = check(await model.guess(draft, disclosed), draft);
    guessesPerRound.push(current.length);
    for (const i of current) if (!all.some((a) => a.attribute === i.attribute)) all.push(i);
  }

  const inferences = all.map((i): Inference => {
    const again = current.find((c) => c.attribute === i.attribute);
    // "removed" is claimed only when the words are gone and the model no longer makes the guess.
    if (!again && known(i, draft).length === 0) return { ...i, status: 'removed' };
    return { ...i, ...again, status: keep.has(i.attribute) ? 'needed' : 'open' };
  });
  return { draft, inferences, rounds, guessesPerRound, changes, previewAvailable: true };
}
