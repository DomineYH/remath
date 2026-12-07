// @vitest-environment jsdom
// #180: every admin scenario card has a Delete button. No teacher records → ConfirmModal (scenario name in the title, irreversible,
// the groups using it); teacher records → an info modal with the teacher count and Close only. A 409 after confirming switches
// to the same info with the server's teacher count and reloads; 404 closes and reloads; cancel deletes nothing.
// #181: admin test chats do not block: the confirm says how many go with the scenario and offers "Download CSV first".
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/index.ts';
import { Toast } from '../components/Toast.tsx';
import { LangProvider } from '../i18n/index.tsx';
import { AdminScenariosScreen } from './AdminScenariosScreen.tsx';

const api = vi.hoisted(() => ({ listScenarios: vi.fn(), deleteScenario: vi.fn(), getScenarioPrompt: vi.fn(), downloadSessionsCsv: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: api, adminApi: api }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ nickname: 'admin' }), useHomePath: () => '/admin/scenarios' }));

const AT = '2026-11-01T00:00:00.000Z';
const ID = { mina: '00000000-0000-4000-8000-000000000001', noah: '00000000-0000-4000-8000-000000000002' };
const summary = (id: string, name: string, over: object = {}) => ({
  id, slug: name.toLowerCase(), status: 'draft', lang: 'en', student_prefix: '🙂', grade: 'Grade 5', name, problem: 'p',
  misconception_count: 3, classification_count: { leverage: 0, object: 0 }, groups: [] as { id: string; name: string }[], session_count: 0, teacher_session_count: 0, updated_at: AT, ...over,
});
const mina = summary(ID.mina, 'Mina');
const noah = summary(ID.noah, 'Noah', { status: 'published', groups: [{ id: 'g1', name: 'Alpha' }, { id: 'g2', name: 'Beta' }] });
const apiError = (status: number, code: string, details?: object) => new ApiError(status, { error: { code, message: code, details } });

// jsdom has no showModal/close on <dialog>: open and close by the attribute.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
beforeEach(() => {
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  localStorage.clear();
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.clearAllMocks(); vi.resetAllMocks(); });

async function mount(list: object[], lang: 'en' | 'ko' = 'en') {
  localStorage.setItem('remath.ui.lang', lang);
  api.listScenarios.mockResolvedValue(list);
  render(<LangProvider><MemoryRouter initialEntries={['/admin/scenarios']}><AdminScenariosScreen /><Toast /></MemoryRouter></LangProvider>);
  await screen.findAllByRole('article');
}
const card = (name: string) => screen.getAllByRole('article').find(a => within(a).queryByRole('heading', { name }))!;
const openDialog = (name: string | RegExp) => screen.getByRole('dialog', { name });

