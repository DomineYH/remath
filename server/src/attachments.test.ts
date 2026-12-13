// #215: the store face for uploaded pictures. Every path is built from a checked id under the environment's own attachments/ folder. The SDK is mocked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentPath, vercelAttachments } from './attachments.ts';

const sdk = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn(), del: vi.fn(), list: vi.fn() }));
vi.mock('@vercel/blob', () => sdk);

const ID = `${crypto.randomUUID()}.png`, OTHER = `${crypto.randomUUID()}.gif`;
const signal = expect.any(AbortSignal);

beforeEach(() => { vi.resetAllMocks(); });

describe('attachmentPath', () => {
  it('follows the environment prefix of the backups', () => {
    expect(attachmentPath('production', ID)).toBe(`attachments/${ID}`);
    expect(attachmentPath('preview', ID)).toBe(`preview/attachments/${ID}`);
    expect(attachmentPath(undefined, ID)).toBe(`local/attachments/${ID}`);
  });
});

describe('ids that are not file ids', () => {
  it.each(['remath-20261031.sqlite', '../remath-20261031.sqlite', 'x/y.png'])('%s reaches no path and no store call', async id => {
    expect(() => attachmentPath('production', id)).toThrow(/attachment id/);
    const store = vercelAttachments('production');
    await expect(store.put(id, Buffer.from('x'), 'image/png')).rejects.toThrow(/attachment id/);
    await expect(store.get(id)).rejects.toThrow(/attachment id/);
    await expect(store.del([ID, id])).rejects.toThrow(/attachment id/);
    for (const f of Object.values(sdk)) expect(f).not.toHaveBeenCalled();
  });
});

describe('vercelAttachments', () => {
  it('writes privately, once, under the exact name, with the checked type and a time limit', async () => {
    await vercelAttachments('preview').put(ID, Buffer.from('x'), 'image/png');
    expect(sdk.put.mock.calls).toEqual([[`preview/attachments/${ID}`, Buffer.from('x'),
      { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'image/png', abortSignal: signal }]]);
  });
  it('reads the private object as a stream, and a missing one is null', async () => {
    const stream = new ReadableStream<Uint8Array>(), store = vercelAttachments('production');
    sdk.get.mockResolvedValueOnce({ statusCode: 200, stream, headers: new Headers(), blob: {} }).mockResolvedValueOnce(null);
    expect(await store.get(ID)).toEqual({ stream });
    expect(await store.get(OTHER)).toBeNull();
    expect(sdk.get.mock.calls).toEqual([[`attachments/${ID}`, { access: 'private', abortSignal: signal }], [`attachments/${OTHER}`, { access: 'private', abortSignal: signal }]]);
  });
  it('deletes the exact paths in one call and never lists', async () => {
    await vercelAttachments(undefined).del([ID, OTHER]);
    expect(sdk.del.mock.calls).toEqual([[[`local/attachments/${ID}`, `local/attachments/${OTHER}`], { abortSignal: signal }]]);
    expect(sdk.list).not.toHaveBeenCalled();
  });
});
