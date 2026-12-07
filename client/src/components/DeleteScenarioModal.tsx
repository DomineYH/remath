import type * as S from '@remath/shared';
import type { z } from 'zod';
import { useT } from '../i18n/index.tsx';
import { Button } from './Button.tsx';
import { ConfirmModal } from './ConfirmModal.tsx';
import { Modal } from './Modal.tsx';

type Summary = z.infer<typeof S.ScenarioSummary>;
const noop = () => {};

/** 시나리오 삭제 창(#180). 기록 0건 = ConfirmModal(이름 · 되돌릴 수 없음 · 이용 그룹), 기록이 있으면(관리자 대화 테스트 포함)
 *  닫기만 있는 안내(건수). `blocked` = 확인 뒤 서버 409 가 준 건수로, 카드의 `session_count` 보다 앞선다. */
export function DeleteScenarioModal({ s, blocked, error, onConfirm, onClose }: { s?: Summary; blocked?: number; error: string; onConfirm: () => void; onClose: () => void }) {
  const t = useT(), groups = s?.groups.map(g => g.name) ?? [];
  const count = blocked ?? s?.session_count ?? 0, info = !!s && count > 0;
  return (
    <>
      {/* 확인창이 안내로 바뀔 때 <dialog> 의 close 이벤트가 뒤늦게 오므로, 그때는 닫기를 무시한다. */}
      <ConfirmModal open={!!s && !info} title={t('mDelScenario', s?.name)} body={groups.length ? t('delScenarioBodyGroups', groups.join(', ')) : t('delScenarioBody')}
        confirmLabel={t('delConfirm')} onConfirm={onConfirm} onClose={info ? noop : onClose} error={error} />
      <Modal open={info} title={t('mScenarioBlocked', s?.name)} onClose={onClose} actions={<Button onClick={onClose}>{t('close')}</Button>}>
        <p>{t('scenarioBlockedBody', String(count))}</p>
      </Modal>
    </>
  );
}
