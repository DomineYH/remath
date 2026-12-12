// 대화 화면 부품(I-50): 머리글·대화 로그·말풍선·분류 블록·시스템 줄·빠른 질문·입력란. 상태는 ChatScreen 이 가진다.
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { useT } from '../i18n/index.tsx';
import { Button } from './Button.tsx';
import { useDismiss } from './useDismiss.ts';

/** 챗봇 언어 쪽 문구(화면 언어와 무관): 목업 TXT 의 입력란 안내·빠른 질문 5개. */
const CHAT_TXT = {
  ko: { ph: '학생에게 질문해 보세요… (예: 그림을 어떻게 그렸는지 말해 줄래?)', chips: ['안녕, 네 이름이 뭐야?', '어떻게 풀었는지 말해 줄래?', '그림은 어떻게 그렸어?', '도와줘', 'END SESSION'] },
  en: { ph: 'Ask the student a question… (e.g., Can you tell me how you drew your picture?)', chips: ['Hi, what’s your name?', 'Can you tell me how you solved it?', 'How did you draw your picture?', 'Help', 'END SESSION'] },
} as const;
export type ChatLang = keyof typeof CHAT_TXT;

interface HeaderProps {
  avatar: string; name: string; description: string;
  /** 분류 기준이 없으면 토글을 그리지 않는다. */
  showCls: boolean | null; onShowCls: (on: boolean) => void;
  onEnd: () => void; endDisabled: boolean; endPrimary: boolean; onBack: () => void;
  onOver: () => void; overDisabled: boolean; overRef?: Ref<{ focus: () => void }>;
}

