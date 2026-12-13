// #213: the brief materials' rules (ADR-0008): the address rule, the item schema, and the frame address of a video.
import { describe, expect, it } from 'vitest';
import { ADDRESS_OK, ADDRESS_REFUSED, REFUSED_LISTS, VIDEO_OK, VIDEO_REFUSED } from './material-cases.ts';
import { BRIEF_MATERIALS_MAX, BRIEF_TEXT_MAX, BRIEF_URL_MAX, BriefMaterials, briefUrlOk, isBriefPicture, materialFiles, videoEmbed } from './materials.ts';

const image = { kind: 'image', section: 'problem', url: 'https://example.org/a.png', text: 'Two bars' };
const video = { kind: 'video', section: 'situation', url: 'https://example.org/lesson.mp4', text: '' };
const file = { kind: 'image_file', section: 'solution', file: '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.webp', text: 'Two bars' };
const issues = (list: unknown) => BriefMaterials.safeParse(list).error?.issues.map(i => ({ code: i.code, path: i.path.map(String) })) ?? [];

describe('briefUrlOk: only an https address, exactly as typed', () => {
  it.each(ADDRESS_OK)('takes %s', s => expect(briefUrlOk(s)).toBe(true));
  it.each(ADDRESS_REFUSED.map(s => [JSON.stringify(s), s]))('refuses %s', (_, s) => expect(briefUrlOk(s)).toBe(false));
});

describe('BriefMaterials: the list of one language edition', () => {
  it('the limits are 5 items, 2048 characters for an address and 300 for a description', () =>
    expect([BRIEF_MATERIALS_MAX, BRIEF_URL_MAX, BRIEF_TEXT_MAX]).toEqual([5, 2048, 300]));

  it('keeps five valid items exactly as typed, in order', () => {
    const list = [image, { ...video, text: '  Lesson  ' }, { ...image, section: 'solution', text: ' a ' }, { ...image, section: 'situation' }, video];
    expect(BriefMaterials.parse(structuredClone(list))).toEqual(list);
  });

  it('takes an address of 2048 characters and a description of 300, and refuses one more', () => {
    const url = (n: number) => 'https://example.org/'.padEnd(n, 'a');
    expect(issues([{ ...image, url: url(2048), text: 'a'.repeat(300) }])).toEqual([]);
    expect(issues([{ ...image, url: url(2049) }])).toEqual([{ code: 'too_big', path: ['0', 'url'] }]);
    expect(issues([{ ...video, text: 'a'.repeat(301) }])).toEqual([{ code: 'too_big', path: ['0', 'text'] }]);
  });

  it.each(REFUSED_LISTS)('refuses a list with: $name', ({ list, at, code }) =>
    expect(issues(list)).toContainEqual({ code, path: at }));

  it('needs all four keys of an item and a known section', () => {
    for (const key of Object.keys(image)) expect(issues([Object.fromEntries(Object.entries(image).filter(([k]) => k !== key))]).map(i => i.path), key).toEqual([['0', key]]);
    expect(issues([{ ...image, section: 'greeting' }]).map(i => i.path)).toEqual([['0', 'section']]);
  });

  it('keeps a picture that is an uploaded file, next to the other kinds', () =>
    expect(BriefMaterials.parse([image, file, video])).toEqual([image, file, video]));

  it('an address picture and a file picture are pictures, a video is not', () =>
    expect(BriefMaterials.parse([image, file, video]).map(isBriefPicture)).toEqual([true, true, false]));
});

describe('materialFiles: the uploaded files a scenario uses (#215)', () => {
  const other = { ...file, file: 'f3a1c9d4-7b26-4c58-8e90-1a2b3c4d5e6f.gif' };
  const of = (ko: unknown[], en: unknown[]) => [...materialFiles({ translations: { ko: { brief_materials: BriefMaterials.parse(ko) }, en: { brief_materials: BriefMaterials.parse(en) } } })];
  it('names each file of both editions once', () => {
    expect(of([image, file, { ...file, section: 'problem' }], [video, other, file])).toEqual([file.file, other.file]);
    expect(of([image], [video])).toEqual([]);
  });
});

describe('videoEmbed: the frame address is the fixed template and the id, nothing else', () => {
  const TEMPLATE = {
    youtube: /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/,
    vimeo: /^https:\/\/player\.vimeo\.com\/video\/\d{6,12}\?(h=[0-9a-f]{8,32}&)?dnt=1$/,
  };
  it.each(VIDEO_OK)('%s plays in a frame', (address, provider, id, src) => {
    expect(videoEmbed(address)).toEqual({ provider, id, src });
    expect(src).toMatch(TEMPLATE[provider]);
  });
  it.each(VIDEO_REFUSED)('%s gets no frame', address => expect(videoEmbed(address)).toBeNull());
});
