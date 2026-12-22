// Runs a script with the Node inside Electron, so tests use the same runtime and native modules
// as the app. (better-sqlite3 13 crashes on Node 22.12, but works here.)
import { spawnSync } from 'node:child_process';
import electron from 'electron';

const { status } = spawnSync(electron, process.argv.slice(2), {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
process.exit(status ?? 1);
