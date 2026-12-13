// 안내 자료 하나(#213, ADR-0008). 시나리오 안내 패널과 위저드 미리보기가 같은 컴포넌트를 쓴다. 관리자가 넣은 글은 텍스트와 속성 값으로만 들어간다.
import { briefUrlOk, videoEmbed, type BriefMaterial } from '@remath/shared';
import { useState } from 'react';
import { useT } from '../i18n/index.tsx';
import { AttachmentPicture } from './AttachmentPicture.tsx';

/** 불러오지 못한 그림은 그 주소에서만 기억한다: 쓰는 쪽이 주소를 담은 key 를 준다. loadFile = 올린 파일(#215)을 받는 함수. */
export function BriefMaterialView({ item, loadFile }: { item: BriefMaterial; loadFile: (file: string) => Promise<Blob> }) {
  const { text } = item, t = useT(), [failed, setFailed] = useState(false);
  const body = () => {
    if (item.kind === 'image_file') return <AttachmentPicture file={item.file} alt={text} load={loadFile} />;
    const { kind, url } = item, link = (label: string) => <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>;
    if (!briefUrlOk(url)) return <p className="brief-text">{text}</p>;   // 저장될 수 없는 주소는 쓰지 않는다
    if (kind === 'image') {
      if (!failed) return <img src={url} alt={text} referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
      return <><p className="brief-text">{text}</p><p className="hint">{t('briefPictureFailed')} {link(t('briefPictureOpen'))}</p></>;
    }
    const name = text.trim() || t('briefVideoDefault'), embed = videoEmbed(url);
    if (!embed) return link(t('briefVideoOpen', name));
    // 틀은 이 화면을 옮기거나 조작할 수 없다. YouTube 는 리퍼러가 없으면 재생을 거부하므로 출처만 보낸다.
    return <iframe src={embed.src} title={name} sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
      allow="fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" loading="lazy" />;
  };
  return <div className="brief-material">{body()}</div>;
}
