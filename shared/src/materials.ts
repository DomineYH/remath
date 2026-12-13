// 안내 자료(#213, ADR-0008): 관리자가 시나리오 안내 패널의 구역에 붙이는 그림 링크와 영상 링크. 항목 모양, 상한, 주소 규칙, 영상 삽입 주소를 여기서만 정한다.
import { z } from 'zod';

export const BRIEF_MATERIALS_MAX = 5;   // items per language edition
export const BRIEF_URL_MAX = 2048;      // characters of the address as typed
export const BRIEF_TEXT_MAX = 300;      // characters of the description
export const BRIEF_SECTIONS = ['situation', 'problem', 'solution'] as const;
export type BriefSection = (typeof BRIEF_SECTIONS)[number];

/** The one address rule. true = the string may be stored and used as href or img src exactly as typed. */
export function briefUrlOk(s: string): boolean {
  if (!/^https:\/\/[^/?#]/i.test(s)) return false;                      // https only, and a host right after the two slashes
  if (/[\s\\\p{Cc}]/u.test(s)) return false;                            // no white space, backslash or control character anywhere
  if (s.slice(8).split(/[/?#]/, 1)[0].includes('@')) return false;     // no sign-in details in the address
  try { const u = new URL(s); return u.protocol === 'https:' && u.username === '' && u.password === '' && u.hostname !== ''; }
  catch { return false; }
}

const section = z.enum(BRIEF_SECTIONS);
const url = z.string().max(BRIEF_URL_MAX).refine(briefUrlOk, 'must be an https address');
const text = z.string().max(BRIEF_TEXT_MAX);
/** One brief material. #215 adds a third member (a stored-file picture); the two members here do not change. */
export const BriefMaterial = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('image'), section, url, text: text.regex(/\S/, 'a picture needs a description') }),
  z.strictObject({ kind: z.literal('video'), section, url, text }),
]);
export type BriefMaterial = z.infer<typeof BriefMaterial>;
export const BriefMaterials = z.array(BriefMaterial).max(BRIEF_MATERIALS_MAX);
/** Kinds that are a picture: such an item hides the stored brief drawing of its section. #215 adds its kind here. */
export const isBriefPicture = (m: BriefMaterial): boolean => m.kind === 'image';

export interface VideoEmbed { provider: 'youtube' | 'vimeo'; id: string; src: string }
const YOUTUBE = [
  /^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*?&)?v=([A-Za-z0-9_-]{11})(?:[&#].*)?$/,
  /^https:\/\/(?:www\.|m\.)?youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?(?:[?#].*)?$/,
  /^https:\/\/www\.youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{11})\/?(?:[?#].*)?$/,
  /^https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})\/?(?:[?#].*)?$/,
];
const VIMEO = [
  /^https:\/\/(?:www\.)?vimeo\.com\/(\d{6,12})(?:\/([0-9a-f]{8,32}))?\/?(?:[?#].*)?$/,
  /^https:\/\/player\.vimeo\.com\/video\/(\d{6,12})\/?(?:[?#].*)?$/,
];
const VIMEO_HASH = /[?&]h=([0-9a-f]{8,32})(?:&|$)/;
/** Provider and id of a video address, or null. The frame address is built here from the id and, for an unlisted Vimeo video, its hash; the typed string is never a frame address. */
export function videoEmbed(url: string): VideoEmbed | null {
  if (!briefUrlOk(url)) return null;
  for (const re of YOUTUBE) { const m = re.exec(url); if (m) return { provider: 'youtube', id: m[1], src: `https://www.youtube-nocookie.com/embed/${m[1]}` }; }
  for (const re of VIMEO) {
    const m = re.exec(url);
    if (m) { const hash = m[2] ?? VIMEO_HASH.exec(url.split('#', 1)[0])?.[1]; return { provider: 'vimeo', id: m[1], src: `https://player.vimeo.com/video/${m[1]}?${hash ? `h=${hash}&` : ''}dnt=1` }; }
  }
  return null;
}
