// 시나리오 위자드(I-44) `/admin/scenarios/new`·`/admin/scenarios/:id`. 폼 상태는 ScenarioInput 하나: 두 언어판을 모두 들고 있다가 저장 본문에 함께 보낸다.
// 6단계 점검·7단계 미리보기는 저장 전 폼을 클라이언트에서 판정·컴파일한다(F-31). 게시 때 목/서버가 같은 함수로 다시 판정한다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { checkTemplates, compileScenario, TEMPLATES } from '@remath/prompts';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import * as S from '@remath/shared';
import type { z } from 'zod';
import { ApiError } from '../api/index.ts';
import { adminApi } from '../apis.ts';
import { checkFile, FILE_PROBLEM, type FileRow } from '../attachment.ts';
import { materialErrors, materialReason, type MaterialError } from '../briefMaterialErrors.ts';
import { swapDefaultRows } from '../classificationDefaults.ts';
import { withDefaultElicit } from '../elicit.ts';
import { AccountMenu } from '../components/AccountMenu.tsx';
import { AdminSubnav } from '../components/AdminSubnav.tsx';
import { AppShell } from '../components/AppShell.tsx';
import { Button } from '../components/Button.tsx';
import { ErrorLine } from '../components/ErrorLine.tsx';
import { Notice } from '../components/Notice.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { SegmentedToggle } from '../components/SegmentedToggle.tsx';
import { StudentDrawing } from '../components/StudentDrawing.tsx';
import { toast } from '../components/Toast.tsx';
import { firstEmoji, MANUAL, StepClassification, StepMentorTriggers, StepPreview, StepProblem, StepProfile, StepReasoning, StepReview, type BriefEdit, type Draft, type Edit } from '../components/WizardPanels.tsx';
import { errorText, useT } from '../i18n/index.tsx';
import { useMe } from '../session.tsx';
import type { BriefMissing } from './AdminScenariosScreen.tsx';

type Lang = Draft['lang'];
type Tr = Draft['translations']['ko'];
type Saved = z.infer<typeof S.ScenarioSaved>;
const LANG_NAME = { ko: '한국어', en: 'English' };
const STEPS = ['st1', 'st2', 'st3', 'st4', 'st5', 'st6', 'st7'] as const;
const TEMPLATES_OK = checkTemplates(TEMPLATES).every(c => c.ok);

const emptyDraft = (): Draft => {
  const tr = S.Translation.parse({ misconceptions: [{ kw: '', h: '', c: '' }] });
  return { lang: 'ko', student_prefix: firstEmoji('student'), mentor_prefix: firstEmoji('mentor'), grade: '', internal: S.Internal.parse({ misconceptions: [{ text: '' }] }), classification: { leverage: [], object: [] }, translations: { ko: tr, en: structuredClone(tr) } };
};
/** 아직 아무것도 쓰지 않은 언어판인가: 언어 전환 때 현재 판을 옮겨 오는 기준(목업 동작). 안내 그림이나 뺀 표시(#211), 안내 자료(#213)가 있으면 쓴 판이다. */
const blank = (t: Tr) => ![t.name, t.description, t.problem, t.chars, t.greet, t.aha, t.t1, t.t2, t.t3, t.situation, t.student_solution, t.problem_drawing, t.solution_drawing, t.brief_materials.length, ...t.confused, ...t.misconceptions.flatMap(m => [m.kw, m.h, m.c])].some(Boolean);
/** 주소도 설명 글도 쓰지 않은 안내 자료 줄: 저장하지 않는다. 올린 파일은 늘 파일 id 가 있어 빈 줄이 아니다. */
const blankRow = (m: S.BriefMaterial) => m.kind !== 'image_file' && !m.url.trim() && !m.text.trim();
/** 저장·판정 전 정리: 빈 혼란 대사 줄, 빈 안내 자료 줄, 설명 없는 오개념(세 배열의 같은 자리), 이름 없는 분류 행을 버린다. */
function cleanDraft(d: Draft): Draft {
  const keep = d.internal.misconceptions.map(m => !!m.text.trim());
  const tr = (t: Tr): Tr => ({ ...t, confused: t.confused.map(x => x.trim()).filter(Boolean), misconceptions: t.misconceptions.filter((_, i) => keep[i]), brief_materials: t.brief_materials.filter(m => !blankRow(m)).map(m => m.kind === 'image_file' ? m : { ...m, url: m.url.trim() }) });
  const rows = (r: Draft['classification']['leverage']) => r.filter(x => x.name.trim()).map(x => ({ ...x, name: x.name.trim() }));
  return { ...d, internal: { ...d.internal, misconceptions: d.internal.misconceptions.filter((_, i) => keep[i]) }, classification: { leverage: rows(d.classification.leverage), object: rows(d.classification.object) }, translations: { ko: tr(d.translations.ko), en: tr(d.translations.en) } };
}

