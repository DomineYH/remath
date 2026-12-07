import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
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
import { PageHead } from '../components/PageHead.tsx';
import { ScenarioCard } from '../components/ScenarioCard.tsx';
import { toast } from '../components/Toast.tsx';
import { WorkflowStrip } from '../components/WorkflowStrip.tsx';
import { useDownloadCsv } from '../csv.ts';
import { errorText, useT } from '../i18n/index.tsx';
import { useMe } from '../session.tsx';

type Summary = z.infer<typeof S.ScenarioSummary>;

/** 409 scenario_has_sessions 의 details.session_count(없으면 undefined). */
const sessionCount = (e: ApiError) => { const n = (e.body.error.details as { session_count?: unknown } | undefined)?.session_count; return typeof n === 'number' && n > 0 ? n : undefined; };

/** 시나리오 목록(I-43): 워크플로 5단계 + 시나리오 카드 + "프롬프트 보기" 모달(저장본을 getScenarioPrompt 로, F-31) + 삭제(#180). */
export function AdminScenariosScreen() {
  const t = useT(), me = useMe(), navigate = useNavigate(), csv = useDownloadCsv();
  const [list, setList] = useState<Summary[]>(), [err, setErr] = useState<unknown>();
  const [viewing, setViewing] = useState<Summary>(), [compiled, setCompiled] = useState<z.infer<typeof S.Compiled>>(), [promptErr, setPromptErr] = useState<unknown>();
  // 삭제(#180): 대상 카드, 확인 뒤 409 가 준 건수, 창 안 오류 줄. 같은 대상에 요청이 겹치지 않게 busy 로 막는다.
  const [target, setTarget] = useState<Summary>(), [blocked, setBlocked] = useState<number>(), [delErr, setDelErr] = useState(''), busy = useRef(false);
  const load = useCallback(() => { adminApi.listScenarios().then(setList, setErr); }, []);
  useEffect(load, [load]);
  const closeDel = () => { setTarget(undefined); setBlocked(undefined); setDelErr(''); };
  const del = async () => {
    if (!target || busy.current) return;
    busy.current = true;
    try { await adminApi.deleteScenario(target.id); closeDel(); load(); toast(t('scenarioDeleted', target.name)); }
    catch (e) {
      const n = e instanceof ApiError && e.code === 'scenario_has_sessions' ? sessionCount(e) : undefined;
      if (n) { setBlocked(n); load(); }
      else if (e instanceof ApiError && e.status === 404) { closeDel(); load(); }
      else setDelErr(errorText(t, e));
    } finally { busy.current = false; }
  };
  const view = (s: Summary) => {
    setViewing(s); setCompiled(undefined); setPromptErr(undefined);
    adminApi.getScenarioPrompt(s.id).then(setCompiled, setPromptErr);
  };
  return (
    <AppShell account={<AccountMenu kind="admin" nickname={me.nickname} />} subnav={<AdminSubnav />}>
      <WorkflowStrip />
      <PageHead eyebrow={t('adminEyebrow')} title={t('listTitle')} lead={t('listLead')} actions={<Button variant="primary" onClick={() => navigate('/admin/scenarios/new')}>{t('newScenario')}</Button>} />
      {err !== undefined && <ErrorLine message={errorText(t, err)} />}
      {list?.length === 0 && <p className="muted">{t('noScenarios')}</p>}
      <div className="cards">{list?.map(s => <ScenarioCard key={s.id} s={s} onViewPrompt={() => view(s)} onEdit={() => navigate(`/admin/scenarios/${s.id}`)} onCsv={s.session_count ? () => csv({ scenario_id: s.id }, 'scenario', s.slug) : undefined} onTestChat={() => navigate(`/admin/scenarios/${s.id}/test`)} onDelete={() => setTarget(s)} />)}</div>
      <Modal open={!!viewing} title={t('promptTitle', viewing?.name)} onClose={() => setViewing(undefined)} actions={<Button onClick={() => setViewing(undefined)}>{t('close')}</Button>}>
        {promptErr !== undefined && <ErrorLine message={errorText(t, promptErr)} />}
        {compiled && <CompiledPrompt compiled={compiled} />}
      </Modal>
      <DeleteScenarioModal s={target} blocked={blocked} error={delErr} onConfirm={del} onClose={closeDel} />
    </AppShell>
  );
}
