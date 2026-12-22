import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Egress, assertAllowed } from '../src/egress';
import { route } from '../src/router';

const ROOT = join(import.meta.dirname, '../..');
const NETWORK =
  /from\s+['"](?:node:)?(?:https?|http2|net|tls|dgram|dns|undici|axios|got|node-fetch|ws|openai|@anthropic-ai\/sdk|@google\/genai)(?:\/[^'"]*)?['"]|import\(\s*['"](?:node:)?(?:https?|http2|net|tls|undici|openai|@anthropic-ai\/sdk|@google\/genai)|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\bnet\.request\b|\ballowRemoteModels\s*=\s*true/;

describe('rule 1: only engine/src/egress may touch the network', () => {
  const files = ['engine/src', 'desktop/src', 'eval/src'].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => join(dir, f)),
  );
  it('looks at the whole code base', () => expect(files.length).toBeGreaterThan(20));
  it('no other module uses a network client', () => {
    const offenders = files
      .filter((f) => !f.startsWith(join('engine', 'src', 'egress') + sep))
      .filter((f) => NETWORK.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('egress', () => {
  it.each(['https://api.anthropic.com/v1/messages', 'http://127.0.0.1:11434/api/chat'])('allows %s', (u) =>
    expect(() => assertAllowed(u)).not.toThrow(),
  );
  it.each([
    'https://evil.example/',
    'http://api.anthropic.com/',
    'https://api.anthropic.com.evil.example/',
    'https://api.anthropic.com:8443/',
    'https://x@api.openai.com/',
    'http://127.0.0.1:1234/',
    'http://localhost:11434/',
  ])('blocks %s', (u) => expect(() => assertAllowed(u)).toThrow('allow-list'));

  it.each(['simulated', 'standin', 'anthropic'] as const)(
    'refuses %s for a Local only request',
    async (provider) => {
      const egress = new Egress(() => 'key');
      egress.markLocalOnly('r');
      const stream = egress.send({ requestId: 'r', provider, model: '', messages: [] });
      await expect(stream[Symbol.asyncIterator]().next()).rejects.toThrow('Local only');
    },
  );
});

describe('router', () => {
  it('a Private source forces Local only', () =>
    expect(route('minimized', [{ tag: 'public' }, { tag: 'private' }], false)).toMatchObject({
      mode: 'local',
      forced: expect.any(String) as string,
    }));
  it('a secret that cannot be masked forces Local only', () =>
    expect(route('masked', [], true).mode).toBe('local'));
  it('otherwise the chosen mode applies', () =>
    expect(route('masked', [{ tag: 'internal' }], false)).toEqual({ mode: 'masked' }));
});
