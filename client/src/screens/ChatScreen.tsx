// 대화 화면(C-12, I-50·I-51). 관리자 대화 테스트(`/admin/scenarios/:id/test`)와 예비교사 대화가 같은 화면을 쓴다.
// 진입: ?session= 이 있으면 그 세션(새로고침), 없으면 진행 중 세션 복구, 그것도 없으면 시작. 관리자는 그 직후 getAdminSession 1회로 패널을 채운다.
// 예비교사가 진행 중 세션과 다른 학생을 고르면 종료 안내만 그린다(세션은 사용자당 하나, session_active).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import * as S from '@remath/shared';
import type { DrawingSpec } from '@remath/shared';
import { feelingFor, isEndSession, type Feeling } from '@remath/shared/engine';
import type { z } from 'zod';
import { ApiError, type AdminApi, type Api } from '../api/index.ts';
import { adminApi, teacherApi } from '../apis.ts';
import { AccountMenu } from '../components/AccountMenu.tsx';
import { AppShell } from '../components/AppShell.tsx';
import { ChatHeader, ClassificationBlock, Composer, QuickChips, SystemLine, Turn, TurnLog, type Speaker } from '../components/Chat.tsx';
import { Button } from '../components/Button.tsx';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { ErrorLine } from '../components/ErrorLine.tsx';
import { InternalPanel, triggerText } from '../components/InternalPanel.tsx';
import { Notice } from '../components/Notice.tsx';
import { ScenarioBrief } from '../components/ScenarioBrief.tsx';
import { SessionReport } from '../components/SessionReport.tsx';
import { StudentDrawing } from '../components/StudentDrawing.tsx';
import type { DictKey } from '../i18n/dict.ts';
import { errorText, useT, type T } from '../i18n/index.tsx';
import { useMe } from '../session.tsx';

type Detail = z.infer<typeof S.SessionDetail>;
type AdminState = z.infer<typeof S.AdminState>;
type Pub = z.infer<typeof S.ScenarioPublic>;
/** 화면에 필요한 시나리오 열. 관리자는 내부 설정(패널용)도 받는다. */
type View = Pick<Pub, 'name' | 'description' | 'problem' | 'situation' | 'student_solution' | 'student_prefix' | 'mentor_prefix' | 'classification' | 'problem_drawing' | 'solution_drawing' | 'brief_materials'> & { lang: 'ko' | 'en'; internal?: z.infer<typeof S.Internal> };
/** 지금 흐르는 한 턴(아직 기록 전): 낙관적 예비교사 말풍선 + 받은 이벤트. trigger = 멘토 트리거를 받았다(멘토 대사 대기, #167). */
interface Live { text: string; cls?: { leverage: string; object: string | null }; student?: string; drawing?: DrawingSpec; trigger?: number; mentor?: string }

const FEEL_NAME = { '🤩': 'feelAha', '😕': 'feelConfused', '😄': 'feelPleased', '🤔': 'feelThinking', '😐': 'feelUnsure' } as const satisfies Record<Feeling, DictKey>;
/**
 * 학생 행 seq → 감정(#131). 예비교사 행이 턴을 열고 뒤따르는 학생·멘토 행이 그 턴에 든다: trigger 는 그 턴의 non-null 값(멘토 행), leverage 는 예비교사 행의 것.
 * 기록된 행만 보므로 실시간 턴(done 의 turns)과 다시 보기(세션 상세)가 같은 답을 낸다. 앞에 예비교사 행이 없는 학생 행(첫 인사)은 없다.
 */
function feelings(turns: z.infer<typeof S.Turn>[], lang: 'ko' | 'en', name: string): Map<number, Feeling> {
  const out = new Map<number, Feeling>();
  turns.forEach((x, i) => {
    if (x.speaker !== 'teacher') return;
    const next = turns.findIndex((y, j) => j > i && y.speaker === 'teacher'), rows = turns.slice(i + 1, next < 0 ? undefined : next);
    const f = feelingFor({ text: x.text, leverage: x.leverage, trigger: rows.find(r => r.trigger !== null)?.trigger ?? null, lang, name });
    if (f) for (const r of rows) if (r.speaker === 'student') out.set(r.seq, f);
  });
  return out;
}

