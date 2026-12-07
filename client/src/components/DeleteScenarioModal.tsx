import { useEffect, useRef } from 'react';
import type * as S from '@remath/shared';
import type { z } from 'zod';
import { useT } from '../i18n/index.tsx';
import { Button } from './Button.tsx';
import { ConfirmModal } from './ConfirmModal.tsx';
import { Modal } from './Modal.tsx';

type Summary = z.infer<typeof S.ScenarioSummary>;

/** 시나리오 삭제 창(#180). 기록 0건 = ConfirmModal(이름 · 되돌릴 수 없음 · 이용 그룹), 기록이 있으면(관리자 대화 테스트 포함)
 *  닫기만 있는 안내(건수). `blocked` = 확인 뒤 서버 409 가 준 건수로, 카드의 `session_count` 보다 앞선다.
 *  닫기는 버튼·배경·Esc 셋뿐이고 모두 그 자리에서 onClose 를 부른다(T180-R1). Esc 는 네이티브 `cancel` 을 막고 onClose 로 닫으며,
 *  <dialog> 의 `close` 이벤트는 늘 화면이 닫은 뒤에 뒤늦게 오므로(다시 연 창에 닿을 수도 있다) 버린다. 두 이벤트는 버블하지 않지만
 *  캡처 단계는 조상을 지나므로, 감싼 요소에서 캡처로 받는다. 포커스 복원은 화면이 부르는 dialog.close() 가 그대로 맡는다. */
export function DeleteScenarioModal({ s, blocked, error, onConfirm, onClose }: { s?: Summary; blocked?: number; error: string; onConfirm: () => void; onClose: () => void }) {
  const t = useT(), groups = s?.groups.map(g => g.name) ?? [];
  const count = blocked ?? s?.session_count ?? 0, info = !!s && count > 0;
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
      <ConfirmModal open={!!s && !info} title={t('mDelScenario', s?.name)} body={groups.length ? t('delScenarioBodyGroups', groups.join(', ')) : t('delScenarioBody')}
        confirmLabel={t('delConfirm')} onConfirm={onConfirm} onClose={onClose} error={error} />
      <Modal open={info} title={t('mScenarioBlocked', s?.name)} onClose={onClose} actions={<Button onClick={onClose}>{t('close')}</Button>}>
        <p>{t('scenarioBlockedBody', String(count))}</p>
      </Modal>
    </div>
  );
}
