import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { DRAWING_DESCRIPTION_MAX } from '@remath/shared';
import type * as S from '@remath/shared';
import type { z } from 'zod';
import { ApiError } from '../api/index.ts';
import { adminApi } from '../apis.ts';
import { AccountMenu } from '../components/AccountMenu.tsx';
import { AdminSubnav } from '../components/AdminSubnav.tsx';
import { AppShell } from '../components/AppShell.tsx';
import { Button } from '../components/Button.tsx';
import { CompiledPrompt } from '../components/CompiledPrompt.tsx';
import { DeleteScenarioModal } from '../components/DeleteScenarioModal.tsx';
import { ErrorLine } from '../components/ErrorLine.tsx';
import { Modal } from '../components/Modal.tsx';
import { Notice } from '../components/Notice.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { ScenarioCard } from '../components/ScenarioCard.tsx';
import { toast } from '../components/Toast.tsx';
import { WorkflowStrip } from '../components/WorkflowStrip.tsx';
import { useDownloadCsv } from '../csv.ts';
import { errorText, useT } from '../i18n/index.tsx';
import { useMe } from '../session.tsx';

type Summary = z.infer<typeof S.ScenarioSummary>;
/** 위자드가 저장하고 올 때 넘기는 값(location.state.brief, #211): 만들지 못한 안내 그림의 수. */
export interface BriefMissing { failed: number; tooLong: number }

/** 409 scenario_has_sessions 의 details.teacher_session_count(없으면 undefined, #181). */
const teacherCount = (e: ApiError) => { const n = (e.body.error.details as { teacher_session_count?: unknown } | undefined)?.teacher_session_count; return typeof n === 'number' && n > 0 ? n : undefined; };

/** 시나리오 목록(I-43): 워크플로 5단계 + 시나리오 카드 + "프롬프트 보기" 모달(저장본을 getScenarioPrompt 로, F-31) + 삭제(#180). */
export function AdminScenariosScreen() {
  const t = useT(), me = useMe(), navigate = useNavigate(), csv = useDownloadCsv();
  // 한 번만 알린다: 처음 값을 잡아 두고 방문 기록에서는 지워, 새로 고치면 다시 나오지 않는다.
  const passed = (useLocation().state as { brief?: BriefMissing } | null)?.brief, [brief] = useState(passed);
  useEffect(() => { if (passed) navigate('.', { replace: true, state: null }); }, [passed, navigate]);
  const [list, setList] = useState<Summary[]>(), [err, setErr] = useState<unknown>();
  const [viewing, setViewing] = useState<Summary>(), [compiled, setCompiled] = useState<z.infer<typeof S.Compiled>>(), [promptErr, setPromptErr] = useState<unknown>();
  // 삭제(#180): 대상 카드, 확인 뒤 409 가 준 예비교사 건수(#181), 창 안 오류 줄. 창을 열고 닫을 때마다 gen 을 올려, 닫힌 창의 요청이 뒤늦게 끝나면
  // 목록 새로 읽기(성공 시)만 하고 화면은 건드리지 않는다(T180-V1 F1). pending = 요청 중인 창의 gen(같은 창에서 겹쳐 보내지 않는다).
  const [target, setTarget] = useState<Summary>(), [blocked, setBlocked] = useState<number>(), [delErr, setDelErr] = useState('');
  const gen = useRef(0), pending = useRef<number>();
  // 목록 읽기는 요청마다 번호를 매겨 가장 나중 요청의 결과·오류만 쓴다: 먼저 보낸 새로 읽기가 늦게 와도 지운 카드를 되살리지 않는다(T180-R1).
  const loads = useRef(0);
  const load = useCallback(() => {
    const n = ++loads.current;
    adminApi.listScenarios().then(l => { if (n === loads.current) setList(l); }, e => { if (n === loads.current) setErr(e); });
  }, []);
  useEffect(load, [load]);
  const openDel = (s?: Summary) => { gen.current++; setTarget(s); setBlocked(undefined); setDelErr(''); };
  const closeDel = () => openDel(undefined);
  const del = async () => {
    const g = gen.current;
    if (!target || pending.current === g) return;
    pending.current = g;
    try {
      await adminApi.deleteScenario(target.id);
      load();
      if (g === gen.current) { closeDel(); toast(t('scenarioDeleted', target.name)); }
    } catch (e) {
      if (g !== gen.current) return;
      // 409 는 늘 목록을 다시 읽는다. 예비교사 건수가 있으면 그 안내, 0건(되돌린 뒤 다시 센 세션이 없음, 그새 시나리오가 지워졌을 수도)이면
      // 창을 닫고 그 코드의 문구를 알린다(T181-R1).
      if (e instanceof ApiError && e.code === 'scenario_has_sessions') {
        const n = teacherCount(e);
        if (n) setBlocked(n); else { closeDel(); toast(errorText(t, e)); }
        load();
      }
      else if (e instanceof ApiError && e.status === 404) { closeDel(); load(); }
      else setDelErr(errorText(t, e));
    } finally { if (pending.current === g) pending.current = undefined; }
  };
  const view = (s: Summary) => {
    setViewing(s); setCompiled(undefined); setPromptErr(undefined);
    adminApi.getScenarioPrompt(s.id).then(setCompiled, setPromptErr);
  };
  return (
    <AppShell account={<AccountMenu kind="admin" nickname={me.nickname} />} subnav={<AdminSubnav />}>
      <WorkflowStrip />
      <PageHead eyebrow={t('adminEyebrow')} title={t('listTitle')} lead={t('listLead')} actions={<Button variant="primary" onClick={() => navigate('/admin/scenarios/new')}>{t('newScenario')}</Button>} />
      {brief && <Notice tone="warn">
        {brief.failed > 0 && <p>{t('briefFailed', String(brief.failed))}</p>}
        {brief.tooLong > 0 && <p>{t('briefSkipped', `${brief.tooLong}|${DRAWING_DESCRIPTION_MAX}`)}</p>}
      </Notice>}
      {err !== undefined && <ErrorLine message={errorText(t, err)} />}
      {list?.length === 0 && <p className="muted">{t('noScenarios')}</p>}
      <div className="cards">{list?.map(s => <ScenarioCard key={s.id} s={s} onViewPrompt={() => view(s)} onEdit={() => navigate(`/admin/scenarios/${s.id}`)} onCsv={s.session_count ? () => csv({ scenario_id: s.id }, 'scenario', s.slug) : undefined} onTestChat={() => navigate(`/admin/scenarios/${s.id}/test`)} onDelete={() => openDel(s)} />)}</div>
      <Modal open={!!viewing} title={t('promptTitle', viewing?.name)} onClose={() => setViewing(undefined)} actions={<Button onClick={() => setViewing(undefined)}>{t('close')}</Button>}>
        {promptErr !== undefined && <ErrorLine message={errorText(t, promptErr)} />}
        {compiled && <CompiledPrompt compiled={compiled} />}
      </Modal>
      <DeleteScenarioModal s={target} blocked={blocked} error={delErr} onConfirm={del} onCsv={() => target && csv({ scenario_id: target.id }, 'scenario', target.slug)} onClose={closeDel} />
    </AppShell>
  );
}
