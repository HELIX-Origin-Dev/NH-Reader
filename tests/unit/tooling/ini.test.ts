import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs parser module, no declarations
import { parseIni } from '../../../scripts/test/ini.mjs';

describe('parseIni', () => {
  it('parses key=value pairs, trimming whitespace', () => {
    expect(parseIni('port=9222\n gallery = popular-first \n')).toEqual({
      port: '9222',
      gallery: 'popular-first',
    });
  });

  it('skips comments, blanks, sections and malformed lines', () => {
    const text = ['# comment', '; another', '', '[cdp]', 'key-no-equals-line', '=novalue-key', 'a=1'].join('\n');
    expect(parseIni(text)).toEqual({ a: '1' });
  });

  it('keeps everything after the first = as the value', () => {
    expect(parseIni('expr=a=b=c')).toEqual({ expr: 'a=b=c' });
  });

  it('later keys win over earlier ones', () => {
    expect(parseIni('port=1\nport=2')).toEqual({ port: '2' });
  });
});
