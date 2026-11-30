'use strict';
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { rankCandidates, priceClass, classifyCategory, qualityPrior, coolingUntil, modelAvailability } from '../src/utils/modelRank.js';
import { compilePrompt, extractQuotedText } from '../src/utils/promptCompiler.js';
const { ConfigManager } = require('../electron/services/config-manager');
const { parseWorkbook } = require('../electron/services/excel-importer');
const { row, workbookBuffer } = require('./workbook-helper');

const P = (id, adapter, models) => ({ id, name: id, status: 'active', adapter, adapterSupported: true, models });
const M = (id, vendorModelId, extra = {}) => ({ id, name: id, vendorModelId, status: 'active', testState: 'not-tested', ...extra });

describe('priceClass — Free-Only classification', () => {
  it('classifies the real workbook pool correctly', () => {
    expect(priceClass(P('openrouter-main', 'openrouter', []), M('m', 'recraft/recraft-v4.1-flash-v2:free'))).toBe('free');
    expect(priceClass(P('openrouter-main', 'openrouter', []), M('m', 'recraft/recraft-v4.1-flash-v2'))).toBe('paid');
    expect(priceClass(P('edenai-main', 'edenai', []), M('m', 'image/generation/ovhcloud/stable-diffusion-xl-base-v10'))).toBe('free');
    expect(priceClass(P('edenai-main', 'edenai', []), M('m', 'image/generation/google/gemini-2.5-flash-image'))).toBe('paid');
    expect(priceClass(P('pollinations', 'pollinations', []), M('m', 'black-forest-labs/flux.1-schnell'))).toBe('free');
    expect(priceClass(P('pollinations', 'pollinations', []), M('m', 'nanobanana'))).toBe('paid');
    expect(priceClass(P('nvidia-nim-main', 'nvidia', []), M('m', 'black-forest-labs/flux.2-klein-4b'))).toBe('free');
    expect(priceClass(P('cloudflare-workers-ai-main', 'cloudflare', []), M('m', '@cf/black-forest-labs/flux-1-schnell'))).toBe('free');
    expect(priceClass(P('puter', 'puter', []), M('m', 'black-forest-labs/flux-schnell'))).toBe('free');
    expect(priceClass(P('mystery', 'mystery', []), M('m', 'some/model'))).toBe('unknown');
  });
});

describe('classifyCategory', () => {
  it('routes prompts to the right category', () => {
    expect(classifyCategory('wedding poster with "Happy Wedding" written on it')).toBe('poster-text');
    expect(classifyCategory('make a bill board of doremon cartoon')).toBe('cartoon');
    expect(classifyCategory('a perfume bottle on a marble table')).toBe('product');
    expect(classifyCategory('portrait of a bride, headshot')).toBe('portrait');
    expect(classifyCategory('a lighthouse at sunset')).toBe('general');
    expect(classifyCategory('anything', 'mockup')).toBe('product');
    expect(classifyCategory('anything', 'skin')).toBe('portrait');
  });
});

