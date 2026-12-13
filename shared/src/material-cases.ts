// 안내 자료 규칙의 사례 표(#213, ADR-0008). 공유 스키마·서버·목 API 테스트가 같은 표를 돌아 같은 답을 내는지 본다. 테스트 전용.

export const ADDRESS_OK = [
  'https://example.org',
  'https://example.org/a.png',
  'https://example.org:8443/a.png?size=large&x=1#part',
  'HTTPS://Example.org/A.PNG',
  'https://example.org/@someone/a.png',
  'https://example.org/a%20b.png',
  'https://example.org/그림.png',
  'https://그림.example/a.png',
];

export const ADDRESS_REFUSED = [
  '',
  'a picture of two bars',
  'example.org/a.png',
  'http://example.org/a.png',
  'javascript:alert(1)',
  'data:image/png;base64,iVBORw0KGgo=',
  'ftp://example.org/a.png',
  '//example.org/a.png',
  'https:example.org/a.png',
  'https:/example.org/a.png',
  'https:///example.org/a.png',
  'https://',
  'https://?a=1',
  'https://user:pw@example.org/a.png',
  'https://www.youtube.com@evil.example/a.png',
  'https://@example.org/a.png',
  'https://exa mple.org/a.png',
  'https://example.org/a b.png',
  ' https://example.org/a.png',
  'https://example.org/a.png ',
  'https://example.org/a.png\n',
  'https://example.org/a\t.png',
  'https://example.org/a\u0000.png',
  'https://example.org\\a.png',
  'https://example.org:99999/a.png',
];

const YT = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
const VIMEO = 'https://player.vimeo.com/video/76979871';
/** [주소, 공급처, 영상 id, 삽입 주소] */
export const VIDEO_OK: [address: string, provider: 'youtube' | 'vimeo', id: string, src: string][] = [
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=30s', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://youtube.com/watch?v=dQw4w9WgXcQ#t=10', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://youtu.be/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://youtu.be/dQw4w9WgXcQ?si=abc123', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://www.youtube.com/embed/dQw4w9WgXcQ?start=5', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://www.youtube.com/live/dQw4w9WgXcQ?feature=share', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ', YT],
  ['https://youtu.be/a-b_c-d_e-f', 'youtube', 'a-b_c-d_e-f', 'https://www.youtube-nocookie.com/embed/a-b_c-d_e-f'],
  ['https://vimeo.com/76979871', 'vimeo', '76979871', `${VIMEO}?dnt=1`],
  ['https://www.vimeo.com/76979871/', 'vimeo', '76979871', `${VIMEO}?dnt=1`],
  ['https://vimeo.com/76979871#t=10s', 'vimeo', '76979871', `${VIMEO}?dnt=1`],
  ['https://vimeo.com/76979871/abcdef1234', 'vimeo', '76979871', `${VIMEO}?h=abcdef1234&dnt=1`],
  ['https://vimeo.com/76979871?h=abcdef1234', 'vimeo', '76979871', `${VIMEO}?h=abcdef1234&dnt=1`],
  ['https://player.vimeo.com/video/76979871', 'vimeo', '76979871', `${VIMEO}?dnt=1`],
  ['https://player.vimeo.com/video/76979871?h=abcdef1234&title=0', 'vimeo', '76979871', `${VIMEO}?h=abcdef1234&dnt=1`],
];

/** 삽입하지 않는 주소. 저장할 수 있는 것은 새 탭 링크가 된다. */
export const VIDEO_REFUSED = [
  'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com.evil.example/embed/dQw4w9WgXcQ',
  'https://evil.example/www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://evil.example/?u=https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://youtu.be.evil.example/dQw4w9WgXcQ',
  'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com:443/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com\\@evil.example/watch?v=dQw4w9WgXcQ',
  'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'javascript:alert(1)//https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/watch?v=dQw4w9WgXc',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQx',
  'https://www.youtube.com/watch?v=dQw4w9WgXc%51',
  'https://www.youtube.com/embed/%64Qw4w9WgXcQ',
  'https://www.youtube.com/embed/dQw4w9WgXcQ/../../watch',
  'https://www.youtube.com/embed/dQw4w9WgXcQ"><script>alert(1)</script>',
  'https://www.youtube.com/watch?vv=dQw4w9WgXcQ',
  'https://www.youtube.com/watch?x=1#&v=dQw4w9WgXcQ',
  'https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf',
  'https://www.youtube.com/@somechannel',
  'https://www.youtube.com/channel/UC1234567890abcdefghijkl',
  'https://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ',
  'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://www.xn--youtbe-6ya.com/watch?v=dQw4w9WgXcQ',
  'https://vimeo.com.evil.example/76979871',
  'https://player.vimeo.com.evil.example/video/76979871',
  'https://vimeo.com/76979871abc',
  'https://vimeo.com/user1234567',
  'https://vimeo.com/channels/staffpicks/76979871',
  'https://player.vimeo.com/video/76979871%3Fh=abcdef1234',
];

