// 위자드 2단계의 안내 그림 자리 하나(#211, ADR-0007): 생성 · 고쳐 다시 생성 · 빼기. 위 글만 보내고, 결과와 그 글을 자리(source)에 남겨 글이 바뀌면 알린다.
import { useId, useState } from 'react';
import { BRIEF_NOTE_MAX, briefInput, briefSlot, briefSpec, briefStale, DRAWING_DESCRIPTION_MAX, type BriefKind, type BriefSlot } from '@remath/shared';
import type * as S from '@remath/shared';
import type { z } from 'zod';
import { adminApi } from '../apis.ts';
import { useT } from '../i18n/index.tsx';
import { Button } from './Button.tsx';
import { Field } from './Field.tsx';
import { Notice } from './Notice.tsx';
import { StudentDrawing } from './StudentDrawing.tsx';

export type BriefRun = 'running' | 'failed' | undefined;
const LABEL = { problem: 'lProblemDrawing', solution: 'lSolutionDrawing' } as const, ALT = { problem: 'briefProblemAlt', solution: 'briefSolutionAlt' } as const;

/** 자리 값과 요청 상태(run)는 위자드가 가진다: 요청 중에 단계나 언어를 바꿔도 결과는 요청한 언어판의 자리로 간다(onChange·onRun 은 요청한 때의 것을 쓴다). */
export function BriefDrawingField({ kind, lang, tr, run, onRun, onChange }: {
  kind: BriefKind; lang: z.infer<typeof S.Lang>; tr: z.infer<typeof S.Translation>; run: BriefRun; onRun: (r: BriefRun) => void; onChange: (slot: BriefSlot) => void;
}) {
  const t = useT(), id = useId(), [note, setNote] = useState('');
  const slot = tr[`${kind}_drawing`], spec = briefSpec(slot), input = briefInput(kind, tr), running = run === 'running';
  const generate = async () => {
    if (!input.ok) return;
    const { ok: _, ...texts } = input;
    onRun('running');
    const made = await adminApi.generateBriefDrawing({ kind, lang, ...texts, ...spec && note.trim() && { note, previous: spec } }).then(r => r.drawing, () => null);
    if (made) { onChange(briefSlot(made, texts)); setNote(''); }
    onRun(made ? undefined : 'failed');
  };
  return (
    <div className="brief-drawing" role="group" aria-labelledby={id}>
      <b id={id}>{t(LABEL[kind])}</b>
      <p className="hint">{t('briefAbout')}</p>
      <div aria-live="polite">
        {spec ? <StudentDrawing spec={spec} label={t(ALT[kind])} /> : <p className="hint">{t(slot ? 'briefRemoved' : 'briefNone')}</p>}
        {briefStale(kind, slot, tr) && <Notice tone="warn">{t('briefStale')}</Notice>}
        {!input.ok && (input.reason === 'too_long' ? <p className="hint">{t('briefTooLong', String(DRAWING_DESCRIPTION_MAX))}</p> : kind === 'solution' && <p className="hint">{t('briefNeedsBoth')}</p>)}
        {run === 'failed' && <p className="hint">{t('previewFail')}</p>}
      </div>
      {spec && <Field label={t('briefNoteLabel')} htmlFor={`${id}-note`} hint={t('briefNoteHint')}><input id={`${id}-note`} maxLength={BRIEF_NOTE_MAX} value={note} onChange={e => setNote(e.target.value)} /></Field>}
      <div className="head-tools">
        <Button size="sm" onClick={generate} disabled={running || !input.ok}>{t(running ? 'previewLoading' : spec ? 'briefRegenerate' : 'briefGenerate')}</Button>
        {spec && <Button size="sm" onClick={() => onChange({ removed: true })} disabled={running}>{t('briefRemove')}</Button>}
      </div>
    </div>
  );
}
