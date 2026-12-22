import type { Change } from '../contracts';
import { diffWords } from '../pipeline/diff';
import { wholeWords } from './text';

const PLACEHOLDER = /[A-Z]+(?:_[A-Z]+)?_\d+/;
const count = (text: string, part: string) => [...text.matchAll(wholeWords(part, 'gu'))].length;
const apply = (text: string, c: Change) => text.replace(wholeWords(c.from, 'gu'), () => c.to ?? '');

/**
 * Turns the rewritten draft into the shortest list of changes that produces it, so that the user
 * can put back one clue at a time. An edit never adds or removes a line, so lines are compared
 * one by one. A change that would also match elsewhere gets a neighbouring word added to it.
 */
export function compactChanges(before: string, after: string): Change[] {
  if (before === after) return [];
  const old = before.split('\n');
  const now = after.split('\n');
  const changes = old.flatMap((line, i) => (line === now[i] ? [] : lineChanges(line, now[i]!, before)));
  const result = changes.reduce(apply, before);
  if (result === after) return changes;
  return old.flatMap((line, i) => (line === now[i] ? [] : [{ from: line, to: now[i] || null }]));
}

function lineChanges(line: string, now: string, whole: string): Change[] {
  const parts = diffWords(line, now);
  const changes: Change[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]!.op === 'same') continue;
    let from = '';
    let to = '';
    for (; parts[i] && parts[i]!.op !== 'same'; i++) {
      if (parts[i]!.op === 'removed') from += parts[i]!.text;
      else to += parts[i]!.text;
    }
    // parts[i] is now the unchanged text after this change, and parts[left] the text before it.
    const left = parts.slice(0, i).findLastIndex((p) => p.op === 'same');
    let l = left >= 0 ? parts[left]!.text : '';
    let r = parts[i]?.text ?? '';
    while (from.trim().length < 2 || count(whole, from) !== 1) {
      const a = /\S+\s*$/.exec(l)?.[0];
      const b = /^\s*\S+/.exec(r)?.[0];
      if (!a && !b) break;
      const useLeft = a !== undefined && (b === undefined || !PLACEHOLDER.test(a) || PLACEHOLDER.test(b));
      if (useLeft) {
        from = a + from;
        to = a + to;
        l = l.slice(0, -a.length);
      } else {
        from += b;
        to += b;
        r = r.slice(b!.length);
      }
    }
    changes.push({ from, to: to || null });
  }
  return changes;
}
