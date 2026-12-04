// 시나리오 안내 패널(#110): 수업 상황(상황 문구·문제)과 학생의 풀이. 예비교사 대화와 관리자 대화 테스트가 함께 쓰고, 자리는 ChatScreen 의 CSS 가 정한다.
// 내용은 불러온 시나리오(챗봇 언어판)에서 오고, 구역 제목과 접기 버튼은 화면 언어를 따른다. 접힘 상태는 brief.ts 가 가진다.
import { useId, useState } from 'react';
import { getBriefOpen, setBriefOpen } from '../brief.ts';
import { useT } from '../i18n/index.tsx';

export function ScenarioBrief({ situation, problem, student_solution }: { situation: string; problem: string; student_solution: string }) {
  const t = useT(), [open, setOpen] = useState(getBriefOpen), sitId = useId(), solId = useId();
  return (
    <details className="brief" open={open} onToggle={e => { const o = e.currentTarget.open; setOpen(o); setBriefOpen(o); }}>
      <summary>{t(open ? 'briefHide' : 'briefShow')}</summary>
      <section aria-labelledby={sitId}>
        <h3 id={sitId}>{t('briefSituation')}</h3>
        {situation.trim() && <p className="brief-text">{situation}</p>}
        <div className="problem"><p className="eyebrow">{t('mathProblem')}</p><p>{problem}</p></div>
      </section>
      {/* 이 구역은 학생 그림(#109)도 함께 담을 수 있는 자리다 */}
      {student_solution.trim() && (
        <section aria-labelledby={solId}>
          <h3 id={solId}>{t('briefSolution')}</h3>
          <p className="brief-text">{student_solution}</p>
        </section>
      )}
    </details>
  );
}
