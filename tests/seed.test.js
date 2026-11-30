import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { maybeSeedBundledWorkbook } = require('../electron/services/seed-service');

function setup({ providers = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixai-seed-'));
  const seedPath = path.join(dir, 'FabrixAPI1.xlsx');
  fs.writeFileSync(seedPath, 'fake-workbook-bytes');
  const markerPath = path.join(dir, 'config', '.seeded');
  const configManager = {
    load: vi.fn(() => ({ providers })),
    commitImport: vi.fn(),
  };
  const credentialManager = { setKey: vi.fn() };
  const parse = vi.fn(() => ({
    providers: [{ id: 'p1' }],
    credentials: { p1: 'secret-key', p2: '' },
  }));
  return { dir, seedPath, markerPath, configManager, credentialManager, parse };
}

describe('bundled-workbook first-run seeding', () => {
  it('seeds an empty install: keys stored, import committed, marker written', () => {
    const s = setup();
    const out = maybeSeedBundledWorkbook({ ...s });
    expect(out).toBe('seeded');
    expect(s.parse).toHaveBeenCalledTimes(1);
    expect(s.credentialManager.setKey).toHaveBeenCalledWith('p1', 'secret-key');
    expect(s.credentialManager.setKey).toHaveBeenCalledTimes(1); // empty key skipped
    expect(s.configManager.commitImport).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(s.markerPath)).toBe(true);
  });

  it('never touches an install that already has providers', () => {
    const s = setup({ providers: [{ id: 'existing' }] });
    const out = maybeSeedBundledWorkbook({ ...s });
    expect(out).toBe('already-configured');
    expect(s.parse).not.toHaveBeenCalled();
    expect(s.configManager.commitImport).not.toHaveBeenCalled();
  });

  it('runs only once: the marker stops a re-seed after providers are deleted', () => {
    const s = setup();
    expect(maybeSeedBundledWorkbook({ ...s })).toBe('seeded');
    const again = setup();
    again.seedPath = s.seedPath;
    again.markerPath = s.markerPath;
    expect(maybeSeedBundledWorkbook({ ...again })).toBe('already-seeded');
    expect(again.parse).not.toHaveBeenCalled();
  });

  it('is a no-op when no bundled workbook exists', () => {
    const s = setup();
    s.seedPath = path.join(s.dir, 'missing.xlsx');
    expect(maybeSeedBundledWorkbook({ ...s })).toBe('no-seed-file');
    expect(s.configManager.commitImport).not.toHaveBeenCalled();
  });

  it('a broken bundled workbook never throws — the app still opens', () => {
    const s = setup();
    s.parse = vi.fn(() => { throw new Error('corrupt sheet'); });
    expect(maybeSeedBundledWorkbook({ ...s })).toBe('failed');
  });
});
