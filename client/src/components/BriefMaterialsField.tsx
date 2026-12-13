// 위저드 2단계의 안내 자료 목록(#213, ADR-0008): 지금 언어판의 그림·영상 링크를 더하고, 그 자리에서 고치고, 미리 보고, 지운다.
import { useId, useState } from 'react';
import { BRIEF_MATERIALS_MAX, BRIEF_SECTIONS, briefUrlOk, videoEmbed, type BriefMaterial } from '@remath/shared';
import { materialReason, type MaterialError } from '../briefMaterialErrors.ts';
import { useT } from '../i18n/index.tsx';
import { BriefMaterialView } from './BriefMaterialView.tsx';
import { Button } from './Button.tsx';
import { ErrorLine } from './ErrorLine.tsx';
import { Field } from './Field.tsx';

const SECTION = { situation: 'briefSituation', problem: 'mathProblem', solution: 'briefSolution' } as const;
const NEW: BriefMaterial = { kind: 'image', section: 'situation', url: '', text: '' };

/** errors = 마지막 저장이 거절한 이 언어판의 항목(번호는 화면의 줄). 줄을 지우거나 더하면 남은 줄에 맞춰 돌려준다. */
export function BriefMaterialsField({ items, errors, onChange, onErrors }: {
  items: BriefMaterial[]; errors: MaterialError[]; onChange: (items: BriefMaterial[]) => void; onErrors: (errors: MaterialError[]) => void;
}) {
  const t = useT(), id = useId();
  // 줄마다 미리 보는 주소 = 주소 칸을 마지막으로 벗어났을 때의 값. 입력하는 동안 외부에 요청하지 않는다.
  const [shown, setShown] = useState(() => items.map(m => m.kind === 'image_file' ? '' : m.url));
  const full = items.length >= BRIEF_MATERIALS_MAX;
  const edit = (i: number, next: BriefMaterial) => onChange(items.map((m, j) => j === i ? next : m));
  const add = () => {
    onChange([...items, NEW]);
    setShown([...shown.slice(0, items.length), '']);
    onErrors(errors.filter(x => x.index === null || x.index < items.length));
  };
  const remove = (i: number) => {
    onChange(items.filter((_, j) => j !== i));
    setShown(shown.filter((_, j) => j !== i));
    onErrors(errors.flatMap(x => x.index === null || x.index === i ? [] : [{ ...x, index: x.index > i ? x.index - 1 : x.index }]));
  };
  const preview = (m: BriefMaterial, url: string, refused: boolean) => {
    if (m.kind === 'image_file') return <BriefMaterialView key={m.file} item={m} />;
    if (!url) return <p className="hint">{t('materialPreviewEmpty')}</p>;
    if (!briefUrlOk(url)) return refused ? null : <p className="err">{t('materialErrAddress')}</p>;
    return <>
      <BriefMaterialView key={`${m.kind}:${url}`} item={{ ...m, url }} />
      {m.kind === 'video' && !videoEmbed(url) && <p className="hint">{t('materialVideoLinkNote')}</p>}
    </>;
  };
  return (
    <fieldset className="field">
      <legend>{t('lMaterials')} <span className="hint">{t('materialsCount', `${items.length}|${BRIEF_MATERIALS_MAX}`)}</span></legend>
      <p className="hint">{t('hMaterials')}</p>
      {items.map((m, i) => {
        const at = `${id}-${i}`, head = t('materialHead', String(i + 1));
        return (
          <div className="mis" role="group" aria-labelledby={at} key={i}>
            <div className="mh"><b id={at}>{head}</b><Button size="sm" onClick={() => remove(i)} aria-label={`${t('del')} · ${head}`}>{t('del')}</Button></div>
            <div className="row2">
              <Field label={t('materialKind')} htmlFor={`${at}-kind`}>
                <select id={`${at}-kind`} value={m.kind === 'video' ? 'video' : 'image'} onChange={e => edit(i, { kind: e.target.value as 'image' | 'video', section: m.section, url: m.kind === 'image_file' ? '' : m.url, text: m.text })}>
                  <option value="image">{t('materialKindImage')}</option><option value="video">{t('materialKindVideo')}</option>
                </select>
              </Field>
              <Field label={t('materialSection')} htmlFor={`${at}-section`}>
                <select id={`${at}-section`} value={m.section} onChange={e => edit(i, { ...m, section: e.target.value as BriefMaterial['section'] })}>
                  {BRIEF_SECTIONS.map(s => <option key={s} value={s}>{t(SECTION[s])}</option>)}
                </select>
              </Field>
            </div>
            {m.kind !== 'image_file' && <Field label={t('materialUrl')} htmlFor={`${at}-url`}>
              <input id={`${at}-url`} inputMode="url" value={m.url} onChange={e => edit(i, { ...m, url: e.target.value })} onBlur={() => setShown(items.map((_, j) => j === i ? m.url.trim() : shown[j] ?? ''))} />
            </Field>}
            <Field label={t('materialText')} htmlFor={`${at}-text`} hint={t(m.kind === 'video' ? 'materialTextHintVideo' : 'materialTextHintImage')}>
              <input id={`${at}-text`} value={m.text} onChange={e => edit(i, { ...m, text: e.target.value })} />
            </Field>
            <div className="material-preview"><b>{t('materialPreview')}</b>{preview(m, shown[i] ?? '', errors.some(x => x.index === i && x.reason === 'address'))}</div>
            {errors.filter(x => x.index === i).map(x => <ErrorLine key={x.reason} message={materialReason(t, x.reason)} />)}
          </div>
        );
      })}
      {errors.filter(x => x.index === null).map(x => <ErrorLine key={x.reason} message={materialReason(t, x.reason)} />)}
      <div><Button size="sm" onClick={add} disabled={full}>{t('materialAdd')}</Button></div>
      {full && <p className="hint">{t('materialsFull', String(BRIEF_MATERIALS_MAX))}</p>}
    </fieldset>
  );
}