/** 폼과 모든 상태는 주소 하나(새 시나리오 또는 :id)의 것이다: 방문 기록으로 편집 화면끼리 바로 오가도 화면을 새로 만든다(#216). */
export function ScenarioWizard() {
  const { id } = useParams();
  return <Wizard key={id ?? 'new'} id={id} />;
}

function Wizard({ id }: { id: string | undefined }) {
  const t = useT(), me = useMe(), navigate = useNavigate();
  const [d, setD] = useState<Draft | undefined>(() => (id ? undefined : emptyDraft())), [loadedName, setLoadedName] = useState(''), [published, setPublished] = useState(false), [savedId, setSavedId] = useState(id);
  const [step, setStep] = useState(0), [copied, setCopied] = useState(false), [swapped, setSwapped] = useState(false), [confirmed, setConfirmed] = useState<(typeof MANUAL)[number][]>([]);
  const [err, setErr] = useState<unknown>(), [busy, setBusy] = useState(false), [slug, setSlug] = useState<string>();
  // 안내 그림(#211): 자리별 생성 요청, 그리고 게시를 멈춘 저장이 새로 만든 자리(관리자가 아직 보지 못한 그림).
  const [runs, setRuns] = useState<BriefEdit['runs']>({}), [stop, setStop] = useState<Saved['brief_drawings']>(), stopRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (stop) stopRef.current?.focus(); }, [stop]);
  const [badMaterials, setBadMaterials] = useState<MaterialError[]>([]);   // 마지막 저장이 거절한 안내 자료(#213), 번호는 화면의 줄
  // 안내 자료의 그림 파일(#215). fileRows = 파일로 넣는 줄의 상태이고, 늦게 온 답이 지금의 줄을 찾도록 최신 값을 ref 로도 든다. chosen = 이 화면에서 고른 파일(올리기 이름과 파일 id 로).
  const [fileRows, setFileRows] = useState<FileRow[]>([]), files = useRef<FileRow[]>([]), chosen = useRef(new Map<string, Blob>());
  const loadFile = useCallback(async (file: string) => chosen.current.get(file) ?? adminApi.getAttachment(file), []);
  // 이 편집 화면이 아직 떠 있는가. StrictMode 는 effect 를 두 번 걸므로 걸 때마다 true 로 되돌린다.
  const onScreen = useRef(false);
  useEffect(() => { onScreen.current = true; return () => { onScreen.current = false; }; }, []);
  useEffect(() => {
    if (id) adminApi.getScenario(id).then(s => { setD(S.ScenarioInput.parse(s)); setLoadedName(s.translations[s.lang].name); setPublished(s.status === 'published'); setSlug(s.slug); }, setErr);
  }, [id]);

  /** 거절된 첫 안내 자료를 지금의 줄 번호로. 그 줄을 지우면 남은 것 가운데 첫 번째, 없으면 빈칸이다. */
  const badMaterial = ([bad]: MaterialError[]) => {
    if (!bad) return undefined;
    const edition = LANG_NAME[bad.lang], why = materialReason(t, bad.reason);
    return bad.index === null ? t('materialErrList', `${edition}|${why}`) : t('materialErrAt', `${edition}|${bad.index + 1}|${why}`);
  };
  /** 문자열 = 화면이 만든 문구(이름 필수), 그 밖 = ApiError → 사전 문구. */
  const errMsg = err === undefined ? badMaterial(badMaterials) : typeof err === 'string' ? err : errorText(t, err);
  const clean = useMemo(() => d && cleanDraft(d), [d]);
  const review = useMemo(() => clean && S.autoChecks(clean, TEMPLATES_OK), [clean]);
  if (!d || !clean || !review) return <AppShell account={<AccountMenu kind="admin" nickname={me.nickname} />} subnav={<AdminSubnav />}><ErrorLine message={errMsg} /></AppShell>;

  const tr = d.translations[d.lang];
  const e: Edit = {
    d, tr, set: p => setD({ ...d, ...p }),
    setTr: p => setD({ ...d, translations: { ...d.translations, [d.lang]: { ...tr, ...p } } }),
    setIn: p => setD({ ...d, internal: { ...d.internal, ...p } }),
  };
  const setSlots = (lang: Lang, p: Partial<Pick<Tr, 'problem_drawing' | 'solution_drawing'>>) => setD(d => d && { ...d, translations: { ...d.translations, [lang]: { ...d.translations[lang], ...p } } });
  const brief: BriefEdit = { runs, setRun: (at, r) => setRuns(x => ({ ...x, [at]: r })), setSlot: (lang, kind, slot) => setSlots(lang, { [`${kind}_drawing`]: slot }) };
  const changeFiles = (next: (all: FileRow[]) => FileRow[]) => { files.current = next(files.current); setFileRows(files.current); };
  /** 고르면 바로 올린다. 답이 오면 그 줄이 지금 있는 자리의 항목만 바꾼다: 그새 고친 글은 남고, 지웠거나 다른 파일이나 주소로 바꾼 줄에는 아무것도 하지 않는다. */
  const uploadFile = async (index: number, file: File) => {
    const { lang } = d, upload = crypto.randomUUID();
    const mark = (p: Partial<FileRow>) => changeFiles(all => all.map(x => x.upload === upload ? { lang: x.lang, index: x.index, ...p } : x));
    changeFiles(all => [...all.filter(x => x.lang !== lang || x.index !== index), { lang, index, upload }]);
    try {
      const problem = await checkFile(file);
      if (problem) { mark({ error: t => t(FILE_PROBLEM[problem]) }); return; }
      chosen.current.set(upload, file); mark({ upload, preview: true });
      const { id } = await adminApi.uploadAttachment(file), row = files.current.find(x => x.upload === upload);
      if (!row) return;
      const here = (x: { lang: Lang; index: number | null }) => x.lang === row.lang && x.index === row.index;
      chosen.current.set(id, file);
      setD(d => d && { ...d, translations: { ...d.translations, [row.lang]: { ...d.translations[row.lang],
        brief_materials: d.translations[row.lang].brief_materials.map((m, i): S.BriefMaterial => i === row.index ? { kind: 'image_file', section: m.section, file: id, text: m.text } : m) } } });
      changeFiles(all => all.filter(x => x !== row));
      setBadMaterials(all => all.filter(x => !here(x) || x.reason !== 'file_required'));
    } catch (x) { mark({ error: t => errorText(t, x) }); }
  };
  const uploading = fileRows.some(x => x.upload);
  const materials = { loadFile, onFile: uploadFile, files: fileRows.filter(x => x.lang === d.lang),
    onFiles: (xs: Omit<FileRow, 'lang'>[]) => changeFiles(all => [...all.filter(x => x.lang !== d.lang), ...xs.map(x => ({ ...x, lang: d.lang }))]),
    errors: badMaterials.filter(x => x.lang === d.lang), onErrors: (xs: MaterialError[]) => setBadMaterials(all => (['ko', 'en'] as const).flatMap(l => l === d.lang ? xs : all.filter(x => x.lang === l))) };
  /** 그림을 만드는 중: 저장·게시와 "예시로 채우기"를 막는다. 늦게 온 그림이 바뀐 글의 자리에 들어가지 않게 한다. */
  const drawing = Object.values(runs).includes('running');
  /** 언어별 필드가 바뀌고, 분류 기준에서는 손대지 않은 기본 줄만 새 언어의 기본 줄로 바뀐다(#227, swapDefaultRows. 내부 설정과 고치거나 더한 분류 줄은 그대로). 비어 있는 판으로 가면 지금 판의 폼 필드를 옮겨 오고 안내한다(elicit 은 폼에 없는 언어 대사라 비운다: 저장 때 그 언어 기본값. 안내 그림과 안내 자료는 언어판마다 따로라 옮기지 않고, 그림을 만드는 중인 판은 비어 있어도 덮어쓰지 않는다). */
  const switchLang = (l: Lang) => {
    if (l === d.lang) return;
    const fresh = blank(d.translations[l]) && !S.BRIEF_KINDS.some(kind => runs[`${l} ${kind}`] === 'running');
    const { classification, changed } = swapDefaultRows(d.classification, d.lang, l);
    setD({ ...d, lang: l, classification, translations: fresh ? { ...d.translations, [l]: { ...structuredClone(tr), elicit: [], problem_drawing: null, solution_drawing: null, brief_materials: [] } } : d.translations });
    setCopied(fresh);
    setSwapped(changed > 0);
  };
  /** 샘플(서연)은 한국어판이고 분류 기준이 한국어 기본 세트다: 지금 챗봇 언어의 기본 줄로 바꿔 넣는다(#227). */
  const fillExample = () => {
    const sample = S.ScenarioInput.parse(seoyeon);
    setD({ ...sample, lang: d.lang, classification: swapDefaultRows(sample.classification, sample.lang, d.lang).classification });
    setCopied(false); setSwapped(false); setConfirmed([]); setStop(undefined); setBadMaterials([]); changeFiles(() => []);
  };
  const canPublish = review.publishable && confirmed.length === MANUAL.length;

  /** 거절된 안내 자료를 2단계에 표시한다(첫 번째 것은 오류 줄에도). 보낸 목록에는 빈 줄이 없으므로 번호를 화면의 줄로 되돌린다. */
  const refuseMaterials = (sent: MaterialError[]) => {
    setBadMaterials(sent.map(x => {
      if (x.index === null) return x;
      const index = d.translations[x.lang].brief_materials.flatMap((m, i) => blankRow(m) ? [] : [i])[x.index];
      return { ...x, index, reason: x.reason === 'address' && fileRows.some(f => f.lang === x.lang && f.index === index) ? 'file_required' : x.reason };
    }));
    setStep(1);
  };
  /** 지금 판 elicit 이 비었으면 기본값을 채워 보낸다(#31). 새 시나리오는 한 번만 만들고, 그 뒤로는 같은 id 에 PUT(게시 실패 뒤 다시 눌러도 중복 생성 없음). */
  const save = async () => {
    if (!clean.translations[clean.lang].name.trim()) { setStep(0); setErr(t('nameRequired')); return null; }
    const body = withDefaultElicit(clean), bad = materialErrors(S.ScenarioInput.safeParse(body).error?.issues);
    if (bad.length) { refuseMaterials(bad); return null; }
    const s = savedId ? await adminApi.updateScenario(savedId, body) : await adminApi.createScenario(body);
    setSavedId(s.id); setPublished(false);
    return s;
  };
  /** 저장·게시의 끝. 그림을 만드느라 2분쯤 걸려 그사이 떠날 수 있다: 떠났으면 지금 화면은 그대로 두고 결과를 토스트 하나로만 알린다. */
  const settle = (gone: string, here: () => void) => { if (onScreen.current) here(); else toast(gone); };
  const run = (fn: () => Promise<unknown>) => async () => {
    setErr(undefined); setStop(undefined); setBadMaterials([]); setBusy(true);
    try { await fn(); } catch (x) {
      const bad = x instanceof ApiError && x.code === 'validation_failed' ? materialErrors(x.body.error.details) : [];
      settle(errorText(t, x), () => { if (bad.length) refuseMaterials(bad); else setErr(x); });
    } finally { setBusy(false); }
  };
  const count = (s: Saved, outcome: Saved['brief_drawings'][number]['outcome']) => s.brief_drawings.filter(b => b.outcome === outcome).length;
  const savedText = (s: Saved) => { const made = count(s, 'generated'); return t('draftSaved') + (made ? t('briefMade', String(made)) : ''); };
  const missing = (s: Saved): BriefMissing => ({ failed: count(s, 'failed'), tooLong: count(s, 'too_long') });
  /** 만들지 못한 안내 그림까지 한 줄로: 목록의 알림(BriefMissing)을 볼 수 없는, 떠난 관리자에게. */
  const withMissing = (text: string, { failed, tooLong }: BriefMissing) =>
    [text, failed && t('briefFailed', String(failed)), tooLong && t('briefSkipped', `${tooLong}|${S.DRAWING_DESCRIPTION_MAX}`)].filter(Boolean).join(' ');
  /** 알리고 목록으로. 만들지 못한 안내 그림이 있으면 그 수를 들려 보내 목록이 알린다. */
  const leave = (text: string, s: Saved) => {
    const brief = missing(s);
    settle(withMissing(text, brief), () => { toast(text); navigate('/admin/scenarios', brief.failed || brief.tooLong ? { state: { brief } } : undefined); });
  };
  const saveDraft = run(async () => {
    const s = await save();
    if (s) leave(savedText(s), s);
  });
  /** 이 저장이 그림을 새로 만들었으면 게시하지 않고 2단계에서 보여 준다(ADR-0007). 받은 자리를 폼에 넣으므로 다시 누르면 새로 만들 것이 없다. */
  const publish = run(async () => {
    const s = await save();
    if (!s) return;
    if (count(s, 'generated')) {
      settle(withMissing(savedText(s), missing(s)), () => {
        for (const lang of ['ko', 'en'] as const) { const { problem_drawing, solution_drawing } = s.translations[lang]; setSlots(lang, { problem_drawing, solution_drawing }); }
        setStop(s.brief_drawings.filter(b => b.outcome === 'generated')); setStep(1);
      });
      return;
    }
    await adminApi.publishScenario(s.id, { confirmed });
    leave(t('publishedToast'), s);
  });

  const L = LANG_NAME[d.lang], O = LANG_NAME[d.lang === 'ko' ? 'en' : 'ko'];
  return (
    <AppShell account={<AccountMenu kind="admin" nickname={me.nickname} />} subnav={<AdminSubnav />}>
      {/* 저장은 안내 그림을 만드느라 2분쯤 걸릴 수 있다. 그동안 친 글은 저장되지 않으므로 화면 전체를 잠근다. */}
      <fieldset className="lock" disabled={busy}>
        <PageHead eyebrow={t('wizEyebrow')} title={loadedName ? t('wizEdit', loadedName) : t('wizNew')} lead={t('wizLead')} actions={
          <div className="wiz-tools head-tools">
            <SegmentedToggle ariaLabel={t('botLang')} label={t('botLang')} value={d.lang} onChange={switchLang} options={[{ value: 'ko', label: '한국어' }, { value: 'en', label: 'English' }]} />
            <Button onClick={fillExample} disabled={drawing || uploading}>{t('exampleBtn')}</Button>
            <Button onClick={() => navigate('/admin/scenarios')}>{t('backBtn')}</Button>
          </div>} />
        <Notice tone="info">{t('langNotice', L) + (copied ? t('langCopied', `${L}|${O}`) : blank(d.translations[d.lang === 'ko' ? 'en' : 'ko']) ? '' : t('langKept', O)) + (swapped ? t('langDefaults', L) : '')}</Notice>
        {published && <Notice tone="warn">{t('unpublishNotice')}</Notice>}
        <div className="wiz">
          <WizardSteps current={step} onSelect={setStep} />
          <div>
            {stop && step === 1 && <div ref={stopRef} tabIndex={-1}><Notice tone="warn">
              {t('briefStop', String(stop.length))}
              <div className="brief-made">{stop.map(({ lang, kind }) => {
                const spec = S.briefSpec(d.translations[lang][`${kind}_drawing`]), name = t('briefStopItem', `${LANG_NAME[lang]}|${t(kind === 'problem' ? 'lProblemDrawing' : 'lSolutionDrawing')}`);
                return spec && <figure key={name}><figcaption>{name}</figcaption><StudentDrawing spec={spec} label={name} /></figure>;
              })}</div>
            </Notice></div>}
            {[() => <StepProfile e={e} />, () => <StepProblem e={e} brief={brief} materials={materials} slug={slug} />, () => <StepReasoning e={e} />, () => <StepMentorTriggers e={e} />, () => <StepClassification e={e} />,
              () => <StepReview review={review} confirmed={confirmed} onConfirm={setConfirmed} />,
              () => <StepPreview compiled={compileScenario(clean, clean.translations[clean.lang], clean.lang, TEMPLATES)} auto={review.publishable} manual={confirmed.length === MANUAL.length} />][step]()}
            <ErrorLine message={errMsg} />
            <p className="hint" role="status">{busy && t('briefSaveWait')}</p>
            <WizardNav step={step} busy={drawing || uploading} canPublish={canPublish} onPrev={() => setStep(step - 1)} onNext={() => setStep(step + 1)} onSaveDraft={saveDraft} onPublish={publish} />
          </div>
        </div>
      </fieldset>
    </AppShell>
  );
}

