import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  handleLocalRequest,
  isPathUnderRoots,
  parseLocalRequest,
  type LocalProtocolDeps,
} from '../../../../src/main/services/localProtocol';

/** Build the URL shapes `downloadService` actually produces. */
function pageUrl(filePath: string): string {
  return `nh-local://page/${encodeURIComponent(filePath)}`;
}
function cbzUrl(archive: string, entry: string): string {
  return `nh-local://cbz/${encodeURIComponent(archive)}?entry=${encodeURIComponent(entry)}`;
}

const ROOT = path.join(path.sep === '\\' ? 'D:\\data' : '/data');

function deps(overrides: Partial<Omit<LocalProtocolDeps, 'handle'>> = {}): Omit<LocalProtocolDeps, 'handle'> {
  return {
    fetchFile: vi.fn(async (u: string) => new Response(`file:${u}`, { status: 200 })),
    allowedRoots: () => [ROOT],
    exists: () => true,
    readEntry: vi.fn(async () => ({ data: Buffer.from('page-bytes'), mimeType: 'image/webp' })),
    ...overrides,
  };
}

describe('parseLocalRequest', () => {
  it('parses page URLs back to the absolute path', () => {
    const file = path.join(ROOT, 'gallery', '001.webp');
    expect(parseLocalRequest(pageUrl(file))).toEqual({ kind: 'page', filePath: file });
  });

  it('parses cbz URLs with their entry parameter', () => {
    const archive = path.join(ROOT, 'gallery.cbz');
    expect(parseLocalRequest(cbzUrl(archive, 'pages/2.jpg'))).toEqual({
      kind: 'cbz',
      filePath: archive,
      entry: 'pages/2.jpg',
    });
  });

  it('rejects other schemes, hosts and malformed input', () => {
    expect(parseLocalRequest('https://example.com/x.webp')).toBeNull();
    expect(parseLocalRequest(`nh-local://other/${encodeURIComponent('/x')}`)).toBeNull();
    expect(parseLocalRequest('not a url')).toBeNull();
    expect(parseLocalRequest('nh-local://page/')).toBeNull();
  });
});

describe('isPathUnderRoots', () => {
  it('allows the root itself and descendants', () => {
    expect(isPathUnderRoots(ROOT, [ROOT])).toBe(true);
    expect(isPathUnderRoots(path.join(ROOT, 'a', 'b.webp'), [ROOT])).toBe(true);
  });

  it('rejects parents, siblings and unrelated paths', () => {
    expect(isPathUnderRoots(path.dirname(ROOT), [ROOT])).toBe(false);
    expect(isPathUnderRoots(`${ROOT}-evil${path.sep}x.webp`, [ROOT])).toBe(false);
    expect(isPathUnderRoots(path.join(ROOT, '..', 'escape.webp'), [ROOT])).toBe(false);
  });

  it('skips empty roots', () => {
    expect(isPathUnderRoots(path.join(ROOT, 'x.webp'), ['', ROOT])).toBe(true);
    expect(isPathUnderRoots(path.join(ROOT, 'x.webp'), [''])).toBe(false);
  });
});

describe('handleLocalRequest', () => {
  it('serves folder pages through fetchFile', async () => {
    const file = path.join(ROOT, 'g', '1.webp');
    const res = await handleLocalRequest(pageUrl(file), deps());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(encodeURIComponent('1.webp'));
  });

  it('streams CBZ entries with their mime type', async () => {
    const archive = path.join(ROOT, 'g.cbz');
    const res = await handleLocalRequest(cbzUrl(archive, '1.webp'), deps());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(await res.text()).toBe('page-bytes');
  });

  it('refuses paths outside the allowed roots', async () => {
    const outside = path.join(path.dirname(ROOT), 'secret.webp');
    const res = await handleLocalRequest(pageUrl(outside), deps());
    expect(res.status).toBe(403);
  });

  it('refuses missing files even inside the roots', async () => {
    const res = await handleLocalRequest(pageUrl(path.join(ROOT, 'gone.webp')), deps({ exists: () => false }));
    expect(res.status).toBe(403);
  });

  it('rejects CBZ requests without an entry or with a non-CBZ file', async () => {
    const noEntry = await handleLocalRequest(cbzUrl(path.join(ROOT, 'g.cbz'), ''), deps());
    expect(noEntry.status).toBe(400);
    const wrongExt = await handleLocalRequest(cbzUrl(path.join(ROOT, 'g.zip'), '1.webp'), deps());
    expect(wrongExt.status).toBe(400);
  });

  it('maps a missing CBZ entry to 404', async () => {
    const res = await handleLocalRequest(
      cbzUrl(path.join(ROOT, 'g.cbz'), 'nope.webp'),
      deps({ readEntry: vi.fn(async () => null) })
    );
    expect(res.status).toBe(404);
  });

  it('rejects unparseable URLs', async () => {
    const res = await handleLocalRequest('nh-local://nope/x', deps());
    expect(res.status).toBe(400);
  });
});
