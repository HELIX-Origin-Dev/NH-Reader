/**
 * Last-word tag autocomplete helpers for the Browse search box.
 *
 * The query is free-text search grammar (`tag:"big breasts" -artist:x`).
 * Suggestions replace only the final whitespace-separated word, keeping
 * any leading `-` negation and re-quoting names that contain spaces,
 * exactly like the source site's own search box.
 */
import type { NhTagRef } from '@shared/types';

export interface LastWord {
  /** Index where the final word starts (including a leading `-`). */
  start: number;
  /** The word text without the negation prefix. */
  text: string;
  /** Whether the word carries a `-` negation prefix. */
  negated: boolean;
}

export function lastWordOf(query: string): LastWord {
  const start = query.search(/\S+$/);
  if (start < 0) return { start: query.length, text: '', negated: false };
  const word = query.slice(start);
  const negated = word.startsWith('-');
  return { start, text: negated ? word.slice(1) : word, negated };
}

function quoteTerm(name: string): string {
  const clean = name.trim().replace(/"/g, '');
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

/** Replace the query's last word with a type-prefixed suggestion. */
export function applyTagSuggestion(query: string, tag: NhTagRef): string {
  const { start, negated } = lastWordOf(query);
  const typePrefix = tag.type && tag.type !== 'tag' ? tag.type : 'tag';
  const clause = `${negated ? '-' : ''}${typePrefix}:${quoteTerm(tag.name)}`;
  return query.slice(0, start) + clause + ' ';
}
