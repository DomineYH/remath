// 올린 그림 파일 하나(#215, ADR-0009). 파일 경로는 X-Remath-Realm 이 있어야 열리므로 <img> 에 바로 쓰지 못한다: API 로 받아 객체 주소로 그리고, 그 주소는 여기서 만들고 거둔다.
import { useEffect, useState } from 'react';
import { useT } from '../i18n/index.tsx';

type Load = (file: string) => Promise<Blob>;

/** load 는 렌더마다 같은 함수여야 한다: 바뀌면 다시 받는다. */
export function AttachmentPicture({ file, alt, load }: { file: string; alt: string; load: Load }) {
  const t = useT(), [got, setGot] = useState<{ file: string; load: Load; url?: string }>();
  useEffect(() => {
    let url: string | undefined, gone = false;
    load(file).then(blob => { if (!gone) setGot({ file, load, url: url = URL.createObjectURL(blob) }); }, () => { if (!gone) setGot({ file, load }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [file, load]);
  if (got?.file !== file || got.load !== load) return null;   // 받는 중
  if (got.url) return <img src={got.url} alt={alt} onError={() => setGot({ file, load })} />;
  return <><p className="brief-text">{alt}</p><p className="hint">{t('briefPictureFailed')}</p></>;
}
