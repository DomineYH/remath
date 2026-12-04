// 위자드 2단계 그림 미리보기(#117): 묘사 → 관리자 전용 생성(POST /api/admin/drawing/preview) → StudentDrawing. 저장하지 않는다.
import { useState } from 'react';
import { DRAWING_DESCRIPTION_MAX } from '@remath/shared';
import type * as S from '@remath/shared';
import type { z } from 'zod';
import { adminApi } from '../apis.ts';
import { errorText, useT } from '../i18n/index.tsx';
import { Button } from './Button.tsx';
import { ErrorLine } from './ErrorLine.tsx';
import { StudentDrawing } from './StudentDrawing.tsx';

type Result = z.infer<typeof S.DrawingPreview> | { error: unknown };

/** 결과는 그 결과를 만든 묘사·언어일 때만 보인다: 고치면 지워지고, 고치기 전에 보낸 요청의 응답도 보이지 않는다.
 *  상한을 넘는 묘사는 보내지 않고 상한을 알린다(저장되는 묘사는 그대로). */
export function DrawingPreview({ description, lang, slug }: { description: string; lang: z.infer<typeof S.Lang>; slug?: string }) {
  const t = useT(), [busy, setBusy] = useState(false), [shown, setShown] = useState<{ key: string; r: Result }>();
  const key = `${lang}\n${description}`, r = shown?.key === key ? shown.r : undefined, tooLong = description.trim().length > DRAWING_DESCRIPTION_MAX;
  const preview = async () => {
    setBusy(true); setShown(undefined);
    let out: Result;
    try { out = await adminApi.previewDrawing({ description, lang, slug }); } catch (error) { out = { error }; }
    setShown({ key, r: out }); setBusy(false);
  };
  return (
    <div className="drawing-preview">
      <Button size="sm" onClick={preview} disabled={busy || !description.trim() || tooLong}>{t(busy ? 'previewLoading' : 'previewDrawing')}</Button>
      {tooLong && <p className="hint">{t('previewTooLong', String(DRAWING_DESCRIPTION_MAX))}</p>}
      <p className="hint">{t('previewNote')}</p>
      <div aria-live="polite">
        {r && ('error' in r ? <ErrorLine message={errorText(t, r.error)} />
          : r.drawing ? <StudentDrawing spec={r.drawing} label={t('previewAlt')} /> : <p className="hint">{t('previewFail')}</p>)}
      </div>
    </div>
  );
}
