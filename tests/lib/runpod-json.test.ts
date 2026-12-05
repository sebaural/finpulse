import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseModelJson } from '@/lib/runpod';

describe('parseModelJson', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('parses valid JSON inside fences and preamble untouched', () => {
    expect(parseModelJson('Here:\n```json\n{"a": [1, 2]}\n```')).toEqual({ a: [1, 2] });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('escapes raw newlines inside strings', () => {
    expect(parseModelJson('{"a": "line one\n\nline two"}')).toEqual({ a: 'line one\n\nline two' });
  });

  it('inserts a missing comma between array objects', () => {
    const raw = '{"p": [\n  {"t": "a", "x": "1"}\n  {"t": "b", "x": "2"}\n], "m": "z"}';
    expect(parseModelJson(raw)).toEqual({
      p: [
        { t: 'a', x: '1' },
        { t: 'b', x: '2' },
      ],
      m: 'z',
    });
  });

  it('escapes unescaped inner quotes', () => {
    const raw = '{"text": "Senators said "further investigation is warranted", citing gaps.", "n": "ok"}';
    expect(parseModelJson(raw)).toEqual({
      text: 'Senators said "further investigation is warranted", citing gaps.',
      n: 'ok',
    });
  });

  it('closes an array whose ] the model forgot', () => {
    const raw = '{"p": [{"t": "a"}, {"t": "b"}}, "m": "z"}';
    expect(parseModelJson(raw)).toEqual({ p: [{ t: 'a' }, { t: 'b' }], m: 'z' });
  });

  it('drops trailing commas and closes truncated output', () => {
    expect(parseModelJson('{"a": [1, 2,], "b": {"c": "d",}}')).toEqual({ a: [1, 2], b: { c: 'd' } });
  });

  it('throws with the start of the raw output when unrepairable', () => {
    expect(() => parseModelJson('no json here')).toThrow(/No JSON object/);
    expect(() => parseModelJson('{"a": : :}')).toThrow(/model output starts: \{"a"/);
  });
});
