// Voice-mode text merging (Ray): voice mode transcribes overlapping
// audio chunks (each new chunk re-hears the last ~0.8s), so the chunk's
// opening words often repeat the tail of what's already in the box.
// mergeTranscript drops that repeated overlap before appending.

function normWord(w) {
  return String(w || '').toLowerCase().replace(/[^a-z0-9']/g, '');
}

export function mergeTranscript(existing, chunk) {
  const cur = (existing || '').trim();
  const add = (chunk || '').trim();
  if (!add) return existing || '';
  if (!cur) return add;
  const curWords = cur.split(/\s+/);
  const addWords = add.split(/\s+/);
  const maxK = Math.min(8, curWords.length, addWords.length);
  let k = 0;
  for (let cand = maxK; cand > 0; cand--) {
    let ok = true;
    for (let i = 0; i < cand; i++) {
      if (normWord(curWords[curWords.length - cand + i]) !== normWord(addWords[i])) { ok = false; break; }
    }
    if (ok) { k = cand; break; }
  }
  const rest = addWords.slice(k).join(' ');
  return rest ? `${cur} ${rest}` : cur;
}
