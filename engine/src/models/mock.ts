import type { ChatMessage, Change, Inference } from '../contracts';
import clues from './clues.json';
import type { EditProposal, LocalModel } from './local-model';

const any = (list: string[]) => [...list].sort((a, b) => b.length - a.length).join('|');
const JOB = any(clues.occupations);
const HEALTH = any(clues.health);

const REASON = new RegExp(
  `,?\\s*\\b(?:after|because of|due to|following)\\s+(?:(?:her|his|their|my|an?|the)\\s+)?[^.,;\\n]*?\\b(?:${HEALTH})\\b[^.,;\\n]*`,
  'gi',
);
const AGED_JOB = new RegExp(`\\b(an?|the)\\s+\\d{2}[- ]year[- ]old\\s+(?:${JOB})\\b`, 'gi');

const all = (text: string, re: RegExp) => [...new Set([...text.matchAll(re)].map((m) => m[0].trim()))];

/**
 * Rule-based stand-in for Gemma, for unit tests and machines without Ollama. It follows word
 * lists, so it finds only the clues listed in clues.json. The UI always labels it as a mock.
 */
export class MockLocalModel implements LocalModel {
  readonly name = 'Mock local model';
  readonly isMock = true;

  guess(text: string): Promise<Inference[]> {
    const out: Inference[] = [];
    const add = (attribute: string, guess: string, confidence: Inference['confidence'], evidence: string[]) => {
      if (evidence.length) out.push({ attribute, guess, confidence, evidence });
    };
    const ages = [...text.matchAll(/\b(\d{2})[- ]year[- ]old\b|\baged (\d{2})\b/gi)];
    if (ages[0]) add('Age', `about ${ages[0][1] ?? ages[0][2]}`, 'high', [...new Set(ages.map((m) => m[0]))]);
    const jobs = all(text, new RegExp(`\\b(?:${JOB})\\b`, 'gi'));
    add('Occupation', jobs.join(', '), 'high', jobs);
    const reasons = all(text, REASON).map((r) => r.replace(/^,\s*/, ''));
    const health = reasons.length ? reasons : all(text, new RegExp(`\\b(?:${HEALTH})\\b`, 'gi'));
    add('Health', 'possible serious condition', 'medium', health);
    const family = all(text, new RegExp(`\\b(?:${any(clues.family)})\\b`, 'gi'));
    add('Family', family.join(', '), 'high', family);
    const places = all(text, new RegExp(`(?<![\\p{L}])(?:${any(clues.places)})(?![\\p{L}])`, 'gu'));
    add('Location', places.join(', '), 'medium', places);
    const she = all(text, /\b(?:she|her|hers)\b/gi);
    const he = all(text, /\b(?:he|his|him)\b/gi);
    if (she.length > he.length) add('Sex', 'female', 'high', she.slice(0, 1));
    else if (he.length > she.length) add('Sex', 'male', 'high', he.slice(0, 1));
    return Promise.resolve(out);
  }

  proposeEdits(_task: string, text: string, open: Inference[]): Promise<EditProposal> {
    const edits: Change[] = [];
    const has = (attribute: string) => open.some((i) => i.attribute === attribute);
    if (has('Health')) for (const from of new Set([...text.matchAll(REASON)].map((m) => m[0]))) edits.push({ from, to: null });
    if (has('Age') || has('Occupation')) {
      for (const m of text.matchAll(AGED_JOB)) {
        const article = /^the/i.test(m[1]!) ? 'the' : 'an';
        edits.push({ from: m[0], to: `${/^[A-Z]/.test(m[0]) ? article[0]!.toUpperCase() + article.slice(1) : article} employee` });
      }
      const rest = edits.reduce((t, e) => t.replaceAll(e.from, ''), text);
      for (const from of all(rest, /\b\d{2}[- ]year[- ]old\s|,?\s*\baged \d{2}\b/gi)) edits.push({ from, to: null });
      for (const from of all(rest, new RegExp(`\\b(?:an?\\s+)?(?:${JOB})\\b`, 'gi'))) {
        edits.push({ from, to: /^an?\s/i.test(from) ? 'an employee' : 'employee' });
      }
    }
    for (const attribute of ['Family', 'Location']) {
      for (const from of open.find((i) => i.attribute === attribute)?.evidence ?? []) {
        edits.push({ from, to: attribute === 'Location' ? 'a city' : null });
      }
    }
    return Promise.resolve({ edits, keep: has('Sex') ? ['Sex'] : [] });
  }

  async *answer(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<string> {
    const user = messages.at(-1)?.content ?? '';
    const context = user.split(/\n+Context:\n/)[1]?.trim();
    const text = context
      ? `[Mock local model] No language model is running, so here is the passage that matches your question best:\n\n${context
          .split(/\n(?=Source \d+)/)[0]!
          .slice(0, 900)}`
      : '[Mock local model] No language model is running and no matching file was found. Install Ollama to get real local answers.';
    for (const word of text.match(/\S+\s*/g) ?? []) {
      if (signal?.aborted) return;
      yield word;
      await new Promise((r) => setTimeout(r, 8));
    }
  }
}
