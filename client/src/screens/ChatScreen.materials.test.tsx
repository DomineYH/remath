// @vitest-environment jsdom
// #213 (box 2): the chat hands the scenario's brief materials to the panel: the teacher's chat from the practice list, the admin test chat from
// the edition the session runs in.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatScreen } from './ChatScreen.tsx';

const api = vi.hoisted(() => ({ getSession: vi.fn(), getPractice: vi.fn(), getScenario: vi.fn(), getAdminSession: vi.fn(), getAiSettings: vi.fn() }));
const files = vi.hoisted(() => ({ teacher: vi.fn(), admin: vi.fn() }));
vi.mock('../apis.ts', () => ({ teacherApi: { ...api, getAttachment: files.teacher }, adminApi: { ...api, getAttachment: files.admin } }));
vi.mock('../session.tsx', () => ({ useMe: () => ({ nickname: 'tester' }), useHomePath: () => '/practice' }));

const AT = '2026-12-13T00:00:00.000Z';
const picture = (name: string) => [{ kind: 'image', section: 'problem', url: `https://pictures.example/${name}.png`, text: `Picture ${name}` }];
const text = { name: 'Mina', description: 'd', problem: 'p', chars: '', greet: '', elicit: [], situation: '', student_solution: '', problem_drawing: null, solution_drawing: null };
const scenario = { id: 'sc1', slug: 's', status: 'published', lang: 'ko', student_prefix: '🙂', mentor_prefix: '', grade: '3', classification: { leverage: [], object: [] }, created_at: AT, updated_at: AT };
const detail = { session: { id: 's1', scenario_id: 'sc1', scenario_name: 'Mina', lang: 'en', user_id: 'u1', nickname: 'tester', started_at: AT, ended_at: null, goal_reached: false, turn_count: 0 }, turns: [], report: null, turn_limit: 10 };
const mount = (path: string, isAdminTest: boolean) => render(
  <MemoryRouter initialEntries={[`${path}?session=s1`]}><Routes><Route path="/practice/:id" element={<ChatScreen isAdminTest={isAdminTest} />} /><Route path="/admin/scenarios/:id/test" element={<ChatScreen isAdminTest={isAdminTest} />} /></Routes></MemoryRouter>);

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  api.getSession.mockResolvedValue(detail);
  api.getAiSettings.mockReturnValue(new Promise(() => {}));   // the admin panel's model list is not under test
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('the teacher chat shows the materials of the practice list', async () => {
  api.getPractice.mockResolvedValue({ groups: [], scenarios: [{ ...scenario, ...text, lang: 'en', brief_materials: picture('teacher') }] });
  mount('/practice/sc1', false);
  expect((await screen.findByRole('img', { name: 'Picture teacher' })).getAttribute('src')).toBe('https://pictures.example/teacher.png');
});

it('the admin test chat shows the materials of the session’s language edition', async () => {
  const edition = (name: string) => ({ ...text, aha: '', t1: '', t2: '', t3: '', confused: [], misconceptions: [], brief_materials: picture(name) });
  api.getScenario.mockResolvedValue({ ...scenario, internal: { goal: '', baseline: '', drawing: '', misconceptions: [] }, translations: { ko: edition('ko'), en: edition('en') } });
  api.getAdminSession.mockResolvedValue({ ...detail, state: { mis: [], counts: {}, goal_reached: false, last_trigger: null } });
  mount('/admin/scenarios/sc1/test', true);
  expect(await screen.findByRole('img', { name: 'Picture en' })).toBeTruthy();
  expect(screen.queryByRole('img', { name: 'Picture ko' })).toBeNull();
});

it.each([['teacher', '/practice/sc1'], ['admin', '/admin/scenarios/sc1/test']] as const)('#215: the %s chat loads an uploaded picture through its own login, once', async (realm, path) => {
  const FILE = '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.png', brief_materials = [{ kind: 'image_file', section: 'problem', file: FILE, text: 'Two bars' }];
  URL.createObjectURL = vi.fn(() => 'blob:test/1'); URL.revokeObjectURL = vi.fn();
  files[realm].mockResolvedValue(new Blob(['x']));
  const edition = { ...text, aha: '', t1: '', t2: '', t3: '', confused: [], misconceptions: [], brief_materials };
  api.getPractice.mockResolvedValue({ groups: [], scenarios: [{ ...scenario, ...edition, lang: 'en' }] });
  api.getScenario.mockResolvedValue({ ...scenario, internal: { goal: '', baseline: '', drawing: '', misconceptions: [] }, translations: { ko: edition, en: edition } });
  api.getAdminSession.mockResolvedValue({ ...detail, state: { mis: [], counts: {}, goal_reached: false, last_trigger: null } });
  mount(path, realm === 'admin');
  expect((await screen.findByRole('img', { name: 'Two bars' })).getAttribute('src')).toBe('blob:test/1');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hello' } });   // the screen draws again
  expect([files.teacher.mock.calls, files.admin.mock.calls]).toEqual(realm === 'teacher' ? [[[FILE]], []] : [[], [[FILE]]]);
});
