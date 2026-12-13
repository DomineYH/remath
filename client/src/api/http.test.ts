// #215: the file upload is the one request that is not JSON, and the platform may refuse it before our server answers.
import { describe, expect, it, vi } from 'vitest';
import { createHttpApi } from './http.ts';
import { ApiError } from './types.ts';

const file = new Blob(['picture'], { type: 'image/png' });
const answering = (r: Response) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => r);
  return { fetch, api: createHttpApi({ realm: 'admin', fetch }) };
};

describe('uploadAttachment', () => {
  it('sends the file itself as application/octet-stream', async () => {
    const { fetch, api } = answering(Response.json({ id: 'f.png' }, { status: 201 }));
    expect(await api.uploadAttachment(file)).toEqual({ id: 'f.png' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect([url, init!.method, init!.credentials]).toEqual(['/api/admin/attachments', 'POST', 'same-origin']);
    expect(init!.body).toBe(file);
    expect(new Headers(init!.headers).get('content-type')).toBe('application/octet-stream');
  });
  it("the platform's own 413 becomes attachment_too_large", async () => {
    const { api } = answering(new Response('Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE', { status: 413 }));
    const err = await api.uploadAttachment(file).catch(e => e);
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code]).toEqual([413, 'attachment_too_large']);
  });
  it("our server's error body is passed on", async () => {
    const { api } = answering(Response.json({ error: { code: 'attachment_type', message: 'm' } }, { status: 415 }));
    expect(await api.uploadAttachment(file).catch(e => [e.status, e.code])).toEqual([415, 'attachment_type']);
  });
  it('a 413 page on another route is not called a file error', async () => {
    const { api } = answering(new Response('too large', { status: 413 }));
    expect(await api.createGroup({ name: 'g', member_ids: [], scenario_ids: [] }).catch(e => e)).not.toBeInstanceOf(ApiError);
  });
});
