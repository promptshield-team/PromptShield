import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CloudProvider } from '@promptshield/engine/contracts';
import { app, safeStorage } from 'electron';

interface Secrets {
  vaultKey: string;
  apiKeys: Partial<Record<CloudProvider, string>>;
}

const file = () => join(app.getPath('userData'), 'secrets.bin');

async function save(secrets: Secrets): Promise<void> {
  const temp = `${file()}.tmp`;
  writeFileSync(temp, await safeStorage.encryptStringAsync(JSON.stringify(secrets)), { mode: 0o600 });
  renameSync(temp, file());
}

/** The vault key and the API keys, encrypted with a key that the OS keychain holds. */
export async function loadSecrets(): Promise<Secrets> {
  if (!(await safeStorage.isAsyncEncryptionAvailable()))
    throw new Error('The system keychain is not available, so PromptShield cannot protect its vault.');
  if (!existsSync(file())) await save({ vaultKey: randomBytes(32).toString('base64'), apiKeys: {} });
  return JSON.parse((await safeStorage.decryptStringAsync(readFileSync(file()))).result) as Secrets;
}

export async function saveApiKey(provider: CloudProvider, key: string | undefined): Promise<void> {
  const secrets = await loadSecrets();
  await save({ ...secrets, apiKeys: { ...secrets.apiKeys, [provider]: key } });
}
