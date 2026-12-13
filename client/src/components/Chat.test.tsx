// @vitest-environment jsdom
// #102: TurnLog keeps the newest content in view, whatever changed inside it. #203: a log at the bottom stays there when its size changes.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatHeader, Turn, TurnLog } from './Chat.tsx';

// jsdom has no layout: scrollHeight is a stub, and every scrollTop write is recorded.
let height = 0, writes: number[] = [];
const last = () => writes.at(-1);
// jsdom has no ResizeObserver: this stand-in lets a test report a size change.
let resized: () => void, disconnected = false;
class ResizeObserverStub {
  constructor(callback: () => void) { resized = callback; }
  observe() {}
  unobserve() {}
  disconnect() { disconnected = true; }
}

beforeEach(() => {
  height = 100; writes = []; disconnected = false;
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => height });
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', { configurable: true, get: () => writes.at(-1) ?? 0, set: (v: number) => { writes.push(v); } });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTop');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const lines = (texts: string[], hide = false) => texts.map((s, i) => <div key={i} className="msg" hidden={hide && i === 0}>{s}</div>);

describe('TurnLog scroll (#102)', () => {
  it('starts at the bottom on mount', () => {
    height = 500;
    render(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    expect(last()).toBe(500);
  });

  it('scrolls to the bottom when a line is appended', async () => {
    const { rerender } = render(<TurnLog>{lines(['a'])}</TurnLog>);
    height = 800;
    rerender(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    await waitFor(() => expect(last()).toBe(800));
  });

  it('scrolls to the bottom when an existing line changes text', async () => {
    const { rerender } = render(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    height = 900;
    rerender(<TurnLog>{lines(['a', 'b grows longer'])}</TurnLog>);
    await waitFor(() => expect(last()).toBe(900));
  });

  it('scrolls to the bottom when hidden content is shown', async () => {
    const { rerender } = render(<TurnLog>{lines(['a', 'b'], true)}</TurnLog>);
    height = 950;
    rerender(<TurnLog>{lines(['a', 'b'], false)}</TurnLog>);
    await waitFor(() => expect(last()).toBe(950));
  });

  it('scrolls to the bottom when a typing bubble appears (#167)', async () => {
    const { rerender, container } = render(<TurnLog>{lines(['a'])}</TurnLog>);
    height = 1200;
    rerender(<TurnLog>{lines(['a'])}<Turn speaker="student" avatar="🙂" name="🙂 Mina" text="" typing /></TurnLog>);
    await waitFor(() => expect(last()).toBe(1200));
    expect(container.querySelector('.msg.student .dots')).not.toBeNull();
  });

  it('stops observing on unmount', () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const { unmount } = render(<TurnLog>{lines(['a'])}</TurnLog>);
    unmount();
    expect(disconnect).toHaveBeenCalled();
    expect(disconnected).toBe(true);
  });
});

describe('TurnLog size change (#203)', () => {
  /** The user scrolls to `top`. */
  const scrollTo = (top: number) => { writes.push(top); fireEvent.scroll(screen.getByRole('log')); };

  it('at the bottom: follows the bottom when the lines re-wrap', () => {
    render(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    height = 232;
    resized();
    expect(last()).toBe(232);
  });

  it('scrolled up: the size change does not move the log; back at the bottom it follows again', () => {
    render(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    scrollTo(40);
    height = 232;
    resized();
    expect(last()).toBe(40);
    scrollTo(232);
    height = 300;
    resized();
    expect(last()).toBe(300);
  });

  it('scrolled up, but the size change leaves nothing below: from then on it follows the bottom', () => {
    render(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    scrollTo(60);
    height = 60;
    resized();
    height = 300;
    resized();
    expect(last()).toBe(300);
  });

  it('scrolled up, then a new line: the log goes down as before and follows the bottom again', async () => {
    const { rerender } = render(<TurnLog>{lines(['a'])}</TurnLog>);
    scrollTo(40);
    height = 200;
    rerender(<TurnLog>{lines(['a', 'b'])}</TurnLog>);
    await waitFor(() => expect(last()).toBe(200));
    height = 260;
    resized();
    expect(last()).toBe(260);
  });
});

// #212: "Start over" sits under the other tools, and between End session and Other students in the narrow menu.
describe('ChatHeader start over (#212)', () => {
  function header(overDisabled = false) {
    const onOver = vi.fn();
    const { container } = render(<ChatHeader avatar="🙂" name="Mina" description="d" showCls={false} onShowCls={() => {}} onEnd={() => {}} endDisabled={false} endPrimary={false}
      onOver={onOver} overDisabled={overDisabled} onBack={() => {}} />);
    return { onOver, tools: within(container.querySelector<HTMLElement>('.tools')!) };
  }
  const openMenu = () => { fireEvent.click(screen.getByRole('button', { name: 'Chat tools' })); return screen.getAllByRole('menuitem'); };

  it('the tool block ends with a Start over button that reports the press', () => {
    const { onOver, tools } = header();
    expect(tools.getAllByRole('button').map(b => b.textContent)).toEqual(['End session', 'Other students', 'Start over']);
    fireEvent.click(tools.getByRole('button', { name: 'Start over' }));
    expect(onOver).toHaveBeenCalledTimes(1);
  });

  it('disabled: the button and the menu item do not report a press', () => {
    const { onOver, tools } = header(true);
    const button = tools.getByRole('button', { name: 'Start over' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    openMenu();
    const item = screen.getByRole('menuitem', { name: 'Start over' }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    fireEvent.click(item);
    expect(onOver).not.toHaveBeenCalled();
  });

  it('the menu holds it between End session and Other students; picking it closes the menu and leaves focus on the menu button', () => {
    const { onOver } = header();
    expect(openMenu().map(i => i.textContent)).toEqual(['End session', 'Start over', 'Other students']);
    onOver.mockImplementation(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Chat tools' })));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Start over' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onOver).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Chat tools' }));
  });
});