/** 왼쪽 단계 내비 7개. ≤640px 번호 원만 보이므로 버튼마다 aria-label = 단계 이름. */
function WizardSteps({ current, onSelect }: { current: number; onSelect: (i: number) => void }) {
  const t = useT();
  return (
    <nav className="steps" aria-label={t('stepsAria')}>
      {STEPS.map((k, i) => (
        <button key={k} type="button" aria-label={t(k)} aria-current={i === current ? 'step' : undefined} className={i < current ? 'done' : undefined} onClick={() => onSelect(i)}>
          <span className="n" aria-hidden="true">{i + 1}</span><span className="lbl">{t(k)}</span>
        </button>
      ))}
    </nav>
  );
}

/** 이전 · 초안 저장 · 다음, 7단계에서만 게시(canPublish). busy = 안내 그림을 만들거나 파일을 올리는 중이라 저장할 수 없다. */
function WizardNav({ step, busy, canPublish, onPrev, onNext, onSaveDraft, onPublish }: { step: number; busy: boolean; canPublish: boolean; onPrev: () => void; onNext: () => void; onSaveDraft: () => void; onPublish: () => void }) {
  const t = useT(), last = step === STEPS.length - 1;
  return (
    <div className="wiz-nav">
      <Button onClick={onPrev} disabled={step === 0}>{t('prev')}</Button>
      <div className="head-tools">
        <Button onClick={onSaveDraft} disabled={busy}>{t('saveDraft')}</Button>
        {last ? <Button variant="primary" onClick={onPublish} disabled={busy || !canPublish}>{t('publishBtn')}</Button> : <Button variant="primary" onClick={onNext}>{t('next')}</Button>}
      </div>
    </div>
  );
}