describe('AdminScenariosScreen delete (#180)', () => {
  it('every card has an enabled Delete button (en)', async () => {
    await mount([mina, noah]);
    for (const a of screen.getAllByRole('article')) expect((within(a).getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('every card has an enabled 삭제 button (ko)', async () => {
    await mount([mina, noah], 'ko');
    for (const a of screen.getAllByRole('article')) expect((within(a).getByRole('button', { name: '삭제' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('no records: confirm deletes, closes, shows a toast and reloads the list', async () => {
    await mount([mina, noah]);
    api.deleteScenario.mockResolvedValue(undefined);
    api.listScenarios.mockResolvedValue([noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    const d = openDialog('Delete scenario Mina');
    expect(d.textContent).toContain('cannot be undone');
    await act(async () => fireEvent.click(within(d).getByRole('button', { name: 'Delete' })));
    expect(api.deleteScenario).toHaveBeenCalledWith(ID.mina);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Mina' })).toBeNull());
    expect(screen.queryByRole('dialog', { name: 'Delete scenario Mina' })).toBeNull();
    expect(api.listScenarios).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toBe('Deleted scenario Mina.');
  });

  it('no records, assigned to groups: the confirm body names the groups and says members lose it (en, ko)', async () => {
    await mount([mina, noah]);
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    const d = openDialog('Delete scenario Noah');
    expect(d.textContent).toContain('Alpha, Beta');
    expect(d.textContent).toContain('can no longer use this scenario');
    cleanup();
    await mount([mina, noah], 'ko');
    fireEvent.click(within(card('Noah')).getByRole('button', { name: '삭제' }));
    const k = openDialog('Noah 시나리오 삭제');
    expect(k.textContent).toContain('Alpha, Beta');
    expect(k.textContent).toContain('되돌릴 수 없습니다');
  });

  it('teacher records > 0: an info modal with the teacher count, Close only, nothing deleted', async () => {
    await mount([summary(ID.mina, 'Mina', { session_count: 4, teacher_session_count: 3 }), noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    const d = openDialog("Can't delete scenario Mina");
    expect(d.textContent).toContain('This scenario has 3 teacher conversation records.');
    expect(d.textContent).toContain('A scenario with teacher conversation records cannot be deleted.');
    expect(d.textContent).not.toMatch(/admin test chats? included/);
    expect(within(d).getAllByRole('button').map(b => b.textContent)).toEqual(['Close']);
    fireEvent.click(within(d).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: "Can't delete scenario Mina" })).toBeNull();
    expect(api.deleteScenario).not.toHaveBeenCalled();
    expect(card('Mina')).toBeTruthy();
  });

  it('teacher records > 0 (ko): 예비교사 대화 기록 n건, Close only', async () => {
    await mount([summary(ID.mina, 'Mina', { session_count: 2, teacher_session_count: 1 })], 'ko');
    fireEvent.click(within(card('Mina')).getByRole('button', { name: '삭제' }));
    const d = openDialog('Mina 시나리오는 삭제할 수 없습니다');
    expect(d.textContent).toContain('예비교사 대화 기록 1건');
    expect(d.textContent).toContain('예비교사의 대화 기록이 있는 시나리오는 삭제할 수 없습니다.');
    expect(d.textContent).not.toContain('관리자 대화 테스트');
    expect(within(d).getAllByRole('button').map(b => b.textContent)).toEqual(['닫기']);
  });

  it('only admin test chats: the confirm says they go too and offers Download CSV first (scenario filter); Delete deletes', async () => {
    await mount([summary(ID.mina, 'Mina', { session_count: 2, teacher_session_count: 0 }), noah]);
    api.deleteScenario.mockResolvedValue(undefined);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    const d = openDialog('Delete scenario Mina');
    expect(d.textContent).toContain('cannot be undone');
    expect(d.textContent).toContain('This also deletes 2 admin test chat records.');
    expect(within(d).getAllByRole('button').map(b => b.textContent)).toEqual(['Download CSV first', 'Cancel', 'Delete']);
    await act(async () => fireEvent.click(within(d).getByRole('button', { name: 'Download CSV first' })));
    expect(api.downloadSessionsCsv).toHaveBeenCalledWith({ scenario_id: ID.mina });
    expect(api.deleteScenario).not.toHaveBeenCalled();
    expect(openDialog('Delete scenario Mina')).toBeTruthy();
    await act(async () => fireEvent.click(within(d).getByRole('button', { name: 'Delete' })));
    expect(api.deleteScenario).toHaveBeenCalledWith(ID.mina);
  });

  it('only admin test chats (ko, one record, with groups): 관리자 대화 테스트 기록 1건도 함께 삭제됩니다 and CSV 먼저 내려받기', async () => {
    await mount([summary(ID.noah, 'Noah', { session_count: 1, teacher_session_count: 0, groups: [{ id: 'g1', name: 'Alpha' }] })], 'ko');
    fireEvent.click(within(card('Noah')).getByRole('button', { name: '삭제' }));
    const d = openDialog('Noah 시나리오 삭제');
    expect(d.textContent).toContain('Alpha');
    expect(d.textContent).toContain('관리자 대화 테스트 기록 1건도 함께 삭제됩니다.');
    expect(within(d).getAllByRole('button').map(b => b.textContent)).toEqual(['CSV 먼저 내려받기', '취소', '삭제']);
  });

  it('no records at all: no test-chat sentence and no CSV button', async () => {
    await mount([mina, noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    const d = openDialog('Delete scenario Mina');
    expect(d.textContent).not.toContain('admin test chat');
    expect(within(d).getAllByRole('button').map(b => b.textContent)).toEqual(['Cancel', 'Delete']);
  });

  it('409 after confirm: the open modal turns into the info with the server teacher count, the list reloads, the card stays with its new count', async () => {
    await mount([mina, noah]);
    api.deleteScenario.mockRejectedValue(apiError(409, 'scenario_has_sessions', { session_count: 2, teacher_session_count: 1 }));
    api.listScenarios.mockResolvedValue([summary(ID.mina, 'Mina', { session_count: 2, teacher_session_count: 1 }), noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    await act(async () => fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Delete' })));
    const d = await screen.findByRole('dialog', { name: "Can't delete scenario Mina" });
    expect(d.textContent).toContain('This scenario has 1 teacher conversation record.');
    expect(within(d).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(api.listScenarios).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(within(card('Mina')).getByRole('button', { name: 'Chats CSV (2)' })).toBeTruthy());
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('');
  });

  // T181-R1 F2: the server answers 409 with both counts 0 when its recount after a rollback finds no sessions (e.g. the scenario
  // vanished under a concurrent delete). The list still reloads; the confirm closes and the code's error text shows as a toast.
  it('409 with zero counts after confirm: the list reloads (the vanished card goes), the confirm closes, the generic text shows', async () => {
    await mount([mina, noah]);
    api.deleteScenario.mockRejectedValue(apiError(409, 'scenario_has_sessions', { session_count: 0, teacher_session_count: 0 }));
    api.listScenarios.mockResolvedValue([noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    await act(async () => fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Delete' })));
    expect(api.listScenarios).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Mina' })).toBeNull());
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('A scenario with teacher conversation records cannot be deleted.');
  });

  it('409 with zero counts (ko): the same generic text in Korean', async () => {
    await mount([mina, noah], 'ko');
    api.deleteScenario.mockRejectedValue(apiError(409, 'scenario_has_sessions', { session_count: 0, teacher_session_count: 0 }));
    api.listScenarios.mockResolvedValue([mina, noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: '삭제' }));
    await act(async () => fireEvent.click(within(openDialog('Mina 시나리오 삭제')).getByRole('button', { name: '삭제' })));
    expect(api.listScenarios).toHaveBeenCalledTimes(2);
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('예비교사의 대화 기록이 있는 시나리오는 삭제할 수 없습니다.');
  });

  it('404 after confirm: the modal closes and the list reloads', async () => {
    await mount([mina, noah]);
    api.deleteScenario.mockRejectedValue(apiError(404, 'not_found'));
    api.listScenarios.mockResolvedValue([noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    await act(async () => fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Delete' })));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Mina' })).toBeNull());
    expect(screen.queryByRole('dialog', { name: 'Delete scenario Mina' })).toBeNull();
    expect(api.listScenarios).toHaveBeenCalledTimes(2);
  });

  it('other errors: the existing error text inside the confirm modal, which stays open', async () => {
    await mount([mina, noah]);
    api.deleteScenario.mockRejectedValue(new Error('network'));
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    await act(async () => fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Delete' })));
    const d = openDialog('Delete scenario Mina');
    expect(within(d).getByRole('alert').textContent).toBe('Something went wrong. Please try again.');
    expect(api.listScenarios).toHaveBeenCalledTimes(1);
  });

  // T180-V1 F1: a delete result that settles after its modal was dismissed changes nothing on screen but the list.
  /** Opens Mina's confirm, confirms with a pending delete, dismisses with Cancel, and returns the pending request's settlers. */
  async function dismissDuringDelete() {
    let settle!: { resolve: (v?: unknown) => void; reject: (e: unknown) => void };
    api.deleteScenario.mockReturnValue(new Promise((resolve, reject) => { settle = { resolve, reject }; }));
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete scenario Mina' })).toBeNull();
    return settle;
  }

  it('dismissed during a pending delete, then 409: the next card opens the normal confirm, nothing reloads', async () => {
    await mount([mina, noah]);
    const settle = await dismissDuringDelete();
    await act(async () => settle.reject(apiError(409, 'scenario_has_sessions', { session_count: 3, teacher_session_count: 3 })));
    expect(screen.queryByRole('dialog', { name: /Can't delete scenario/ })).toBeNull();
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    const d = openDialog('Delete scenario Noah');
    expect(d.textContent).toContain('Alpha, Beta');
    expect(screen.queryByRole('dialog', { name: /Can't delete scenario/ })).toBeNull();
    expect(api.listScenarios).toHaveBeenCalledTimes(1);
  });

  it('dismissed during a pending delete, then another error: the next card opens without an error line', async () => {
    await mount([mina, noah]);
    const settle = await dismissDuringDelete();
    await act(async () => settle.reject(new Error('network')));
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    expect(within(openDialog('Delete scenario Noah')).queryByRole('alert')).toBeNull();
  });

  it('a pending delete settling after another card was opened leaves that modal alone (409 and other error)', async () => {
    await mount([mina, noah]);
    let settle = await dismissDuringDelete();
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    await act(async () => settle.reject(apiError(409, 'scenario_has_sessions', { session_count: 3, teacher_session_count: 3 })));
    expect(openDialog('Delete scenario Noah')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /Can't delete scenario/ })).toBeNull();
    fireEvent.click(within(openDialog('Delete scenario Noah')).getByRole('button', { name: 'Cancel' }));
    settle = await dismissDuringDelete();
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    await act(async () => settle.reject(new Error('network')));
    expect(within(openDialog('Delete scenario Noah')).queryByRole('alert')).toBeNull();
  });

  it('dismissed during a pending delete that succeeds: the list reloads, no toast, the next card opens clean', async () => {
    await mount([mina, noah]);
    const settle = await dismissDuringDelete();
    api.listScenarios.mockResolvedValue([noah]);
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    await act(async () => settle.resolve());
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Mina' })).toBeNull());
    expect(api.listScenarios).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('');
    expect(openDialog('Delete scenario Noah')).toBeTruthy();
  });

  it('cancel deletes nothing and the next open starts clean', async () => {
    await mount([mina, noah]);
    api.deleteScenario.mockRejectedValue(new Error('network'));
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    await act(async () => fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Delete' })));
    fireEvent.click(within(openDialog('Delete scenario Mina')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete scenario Mina' })).toBeNull();
    expect(api.deleteScenario).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    expect(within(openDialog('Delete scenario Noah')).queryByRole('alert')).toBeNull();
    fireEvent.click(within(openDialog('Delete scenario Noah')).getByRole('button', { name: 'Cancel' }));
    expect(api.deleteScenario).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });
});

// T180-R1: native Escape fires `cancel`, closes the <dialog> at once and delivers `close` later; the reused <dialog> can get a
// `close` queued by an earlier opening; and list refreshes may resolve out of order.
describe('AdminScenariosScreen delete: native dialog events and refresh order (T180-R1)', () => {
  /** Opens `name`'s confirm and confirms with a pending delete; returns the dialog and the request's settlers. */
  function startDelete(name: string) {
    let resolve!: () => void, reject!: (error: unknown) => void;
    api.deleteScenario.mockReturnValueOnce(new Promise<void>((yes, no) => { resolve = yes; reject = no; }));
    fireEvent.click(within(card(name)).getByRole('button', { name: 'Delete' }));
    const dialog = openDialog(`Delete scenario ${name}`) as HTMLDialogElement;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    return { dialog, resolve, reject };
  }
  /** Native Escape: `cancel` (cancelable); the browser closes the dialog unless it was prevented; `close` comes later. */
  function escape(dialog: HTMLDialogElement) {
    if (fireEvent(dialog, new Event('cancel', { cancelable: true }))) dialog.open = false;
  }
  const openTitle = () => document.querySelector('dialog[open] h3')?.textContent ?? '';

  for (const result of ['success', '409', '404', 'other'] as const) {
    it(`Escape, then a ${result} before the native close event: nothing shows, and only a success reloads the list`, async () => {
      await mount([mina, noah]);
      const { dialog, resolve, reject } = startDelete('Mina');
      escape(dialog);
      expect(openTitle()).toBe('');
      if (result === 'success') { api.listScenarios.mockResolvedValue([noah]); await act(async () => resolve()); }
      else await act(async () => reject(result === '409' ? apiError(409, 'scenario_has_sessions', { session_count: 2, teacher_session_count: 1 }) : result === '404' ? apiError(404, 'not_found') : new Error('network')));
      expect(openTitle()).toBe('');
      expect(dialog.querySelector('[role="alert"]')).toBeNull();
      fireEvent(dialog, new Event('close'));
      expect(openTitle()).toBe('');
      expect(screen.getByRole('status', { hidden: true }).textContent).toBe('');
      expect(api.listScenarios).toHaveBeenCalledTimes(result === 'success' ? 2 : 1);
      if (result === 'success') await waitFor(() => expect(screen.queryByRole('heading', { name: 'Mina' })).toBeNull());
      // the next confirm opens clean
      fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
      expect(openTitle()).toBe('Delete scenario Noah');
      expect(within(openDialog('Delete scenario Noah')).queryByRole('alert')).toBeNull();
    });
  }

  it('Escape on the blocked info closes it at once', async () => {
    await mount([summary(ID.mina, 'Mina', { session_count: 3, teacher_session_count: 3 }), noah]);
    fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
    escape(openDialog("Can't delete scenario Mina") as HTMLDialogElement);
    expect(openTitle()).toBe('');
    fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
    expect(openTitle()).toBe('Delete scenario Noah');
  });

  it('a close event queued by an earlier opening does not close the reopened confirm (Cancel and Escape)', async () => {
    await mount([mina, noah]);
    for (const dismiss of ['cancel', 'escape'] as const) {
      fireEvent.click(within(card('Mina')).getByRole('button', { name: 'Delete' }));
      const dialog = openDialog('Delete scenario Mina') as HTMLDialogElement;
      if (dismiss === 'cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      else escape(dialog);
      fireEvent.click(within(card('Noah')).getByRole('button', { name: 'Delete' }));
      expect(openDialog('Delete scenario Noah')).toBe(dialog);
      fireEvent(dialog, new Event('close'));
      expect(openTitle()).toBe('Delete scenario Noah');
      fireEvent.click(within(openDialog('Delete scenario Noah')).getByRole('button', { name: 'Cancel' }));
    }
    expect(api.deleteScenario).not.toHaveBeenCalled();
  });

  it('two refreshes resolving in reverse order: the deleted cards stay gone', async () => {
    await mount([mina, noah]);
    const first = startDelete('Mina');
    fireEvent.click(within(first.dialog).getByRole('button', { name: 'Cancel' }));
    const second = startDelete('Noah');
    let deliverFirst!: (list: object[]) => void;
    api.listScenarios.mockReturnValueOnce(new Promise(resolve => { deliverFirst = resolve; }));
    await act(async () => first.resolve());
    api.listScenarios.mockResolvedValueOnce([]);
    await act(async () => second.resolve());
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    await act(async () => deliverFirst([noah]));
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(api.listScenarios).toHaveBeenCalledTimes(3);
  });

  it('an older refresh that fails after a newer one succeeded shows no error', async () => {
    await mount([mina, noah]);
    const first = startDelete('Mina');
    fireEvent.click(within(first.dialog).getByRole('button', { name: 'Cancel' }));
    const second = startDelete('Noah');
    let failFirst!: (e: unknown) => void;
    api.listScenarios.mockReturnValueOnce(new Promise((_, no) => { failFirst = no; }));
    await act(async () => first.resolve());
    api.listScenarios.mockResolvedValueOnce([]);
    await act(async () => second.resolve());
    await act(async () => failFirst(new Error('network')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('No scenarios yet.')).toBeTruthy();
  });
});
