// Live dictation (Ray): the Web Speech API with interim results — words
// appear in the prompt box WHILE he speaks, not after a recording is
// sent away. Uses the default input device (laptop mic, or buds/headset
// when they are the Windows default). Returns null when the runtime has
// no SpeechRecognition (the caller then falls back to record+transcribe).

export function createDictation({ onInterim, onFinal, onError, onEnd }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const rec = new SR();
  rec.lang = 'en-IN'; // English (India) — also follows Hinglish speech well
  rec.interimResults = true;
  rec.continuous = true;
  let wantLive = false;
  rec.onresult = (e) => {
    let interim = '';
    let fin = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) fin += r[0].transcript;
      else interim += r[0].transcript;
    }
    if (fin.trim()) onFinal && onFinal(fin.trim());
    else if (interim) onInterim && onInterim(interim);
  };
  rec.onerror = (e) => { onError && onError(e.error || 'unknown'); };
  rec.onend = () => {
    // Chrome ends recognition after pauses even in continuous mode —
    // restart while the user still wants to dictate.
    if (wantLive) {
      try { rec.start(); return; } catch { /* fall through to onEnd */ }
    }
    onEnd && onEnd();
  };
  return {
    start() { wantLive = true; try { rec.start(); } catch { /* already running */ } },
    stop() { wantLive = false; try { rec.stop(); } catch { /* not running */ } },
  };
}