const narrowQuery = '(max-width:900px)';
const useNarrow = () => useSyncExternalStore(cb => { const m = matchMedia(narrowQuery); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); }, () => matchMedia(narrowQuery).matches);

async function loadView(isAdminTest: boolean, scenarioId: string, lang: 'ko' | 'en'): Promise<View> {
  if (isAdminTest) { const s = await adminApi.getScenario(scenarioId); return { ...S.scenarioPublic(s, lang), internal: s.internal }; }
  const s = (await teacherApi.getPractice()).scenarios.find(x => x.id === scenarioId);
  if (!s) throw new ApiError(404, { error: { code: 'not_found', message: 'scenario not found' } });
  return s;
}

/** 시작한다. 409 session_active 면(StrictMode 이중 실행·다른 탭) 그 세션을 이어 쓴다. left: 그사이 화면을 떠났으면 읽지 않는다. */
const startOrAdopt = (api: Api | AdminApi, scenarioId: string, left: () => boolean): Promise<{ d: Detail; adopted: boolean }> => api.startSession({ scenario_id: scenarioId }).then(d => ({ d, adopted: false }), async e => {
  const active = e instanceof ApiError && e.code === 'session_active' && (e.body.error.details as { session_id?: string } | undefined)?.session_id;
  if (active && !left()) return { d: await api.getSession(active), adopted: true };
  throw e;
});

/** 끝나지 않은 세션 저장(새로 시작, 종료 버튼, END SESSION). done: 그 일이 모두 끝나면 이행하고 거부하지 않는다. onScreen: 시작한 쪽이 아직 화면에 결과를 쓸 수 있는가. */
interface Saving { done: Promise<void>; onScreen: () => boolean }
/** 이 탭의 끝나지 않은 저장(#219). 키는 로그인 종류와 사용자 id 이고 하나씩만 있다. 화면이 사라져도 남도록 화면 밖(App)이 든다. */
export interface Saves { current: Map<string, Saving> }

