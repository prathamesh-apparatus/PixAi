import React, { useEffect, useRef, useState } from 'react';
import { Wand2, Square, Pencil, ChevronsUp, Sparkles, Shuffle, Image as ImageIcon, Clapperboard, Camera, Sun, Shirt, Plus, X, Send, Mic } from 'lucide-react';
import PromptEditor from '../components/PromptEditor';
import Modal from '../components/Modal';
import ImagePreview from '../components/ImagePreview';
import { api } from '../services/api';
import { useToast } from '../components/Toasts';
import { rankCandidates, candidatesWithPreferred, priceClass, classifyCategory, modelAvailability } from '../utils/modelRank';
import { compilePrompt } from '../utils/promptCompiler';
import { MODES, getMode, applyMode, ASPECTS, sizeForAspect } from '../utils/modes';
import { startStreamingRecorder } from '../utils/wavRecorder';
import { mergeTranscript } from '../utils/voice';

const MAX_REF_IMAGES = 4; // reference images per generation (vision merges them)
const AUTO_BUDGET_MS = 120000; // total wall-clock budget for one auto run
const AUTO_MAX_MODELS = 6; // per image: only the best-scored few get a turn
/** CapCut-style one-tap style presets — appended after the mode recipe. */
const STYLE_PRESETS = [
  { id: 'none', label: 'No style', suffix: '' },
  { id: 'photo', label: 'Photoreal', suffix: 'photorealistic, ultra detailed, professional photography' },
  { id: 'poster', label: 'Poster', suffix: 'bold poster design, clean composition, print-ready, high contrast' },
  { id: 'cartoon', label: 'Cartoon', suffix: 'vibrant cartoon illustration, clean bold lines, playful colours' },
  { id: 'product', label: 'Product ad', suffix: 'premium product photography, studio lighting, advertising quality' },
  { id: 'render3d', label: '3D render', suffix: 'high-quality 3D render, octane render, soft studio light' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Only transient failures earn one retry on the SAME model: provider 5xx,
 *  timeouts, network errors. Quota/auth/not-found/content-filter never do. */
function isTransient(res) {
  if (!res) return false;
  if (res.code === 'PROVIDER_UNAVAILABLE') return true;
  return /timeout|timed out|network|fetch failed|socket|econn|aborted/i.test(`${res.diagnostic || ''} ${res.error || ''}`);
}

const MODE_ICONS = {
  generate: Wand2, edit: Pencil, upscale: ChevronsUp, skin: Sparkles,
  variation: Shuffle, background: ImageIcon, cinematic: Clapperboard,
  angle: Camera, relight: Sun, mockup: Shirt,
};

/**
 * Create layout (CapCut-style workspace, Ray's reference): a slim modes
 * toolbar on top; Library (media grid) | Player + gen box | Details
 * panels below. The Player always shows the latest generated image —
 * seeded from history on open and refreshed after every generation.
 * Model choice defaults to Auto — the engine tries the best-scoring free
 * model first and switches on any failure. A Manual override brings back
 * provider/model selectors for testing one exact model (no switching).
 */
export default function CreateImage({ config, settings, onConfigRefresh, prefill, onPrefillUsed }) {
  const toast = useToast();
  const providers = config.providers || [];
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState('generate');
  const [modeOption, setModeOption] = useState('');
  const [backgroundText, setBackgroundText] = useState('');
  const [refImages, setRefImages] = useState([]); // [{ dataUrl, name }] — up to MAX_REF_IMAGES
  const [voiceOn, setVoiceOn] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const voiceRef = useRef(null); // { rec, committed, busy, fails, timer, levelTimer, noted }
  const [aspect, setAspect] = useState('Auto');
  const [stylePreset, setStylePreset] = useState('none');
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [result, setResult] = useState(null);
  const [stageRecord, setStageRecord] = useState(null);
  const [regenAsk, setRegenAsk] = useState(null); // record waiting on "edit the prompt first?"
  const [recent, setRecent] = useState([]);
  const [lastUsed, setLastUsed] = useState('');
  // Manual override (Ray's testing mode): pick an exact provider + model and
  // generate with ONLY that model — no auto-switch — so each model's real
  // result or real error is visible. Auto stays the default.
  const [selectionMode, setSelectionMode] = useState('auto');
  const [providerId, setProviderId] = useState('');
  const [modelId, setModelId] = useState('');
  const requestRef = useRef(null);
  const cancelRef = useRef(false);
  const fileRef = useRef(null);

  const modeDef = getMode(mode);
  // Free-Only is ON unless Ray explicitly turns it off in Settings: paid or
  // unpriced models are then never called — not even as a fallback.
  const freeOnly = !settings || settings.freeOnly !== false;
  const activeProviders = providers.filter((p) => p.enabled !== false && p.status === 'active');
  const manualProvider = activeProviders.find((p) => p.id === providerId) || null;
  // Unavailable / outdated models are NOT shown (Ray): not-found and
  // key-rejected models are hidden, and so are models still cooling down
  // after a rate limit or an ended free quota. They remain in Settings,
  // where their state can be reset after a fix.
  const manualAllModels = manualProvider ? (manualProvider.models || []).filter((m) => m.enabled !== false && m.status === 'active') : [];
  const manualModels = manualAllModels.filter((m) => modelAvailability(m) === 'available');
  const manualHidden = manualAllModels.length - manualModels.length;
  const manualModel = manualModels.find((m) => m.id === modelId) || null;
  // A provider with NO usable model is not listed at all (Ray): a provider
  // whose only model is dead/cooling would otherwise offer an empty model
  // list. Only providers with at least one available model appear.
  const manualProviders = activeProviders.filter((p) => p.adapterSupported !== false
    && (p.models || []).some((m) => m.enabled !== false && m.status === 'active' && modelAvailability(m) === 'available'));
  const hiddenProviders = activeProviders.length - manualProviders.length;

  // The Player must show the generated image on this exact screen: seed it
  // with the latest history record on open (never the empty placeholder
  // when images exist) and refresh the list after every generation.
  useEffect(() => {
    api.historyList({}).then((list) => {
      setRecent(list);
      if (list && list.length) setStageRecord((cur) => cur || list[0]);
    }).catch(() => {});
  }, [result]);

  /** Put the newest history record on the Player — the same record the
   *  Library renders, so the stage always shows the real saved image. */
  function showLatestOnStage() {
    api.historyList({}).then((list) => {
      if (list && list.length) { setRecent(list); setStageRecord(list[0]); }
    }).catch(() => {});
  }
  useEffect(() => {
    if (prefill) {
      onPrefillUsed && onPrefillUsed();
      regenerateRecord(prefill);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);
  useEffect(() => {
    const m = getMode(mode);
    setModeOption(m.options && m.options.length ? m.options[0].id : '');
  }, [mode]);
  useEffect(() => {
    if (modelId && !manualModels.find((m) => m.id === modelId)) setModelId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, modelId]);
  useEffect(() => {
    if (providerId && !manualProviders.some((p) => p.id === providerId)) { setProviderId(''); setModelId(''); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, manualProviders.map((p) => p.id).join(',')]);

  /** One loader for every way reference images can arrive: the + button,
   *  Ctrl+V paste, and drag-and-drop onto the gen box. Multiple images are
   *  supported — each becomes a chip in the gen box (Ray's reference UI). */
  function loadRefFile(f) {
    if (!f) return;
    if (!/^image\//.test(f.type)) { toast('That is not an image file.', 'warn'); return; }
    if (f.size > 8 * 1024 * 1024) { toast('Reference image is too large — please use one under 8 MB.', 'warn'); return; }
    const reader = new FileReader();
    reader.onload = () => setRefImages((cur) => (cur.length >= MAX_REF_IMAGES
      ? cur
      : [...cur, { dataUrl: String(reader.result), name: f.name || 'pasted-image.png' }]));
    reader.onerror = () => toast('Could not read that image file.', 'error');
    reader.readAsDataURL(f);
  }

  // VOICE MODE (Ray): tap the mic and just talk — the app records
  // continuously (default input: laptop mic, or buds/headset when they
  // are the Windows default) and transcribes a fresh chunk every few
  // seconds with the workbook's Gemini model, so his words keep landing
  // in the prompt box while he speaks. NO toasts while voice mode runs:
  // silence is skipped silently, and only a repeated provider failure
  // stops it (with one message). Tap the mic again — or press send —
  // to stop. (True word-by-word streaming needs a streaming speech
  // service; the workbook's models answer per chunk, so chunks it is.)
  async function flushVoiceChunk(v, final) {
    if (!v || v.busy) return;
    await v.rec.ensureRunning();
    const overlap = final ? 0 : Math.round(0.8 * v.rec.sampleRate);
    const from = Math.max(0, v.committed - overlap);
    const seg = v.rec.segment(from);
    if (!final && seg.seconds < 1.4) return;
    if (seg.peak < 0.02) { v.committed = seg.endSample; return; } // silence — skip silently
    v.busy = true;
    try {
      const out = await api.transcribeAudio(seg.base64, 'wav');
      if (out && out.ok && out.transcript) {
        v.fails = 0;
        v.committed = seg.endSample;
        setPrompt((cur) => mergeTranscript(cur, out.transcript));
      } else if (out && out.code === 'EMPTY_TRANSCRIPT') {
        v.committed = seg.endSample; // model heard no words — skip silently
      } else if (!final) {
        v.fails += 1;
        // Surface the FIRST failure's real reason once (no spam) — if
        // the provider is rejecting audio, he should see why, not just
        // watch nothing happen.
        if (!v.noted) { v.noted = true; toast(`Voice is listening, but transcription is failing: ${(out && out.error) || 'unknown error'}`, 'warn'); }
        if (v.fails >= 3) {
          const msg = (out && out.error) || 'Voice transcription failed.';
          stopVoice(false);
          toast(msg, 'error');
        }
      }
    } catch {
      if (!final) {
        v.fails += 1;
        if (!v.noted) { v.noted = true; toast('Voice is listening, but transcription is failing — check your connection.', 'warn'); }
        if (v.fails >= 3) { stopVoice(false); toast('Voice transcription failed — check your connection and try the mic again.', 'error'); }
      }
    } finally { v.busy = false; }
  }

  async function stopVoice(flush) {
    const v = voiceRef.current;
    if (!v) return;
    voiceRef.current = null;
    setVoiceOn(false);
    setMicLevel(0);
    if (v.timer) clearInterval(v.timer);
    if (v.levelTimer) clearInterval(v.levelTimer);
    if (flush) { try { await flushVoiceChunk(v, true); } catch { /* keep the words already in the box */ } }
    try { await v.rec.stop(); } catch { /* already stopped */ }
  }

  async function toggleMic() {
    if (voiceRef.current) { await stopVoice(true); return; }
    let rec;
    try {
      rec = await startStreamingRecorder();
    } catch {
      toast('Microphone not available — allow mic access in Windows Settings, or check your headset / buds connection.', 'error');
      return;
    }
    const v = { rec, committed: 0, busy: false, fails: 0, timer: null, levelTimer: null, noted: false };
    voiceRef.current = v;
    setVoiceOn(true);
    v.timer = setInterval(() => { flushVoiceChunk(v, false); }, 2800);
    v.levelTimer = setInterval(() => { if (voiceRef.current === v) setMicLevel(Math.min(1, v.rec.recentPeak() * 2.4)); }, 300);
  }

  function removeRefImage(i) {
    setRefImages((cur) => cur.filter((_, idx) => idx !== i));
  }

  function pickRefImage(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    files.forEach(loadRefFile);
  }

  /** Ctrl+V with images on the clipboard attaches them all as references.
   *  Plain text paste is untouched. */
  function handlePaste(e) {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    let attached = false;
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        loadRefFile(it.getAsFile());
        attached = true;
      }
    }
    if (attached) e.preventDefault();
  }

  function handleDrop(e) {
    e.preventDefault();
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    files.forEach(loadRefFile);
  }

  /** Try candidates in scored order until one generates. Each attempt is
   *  prompt-compiled for that model's dialect; a transient failure earns
   *  one retry on the same model; the whole run has a time budget.
   *  Returns a result object, { cancelled: true }, or { failures: [...] }. */
  async function runAuto(finalPrompt, genSettings, preferred, meta = {}) {
    const category = meta.category || 'general';
    const opts = { freeOnly, category, prompt: finalPrompt };
    const rankedAll = preferred
      ? candidatesWithPreferred(providers, preferred.providerId, preferred.modelId, opts)
      : rankCandidates(providers, opts);
    const blockedPaid = rankedAll.blockedPaid || 0;
    const candidates = rankedAll.slice(0, AUTO_MAX_MODELS);
    candidates.blockedPaid = blockedPaid;
    if (!candidates.length) {
      if (candidates.blockedPaid) {
        toast('Free-Only is on and every configured model is paid or unpriced — add a free model in Settings, or turn Free-Only off there to use paid ones.', 'warn');
      } else {
        toast('No model is configured yet — import the workbook (Settings → Upload Excel, or the import command) first.', 'warn');
      }
      return null;
    }
    const failures = [];
    const startedAt = Date.now();
    for (let i = 0; i < candidates.length; i++) {
      if (cancelRef.current) return { cancelled: true };
      if (i > 0 && Date.now() - startedAt > AUTO_BUDGET_MS) {
        failures.push({ candidate: { modelName: 'Auto engine' }, error: `Stopped after ${Math.round(AUTO_BUDGET_MS / 1000)}s — the remaining models were not tried, to avoid burning free quota on a slow run.`, diagnostic: '' });
        break;
      }
      const c = candidates[i];
      const compiled = compilePrompt({ prompt: finalPrompt, category, candidate: c });
      setStatus(candidates.length > 1 ? `Trying ${c.modelName} — attempt ${i + 1} of ${candidates.length}…` : `Generating with ${c.modelName}…`);
      let requestId = `req-${Date.now()}-${i}`;
      requestRef.current = requestId;
      let res = await api.generate({ requestId, providerId: c.providerId, modelId: c.modelId, prompt: compiled.prompt, negativePrompt: compiled.negativePrompt, settings: genSettings, category });
      if (!res.ok && res.code !== 'CANCELLED' && isTransient(res) && !cancelRef.current) {
        setStatus(`${c.modelName} hit a temporary error — retrying it once…`);
        await sleep(1500);
        if (cancelRef.current) return { cancelled: true };
        requestId = `req-${Date.now()}-${i}r`;
        requestRef.current = requestId;
        res = await api.generate({ requestId, providerId: c.providerId, modelId: c.modelId, prompt: compiled.prompt, negativePrompt: compiled.negativePrompt, settings: genSettings, category });
      }
      if (res.ok && res.images && res.images.length) return { res, candidate: c, attempts: i + 1, failures };
      if (res.code === 'CANCELLED') return { cancelled: true };
      failures.push({ candidate: c, error: res.error || 'Generation failed.', diagnostic: res.diagnostic || '' });
    }
    return { failures };
  }

  function reportSuccess(out, madeCount) {
    const c = out.candidate;
    setLastUsed(`${c.providerName} · ${c.modelName}`);
    let msg = `Generated with ${c.modelName}.`;
    if (out.attempts > 1) msg = `${c.modelName} generated it — auto-switched after ${out.failures.length} model(s) failed.`;
    if (madeCount > 1) msg += ` (${madeCount} images)`;
    toast(msg, 'success');
  }

  function reportAllFailed(failures) {
    if (!failures || !failures.length) return;
    toast(`No model could generate this — tried ${failures.length} model(s). ${failures[0].error}`, 'error');
    // Show EVERY model's own reason, not just one diagnostic — when several
    // models fail for different reasons, the user can see all of them.
    const summary = failures.map((f) => `${f.candidate.modelName}: ${f.diagnostic || f.error}`).join('  ·  ');
    setStatus(`Diagnostic: ${summary}`);
  }

  /** Manual test path: exactly the chosen model, no fallback — its real
   *  result or real error is what gets reported. Free-Only still applies:
   *  a paid/unpriced model is not called even here. */
  async function runManual(finalPrompt, genSettings, category = 'general') {
    const pc = priceClass(manualProvider, manualModel);
    if (freeOnly && pc !== 'free') {
      toast(`Free-Only is on — ${manualModel.name} is ${pc === 'paid' ? 'a paid model' : 'not confirmed free'}, so it was not called. Turn Free-Only off in Settings to test it.`, 'warn');
      return;
    }
    const compiled = compilePrompt({ prompt: finalPrompt, category, candidate: { vendorModelId: manualModel.vendorModelId, adapter: manualProvider.adapter, providerId } });
    const made = [];
    for (let n = 0; n < count; n++) {
      if (cancelRef.current) break;
      setStatus(`Generating with ${manualModel.name} (manual test)…`);
      const requestId = `req-${Date.now()}-m${n}`;
      requestRef.current = requestId;
      const res = await api.generate({ requestId, providerId, modelId, prompt: compiled.prompt, negativePrompt: compiled.negativePrompt, settings: genSettings, category });
      if (res.ok && res.images && res.images.length) { made.push(...res.images); continue; }
      if (res.code === 'CANCELLED') break;
      toast(res.error || 'Generation failed.', 'error');
      if (res.diagnostic) setStatus(`Diagnostic: ${res.diagnostic}`);
      break;
    }
    if (made.length) {
      setResult(made[0]);
      setStageRecord(made[0]);
      showLatestOnStage();
      setLastUsed(`${manualProvider.name} · ${manualModel.name}`);
      toast(`Generated with ${manualModel.name} (manual test).`, 'success');
      onConfigRefresh && onConfigRefresh();
    }
  }

  async function generate() {
    if (busy) return;
    if (voiceRef.current) await stopVoice(true); // sending ends voice mode, keeping the last words
    if (!prompt.trim() && !refImages.length) { toast('Write a prompt first.', 'warn'); return; }
    if (mode === 'edit' && !refImages.length) { toast('Edit mode needs a reference image — add one with the + button in the gen box.', 'warn'); return; }
    if (selectionMode === 'manual' && (!manualProvider || !manualModel)) { toast('In Manual mode, select a provider and a model to test first.', 'warn'); return; }
    setBusy(true); cancelRef.current = false; setStatus('');
    try {
      let basePrompt = prompt;
      if (refImages.length) {
        setStatus(refImages.length > 1 ? `Reading your ${refImages.length} reference images…` : 'Reading your reference image…');
        const v = await api.describeReference({ imageDataUrls: refImages.map((r) => r.dataUrl), prompt, mode: mode === 'edit' ? 'edit' : 'describe' });
        if (!v.ok) { toast(v.error || 'Could not read the reference image.', 'error'); if (v.diagnostic) setStatus(`Diagnostic: ${v.diagnostic}`); return; }
        basePrompt = v.prompt;
        toast(`Prompt built from your ${refImages.length > 1 ? `${refImages.length} reference images` : 'reference image'} by ${v.visionModelName}.`, 'info');
      }
      // Prompt understanding (Ray): image models don't know names — a chat
      // model first rewrites the prompt into a visual description ("Shah
      // Rukh Khan iconic pose" → the actual arms-wide pose described).
      // Silent fallback to the user's exact words if no chat model answers.
      if (!refImages.length && (!settings || settings.enhancePrompt !== false)) {
        setStatus('Understanding your prompt…');
        const en = await api.enhancePrompt(basePrompt).catch(() => null);
        if (en && en.ok && en.prompt) {
          basePrompt = en.prompt;
          toast(`Understood as: ${en.prompt.length > 110 ? `${en.prompt.slice(0, 110)}…` : en.prompt}`, 'info');
        }
        setStatus('');
      }
      const { prompt: modePrompt } = applyMode(mode, basePrompt, { optionId: modeOption, backgroundText });
      const styleSuffix = (STYLE_PRESETS.find((s) => s.id === stylePreset) || {}).suffix || '';
      const finalPrompt = styleSuffix ? `${modePrompt.replace(/[.\s]+$/, '')}, ${styleSuffix}` : modePrompt;
      const category = classifyCategory(basePrompt, mode);
      const genSettings = { userPrompt: prompt };
      if (aspect !== 'Auto') { genSettings.aspectRatio = aspect; genSettings.size = sizeForAspect(aspect); }
      if (selectionMode === 'manual') { await runManual(finalPrompt, genSettings, category); return; }
      const made = [];
      let firstOut = null;
      for (let n = 0; n < count; n++) {
        const out = await runAuto(finalPrompt, genSettings, null, { category });
        if (!out) break;
        if (out.cancelled) break;
        // SUCCESS FIRST: a successful runAuto result also carries the
        // (possibly empty) failures array of the models tried before it —
        // checking `out.failures` first mistook every success for a total
        // failure, so the image was saved to the Library but never put on
        // the Player. That was Ray's recurring "image doesn't show" bug.
        if (out.res) { if (!firstOut) firstOut = out; made.push(...out.res.images); continue; }
        if (out.failures) { if (n === 0) reportAllFailed(out.failures); break; }
      }
      if (made.length) {
        setResult(made[0]);
        setStageRecord(made[0]);
        showLatestOnStage();
        if (firstOut) reportSuccess(firstOut, made.length);
        onConfigRefresh && onConfigRefresh();
      }
    } finally {
      setBusy(false);
      setStatus((s) => (s.startsWith('Diagnostic:') ? s : ''));
    }
  }

  function recordSettings(r) {
    try { return typeof r.settings === 'string' ? JSON.parse(r.settings || '{}') : (r.settings || {}); } catch { return {}; }
  }
  /** The user's own words for a record (saved at generation time), or
   *  the stored final prompt for older records. */
  function editablePromptOf(r) { return recordSettings(r).userPrompt || r.prompt; }

  /** Regenerate (Ray): ASK first — edit the prompt, or regenerate now.
   *  "Edit first" loads the user's original words into the gen box and
   *  puts the image on stage; he edits, then presses send himself. */
  function regenerateRecord(r) {
    if (busy || !r) return;
    setRegenAsk(r);
  }

  function regenEditFirst() {
    const r = regenAsk; setRegenAsk(null);
    if (!r) return;
    setPrompt(editablePromptOf(r));
    setStageRecord(r);
    toast('Prompt loaded in the box — edit it, then press the send button to generate.', 'info');
  }

  /** Regenerate = run it again right now, with the record's own model first
   *  and the auto order as fallback. */
  async function doRegenerate(r) {
    if (busy || !r) return;
    const s = recordSettings(r);
    setPrompt(editablePromptOf(r));
    setBusy(true); cancelRef.current = false; setStatus('');
    try {
      const out = await runAuto(r.prompt, s, { providerId: r.provider_id, modelId: r.model_id }, { category: classifyCategory(r.prompt, 'generate') });
      if (out && out.res) {
        setResult(out.res.images[0]);
        setStageRecord(out.res.images[0]);
        showLatestOnStage();
        reportSuccess(out, out.res.images.length);
        onConfigRefresh && onConfigRefresh();
      } else if (out && out.failures) {
        reportAllFailed(out.failures);
        onConfigRefresh && onConfigRefresh();
      }
    } finally {
      setBusy(false);
      setStatus((st) => (st.startsWith('Diagnostic:') ? st : ''));
    }
  }

  function cancel() {
    cancelRef.current = true;
    if (requestRef.current) api.cancelGenerate(requestRef.current);
  }

  function clearStage() { setStageRecord(null); setResult(null); }

  const stage = stageRecord || result;
  // CapCut workspace (Ray's reference images, green/white theme): a modes
  // toolbar strip on top; Library (media grid) | Player (stage) | Details
  // panels in the middle; the gen box under the Player; and a Timeline
  // track of recent generations along the bottom. No sidebar anywhere.
  return (
    <div className="flex flex-col gap-2 h-[calc(100dvh-52px)] overflow-hidden">
      {/* Toolbar strip — the modes, one slim row. */}
      <div className="card px-1.5 py-1">
        <div className="flex gap-1 overflow-x-auto">
          {MODES.map((m) => {
            const Icon = MODE_ICONS[m.id] || Wand2;
            const active = mode === m.id;
            return (
              <button key={m.id} onClick={() => { setMode(m.id); if (m.hint) toast(m.hint, 'info'); }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-all ${active ? 'text-green-700 bg-green-500/10' : 'text-mute hover:text-[#14532d] hover:bg-panel'}`}>
                <Icon size={14} className={active ? 'text-green-600' : ''} />
                {m.label}
              </button>
            );
          })}
        </div>
        {(modeDef.options || modeDef.usesBackgroundText || modeDef.hint) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line mt-1 pt-1.5 px-1 anim-fade">
            {modeDef.options && modeDef.options.map((o) => (
              <button key={o.id} onClick={() => setModeOption(o.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-all ${modeOption === o.id ? 'bg-green-500/15 text-green-700 ring-1 ring-green-500/50' : 'bg-white text-mute hover:text-[#14532d] ring-1 ring-line'}`}>
                {o.label}
              </button>
            ))}
            {modeDef.usesBackgroundText && (
              <input className="input !w-[300px] !py-1.5" placeholder="Describe the background — e.g. sunset beach…"
                value={backgroundText} onChange={(e) => setBackgroundText(e.target.value)} maxLength={500} />
            )}
            {modeDef.hint && <span className="text-[11px] text-mute">{modeDef.hint}</span>}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[288px_minmax(0,1fr)_288px] gap-2 items-stretch flex-1 min-h-0">
        {/* LEFT — Library: recent generations as a media grid. */}
        <div className="card p-2.5 hidden xl:flex xl:flex-col h-full min-h-0">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-semibold text-[13px]">Library</h3>
            <span className="badge-mute">{recent.length} images</span>
          </div>
          {recent.length === 0 && <p className="text-xs text-mute leading-relaxed">Nothing generated yet. Your images will appear here as a media library.</p>}
          {recent.length > 0 && (
            <div className="grid grid-cols-2 gap-2 flex-1 min-h-0 overflow-y-auto content-start pr-0.5">
              {recent.map((r, i) => (
                <button key={r.id} onClick={() => setStageRecord(r)} className="block text-left group anim-fade" title="Show on the Player">
                  <div className="relative overflow-hidden ring-1 ring-line" style={{ borderRadius: 9 }}>
                    <img src={api.imageUrl(r.image_path)} alt={r.prompt} className="w-full h-[86px] object-cover img-hover" loading="lazy" />
                    <span className="absolute top-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-black/65 text-white">#{i + 1}</span>
                    {r.favorite ? <span className="absolute top-1 right-1 text-rose-400 text-xs drop-shadow">♥</span> : null}
                  </div>
                  <span className="text-[10px] text-mute truncate block mt-1">{r.model_name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* CENTRE — Player + gen box. The Player flexes to fill the
            workspace height; the Generate action lives in the gen box. */}
        <div className="flex flex-col gap-2 min-w-0 h-full min-h-0">
          <div className="card px-2.5 pt-2 pb-2.5 flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between mb-1.5">
              <h3 className="font-semibold text-[13px]">Player</h3>
              <span className="text-[11px] text-mute truncate ml-3">{busy ? 'Generating…' : (stage ? stage.model_name : 'No image yet')}</span>
            </div>
            <ImagePreview record={stage} busy={busy} statusText={status} onRegenerate={regenerateRecord} onClear={clearStage} bare />
          </div>

          {/* Gen box (Ray's reference): attached images as chips at the
              top INSIDE the box, the prompt under them, and a bottom row —
              + add-images button left, send button right. Multiple images
              via +, Ctrl+V paste, or drag-and-drop (up to 4). */}
          <div>
            <div className="gen-box px-3 pt-2 pb-2"
              onPaste={handlePaste} onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
              {refImages.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-1">
                  {refImages.map((r, i) => (
                    <span key={`${r.name}-${i}`} className="inline-flex items-center gap-1.5 rounded-full bg-panel border border-line pl-1 pr-1.5 py-1 anim-fade">
                      <img src={r.dataUrl} alt={r.name} className="w-5 h-5 rounded-full object-cover" />
                      <span className="text-[11px] font-medium max-w-[90px] truncate">{r.name}</span>
                      <button className="text-mute hover:text-rose-600 transition-colors" title="Remove this image" onClick={() => removeRefImage(i)}><X size={12} /></button>
                    </span>
                  ))}
                </div>
              )}
              <PromptEditor value={prompt} onChange={setPrompt} history={recent} compact bare minimal onSubmit={generate} />
              <div className="flex items-center gap-2 mt-0.5">
                <button className="w-8 h-8 rounded-full grid place-items-center border border-line bg-white text-[#23402c] hover:bg-panel transition-colors shrink-0"
                  title="Add reference images — add or paste up to 4" onClick={() => fileRef.current && fileRef.current.click()}>
                  <Plus size={16} />
                </button>
                <button className={`w-8 h-8 rounded-full grid place-items-center border transition-colors shrink-0 ${voiceOn ? 'bg-rose-500 border-rose-500 text-white animate-pulse' : 'border-line bg-white text-[#23402c] hover:bg-panel'}`}
                  title={voiceOn ? 'Stop voice mode' : 'Speak your prompt — uses your default mic, or your buds/headset when connected'} onClick={toggleMic}>
                  <Mic size={15} />
                </button>
                {voiceOn && (
                  <span className="flex items-end gap-[2px] h-3.5 shrink-0" title="Mic level — these bars should move when you speak">
                    {[0.12, 0.3, 0.5, 0.72, 0.92].map((t, i) => (
                      <span key={i} className={`w-[3px] rounded-sm transition-all duration-150 ${micLevel >= t ? 'bg-rose-500' : 'bg-line'}`} style={{ height: `${5 + i * 2.5}px` }} />
                    ))}
                  </span>
                )}
                <span className="text-[11px] text-mute truncate">
                  {voiceOn
                    ? 'Listening… speak — your words appear in the box. Tap the mic or press send when done.'
                    : refImages.length
                      ? `${refImages.length} image${refImages.length > 1 ? 's' : ''} attached — a vision model turns them + your prompt into the generation prompt.`
                      : 'Add or paste images as reference · Ctrl+Enter to generate.'}
                </span>
                <button onClick={busy ? cancel : generate} title={busy ? 'Stop generating' : 'Generate image'}
                  className="ml-auto w-10 h-10 rounded-full grid place-items-center text-white shadow-md shadow-green-600/25 transition-transform hover:scale-105 active:scale-95 shrink-0"
                  style={{ background: 'linear-gradient(135deg, #2fbf5a, #16a34a)' }}>
                  {busy ? <Square size={15} /> : <Send size={16} />}
                </button>
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={pickRefImage} />
            </div>
            {status && !busy && <p className="text-xs text-rose-600 mt-1.5">{status}</p>}
            {providers.length === 0 && (
              <div className="border border-amber-500/40 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-700 mt-2" style={{ borderRadius: 14 }}>
                No providers imported yet. Upload your workbook in <b>Settings → Providers &amp; models</b>, or run
                <span className="block font-mono text-xs mt-1">npm run import -- .\FabrixAPI1.xlsx</span>
                then restart the app to start generating.
              </div>
            )}
          </div>
        </div>

        {/* RIGHT — Details / Adjust. */}
        <div className="card p-2.5 space-y-3 h-full min-h-0 overflow-y-auto">
          <h3 className="font-semibold text-[13px]">Details</h3>
          <div>
            <label className="label">Style</label>
            <div className="flex flex-wrap gap-1.5">
              {STYLE_PRESETS.map((s) => (
                <button key={s.id} onClick={() => setStylePreset(s.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all ${stylePreset === s.id ? 'bg-green-500/15 text-green-700 ring-1 ring-green-500/50' : 'bg-white text-slate-500 hover:text-[#14532d] ring-1 ring-line'}`}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Size</label>
            <select className="input" value={aspect} onChange={(e) => setAspect(e.target.value)}>
              {ASPECTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Images</label>
            <div className="flex rounded-xl overflow-hidden ring-1 ring-line">
              {[1, 2, 4].map((n) => (
                <button key={n} onClick={() => setCount(n)}
                  className={`flex-1 px-3 py-2 text-xs font-bold transition-all ${count === n ? 'text-white' : 'bg-panel2 text-mute hover:text-[#14532d]'}`}
                  style={count === n ? { background: 'linear-gradient(135deg, #2fbf5a, #16a34a)' } : undefined}>
                  ×{n}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Model choice</label>
            <div className="flex rounded-xl overflow-hidden ring-1 ring-line">
              {[['auto', 'Auto'], ['manual', 'Manual']].map(([v, label]) => (
                <button key={v} onClick={() => setSelectionMode(v)}
                  className={`flex-1 px-3 py-2 text-xs font-bold transition-all ${selectionMode === v ? 'text-white' : 'bg-panel2 text-mute hover:text-[#14532d]'}`}
                  style={selectionMode === v ? { background: 'linear-gradient(135deg, #2fbf5a, #16a34a)' } : undefined}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {selectionMode === 'manual' && (
            <div className="anim-fade space-y-2">
              <div>
                <label className="label">Provider</label>
                <select className="input" value={providerId} onChange={(e) => { setProviderId(e.target.value); setModelId(''); }}>
                  <option value="">Select a provider…</option>
                  {manualProviders.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Model</label>
                <select className="input" value={modelId} onChange={(e) => setModelId(e.target.value)} disabled={!manualProvider}>
                  <option value="">{manualProvider ? 'Select a model…' : 'Select a provider first'}</option>
                  {manualModels.map((m) => {
                    const pc = priceClass(manualProvider, m);
                    const blocked = freeOnly && pc !== 'free';
                    return <option key={m.id} value={m.id} disabled={blocked}>{m.name}{blocked ? (pc === 'paid' ? ' — paid (Free-Only)' : ' — unpriced (Free-Only)') : ''}</option>;
                  })}
                </select>
              </div>
              <p className="text-[11px] text-mute leading-relaxed">Manual test — exactly this model, no auto-switch.{manualHidden > 0 ? ` ${manualHidden} unavailable / outdated model(s) are hidden — reset or delete them in Settings.` : ''}{hiddenProviders > 0 ? ` ${hiddenProviders} provider(s) with no usable model are hidden.` : ''}</p>
            </div>
          )}
          <div className="border-t border-line pt-2 space-y-1">
            <div className="flex justify-between gap-3 text-xs py-0.5"><span className="text-mute">Mode</span><span className="font-semibold">{modeDef.label}</span></div>
            <div className="flex justify-between gap-3 text-xs py-0.5"><span className="text-mute">Free-Only</span><span className="font-semibold">{freeOnly ? 'On' : 'Off'}</span></div>
            <div className="flex justify-between gap-3 text-xs py-0.5"><span className="text-mute">Last model</span><span className="font-semibold truncate ml-4">{lastUsed || '—'}</span></div>
            <div className="flex justify-between gap-3 text-xs py-0.5"><span className="text-mute">On stage</span><span className="font-semibold truncate ml-4">{stage ? stage.model_name : '—'}</span></div>
          </div>
        </div>
      </div>

      {regenAsk && (
        <Modal title="Regenerate this image?" onClose={() => setRegenAsk(null)}>
          <p className="text-sm text-slate-600 leading-relaxed">Regenerate with the same prompt — or edit the prompt first, then generate your changed version?</p>
          <div className="mt-3 border border-line bg-panel px-3 py-2 text-xs text-slate-600 leading-relaxed max-h-24 overflow-y-auto" style={{ borderRadius: 10 }}>{editablePromptOf(regenAsk)}</div>
          <div className="flex flex-wrap justify-end gap-2 mt-5">
            <button className="btn-ghost" onClick={() => setRegenAsk(null)}>Cancel</button>
            <button className="btn-ghost" onClick={regenEditFirst}>Edit prompt first</button>
            <button className="btn-primary" onClick={() => { const r = regenAsk; setRegenAsk(null); doRegenerate(r); }}>Regenerate now</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
