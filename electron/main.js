'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, protocol, safeStorage, dialog, net, Menu, session } = require('electron');
const { pathToFileURL } = require('url');
const { ConfigManager } = require('./services/config-manager');
const { CredentialManager } = require('./services/credential-manager');
const { HistoryService } = require('./services/history-service');
const { ImageService } = require('./services/image-service');
const { SettingsManager } = require('./services/settings-manager');
const { GenerationService } = require('./services/generation-service');
const { maybeSeedBundledWorkbook } = require('./services/seed-service');
const { registerConfigIpc } = require('./ipc/config-ipc');
const { registerGenerationIpc } = require('./ipc/generation-ipc');
const { registerFileIpc } = require('./ipc/file-ipc');
const { ipcMain } = require('electron');

protocol.registerSchemesAsPrivileged([
  { scheme: 'pixai-img', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let win = null;
let services = null;
let watcher = null;
let watchDebounce = null;

function buildServices() {
  const userData = app.getPath('userData');
  for (const sub of ['config', 'credentials', 'database', 'generated-images', 'logs', 'settings']) {
    fs.mkdirSync(path.join(userData, sub), { recursive: true });
  }
  const configManager = new ConfigManager(userData);
  const credentialManager = new CredentialManager(path.join(userData, 'credentials'), safeStorage);
  // First-run seeding: a packaged install can carry the workbook inside
  // it (electron-builder extraResources). If this install has no
  // providers yet, load them — models and API keys included — from that
  // bundled copy, once. Installs that already have providers (Ray's own
  // laptop) are untouched, and in dev the seed is the workbook at the
  // project root, the same file `npm run import` uses.
  const seedPath = app.isPackaged
    ? path.join(process.resourcesPath, 'seed-workbook.xlsx')
    : path.join(__dirname, '..', 'FabrixAPI1.xlsx');
  maybeSeedBundledWorkbook({
    configManager,
    credentialManager,
    seedPath,
    markerPath: path.join(userData, 'config', '.seeded-from-bundled-workbook'),
    log: (m) => console.log(`[PixAi] ${m}`),
  });
  const historyService = new HistoryService(userData);
  const settingsManager = new SettingsManager(userData);
  // Generated images belong in the user's Documents folder (PixAi Images),
  // unless Settings overrides the save location. One-time, non-destructive
  // migration: copy anything generated into the old app-data folder across,
  // so existing history thumbnails keep working.
  const settings = settingsManager.getAll();
  const imagesDir = (settings.saveDirectory && settings.saveDirectory.trim())
    || path.join(app.getPath('documents'), 'PixAi Images');
  const imageService = new ImageService(userData, imagesDir);
  const legacyDir = path.join(userData, 'generated-images');
  if (path.resolve(legacyDir) !== path.resolve(imagesDir) && fs.existsSync(legacyDir)) {
    for (const name of fs.readdirSync(legacyDir)) {
      const dest = path.join(imagesDir, name);
      if (!fs.existsSync(dest)) { try { fs.copyFileSync(path.join(legacyDir, name), dest); } catch { /* best-effort */ } }
    }
  }
  const generationService = new GenerationService({ configManager, credentialManager, historyService, imageService });
  return { userData, configManager, credentialManager, historyService, imageService, settingsManager, generationService };
}

/** Serve generated images to the renderer from the local folder only. */
function registerImageProtocol(imageDir) {
  protocol.handle('pixai-img', (request) => {
    const name = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
    const full = path.join(imageDir, path.basename(name));
    if (!full.startsWith(imageDir) || !fs.existsSync(full)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });
}

/** Optional: watch a chosen workbook file and ask (never auto-apply) on change. */
function setupWatcher(settingsManager) {
  if (watcher) { watcher.close(); watcher = null; }
  const s = settingsManager.getAll();
  if (!s.watchExcelEnabled || !s.watchExcelPath || !fs.existsSync(s.watchExcelPath)) return;
  let lastSize = fs.statSync(s.watchExcelPath).size;
  watcher = fs.watch(s.watchExcelPath, () => {
    clearTimeout(watchDebounce);
    watchDebounce = setTimeout(() => {
      try {
        const size = fs.statSync(s.watchExcelPath).size;
        if (size === lastSize) return; // still being written / no real change
        lastSize = size;
        if (win && !win.isDestroyed()) win.webContents.send('watch:changed', { path: s.watchExcelPath });
      } catch { /* file mid-save; the next event will fire */ }
    }, 900);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 1100, minHeight: 700,
    backgroundColor: '#0b0b0d',
    autoHideMenuBar: true,
    title: 'PixAi',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const devUrl = process.env.PIXAI_DEV_URL || (app.isPackaged ? null : 'http://localhost:5173');
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  // Voice prompts (Ray): allow the renderer to use the microphone —
  // whichever input Windows has as default (laptop mic, or buds /
  // headset when connected). Nothing else is granted.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media');
  });
  // An explicit menu WITH the standard Edit roles (Ray): without it,
  // text-box shortcuts like Ctrl+Z / Ctrl+Shift+Z / Ctrl+C / Ctrl+V /
  // Ctrl+A are not routed to inputs reliably on Windows. The bar itself
  // stays hidden (autoHideMenuBar on the window) — only the keyboard
  // behaviour matters here.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }],
    },
  ]));
  services = buildServices();
  registerImageProtocol(services.imageService.dir);
  const ctx = { ...services, getWindow: () => win };
  registerConfigIpc(ctx);
  registerGenerationIpc(ctx);
  registerFileIpc(ctx);
  ipcMain.handle('watch:configure', () => { setupWatcher(services.settingsManager); return { ok: true }; });
  ipcMain.handle('watch:pickFile', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose the workbook to watch',
      properties: ['openFile'],
      filters: [{ name: 'Excel workbooks', extensions: ['xlsx', 'xls'] }],
    });
    if (res.canceled || !res.filePaths.length) return { cancelled: true };
    return { ok: true, path: res.filePaths[0] };
  });
  ipcMain.handle('app:version', () => app.getVersion());
  setupWatcher(services.settingsManager);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
