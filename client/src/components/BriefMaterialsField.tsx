// 위저드 2단계의 안내 자료 목록(#213, ADR-0008): 지금 언어판의 그림·영상 링크와 그림 파일(#215)을 더하고, 그 자리에서 고치고, 미리 보고, 지운다.
import { useId, useState } from 'react';
import { BRIEF_MATERIALS_MAX, BRIEF_SECTIONS, briefUrlOk, videoEmbed, type BriefMaterial } from '@remath/shared';
import { FILE_ACCEPT, type FileRow } from '../attachment.ts';
import { materialReason, type MaterialError } from '../briefMaterialErrors.ts';
import { useT } from '../i18n/index.tsx';
import { BriefMaterialView } from './BriefMaterialView.tsx';
import { Button } from './Button.tsx';
import { ErrorLine } from './ErrorLine.tsx';
import { Field } from './Field.tsx';
import { SegmentedToggle } from './SegmentedToggle.tsx';

const SECTION = { situation: 'briefSituation', problem: 'mathProblem', solution: 'briefSolution' } as const;
const NEW: BriefMaterial = { kind: 'image', section: 'situation', url: '', text: '' };

type Row = Omit<FileRow, 'lang'>;
type Link = Exclude<BriefMaterial, { kind: 'image_file' }>;
/** i 번 줄을 지운 뒤의 줄 번호로. 그 줄의 것과 목록 전체의 것(null)은 버린다. */
const without = <X extends { index: number | null }>(xs: X[], i: number) => xs.flatMap(x => x.index === null || x.index === i ? [] : [{ ...x, index: x.index > i ? x.index - 1 : x.index }]);

/** errors = 마지막 저장이 거절한 이 언어판의 항목(번호는 화면의 줄). 줄을 지우거나 더하면 남은 줄에 맞춰 돌려준다.
 *  files = 이 언어판에서 파일로 넣는 줄의 상태. onFile = 고른 파일을 올린다(끝나면 화면이 항목을 바꾼다). loadFile = 올린 파일이나 올리는 중인 파일을 받는다. */
