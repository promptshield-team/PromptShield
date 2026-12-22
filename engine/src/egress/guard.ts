/**
 * The network guard. It replaces global fetch for the whole engine process, so even a library
 * that calls fetch by itself can reach only the hosts below.
 */
export const ALLOWED_HOSTS = {
  anthropic: 'api.anthropic.com',
  openai: 'api.openai.com',
  google: 'generativelanguage.googleapis.com',
} as const;

export const OLLAMA_ORIGIN = 'http://127.0.0.1:11434';

export class EgressError extends Error {
  override name = 'EgressError';
}

const cloudHosts = new Set<string>(Object.values(ALLOWED_HOSTS));

export function assertAllowed(target: string): void {
  const url = new URL(target);
  if (url.origin === OLLAMA_ORIGIN) return;
  if (url.protocol === 'https:' && !url.port && !url.username && cloudHosts.has(url.hostname)) return;
  throw new EgressError(`Blocked a connection to ${url.host}: it is not on the allow-list.`);
}

const realFetch = globalThis.fetch;

export const guardedFetch: typeof fetch = (input, init) => {
  assertAllowed(input instanceof Request ? input.url : String(input));
  // A redirect could lead off the allow-list, so it is an error.
  return realFetch(input, { ...init, redirect: 'error' });
};

export function installNetworkGuard(): void {
  globalThis.fetch = guardedFetch;
}
