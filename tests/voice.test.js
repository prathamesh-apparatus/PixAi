import { describe, it, expect } from 'vitest';
import { mergeTranscript } from '../src/utils/voice.js';

describe('mergeTranscript — voice-mode chunk merging', () => {
  it('appends a fresh chunk to existing text', () => {
    expect(mergeTranscript('create a', 'web ui for a shop')).toBe('create a web ui for a shop');
  });
  it('drops the repeated overlap words the next chunk re-heard', () => {
    expect(mergeTranscript('create a web ui', 'a web ui for a shop')).toBe('create a web ui for a shop');
  });
  it('handles an empty box and an empty chunk', () => {
    expect(mergeTranscript('', 'hello world')).toBe('hello world');
    expect(mergeTranscript('hello', '')).toBe('hello');
  });
  it('a chunk that only repeats the tail adds nothing', () => {
    expect(mergeTranscript('create a web ui', 'a web ui')).toBe('create a web ui');
  });
  it('overlap matching ignores case and punctuation', () => {
    expect(mergeTranscript('make a poster,', 'Poster for a sale')).toBe('make a poster, for a sale');
  });
});