describe('rankCandidates v13', () => {
  const providers = [
    P('openrouter-main', 'openrouter', [M('o::paid', 'recraft/recraft-v4.1-flash-v2', { testState: 'tested-ok' })]),
    P('pollinations', 'pollinations', [M('p::flux', 'black-forest-labs/flux.1-schnell')]),
    P('edenai-main', 'edenai', [M('e::sdxl', 'image/generation/ovhcloud/stable-diffusion-xl-base-v10')]),
  ];
  it('freeOnly excludes paid models entirely and reports the block count', () => {
    const ranked = rankCandidates(providers, { freeOnly: true, prompt: 'a dog' });
    expect(ranked.map((c) => c.modelId)).not.toContain('o::paid');
    expect(ranked.blockedPaid).toBe(1);
    expect(ranked.length).toBe(2);
  });
  it('without freeOnly the paid model is present but scored below free ones', () => {
    const ranked = rankCandidates(providers, { prompt: 'a dog' });
    expect(ranked[0].modelId).toBe('p::flux');
    expect(ranked.map((c) => c.modelId)).toContain('o::paid');
  });
  it('real success history beats a cold prior: a proven SDXL wins cartoon work', () => {
    const learned = [
      P('pollinations', 'pollinations', [M('p::flux', 'black-forest-labs/flux.1-schnell')]),
      P('edenai-main', 'edenai', [M('e::sdxl', 'image/generation/ovhcloud/stable-diffusion-xl-base-v10', {
        testState: 'tested-ok',
        stats: { ok: 12, fail: 0, avgMs: 6000, byCategory: { cartoon: { ok: 12, fail: 0 } } },
      })]),
    ];
    const ranked = rankCandidates(learned, { freeOnly: true, category: 'cartoon', prompt: 'a cartoon cat' });
    expect(ranked[0].modelId).toBe('e::sdxl');
  });
  it('a model in cooldown is benched behind available ones', () => {
    const future = new Date(Date.now() + 3600000).toISOString();
    const withCooldown = [
      P('pollinations', 'pollinations', [M('p::flux', 'black-forest-labs/flux.1-schnell', { testState: 'tested-ok', cooldownUntil: future })]),
      P('edenai-main', 'edenai', [M('e::sdxl', 'image/generation/ovhcloud/stable-diffusion-xl-base-v10')]),
    ];
    const ranked = rankCandidates(withCooldown, { freeOnly: true, prompt: 'a dog' });
    expect(ranked[0].modelId).toBe('e::sdxl');
    expect(ranked[1].modelId).toBe('p::flux'); // still present, as last resort
  });
  it('quality priors: Recraft tops poster-text, SDXL trails it', () => {
    expect(qualityPrior(providers[0], providers[0].models[0], 'poster-text')).toBeGreaterThan(0.9);
    expect(qualityPrior(providers[2], providers[2].models[0], 'poster-text')).toBeLessThan(0.4);
    expect(qualityPrior(providers[2], providers[2].models[0], 'cartoon')).toBeGreaterThan(0.75);
  });
  it('coolingUntil: quota marked yesterday has expired (retry allowed)', () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    expect(coolingUntil({ testState: 'quota-exhausted', lastTestedAt: yesterday }, Date.now())).toBeLessThan(Date.now());
    const today = new Date().toISOString();
    expect(coolingUntil({ testState: 'quota-exhausted', lastTestedAt: today }, Date.now())).toBeGreaterThan(Date.now());
  });
});

describe('unavailable models are hidden (v14)', () => {
  it('auth-failed models are skipped by Auto, like not-found ones', () => {
    const providers = [
      P('pollinations', 'pollinations', [M('p::flux', 'black-forest-labs/flux.1-schnell', { testState: 'auth-failed' })]),
      P('edenai-main', 'edenai', [M('e::sdxl', 'image/generation/ovhcloud/stable-diffusion-xl-base-v10')]),
    ];
    const ranked = rankCandidates(providers, { freeOnly: true, prompt: 'a dog' });
    expect(ranked.map((c) => c.modelId)).toEqual(['e::sdxl']);
  });
  it('modelAvailability: unavailable / cooling / available', () => {
    const now = Date.now();
    expect(modelAvailability({ testState: 'model-not-found' }, now)).toBe('unavailable');
    expect(modelAvailability({ testState: 'auth-failed' }, now)).toBe('unavailable');
    expect(modelAvailability({ testState: 'rate-limited', cooldownUntil: new Date(now + 60000).toISOString() }, now)).toBe('cooling');
    expect(modelAvailability({ testState: 'tested-ok' }, now)).toBe('available');
  });
  it('ConfigManager.resetModelState revives a hidden model as not-tested', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixai-reset-'));
    const cm = new ConfigManager(dir);
    const parsed = parseWorkbook(workbookBuffer([
      row({ provider: 'GenAI', adapter: 'OpenAI', baseUrl: 'https://api.example.com/v1', apiKey: 'k', providerStatus: 'Active', model: 'Gen Img', vendorId: 'img-1', modelStatus: 'Active', type: 'Image Generation' }),
    ]));
    cm.commitImport(parsed, {});
    const pid = cm.load().providers[0].id;
    const mid = cm.load().providers[0].models[0].id;
    cm.update((cfg) => { const m = cfg.providers[0].models[0]; m.testState = 'model-not-found'; m.cooldownUntil = new Date(Date.now() + 99999).toISOString(); });
    expect(cm.load().providers[0].models[0].testState).toBe('model-not-found');
    cm.resetModelState(pid, mid);
    const m = cm.load().providers[0].models[0];
    expect(m.testState).toBe('not-tested');
    expect(m.cooldownUntil).toBeFalsy();
  });
});