const picture = (o: Record<string, unknown> = {}) => ({ kind: 'image', section: 'problem', url: 'https://example.org/a.png', text: 'Two bars', ...o });
/** 올린 파일을 가리키는 그림(#215). */
const FILE = '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.png';
const filePicture = (o: Record<string, unknown> = {}) => ({ kind: 'image_file', section: 'problem', file: FILE, text: 'Two bars', ...o });
/** 둘째 항목이 틀린 목록. */
const second = (o: Record<string, unknown>) => [picture(), picture(o)];
/** 저장을 거절할 목록. at = `brief_materials` 아래의 경로(문자열), code = zod 이슈 코드. */
export const REFUSED_LISTS: { name: string; list: unknown[]; at: string[]; code: string }[] = [
  { name: 'http address', list: second({ url: 'http://example.org/a.png' }), at: ['1', 'url'], code: 'custom' },
  { name: 'javascript address', list: second({ kind: 'video', url: 'javascript:alert(1)' }), at: ['1', 'url'], code: 'custom' },
  { name: 'data address', list: second({ url: 'data:image/png;base64,iVBORw0KGgo=' }), at: ['1', 'url'], code: 'custom' },
  { name: 'plain words', list: second({ url: 'a picture of two bars' }), at: ['1', 'url'], code: 'custom' },
  { name: 'empty address', list: second({ url: '' }), at: ['1', 'url'], code: 'custom' },
  { name: 'address with a space', list: second({ url: 'https://example.org/a b.png' }), at: ['1', 'url'], code: 'custom' },
  { name: 'address with sign-in details', list: second({ url: 'https://user:pw@example.org/a.png' }), at: ['1', 'url'], code: 'custom' },
  { name: 'address over 2048 characters', list: second({ url: 'https://example.org/'.padEnd(2049, 'a') }), at: ['1', 'url'], code: 'too_big' },
  { name: 'picture with no description', list: second({ text: '' }), at: ['1', 'text'], code: 'invalid_format' },
  { name: 'picture with a white-space description', list: second({ text: ' \n ' }), at: ['1', 'text'], code: 'invalid_format' },
  { name: 'description over 300 characters', list: second({ text: 'a'.repeat(301) }), at: ['1', 'text'], code: 'too_big' },
  { name: 'six items', list: Array.from({ length: 6 }, () => picture()), at: [], code: 'too_big' },
  { name: 'unknown kind', list: second({ kind: 'audio' }), at: ['1', 'kind'], code: 'invalid_union' },
  { name: 'unknown key', list: second({ html: '<b>x</b>' }), at: ['1'], code: 'unrecognized_keys' },
  { name: 'file: a backup name', list: [picture(), filePicture({ file: 'remath-20261031.sqlite' })], at: ['1', 'file'], code: 'invalid_format' },
  { name: 'file: a path', list: [picture(), filePicture({ file: '../x.png' })], at: ['1', 'file'], code: 'invalid_format' },
  { name: 'file: an uppercase id', list: [picture(), filePicture({ file: FILE.replace('.png', '').toUpperCase() + '.png' })], at: ['1', 'file'], code: 'invalid_format' },
  { name: 'file picture without the description key', list: [picture(), filePicture({ text: undefined })], at: ['1', 'text'], code: 'invalid_type' },
  { name: 'file picture with a white-space description', list: [picture(), filePicture({ text: ' ' })], at: ['1', 'text'], code: 'invalid_format' },
  { name: 'file picture that also has an address', list: [picture(), filePicture({ url: 'https://example.org/a.png' })], at: ['1'], code: 'unrecognized_keys' },
  { name: 'a file picture after five addresses', list: [...Array.from({ length: 5 }, () => picture()), filePicture()], at: [], code: 'too_big' },
];
