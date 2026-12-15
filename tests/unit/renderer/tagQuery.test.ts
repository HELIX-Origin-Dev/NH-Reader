import { describe, expect, it } from 'vitest';
import { applyTagSuggestion, lastWordOf } from '../../../src/renderer/app/tagQuery';
import { makeTagRef } from '../../helpers/fixtures';

describe('lastWordOf', () => {
  it('finds the final word', () => {
    expect(lastWordOf('big br')).toEqual({ start: 4, text: 'br', negated: false });
    expect(lastWordOf('solo')).toEqual({ start: 0, text: 'solo', negated: false });
  });

  it('detects negation and strips it from the text', () => {
    expect(lastWordOf('x -art')).toEqual({ start: 2, text: 'art', negated: true });
  });

  it('handles empty / trailing-space queries', () => {
    expect(lastWordOf('')).toEqual({ start: 0, text: '', negated: false });
    expect(lastWordOf('abc ')).toEqual({ start: 4, text: '', negated: false });
  });
});

describe('applyTagSuggestion', () => {
  it('inserts a type-prefixed clause replacing the last word', () => {
    const tag = makeTagRef({ id: 1, type: 'artist', name: 'yoshiwo' });
    expect(applyTagSuggestion('mahou yo', tag)).toBe('mahou artist:yoshiwo ');
  });

  it('quotes names containing whitespace', () => {
    const tag = makeTagRef({ id: 2, type: 'tag', name: 'big breasts' });
    expect(applyTagSuggestion('br', tag)).toBe('tag:"big breasts" ');
  });

  it('preserves negation', () => {
    const tag = makeTagRef({ id: 3, type: 'tag', name: 'lolicon' });
    expect(applyTagSuggestion('x -lol', tag)).toBe('x -tag:lolicon ');
  });
});