export function ChatScreen({ isAdminTest, saves }: { isAdminTest: boolean; saves?: Saves }) {
  const t = useT(), me = useMe(), navigate = useNavigate(), narrow = useNarrow();
  const api: Api | AdminApi = isAdminTest ? adminApi : teacherApi;
  const { id: scenarioId = '' } = useParams(), [params, setParams] = useSearchParams();
  // 한 번의 진입: 주소의 시나리오와 그때 주소에 있던 세션 id. ownSid = 이 진입이 화면에 올린 세션(새로 시작은 그 대화에서만 할 수 있다, #212).
  const [entry, setEntry] = useState({ scenarioId, sid0: params.get('session') }), [ownSid, setOwnSid] = useState<string>();
  const [detail, setDetail] = useState<Detail>(), [view, setView] = useState<View>(), [state, setState] = useState<AdminState>();
  // busy: 'end' = 종료(버튼 또는 END SESSION)가 리포트를 기다린다, 'restart' = 새로 시작(종료 → 시작, #212), 'turn' = 그 밖의 턴(#167).
  const [live, setLive] = useState<Live | null>(null), [busy, setBusy] = useState<false | 'turn' | 'end' | 'restart'>(false), [draft, setDraft] = useState('');
  // err.back: 새로 시작할 수 없는 시나리오라 목록으로 가는 버튼을 함께 그린다(#212).
  const [err, setErr] = useState<{ text: (t: T) => string; back?: true } | null>(null), [loadErr, setLoadErr] = useState<unknown>(), [showCls, setShowCls] = useState(false);
  const [activeElsewhere, setActiveElsewhere] = useState<string>();   // 진행 중 세션의 시나리오 id
  const [confirm, setConfirm] = useState(false);   // 새로 시작 확인 창
  const [waiting, setWaiting] = useState(false);   // 이 진입이 끝나지 않은 저장을 기다린다(#219)
  // 뒤로 가기로 시나리오만 바뀌면 이 화면은 그대로 남고 새 진입이 된다: 이전 주소의 안내와 오류를 거둔다. 진행 중인 턴·종료는 이어진다(#212).
  if (entry.scenarioId !== scenarioId) { setEntry({ scenarioId, sid0: params.get('session') }); setOwnSid(undefined); setActiveElsewhere(undefined); setConfirm(false); setErr(null); setLoadErr(undefined); }
  // here = 지금 화면의 진입(화면이 사라지면 null). 새로 시작은 누른 진입의 것이라, 떠나면 돌아와도 아무것도 내지 않는다.
  const here = useRef<typeof entry | null>(null), left = () => here.current !== entry;
  const ownSaves = useRef<Saves['current']>(new Map()), savesRef = saves ?? ownSaves, login = `${isAdminTest ? 'admin' : 'teacher'}:${me.id}`;
  const overFocus = useRef(false), overRef = useRef<{ focus: () => void }>(null);
  const inputRef = useRef<HTMLInputElement>(null), refocus = useRef(false);
  // 주소 설정 함수는 search 가 바뀔 때마다 새것이다(React Router). 초기화가 넣은 ?session= 이 초기화를 다시 돌리지 않게 최신 함수를 ref 로 든다(#160).
  const setParamsRef = useRef(setParams);
  useLayoutEffect(() => { setParamsRef.current = setParams; });

  useLayoutEffect(() => {
    let alive = true;
    const { sid0 } = entry;
    here.current = entry;
    (async () => {
      const s = savesRef.current.get(login);
      if (s && !s.onScreen()) { setWaiting(true); await s.done; if (!alive) return; setWaiting(false); }   // 결과를 화면에 쓸 수 없게 된 저장과 동시에 읽지 않는다(#212, #219)
      let d = sid0 ? await api.getSession(sid0) : await api.getCurrentSession();
      if (!d) {
        if (here.current !== entry) return;   // 떠난 주소의 세션을 시작하지 않는다
        ({ d } = await startOrAdopt(api, scenarioId, () => !alive));
      }
      if (!isAdminTest && !sid0 && d.session.scenario_id !== scenarioId) { if (alive) setActiveElsewhere(d.session.scenario_id); return; }
      const v = await loadView(isAdminTest, d.session.scenario_id, d.session.lang);
      const st = isAdminTest ? (await adminApi.getAdminSession(d.session.id)).state : undefined;
      if (!alive) return;
      setDetail(d); setView(v); setState(st); setOwnSid(d.session.id);
      if (!sid0) setParamsRef.current({ session: d.session.id }, { replace: true });
    })().catch(e => alive && setLoadErr(e));
    return () => { alive = false; here.current = null; };
  }, [api, isAdminTest, scenarioId, entry, savesRef, login]);

  // 턴이 끝나면(busy 해제) 입력란에 포커스를 돌려준다. 종료·턴 한도로 계속 잠겨 있으면(disabled) 옮기지 않는다(#101).
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    if (inputRef.current && !inputRef.current.disabled) inputRef.current.focus();
  }, [busy]);
  // 새로 시작이 끝나면 입력란으로, 입력란이 잠긴 화면(종료된 세션)이면 새로 시작 버튼으로(#212).
  useEffect(() => {
    if (busy || !overFocus.current) return;
    overFocus.current = false;
    (inputRef.current?.disabled ? overRef : inputRef).current?.focus();
  }, [busy]);

  const sid = detail?.session.id ?? '';
  const refetch = useCallback(async () => setDetail(await api.getSession(sid)), [api, sid]);
  /** 이 턴은 기록되지 않았다: 말풍선을 거두고 문장을 입력란에 돌려놓는다(I-51). */
  const restore = (text: string, msg: (t: T) => string) => { setLive(null); setDraft(text); setErr({ text: msg }); refocus.current = true; };
  /** done 없이 끊긴 턴(I-51): 서버 기록과 맞춘다. 마지막 예비교사 발화가 보낸 문장이면 기록된 것, 아니면 돌려놓는다. */
  const syncDropped = async (text: string, before: number) => {
    const d = await api.getSession(sid).catch(() => undefined), last = d?.turns.filter(x => x.speaker === 'teacher').at(-1);
    if (d) setDetail(d);
    if (d && d.turns.length > before && last?.text === text) setLive(null); else restore(text, t => t('turnFailed'));
  };

  /** 세션을 저장하는 일을 탭의 기록에 올린다. 끝나면 어떻게 끝났든 한 자리에서 기록을 내리고 잠금을 푼다. 이벤트 핸들러에서 바로 부른다. */
  function hold(run: Promise<void>, onScreen: () => boolean) {
    const down = () => { savesRef.current.delete(login); setBusy(false); };
    savesRef.current.set(login, { onScreen, done: run.then(down, down) });
  }
  const mounted = () => here.current !== null;

  function send(text: string) {
    if (!detail || busy) return;
    const ends = isEndSession(text);
    setErr(null); setDraft(''); setBusy(ends ? 'end' : 'turn'); setLive({ text }); refocus.current = true;
    const run = takeTurn(text, detail);
    if (ends) hold(run, mounted); else void run.finally(() => setBusy(false));
  }

  async function takeTurn(text: string, { turns: before }: Detail) {
    const lastSeq = before.at(-1)?.seq ?? 0;
    let done: Extract<z.infer<typeof S.AdminSseEvent>, { type: 'done' }> | undefined, failed = false;
    try {
      for await (const ev of api.sendTurn(sid, { text })) {
        if (ev.type === 'classification') setLive(l => l && { ...l, cls: { leverage: ev.leverage, object: ev.object } });
        else if (ev.type === 'student' || ev.type === 'mentor') setLive(l => l && { ...l, [ev.type]: ev.text });
        else if (ev.type === 'drawing') setLive(l => l && { ...l, drawing: ev.spec });
        else if (ev.type === 'trigger') setLive(l => l && { ...l, trigger: ev.trigger });
        else if (ev.type === 'state') setState({ mis: ev.mis, counts: ev.counts, goal_reached: ev.goal_reached, last_trigger: ev.last_trigger });
        else if (ev.type === 'error') { failed = true; restore(text, t => t('turnFailed')); }   // 자동 재시도 없음, retryable 미사용
        else if (ev.type === 'done') done = ev;
      }
      if (failed) return;
      if (!done) await syncDropped(text, before.length);
      else if (done.ended || done.turns[0]?.seq !== lastSeq + 1) { setLive(null); await refetch(); }   // 종료 또는 seq 불연속 → 전체 재조회
      else {
        const turns = done.turns;
        setLive(null);
        setDetail(d => d && { ...d, turns: [...d.turns, ...turns], session: { ...d.session, turn_count: d.session.turn_count + 1 } });
      }
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      if (code === 'turn_in_progress') { restore(text, t => t('turnBusy')); await refetch(); }
      else if (code === 'session_ended' || code === 'turn_limit_reached') { setLive(null); setDraft(text); await refetch(); }
      else if (code) restore(text, t => errorText(t, e));
      else await syncDropped(text, before.length);   // 스트림 중 끊김
    }
  }

  /** 세션을 종료한다. 이미 종료된 세션(session_ended)도 종료된 것이다. 실패하면 보일 오류를 준다. */
  async function endSession(): Promise<typeof err> {
    try { await api.endSession(sid); } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      if (code !== 'session_ended') return { text: t => code === 'turn_in_progress' ? t('turnBusy') : errorText(t, e) };
    }
    return null;
  }

  async function endAndReread() {
    setErr(await endSession());
    await refetch();
  }

  function end() {
    if (busy) return;
    setErr(null); setBusy('end');
    hold(endAndReread(), mounted);
  }

  /**
   * 화면의 세션을 종료하고 같은 시나리오의 새 세션으로 바꾼다. 이미 종료된 세션이면 시작만 한다. 실패하면 이전 세션을 다시 읽어 오류와 함께 남긴다.
   * 그사이 떠났으면 거기서 그친다.
   */
  async function replaceSession({ scenario_id, ended_at }: Detail['session']) {
    const fail = async (e: typeof err) => {
      if (left()) return;
      setErr(e);
      const d = await api.getSession(sid).catch(() => undefined);
      if (d && !left()) setDetail(d);
    };
    try {
      const notEnded = ended_at ? null : await endSession();
      if (notEnded) return await fail(notEnded);
      if (left()) return;
      const { d, adopted } = await startOrAdopt(api, scenario_id, left);
      if (left()) return;
      if (!isAdminTest && adopted && d.session.scenario_id !== scenarioId) { setDetail(undefined); setDraft(''); setActiveElsewhere(d.session.scenario_id); return; }
      const v = await loadView(isAdminTest, d.session.scenario_id, d.session.lang);
      if (left()) return;
      const st = isAdminTest ? (await adminApi.getAdminSession(d.session.id)).state : undefined;
      if (left()) return;
      setDetail(d); setView(v); setState(st); setOwnSid(d.session.id); setDraft('');
      setParamsRef.current({ session: d.session.id }, { replace: true });
    } catch (e) {
      const gone = e instanceof ApiError && (e.code === 'forbidden' || e.code === 'not_found');
      await fail(gone ? { text: t => t(isAdminTest ? 'overGoneAdmin' : 'overGoneTeacher'), back: true } : { text: t => t('overFailed') });
    }
  }

  /** 새로 시작(#212). 탭의 기록은 렌더 전에 온 두 번째 누름도 막는다. */
  function startOver() {
    if (!detail || busy || savesRef.current.has(login)) return;
    setConfirm(false); setErr(null); setBusy('restart');
    hold(replaceSession(detail.session).then(() => { overFocus.current = !left(); }), () => !left());
  }

  const back = () => navigate(isAdminTest ? '/admin/scenarios' : '/practice');
  const account = <AccountMenu kind={isAdminTest ? 'admin' : 'teacher'} nickname={me.nickname} />;
  if (activeElsewhere) return (
    <AppShell account={account}>
      <Notice tone="warn">{t('err.session_active')} {t('endFirst')}</Notice>
      <div className="head-tools">
        <Button variant="primary" onClick={() => { setActiveElsewhere(undefined); navigate(`/practice/${activeElsewhere}`); }}>{t('toActive')}</Button>
        <Button onClick={() => navigate('/practice')}>{t('otherStudent')}</Button>
      </div>
    </AppShell>
  );
  if (!detail || !view || loadErr !== undefined) return (
    <AppShell account={account}>
      <div className="chat-wait" role="status">{waiting && <SystemLine wait>{t('saveWait')}</SystemLine>}</div>
      {loadErr !== undefined && <ErrorLine message={errorText(t, loadErr)} />}
    </AppShell>
  );

  const ended = !!detail.session.ended_at, atLimit = !ended && detail.session.turn_count >= detail.turn_limit, locked = !!busy || ended || atLimit;
  // 기다림 표시(#167)는 진행 중인 값에서 유도한다: 학생 자리는 첫 학생 이벤트까지(종료 턴 제외), 멘토 자리는 트리거부터 첫 멘토 이벤트까지,
  // 종료는 리포트가 그려질 때까지. 실패·끊김에서 학생·멘토 표시는 live 를 거두며 사라지고, 종료 줄은 오류가 알려지는 순간(err) 사라진다.
  // 잠금(busy)은 그대로 정리가 끝날 때까지 남는다(스트림 종료·재조회).
  const waitStudent = !!live && live.student === undefined && busy !== 'end', waitMentor = !!live && live.trigger !== undefined && live.mentor === undefined;
  const waitReport = busy === 'end' && !ended && err === null, waitOver = busy === 'restart' && err === null;
  const canOver = !busy && sid === ownSid && (ended || detail.session.turn_count > 0);   // 빈 기록이 쌓이지 않게 예비교사 발화가 있어야 한다(#212)
  const hasCls = view.classification.leverage.length > 0;
  const who = (sp: Speaker) => sp === 'teacher' ? { avatar: '✏️', name: t('me') } : sp === 'student' ? { avatar: view.student_prefix, name: `${view.student_prefix} ${view.name}` } : { avatar: view.mentor_prefix, name: `${view.mentor_prefix} ${t('mentor')}` };
  const feel = feelings(detail.turns, detail.session.lang, detail.session.scenario_name);
  const msg = (key: string | number, sp: Speaker, text: string, cls?: { leverage: string | null; object: string | null }, drawing?: DrawingSpec | null, feeling?: Feeling) => (
    <Turn key={key} speaker={sp} text={text} {...who(sp)}>
      {feeling && <span className="feel"><span aria-hidden="true">{feeling}</span><span className="sr">{t(FEEL_NAME[feeling])}</span></span>}
      {cls?.leverage != null && <ClassificationBlock leverage={cls.leverage} object={cls.object} show={showCls} />}
      {drawing && <StudentDrawing spec={drawing} label={t('studentDrawingAlt', view.name)} />}
    </Turn>
  );
  const panel = isAdminTest && state && view.internal && (
    <InternalPanel state={state} leverage={view.classification.leverage} misconceptions={view.internal.misconceptions.map(m => m.text)} goal={view.internal.goal} turns={detail.session.turn_count} />
  );

  return (
    <AppShell account={account}>
      <div className={isAdminTest ? 'chat-grid' : undefined}>
        {panel && narrow && <details className="rail-d"><summary>{t('railSummary', triggerText(t, state!.last_trigger))}</summary>{panel}</details>}
        <div className={isAdminTest ? 'chat-col' : 'chat-col beside'}>
          <ScenarioBrief situation={view.situation} problem={view.problem} student_solution={view.student_solution} problem_drawing={view.problem_drawing} solution_drawing={view.solution_drawing} brief_materials={view.brief_materials} loadFile={api.getAttachment} />
          <div className="chat">
            <ChatHeader avatar={view.student_prefix} name={view.name} description={view.description} showCls={hasCls ? showCls : null} onShowCls={setShowCls}
              onEnd={end} endDisabled={ended || !!busy} endPrimary={atLimit} onOver={ended ? startOver : () => setConfirm(true)} overDisabled={!canOver} overRef={overRef} onBack={back} />
            <TurnLog>
              <SystemLine>{t('sessStart')}</SystemLine>
              {detail.turns.map(x => msg(`${sid}-${x.seq}`, x.speaker, x.text, x, x.drawing, feel.get(x.seq)))}
              {live && <>
                {msg('live-t', 'teacher', live.text, live.cls)}
                {live.student !== undefined ? msg('live-s', 'student', live.student, undefined, live.drawing) : waitStudent && <Turn key="live-s" speaker="student" text="" typing {...who('student')} />}
                {live.mentor !== undefined ? msg('live-m', 'mentor', live.mentor) : waitMentor && <Turn key="live-m" speaker="mentor" text="" typing {...who('mentor')} />}
              </>}
              {waitReport && <SystemLine wait>{t('reportWait')}</SystemLine>}
              {ended && detail.report && <><SessionReport report={detail.report} /><SystemLine>{t('endCls')}</SystemLine></>}
              {ended && !detail.report && <SystemLine>{t('endNoCls')}</SystemLine>}
              {atLimit && <SystemLine>{t('turnLimit', String(detail.turn_limit))}</SystemLine>}
              {waitOver && <SystemLine wait>{t(ended ? 'overWaitEnded' : 'overWait')}</SystemLine>}
            </TurnLog>
            <ErrorLine message={err?.text(t)} />
            {err?.back && <div className="chat-back"><Button size="sm" onClick={back}>{t(isAdminTest ? 'overToList' : 'overToPick')}</Button></div>}
            <QuickChips lang={view.lang} disabled={locked} onPick={c => { setDraft(c); inputRef.current?.focus(); }} />
            <Composer lang={view.lang} value={draft} onChange={setDraft} onSend={send} disabled={locked} inputRef={inputRef} />
          </div>
        </div>
        {panel && !narrow && panel}
      </div>
      <ConfirmModal open={confirm} title={t('overTitle')} body={t(isAdminTest ? 'overBodyAdmin' : 'overBodyTeacher')} confirmLabel={t('overBtn')} onConfirm={startOver} onClose={() => setConfirm(false)} />
    </AppShell>
  );
}
