import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CloudProvider, Tag } from '@promptshield/engine/contracts';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  Tray,
} from 'electron';
import { EngineClient } from './engine-client';
import { saveApiKey } from './secrets';

const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const ROOT = join(import.meta.dirname, '../../..');
const PROVIDERS: CloudProvider[] = ['anthropic', 'openai', 'google'];

const engine = new EngineClient();
let main: BrowserWindow | undefined;
let bar: BrowserWindow | undefined;
let tray: Tray | undefined;
let shortcut = '';
let quitting = false;

app.setName('PromptShield');
if (process.env.PROMPTSHIELD_DATA_DIR) app.setPath('userData', process.env.PROMPTSHIELD_DATA_DIR);

function load(window: BrowserWindow, view: string): void {
  if (DEV_URL) void window.loadURL(`${DEV_URL}#${view}`);
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: view });
}

const webPreferences = {
  preload: join(import.meta.dirname, '../preload/index.cjs'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
};

function createMain(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'PromptShield',
    backgroundColor: '#f7f8fb',
    webPreferences,
  });
  // Closing hides the window: the app stays in the menu bar.
  window.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    window.hide();
  });
  load(window, 'main');
  return window;
}

function createBar(): BrowserWindow {
  const window = new BrowserWindow({
    width: 760,
    height: 330,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences,
  });
  window.setAlwaysOnTop(true, 'floating');
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.on('blur', () => window.hide());
  load(window, 'bar');
  return window;
}

function toggleBar(): void {
  if (!bar) return;
  if (bar.isVisible()) {
    bar.hide();
    return;
  }
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  bar.setPosition(
    Math.round(workArea.x + (workArea.width - 760) / 2),
    Math.round(workArea.y + workArea.height * 0.2),
  );
  bar.show();
  bar.webContents.send('bar:shown');
}

function showMain(requestId?: string): void {
  main?.show();
  main?.focus();
  if (requestId) main?.webContents.send('request:open', requestId);
}

/** The renderer has no network access: besides the policy in the page, every request is checked here. */
function lockDown(): void {
  const s = session.defaultSession;
  s.webRequest.onBeforeRequest((details, done) => {
    const dev = DEV_URL && new URL(details.url).host === new URL(DEV_URL).host;
    done({ cancel: !(dev || /^(?:file|devtools|chrome-extension|data|blob):/.test(details.url)) });
  });
  s.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.on('will-attach-webview', (e) => e.preventDefault());
  });
}

function handleIpc(): void {
  const parse = (r: { status: number; body: string }) => ({ ok: r.status < 400, body: r.body });

  ipcMain.handle('api', async (_e, method: unknown, path: unknown, body: unknown) => {
    if (
      typeof path !== 'string' ||
      !path.startsWith('/v1/') ||
      !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method as string)
    ) {
      return { ok: false, body: JSON.stringify({ error: 'Invalid call' }) };
    }
    return parse(await engine.call({ type: 'api', method: method as string, path, body }));
  });
  // Only the system dialog can authorize a folder. The renderer cannot name one.
  ipcMain.handle('folder:add', async () => {
    const picked = await dialog.showOpenDialog(main!, {
      properties: ['openDirectory'],
      buttonLabel: 'Allow PromptShield to read',
    });
    if (picked.canceled || !picked.filePaths[0]) return { ok: true, body: 'null' };
    return parse(await engine.call({ type: 'addFolder', path: picked.filePaths[0], tag: 'internal' }));
  });
  ipcMain.handle('folder:demo', async () => {
    const demo: [string, Tag][] = [
      ['hr/policies', 'public'],
      ['hr/templates', 'public'],
      ['hr/requests', 'internal'],
      ['hr/medical-reports', 'private'],
      ['vendors', 'internal'],
      ['code/payroll-service', 'internal'],
    ];
    let last = { ok: true, body: 'null' };
    for (const [path, tag] of demo)
      last = parse(await engine.call({ type: 'addFolder', path: join(ROOT, 'testdata', path), tag }));
    return last;
  });
  ipcMain.handle('key:set', async (_e, provider: CloudProvider, key: unknown) => {
    if (!PROVIDERS.includes(provider) || typeof key !== 'string')
      return { ok: false, body: '{"error":"Invalid key"}' };
    const value = key.trim() || undefined;
    await saveApiKey(provider, value);
    return parse(await engine.call({ type: 'setKey', provider, ...(value ? { key: value } : {}) }));
  });
  ipcMain.handle('receipts:export', async (_e, format: unknown) => {
    const kind = format === 'csv' ? 'csv' : 'json';
    const target = await dialog.showSaveDialog(main!, { defaultPath: `promptshield-receipts.${kind}` });
    if (target.canceled || !target.filePath) return { ok: true, body: 'null' };
    const data = await engine.call({
      type: 'api',
      method: 'GET',
      path: `/v1/receipts/export?format=${kind}`,
    });
    if (data.status < 400) writeFileSync(target.filePath, data.body);
    return { ok: data.status < 400, body: JSON.stringify(target.filePath) };
  });
  ipcMain.handle('app:info', () => ({
    shortcut,
    demoData: existsSync(join(ROOT, 'testdata/hr')),
    engineError: engine.error,
  }));
  ipcMain.on('bar:hide', () => bar?.hide());
  ipcMain.on('request:show', (_e, id: unknown) => {
    bar?.hide();
    if (typeof id === 'string') showMain(id);
  });
}

function createTray(): void {
  const icon = nativeImage.createFromPath(join(import.meta.dirname, '../../resources/trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('PromptShield');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Ask (${shortcut})`, click: toggleBar },
      { label: 'Open PromptShield', click: () => showMain() },
      { type: 'separator' },
      { label: 'Quit', role: 'quit' },
    ]),
  );
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showMain());
  app.on('activate', () => showMain());
  app.on('before-quit', () => (quitting = true));
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    engine.stop();
  });
  void app.whenReady().then(async () => {
    lockDown();
    try {
      await engine.start(join(ROOT, 'models'));
    } catch (e) {
      engine.error = e instanceof Error ? e.message : String(e);
    }
    handleIpc();
    // Another app may already own Alt+Space, so there is a second choice.
    shortcut =
      ['Alt+Space', 'Control+Shift+Space'].find((keys) => globalShortcut.register(keys, toggleBar)) ?? '';
    main = createMain();
    bar = createBar();
    createTray();
  });
}