export function BriefMaterialsField({ items, errors, files, onChange, onErrors, onFiles, onFile, loadFile }: {
  items: BriefMaterial[]; errors: MaterialError[]; files: Row[]; onChange: (items: BriefMaterial[]) => void; onErrors: (errors: MaterialError[]) => void;
  onFiles: (files: Row[]) => void; onFile: (index: number, file: File) => void; loadFile: (file: string) => Promise<Blob>;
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
    onErrors(without(errors, i)); onFiles(without(files, i));
  };
  /** 주소와 파일을 바꾸면 없어진 쪽의 거절 이유만 지운다. */
  const settle = (i: number, ...gone: MaterialError['reason'][]) => onErrors(errors.filter(x => x.index !== i || !gone.includes(x.reason)));
  /** 주소로 넣는 줄로. 올린 파일은 놓고, 진행 중인 올리기의 답은 받지 않는다. */
  const toAddress = (i: number, kind: 'image' | 'video') => {
    const m = items[i];
    edit(i, { kind, section: m.section, url: m.kind === 'image_file' ? '' : m.url, text: m.text });
    settle(i, 'file_required'); onFiles(files.filter(x => x.index !== i));
  };
  const toFile = (i: number) => {
    const { section, text } = items[i];
    edit(i, { kind: 'image', section, url: '', text });
    setShown(items.map((_, j) => j === i ? '' : shown[j] ?? ''));
    settle(i, 'address', 'address_long'); onFiles([...files, { index: i }]);
  };
  const preview = (m: Link, url: string, refused: boolean) => {
    if (!url) return <p className="hint">{t('materialPreviewEmpty')}</p>;
    if (!briefUrlOk(url)) return refused ? null : <p className="err">{t('materialErrAddress')}</p>;
    return <>
      <BriefMaterialView key={`${m.kind}:${url}`} item={{ ...m, url }} loadFile={loadFile} />
      {m.kind === 'video' && !videoEmbed(url) && <p className="hint">{t('materialVideoLinkNote')}</p>}
    </>;
  };
  return (
    <fieldset className="field">
      <legend>{t('lMaterials')} <span className="hint">{t('materialsCount', `${items.length}|${BRIEF_MATERIALS_MAX}`)}</span></legend>
      <p className="hint">{t('hMaterials')}</p>
      {items.map((m, i) => {
        const at = `${id}-${i}`, head = t('materialHead', String(i + 1)), row = files.find(x => x.index === i);
        // link = 주소로 넣는 줄의 항목(파일로 넣는 줄은 null), file = 지금 보일 파일: 올리는 중이면 고른 것, 아니면 항목의 것.
        const link = row || m.kind === 'image_file' ? null : m, file = row?.preview ? row.upload : m.kind === 'image_file' ? m.file : undefined;
        return (
          <div className="mis" role="group" aria-labelledby={at} key={i}>
            <div className="mh"><b id={at}>{head}</b><Button size="sm" onClick={() => remove(i)} aria-label={`${t('del')} · ${head}`}>{t('del')}</Button></div>
            <div className="row2">
              <Field label={t('materialKind')} htmlFor={`${at}-kind`}>
                <select id={`${at}-kind`} value={m.kind === 'video' ? 'video' : 'image'} onChange={e => toAddress(i, e.target.value as 'image' | 'video')}>
                  <option value="image">{t('materialKindImage')}</option><option value="video">{t('materialKindVideo')}</option>
                </select>
              </Field>
              <Field label={t('materialSection')} htmlFor={`${at}-section`}>
                <select id={`${at}-section`} value={m.section} onChange={e => edit(i, { ...m, section: e.target.value as BriefMaterial['section'] })}>
                  {BRIEF_SECTIONS.map(s => <option key={s} value={s}>{t(SECTION[s])}</option>)}
                </select>
              </Field>
            </div>
            {m.kind !== 'video' && <SegmentedToggle ariaLabel={t('materialKindImage')} className="material-source" value={link ? 'url' : 'file'}
              onChange={to => { if (to === 'url' && !link) toAddress(i, 'image'); if (to === 'file' && link) toFile(i); }}
              options={[{ value: 'url', label: t('materialSourceUrl') }, { value: 'file', label: t('materialSourceFile') }]} />}
            {link ? <Field label={t('materialUrl')} htmlFor={`${at}-url`}>
              <input id={`${at}-url`} inputMode="url" value={link.url} onChange={e => edit(i, { ...link, url: e.target.value })} onBlur={() => setShown(items.map((_, j) => j === i ? link.url.trim() : shown[j] ?? ''))} />
            </Field> : <FileInput label={t(file ? 'materialFileReplace' : 'materialFileChoose')} row={row} onFile={f => onFile(i, f)} />}
            <Field label={t('materialText')} htmlFor={`${at}-text`} hint={t(m.kind === 'video' ? 'materialTextHintVideo' : 'materialTextHintImage')}>
              <input id={`${at}-text`} value={m.text} onChange={e => edit(i, { ...m, text: e.target.value })} />
            </Field>
            {(link || file) && <div className="material-preview"><b>{t('materialPreview')}</b>
              {link && preview(link, shown[i] ?? '', errors.some(x => x.index === i && x.reason === 'address'))}
              {file && <BriefMaterialView item={{ kind: 'image_file', section: m.section, file, text: m.text }} loadFile={loadFile} />}</div>}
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

/** 그림 파일 고르기. 고르는 즉시 올리므로 값은 비운다: 실패한 뒤 같은 파일을 다시 골라도 알 수 있다. */
function FileInput({ label, row, onFile }: { label: string; row?: Row; onFile: (file: File) => void }) {
  const t = useT(), hint = useId();
  return (
    <div className="field material-file">
      <label className="btn sm">{label}
        <input type="file" accept={FILE_ACCEPT} aria-describedby={hint} onChange={e => { const [file] = e.target.files ?? []; if (file) onFile(file); e.target.value = ''; }} /></label>
      <span className="hint" id={hint}>{t('materialFileHint')}</span>
      <span className="hint" role="status">{row?.upload && t('materialFileUploading')}</span>
      <ErrorLine message={row?.error?.(t)} />
    </div>
  );
}
