'use strict';
const fs = require('fs');
const path = require('path');
const { ipcMain, dialog } = require('electron');
const { parseWorkbook, diffInventory } = require('../services/excel-importer');
const { ConfigManager } = require('../services/config-manager');
const { str, id, bool, obj } = require('../security');

/**
 * Config + Excel import IPC.
 * Import flow (safe, two-phase): preview parses + diffs WITHOUT touching the
 * stored configuration; the parsed inventory is kept in main-process memory
 * under a preview id. Commit backs up the old config, stores any new
 * credentials in the credential manager, then atomically writes the new
 * config. API keys are never included in anything returned to the renderer.
 */
function registerConfigIpc(ctx) {
  const { configManager, credentialManager, settingsManager, getWindow } = ctx;
  const pending = new Map(); // previewId -> parsed

  function makePreview(parsed) {
    const previewId = `pv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pending.set(previewId, parsed);
    const existingKeys = credentialManager.allKeys();
    const diff = diffInventory(configManager.load(), parsed, existingKeys);
    return {
      previewId,
      sourceFile: parsed.sourceFile,
      sheetName: parsed.sheetName,
      summary: diff.summary,
      sections: {
        newProviders: diff.newProviders, updatedProviders: diff.updatedProviders,
        newModels: diff.newModels, updatedModels: diff.updatedModels,
        removedModels: diff.removedModels, unchangedModels: diff.unchangedModels,
        unsupportedProviders: diff.unsupportedProviders, credentialsUpdated: diff.credentialsUpdated,
        warnings: diff.warnings,
      },
      hasRemovals: diff.removedModels.length > 0,
    };
  }

  ipcMain.handle('config:get', () => ConfigManager.publicConfig(configManager.load()));

  ipcMain.handle('config:importPreview', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Import provider workbook',
      properties: ['openFile'],
      filters: [{ name: 'Excel workbooks', extensions: ['xlsx', 'xls'] }],
    });
    if (res.canceled || !res.filePaths.length) return { cancelled: true };
    const file = res.filePaths[0];
    const parsed = parseWorkbook(fs.readFileSync(file), path.basename(file));
    return makePreview(parsed);
  });

  ipcMain.handle('config:importPreviewPath', (_e, payload) => {
    obj(payload);
    const file = str(payload.path, { max: 1000, name: 'path' });
    const parsed = parseWorkbook(fs.readFileSync(file), path.basename(file));
    return makePreview(parsed);
  });

  ipcMain.handle('config:importCommit', (_e, payload) => {
    obj(payload);
    const previewId = id(payload.previewId, 'previewId');
    const parsed = pending.get(previewId);
    if (!parsed) throw new Error('This import preview has expired. Please import the workbook again.');
    const confirmDeactivations = payload.confirmDeactivations === true;
    // Credentials first (empty workbook key never erases a saved key: the
    // parser only yields credentials that were actually present).
    for (const [providerId, key] of Object.entries(parsed.credentials)) {
      if (key) credentialManager.setKey(providerId, key);
    }
    const { config, deactivatedModels, keptRemovedModels } = configManager.commitImport(parsed, { confirmDeactivations });
    pending.delete(previewId);
    return { config: ConfigManager.publicConfig(config), deactivatedModels, keptRemovedModels };
  });

  ipcMain.handle('config:importCancel', (_e, payload) => {
    obj(payload); pending.delete(id(payload.previewId, 'previewId')); return { ok: true };
  });

  ipcMain.handle('config:backups', () => configManager.listBackups());
  ipcMain.handle('config:restore', (_e, payload) => {
    obj(payload);
    return ConfigManager.publicConfig(configManager.restoreBackup(str(payload.name, { max: 200, name: 'name' })));
  });
  ipcMain.handle('config:export', async () => {
    const win = getWindow();
    const res = await dialog.showSaveDialog(win, {
      title: 'Export provider configuration (no credentials)',
      defaultPath: 'image-providers-export.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { cancelled: true };
    fs.writeFileSync(res.filePath, JSON.stringify(ConfigManager.publicConfig(configManager.load()), null, 2));
    return { ok: true, path: res.filePath };
  });

  ipcMain.handle('providers:setEnabled', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId'); const enabled = bool(payload.enabled, 'enabled');
    return ConfigManager.publicConfig(configManager.update((cfg) => {
      const p = cfg.providers.find((x) => x.id === pid); if (p) p.enabled = enabled;
    }));
  });
  ipcMain.handle('models:setEnabled', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId'); const mid = id(payload.modelId, 'modelId'); const enabled = bool(payload.enabled, 'enabled');
    return ConfigManager.publicConfig(configManager.update((cfg) => {
      const p = cfg.providers.find((x) => x.id === pid);
      const m = p && (p.models || []).find((x) => x.id === mid); if (m) m.enabled = enabled;
    }));
  });
  ipcMain.handle('models:add', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId');
    const name = str(payload.name || '', { max: 200, name: 'name' });
    const vendorModelId = str(payload.vendorModelId, { max: 300, name: 'vendorModelId' });
    const description = payload.description ? str(payload.description, { max: 1000, name: 'description' }) : '';
    return ConfigManager.publicConfig(configManager.addModel(pid, { name, vendorModelId, description }));
  });
  ipcMain.handle('models:delete', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId'); const mid = id(payload.modelId, 'modelId');
    return ConfigManager.publicConfig(configManager.deleteModel(pid, mid));
  });
  ipcMain.handle('models:resetState', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId'); const mid = id(payload.modelId, 'modelId');
    return ConfigManager.publicConfig(configManager.resetModelState(pid, mid));
  });
  ipcMain.handle('vision:describe', async (_e, payload) => {
    obj(payload);
    // One image (legacy) or up to 4 reference images.
    const rawUrls = Array.isArray(payload.imageDataUrls) && payload.imageDataUrls.length
      ? payload.imageDataUrls.slice(0, 4)
      : [payload.imageDataUrl];
    const imageDataUrls = rawUrls.map((u) => str(u, { max: 14000000, name: 'imageDataUrl' }));
    for (const u of imageDataUrls) {
      if (!/^data:image\/(png|jpe?g|webp);base64,/i.test(u)) throw new Error('Reference images must be PNG, JPG or WebP images.');
    }
    const userPrompt = payload.prompt ? str(payload.prompt, { max: 4000, name: 'prompt' }) : '';
    const mode = payload.mode === 'edit' ? 'edit' : 'describe';
    const { describeReference } = require('../services/vision-service');
    try {
      const out = await describeReference({
        config: configManager.load(),
        getKey: (pid) => credentialManager.getKey(pid),
        imageDataUrls, userPrompt, mode,
      });
      return { ok: true, ...out };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code || 'VISION_FAILED', diagnostic: e.diagnostic || '' };
    }
  });
  ipcMain.handle('vision:transcribe', async (_e, payload) => {
    obj(payload);
    const audio = str(payload.audio, { max: 8000000, name: 'audio' });
    const format = payload.format === 'wav' ? 'wav' : 'wav';
    const { transcribeAudio } = require('../services/vision-service');
    try {
      const out = await transcribeAudio({
        config: configManager.load(),
        getKey: (pid) => credentialManager.getKey(pid),
        audioBase64: audio,
        format,
      });
      return { ok: true, ...out };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code || 'TRANSCRIBE_FAILED', diagnostic: e.diagnostic || '' };
    }
  });
  ipcMain.handle('vision:enhance', async (_e, payload) => {
    obj(payload);
    const userPrompt = str(payload.prompt, { max: 4000, name: 'prompt' });
    const category = payload.category ? str(payload.category, { max: 40, name: 'category' }) : '';
    const { enhancePrompt } = require('../services/vision-service');
    try {
      const out = await enhancePrompt({
        config: configManager.load(),
        getKey: (pid) => credentialManager.getKey(pid),
        userPrompt,
        category,
      });
      return { ok: true, ...out };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code || 'ENHANCE_FAILED', diagnostic: e.diagnostic || '' };
    }
  });
  ipcMain.handle('providers:setApiKey', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId');
    const key = str(payload.apiKey, { max: 2000, name: 'apiKey' });
    if (key) credentialManager.setKey(pid, key);
    return { ok: true, hasApiKey: credentialManager.hasKey(pid), secure: credentialManager.isSecure(pid) };
  });
  ipcMain.handle('providers:credentialStatus', (_e, payload) => {
    obj(payload);
    const pid = id(payload.providerId, 'providerId');
    return { hasApiKey: credentialManager.hasKey(pid), secure: credentialManager.isSecure(pid) };
  });
  ipcMain.handle('settings:get', () => settingsManager.getAll());
  ipcMain.handle('settings:set', (_e, payload) => {
    obj(payload);
    const allowed = ['defaultProviderId', 'defaultModelId', 'defaultAspectRatio', 'saveDirectory', 'theme', 'animations', 'watchExcelEnabled', 'watchExcelPath'];
    const patch = {};
    for (const k of allowed) if (k in payload) patch[k] = payload[k];
    return settingsManager.set(patch);
  });
}
module.exports = { registerConfigIpc };
