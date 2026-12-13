// #215: the rules for an uploaded picture. The type is what the bytes say, and a file id carries that type.
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_ID, ATTACHMENT_MAX_BYTES, AttachmentId, AttachmentUploaded, attachmentType, sniffImage } from './attachment.ts';

const text = (s: string) => new TextEncoder().encode(s);
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const uuid = crypto.randomUUID();

describe('sniffImage', () => {
  it.each([
    ['image/png', Uint8Array.from([...PNG, 0, 0, 0, 13])],
    ['image/jpeg', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16])],
    ['image/gif', text('GIF87a..')],
    ['image/gif', text('GIF89a..')],
    ['image/webp', Uint8Array.from([...text('RIFF'), 0x24, 0xff, 0, 0x80, ...text('WEBPVP8 ')])],
  ])('reads %s from the first bytes', (type, bytes) => expect(sniffImage(bytes)).toBe(type));

  it.each([
    ['an SVG', text('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['an SVG with an XML header', text('<?xml version="1.0"?><svg/>')],
    ['a PDF', text('%PDF-1.7')],
    ['plain text', text('just some words here')],
    ['an empty file', new Uint8Array()],
    ['a PNG signature at offset 1', Uint8Array.from([0, ...PNG, 0, 0, 0, 13])],
    ['a WAVE file', text('RIFF....WAVEfmt ')],
    ['GIF88a', text('GIF88a..')],
    ['a 2-byte file', Uint8Array.from([0xff, 0xd8])],
  ])('refuses %s', (_name, bytes) => expect(sniffImage(bytes)).toBeNull());
});

describe('file id', () => {
  it('is a lowercase v4 uuid and one of the four extensions', () => {
    for (const ext of ['png', 'jpg', 'webp', 'gif']) expect(AttachmentUploaded.parse({ id: `${uuid}.${ext}` })).toEqual({ id: `${uuid}.${ext}` });
  });
  it.each([
    'remath-20261031.sqlite', '../remath-20261031.sqlite', 'a/b.png', `x/${uuid}.png`, `${uuid}.png\n`,
    '3F2504E0-4F89-41D3-9A0C-0305E82C3301.png', uuid, `${uuid}.svg`, '00000000-0000-1000-8000-000000000001.png',
  ])('refuses %j', id => {
    expect(ATTACHMENT_ID.test(id)).toBe(false);
    expect(AttachmentId.safeParse(id).success).toBe(false);
  });
  it.each([['png', 'image/png'], ['jpg', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif']])('.%s is served as %s', (ext, type) =>
    expect(attachmentType(`${uuid}.${ext}`)).toBe(type));
});

it('a file may be 4 MB', () => expect(ATTACHMENT_MAX_BYTES).toBe(4194304));
