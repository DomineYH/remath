// 시나리오 안내 패널(#110): 수업 상황(상황 문구·문제)과 학생의 풀이. 예비교사 대화와 관리자 대화 테스트가 함께 쓰고, 자리는 ChatScreen 의 CSS 가 정한다.
// 내용은 불러온 시나리오(챗봇 언어판)에서 오고, 구역 제목과 접기 버튼은 화면 언어를 따른다. 접힘 상태는 brief.ts 가 가진다.
import { isBriefPicture, type BriefMaterial, type BriefSection, type DrawingSpec } from '@remath/shared';
import { useId, useState } from 'react';
import { getBriefOpen, setBriefOpen } from '../brief.ts';
import { useT } from '../i18n/index.tsx';
import { BriefMaterialView } from './BriefMaterialView.tsx';
import { StudentDrawing } from './StudentDrawing.tsx';

/** 파일을 받는 함수가 없는 곳에서는 올린 그림 대신 설명 글이 보인다. */
const noFile = (): Promise<Blob> => Promise.reject(new Error('no file loader'));

/** 그림은 저장된 안내 그림(#211)이고 글을 대신하지 않는다: 없으면 글만 보인다. 여기서 그림을 만들지 않는다(ADR-0007).
 *  안내 자료(#213)는 자기 구역의 글 아래에 목록 순서로 나오고, 그림인 자료가 있는 구역은 저장된 안내 그림 대신 그것을 보인다(ADR-0008).
 *  loadFile = 올린 그림 파일(#215)을 이 화면의 로그인으로 받는다. 렌더마다 같은 함수여야 한다. */
export function ScenarioBrief({ situation, problem, student_solution, problem_drawing, solution_drawing, brief_materials = [], loadFile = noFile }: {
  situation: string; problem: string; student_solution: string; problem_drawing?: DrawingSpec | null; solution_drawing?: DrawingSpec | null; brief_materials?: BriefMaterial[]; loadFile?: (file: string) => Promise<Blob>;
}) {
  const t = useT(), [open, setOpen] = useState(getBriefOpen), sitId = useId(), solId = useId();
  const toggle = (next: boolean) => { setOpen(next); setBriefOpen(next); };
  const of = (section: BriefSection) => brief_materials.filter(m => m.section === section);
  const materials = (section: BriefSection) => of(section).map((m, i) => <BriefMaterialView key={`${i}:${m.kind}:${m.kind === 'image_file' ? m.file : m.url}`} item={m} loadFile={loadFile} />);
  const solution = student_solution.trim();
  // 클릭(Enter·Space 포함)은 그 자리에서 상태와 저장값을 바꾼다. toggle 이벤트는 한 태스크 뒤에 오므로 브라우저가 연 경우(페이지 내 찾기 등)만 따라간다.
  return (
    <details className="brief" open={open} onToggle={e => { if (e.currentTarget.open !== open) toggle(e.currentTarget.open); }}>
      <summary onClick={e => { e.preventDefault(); toggle(!open); }}>
        {/* 장식 화살표(#203): 패널이 대화 옆에 있을 때만 CSS 가 보이고, 접히면 오른쪽으로 뒤집는다 */}
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
        <span>{t(open ? 'briefHide' : 'briefShow')}</span>
      </summary>
      <section aria-labelledby={sitId}>
        <h3 id={sitId}>{t('briefSituation')}</h3>
        {situation.trim() && <p className="brief-text">{situation}</p>}
        {materials('situation')}
        <div className="problem">
          <p className="eyebrow">{t('mathProblem')}</p>
          {problem_drawing && !of('problem').some(isBriefPicture) && <StudentDrawing spec={problem_drawing} label={t('briefProblemAlt')} />}
          <p>{problem}</p>
          {materials('problem')}
        </div>
      </section>
      {(solution || of('solution').length > 0) && (
        <section aria-labelledby={solId}>
          <h3 id={solId}>{t('briefSolution')}</h3>
          {solution && solution_drawing && !of('solution').some(isBriefPicture) && <StudentDrawing spec={solution_drawing} label={t('briefSolutionAlt')} />}
          {solution && <p className="brief-text">{student_solution}</p>}
          {materials('solution')}
        </section>
      )}
    </details>
  );
}
