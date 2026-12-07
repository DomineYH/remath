import { useEffect, useRef } from 'react';
import type * as S from '@remath/shared';
import type { z } from 'zod';
import { useT } from '../i18n/index.tsx';
import { Button } from './Button.tsx';
import { ConfirmModal } from './ConfirmModal.tsx';
import { Modal } from './Modal.tsx';

type Summary = z.infer<typeof S.ScenarioSummary>;

/** 시나리오 삭제 창(#180, #181). 예비교사 기록이 있으면 닫기만 있는 안내(예비교사 건수). 없으면 ConfirmModal(이름 · 되돌릴 수 없음 ·
 *  이용 그룹)이고, 관리자 대화 테스트 기록(session_count − teacher_session_count)이 있으면 함께 지워진다는 문장과 "CSV 먼저 내려받기"
 *  (onCsv)를 더한다. `blocked` = 확인 뒤 서버 409 가 준 예비교사 건수로, 카드의 `teacher_session_count` 보다 앞선다.
 *  닫기는 버튼·배경·Esc 셋뿐이고 모두 그 자리에서 onClose 를 부른다(T180-R1). Esc 는 네이티브 `cancel` 을 막고 onClose 로 닫으며,
 *  <dialog> 의 `close` 이벤트는 늘 화면이 닫은 뒤에 뒤늦게 오므로(다시 연 창에 닿을 수도 있다) 버린다. 두 이벤트는 버블하지 않지만
 *  캡처 단계는 조상을 지나므로, 감싼 요소에서 캡처로 받는다. 포커스 복원은 화면이 부르는 dialog.close() 가 그대로 맡는다. */
export function DeleteScenarioModal({ s, blocked, error, onConfirm, onCsv, onClose }: {
  s?: Summary; blocked?: number; error: string; onConfirm: () => void; onCsv: () => void; onClose: () => void;
}) {
  const t = useT(), groups = s?.groups.map(g => g.name) ?? [];
  const count = blocked ?? s?.teacher_session_count ?? 0, info = !!s && count > 0;
  const tests = s ? s.session_count - s.teacher_session_count : 0;
  const body = [groups.length ? t('delScenarioBodyGroups', groups.join(', ')) : t('delScenarioBody'), ...(tests > 0 ? [t('delScenarioTests', String(tests))] : [])].join(' ');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    const cancel = (e: Event) => { e.preventDefault(); e.stopPropagation(); onClose(); };
    const close = (e: Event) => e.stopPropagation();
    el.addEventListener('cancel', cancel, true);
    el.addEventListener('close', close, true);
    return () => { el.removeEventListener('cancel', cancel, true); el.removeEventListener('close', close, true); };
  }, [onClose]);
  return (
    <div ref={box} style={{ display: 'contents' }}>
      <ConfirmModal open={!!s && !info} title={t('mDelScenario', s?.name)} body={body} confirmLabel={t('delConfirm')} onConfirm={onConfirm} onClose={onClose} error={error}
        extraAction={tests > 0 ? <Button onClick={onCsv}>{t('dlFirst')}</Button> : undefined} />
      <Modal open={info} title={t('mScenarioBlocked', s?.name)} onClose={onClose} actions={<Button onClick={onClose}>{t('close')}</Button>}>
        <p>{t('scenarioBlockedBody', String(count))}</p>
      </Modal>
    </div>
  );
}