/** 도구 4개(분류 토글·세션 종료·다른 학생, 둘째 줄에 새로 시작 #212). ≤640px 에서는 ⋯ 메뉴 하나로 접힌다(CSS). */
export function ChatHeader({ avatar, name, description, showCls, onShowCls, onEnd, endDisabled, endPrimary, onBack, onOver, overDisabled, overRef }: HeaderProps) {
  const t = useT(), [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), over = useRef<HTMLButtonElement>(null);
  // 새로 시작 버튼이 있는 곳으로: ⋯ 와 도구 줄 중 하나는 늘 CSS 로 숨어 있고, 숨은 버튼의 focus() 는 아무 일도 하지 않는다.
  useImperativeHandle(overRef, () => ({ focus: () => { btn.current?.focus(); over.current?.focus(); } }), []);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, box, btn);
  const pick = (f: () => void) => () => { setOpen(false); f(); };
  return (
    <div className="chat-h">
      <div className="av" aria-hidden="true">{avatar}</div>
      <div><b>{name}</b><small>{description}</small></div>
      <div className="tools">
        <div>
          {showCls !== null && <label className="toggle"><input type="checkbox" checked={showCls} onChange={e => onShowCls(e.target.checked)} /> <span>{t('showCls')}</span></label>}
          <Button size="sm" variant={endPrimary ? 'primary' : 'default'} onClick={onEnd} disabled={endDisabled}>{t('endBtn')}</Button>
          <Button size="sm" onClick={onBack}>{t('otherStudent')}</Button>
        </div>
        <button ref={over} type="button" className="btn sm" onClick={onOver} disabled={overDisabled}>{t('overBtn')}</button>
      </div>
      <div className="more" ref={box}>
        <button ref={btn} type="button" className="btn sm" aria-haspopup="menu" aria-expanded={open} aria-label={t('chatTools')} onClick={() => setOpen(o => !o)}>⋯</button>
        {open && (
          <div className="acct-menu" role="menu">
            {showCls !== null && <button type="button" role="menuitemcheckbox" aria-checked={showCls} onClick={pick(() => onShowCls(!showCls))}>{showCls ? '☑' : '☐'} {t('showCls')}</button>}
            <button type="button" role="menuitem" disabled={endDisabled} onClick={pick(onEnd)}>{t('endBtn')}</button>
            <button type="button" role="menuitem" disabled={overDisabled} onClick={() => { setOpen(false); btn.current?.focus(); onOver(); }}>{t('overBtn')}</button>
            <button type="button" role="menuitem" onClick={pick(onBack)}>{t('otherStudent')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 처음부터, 그리고 로그 내용이 바뀔 때마다(발화 추가·스트리밍 문장·분류 블록 표시 등) 맨 아래로 스크롤한다(#102).
 * 로그의 크기가 바뀌어 줄바꿈이 달라질 때는(시나리오 안내 접기, #203) 맨 아래에 있던 로그만 맨 아래에 둔다. */
export function TurnLog({ children }: { children: ReactNode }) {
  const t = useT(), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const widthNow = () => el.getBoundingClientRect().width;
    let atBottom = true, width = widthNow();
    const bottom = () => { el.scrollTop = el.scrollHeight; atBottom = true; };
    const measure = () => { atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 1; };
    bottom();
    const obs = new MutationObserver(bottom);
    obs.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
    // 폭이 바뀌면 브라우저가 스크롤을 스스로 맞추며 낸 scroll 이 ResizeObserver 보다 먼저 온다. 그때의 위치는 사용자가 옮긴 것이 아니므로 재지 않는다.
    const onScroll = () => { if (widthNow() === width) measure(); };
    el.addEventListener('scroll', onScroll);
    const size = new ResizeObserver(() => { width = widthNow(); if (atBottom) bottom(); else measure(); });
    size.observe(el);
    return () => { obs.disconnect(); size.disconnect(); el.removeEventListener('scroll', onScroll); };
  }, []);
  return <div className="log" ref={ref} role="log" aria-label={t('logAria')}>{children}</div>;
}

export type Speaker = 'teacher' | 'student' | 'mentor';
/** typing: 그 자리의 대사를 기다리는 중(#167). 말풍선에 낭독기용 "입력 중" 한 번과 장식용 점 셋을 그린다. */
export function Turn({ speaker, avatar, name, text, typing, children }: { speaker: Speaker; avatar: string; name: string; text: string; typing?: boolean; children?: ReactNode }) {
  const t = useT();
  return (
    <div className={`msg ${speaker === 'teacher' ? 'me' : speaker}`}>
      <div className="pf" aria-hidden="true">{avatar}</div>
      <div className="b"><span className="nm">{name}</span><div className="bub">{typing ? <span className="typing"><span className="sr">{t('typing')}</span><Dots /></span> : text}</div>{children}</div>
    </div>
  );
}

/** 기다리는 중을 보이는 점 셋. 장식이라 낭독기에서 숨기고, 동작 줄이기 설정에서는 멈춘다(CSS). */
function Dots() {
  return <span className="dots" aria-hidden="true"><i /><i /><i /></span>;
}

/** 예비교사 발화의 분류 결과. 토글이 꺼져 있으면 숨긴다. */
export function ClassificationBlock({ leverage, object, show }: { leverage: string; object: string | null; show: boolean }) {
  return (
    <div className="cls" hidden={!show}>
      {/* eslint-disable no-restricted-syntax -- the [CLASSIFICATION] block is machine format, not copy */}
      {'[CLASSIFICATION]\n{\n  '}<span className="k">"leverage"</span>{`: "${leverage}"`}
      {object !== null && <>{',\n  '}<span className="k">"object"</span>{`: "${object}"`}</>}
      {'\n}'}
      {/* eslint-enable no-restricted-syntax */}
    </div>
  );
}

/** wait: 진행 중인 일을 알리는 줄(#167), 글 뒤에 점 셋. */
export function SystemLine({ children, wait }: { children: ReactNode; wait?: boolean }) {
  return <div className={wait ? 'sys wait' : 'sys'}>{children}{wait && <Dots />}</div>;
}

export function QuickChips({ lang, disabled, onPick }: { lang: ChatLang; disabled: boolean; onPick: (text: string) => void }) {
  const t = useT();
  return (
    <div className="chips" role="group" aria-label={t('chipsAria')}>
      {CHAT_TXT[lang].chips.map(c => <button key={c} type="button" disabled={disabled} onClick={() => onPick(c)}>{c}</button>)}
    </div>
  );
}

export function Composer({ lang, value, onChange, onSend, disabled, inputRef }: { lang: ChatLang; value: string; onChange: (v: string) => void; onSend: (text: string) => void; disabled: boolean; inputRef: RefObject<HTMLInputElement> }) {
  const t = useT();
  return (
    <form className="compose" onSubmit={e => { e.preventDefault(); if (value.trim()) onSend(value.trim()); }}>
      <input ref={inputRef} autoComplete="off" aria-label={t('msgAria')} placeholder={CHAT_TXT[lang].ph} value={value} onChange={e => onChange(e.target.value)} disabled={disabled} maxLength={2000} />
      <Button variant="primary" type="submit" disabled={disabled}>{t('sendBtn')}</Button>
    </form>
  );
}