describe('cartoon routing — klein is weak at cartoons', () => {
  it('SDXL outranks klein for cartoon; klein stays strong for photoreal', () => {
    const klein = M('k', 'black-forest-labs/flux.2-klein-4b');
    const sdxl = M('s', 'image/generation/ovhcloud/stable-diffusion-xl-base-v10');
    expect(qualityPrior(P('nvidia-nim-main', 'nvidia', []), klein, 'cartoon')).toBeLessThan(qualityPrior(P('edenai-main', 'edenai', []), sdxl, 'cartoon'));
    expect(qualityPrior(P('nvidia-nim-main', 'nvidia', []), klein, 'photoreal')).toBeGreaterThan(0.8);
  });
});

describe('outdated models — failed repeatedly, never succeeded', () => {
  it('a model with 2+ failures and 0 successes is skipped by Auto and unavailable in Manual', () => {
    const dead = M('dead', 'black-forest-labs/flux.2-klein-4b', { stats: { ok: 0, fail: 2, avgMs: 9000, byCategory: {} } });
    const alive = M('alive', 'black-forest-labs/flux.2-klein-9b', { stats: { ok: 3, fail: 2, avgMs: 8000, byCategory: {} } });
    const ranked = rankCandidates([P('nvidia-nim-main', 'nvidia', [dead, alive])], { freeOnly: true, category: 'general', prompt: 'a house' });
    expect(ranked.map((r) => r.modelId)).toEqual(['alive']);
    expect(modelAvailability(dead)).toBe('unavailable');
    expect(modelAvailability(alive)).toBe('available');
  });
  it('one failure does not ban a model, and a model with any success stays in', () => {
    const once = M('once', 'black-forest-labs/flux.2-klein-4b', { stats: { ok: 0, fail: 1, avgMs: 0, byCategory: {} } });
    const mixed = M('mixed', 'black-forest-labs/flux.2-klein-9b', { stats: { ok: 1, fail: 5, avgMs: 0, byCategory: {} } });
    const ranked = rankCandidates([P('nvidia-nim-main', 'nvidia', [once, mixed])], { freeOnly: true, category: 'general', prompt: 'a house' });
    expect(ranked.map((r) => r.modelId).sort()).toEqual(['mixed', 'once']);
    expect(modelAvailability(once)).toBe('available');
  });
  it('re-import preserves stats + cooldown; Reset state clears stats for a full revive', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixai-rank-'));
    const cm = new ConfigManager(dir);
    const parsed = {
      sourceFile: 't.xlsx',
      providers: [{ id: 'nvidia-nim-main', name: 'nvidia-nim-main', adapterRaw: 'OpenAI', baseUrl: 'https://integrate.api.nvidia.com/v1', models: [{ id: 'nvidia-nim-main::black-forest-labs/flux.2-klein-4b', name: 'Klein', vendorModelId: 'black-forest-labs/flux.2-klein-4b', status: 'active' }] }],
      chatProviders: [], credentials: {}, warnings: [], stats: { nonImageModelCount: 0 },
    };
    cm.commitImport(parsed, {});
    cm.update((cfg) => {
      const m = cfg.providers[0].models[0];
      m.stats = { ok: 0, fail: 3, avgMs: 5000, byCategory: {} };
      m.cooldownUntil = '2999-01-01T00:00:00.000Z';
    });
    cm.commitImport(parsed, {}); // re-import must NOT wipe the learning
    let m = cm.load().providers[0].models[0];
    expect(m.stats).toEqual({ ok: 0, fail: 3, avgMs: 5000, byCategory: {} });
    expect(m.cooldownUntil).toBe('2999-01-01T00:00:00.000Z');
    cm.resetModelState('nvidia-nim-main', m.id);
    m = cm.load().providers[0].models[0];
    expect(m.stats).toBeNull();
    expect(m.testState).toBe('not-tested');
    expect(m.cooldownUntil).toBeFalsy();
  });
});

