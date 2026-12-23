import type { Change, Inference, MinimizeRequest, MinimizeResponse } from '../contracts';
import type { LocalModel } from '../models/local-model';
import { compactChanges } from './changes';
import { mentions, wholeWords } from './text';

export { mentions } from './text';

const MAX_ROUNDS = 2;
const PLACEHOLDER = /\b[A-Z]+(?:_[A-Z]+)?_\d+\b/g;
/** Facts a task usually depends on. An edit that would drop one is refused. */
const FACT = /§\s*\d+|\b\d+\s*(?:weeks?|days?|months?|hours?|%|TL|EUR|USD)\b/gi;
/** A sentence that stops in the middle, such as "lives in." */
const CUT_OFF = /\b(?:an?|the|in|at|from|of|with|and|or|to|by|for|because|after)\s*[.,;]?$/i;

const list = (text: string, re: RegExp): string[] => text.match(re) ?? [];

/** The same placeholders in the same order. Only an employer may be left out: that reveals less. */
function keepsPlaceholders(from: string, to: string): boolean {
  const left = list(to, PLACEHOLDER);
  for (const p of list(from, PLACEHOLDER)) {
    if (left[0] === p) left.shift();
    else if (!p.startsWith('ORG_')) return false;
  }
  return left.length === 0;
}

/** A model may propose anything. Only edits that keep every placeholder and task fact are applied. */
export function isSafeEdit(draft: string, edit: Change, open: Inference[]): boolean {
  const to = edit.to ?? '';
  if (edit.from.trim().length < 2 || !draft.includes(edit.from) || edit.from === to) return false;
  if (!keepsPlaceholders(edit.from, to)) return false;
  // A salary is a clue and not a fact the task needs.
  const income = open.filter((i) => i.attribute === 'Income').flatMap((i) => i.evidence);
  const facts = list(edit.from, FACT).filter((fact) => !income.some((e) => mentions(e, fact)));
  if (facts.some((fact) => !mentions(to, fact))) return false;
  if (list(to, /\d+/g).some((n) => !list(edit.from, /\d+/g).includes(n))) return false;
  if (to.length > edit.from.length + 30 || /[\n<>]|:\/\//.test(to)) return false;
  if (CUT_OFF.test(to) && !CUT_OFF.test(edit.from)) return false;
  // Edits must be about a clue the preview found, not a general rewrite.
  return open.some((i) => i.evidence.some((e) => mentions(edit.from, e) || mentions(e, edit.from)));
}

/** Whole words only, so that removing "nurse" does not damage "nursery". */
export const applyEdit = (draft: string, edit: Change): string =>
  draft.replace(wholeWords(edit.from, 'gu'), () => edit.to ?? '');

const known = (i: Inference, text: string) => i.evidence.filter((e) => mentions(text, e));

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
  const keep = new Set<string>();
  const isPrivate = (words: string) => !mentions(req.publicText ?? '', words);
  let rounds: 0 | 1 | 2 = 0;

  while (req.mode === 'minimized' && rounds < MAX_ROUNDS) {
    const open = current
      .filter((i) => !keep.has(i.attribute))
      .map((i) => ({ ...i, evidence: i.evidence.filter(isPrivate) }))
      .filter((i) => i.evidence.length > 0);
    if (open.length === 0) break;
    const proposal = await model.proposeEdits(req.task, draft, open);
    proposal.keep.forEach((a) => keep.add(a));
    const before = draft;
    for (const edit of proposal.edits) {
      const e = { from: edit.from, to: edit.to || null };
      if (isSafeEdit(draft, e, open)) draft = applyEdit(draft, e);
    }
    if (draft === before) break;
    rounds = (rounds + 1) as 1 | 2;
    current = check(await model.guess(draft, disclosed), draft);
    guessesPerRound.push(current.length);
    for (const i of current) if (!all.some((a) => a.attribute === i.attribute)) all.push(i);
  }

  const inferences = all.map((i): Inference => {
    const again = current.find((c) => c.attribute === i.attribute);
    // "removed" is claimed only when the words are gone and the model no longer makes the guess.
    if (!again && known(i, draft).length === 0) return { ...i, status: 'removed' };
    const left = { ...i, ...again };
    const needed = keep.has(i.attribute) || !left.evidence.some(isPrivate);
    return { ...left, status: needed ? 'needed' : 'open' };
  });
  // A clue that is still in the text counts, even when the model did not repeat its guess.
  if (rounds > 0) guessesPerRound[rounds] = inferences.filter((i) => i.status !== 'removed').length;
  return {
    draft,
    inferences,
    rounds,
    guessesPerRound,
    changes: compactChanges(req.draft, draft),
    previewAvailable: true,
  };
}
