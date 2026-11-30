'use strict';
/**
 * First-run seeding (Ray): the installer can carry the workbook inside
 * it, so a fresh install does not start empty. When the app has NO
 * providers configured yet and a bundled workbook exists, it is
 * imported automatically — providers, models AND the API keys from the
 * sheet — exactly as if the user had uploaded it in Settings.
 *
 * Seeding runs at most once per install: a marker file records that it
 * happened, so if the user later deletes providers on purpose they are
 * not resurrected on the next launch. An install that already has
 * providers (e.g. Ray's own laptop) is never touched.
 */
const fs = require('fs');
const path = require('path');
const { parseWorkbook } = require('./excel-importer');

function maybeSeedBundledWorkbook({
  configManager,
  credentialManager,
  seedPath,
  markerPath,
  fsImpl = fs,
  parse = parseWorkbook,
  log = () => {},
}) {
  try {
    if (markerPath && fsImpl.existsSync(markerPath)) return 'already-seeded';
    const current = configManager.load();
    if (current && Array.isArray(current.providers) && current.providers.length > 0) {
      return 'already-configured';
    }
    if (!seedPath || !fsImpl.existsSync(seedPath)) return 'no-seed-file';
    const parsed = parse(fsImpl.readFileSync(seedPath), path.basename(seedPath));
    for (const [providerId, key] of Object.entries(parsed.credentials || {})) {
      if (key) credentialManager.setKey(providerId, key);
    }
    configManager.commitImport(parsed, { confirmDeactivations: false });
    if (markerPath) {
      fsImpl.mkdirSync(path.dirname(markerPath), { recursive: true });
      fsImpl.writeFileSync(markerPath, new Date().toISOString());
    }
    log(`Seeded providers and models from the bundled workbook (${path.basename(seedPath)}).`);
    return 'seeded';
  } catch (e) {
    // A bad bundled file must never stop the app from opening — the
    // user can still upload the Excel manually in Settings.
    log(`Bundled-workbook seeding skipped: ${e.message}`);
    return 'failed';
  }
}

module.exports = { maybeSeedBundledWorkbook };