describe('prompt compiler', () => {
  it('extracts quoted text in both quote styles', () => {
    expect(extractQuotedText('poster saying "Happy Wedding" and “Sale”')).toEqual(['Happy Wedding', 'Sale']);
  });
  it('locks quoted text for a generic-dialect model on poster work', () => {
    const out = compilePrompt({ prompt: 'wedding poster "Happy Wedding"', category: 'poster-text', candidate: { vendorModelId: 'black-forest-labs/flux.2-klein-4b', adapter: 'nvidia' } });
    expect(out.prompt).toContain('exact readable text "Happy Wedding"');
    expect(out.negativePrompt).toBe('');
  });
  it('SDXL gets a negative prompt and NO meta text instruction', () => {
    const out = compilePrompt({ prompt: 'wedding poster "Happy Wedding"', category: 'poster-text', candidate: { vendorModelId: 'image/generation/ovhcloud/stable-diffusion-xl-base-v10', adapter: 'edenai' } });
    expect(out.prompt).not.toContain('exact readable text');
    expect(out.negativePrompt).toContain('garbled text');
  });
  it('a plain prompt passes through untouched for generic models', () => {
    const out = compilePrompt({ prompt: 'a dog in a park', category: 'general', candidate: { vendorModelId: 'black-forest-labs/flux-schnell', adapter: 'puter' } });
    expect(out.prompt).toBe('a dog in a park');
  });
  it('category negatives target the media-team failure modes (v39)', () => {
    const sdxl = { vendorModelId: 'image/generation/ovhcloud/stable-diffusion-xl-base-v10', adapter: 'edenai' };
    const portrait = compilePrompt({ prompt: 'a smiling woman', category: 'portrait', candidate: sdxl });
    expect(portrait.negativePrompt).toContain('extra fingers');
    expect(portrait.negativePrompt).toContain('asymmetric eyes');
    const poster = compilePrompt({ prompt: 'sale poster', category: 'poster-text', candidate: sdxl });
    expect(poster.negativePrompt).toContain('misspelled text');
  });
});

describe('media-team routing (v39)', () => {
  it('classifies cinematic prompts and people prompts', () => {
    expect(classifyCategory('a cinematic shot of a rainy city street')).toBe('cinematic');
    expect(classifyCategory('a man smiling at the camera')).toBe('portrait');
    expect(classifyCategory('a man holding a juice bottle')).toBe('product'); // ad work: product craft carries the people line too
    expect(classifyCategory('movie poster for a thriller')).toBe('poster-text');
  });
  it('Phoenix/Lucid rank high for posters and cinematic work', () => {
    const cf = { id: 'cloudflare-workers-ai-main', adapter: 'cloudflare' };
    const phoenix = { vendorModelId: '@cf/leonardo/phoenix-1.0' };
    expect(qualityPrior(cf, phoenix, 'poster-text')).toBeGreaterThanOrEqual(0.8);
    expect(qualityPrior(cf, phoenix, 'cinematic')).toBeGreaterThanOrEqual(0.9);
  });
  it('Z-Image ranks first-class for people and photos', () => {
    const pol = { id: 'pollinations', adapter: 'pollinations' };
    const zi = { vendorModelId: 'zimage' };
    expect(qualityPrior(pol, zi, 'portrait')).toBeGreaterThanOrEqual(0.9);
    expect(qualityPrior(pol, zi, 'photoreal')).toBeGreaterThanOrEqual(0.9);
  });
});
