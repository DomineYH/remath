// @vitest-environment jsdom
// #117 W1–W6: the wizard's "Preview drawing" sends the description to the admin preview route and draws the answer; nothing is saved.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DRAWING_DESCRIPTION_MAX } from '@remath/shared';
import { SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/index.ts';
import { LangProvider } from '../i18n/index.tsx';
import { DrawingPreview } from './DrawingPreview.tsx';

const api = vi.hoisted(() => ({ previewDrawing: vi.fn() }));
vi.mock('../apis.ts', () => ({ adminApi: api, teacherApi: api }));

const DESC = 'Two circles, the first cut into 4 with one piece shaded.';
const button = () => screen.getByRole('button', { name: /Preview drawing|Making the drawing|그림 미리보기|그림을 만드는 중/ }) as HTMLButtonElement;
/** A previewDrawing call that resolves only when the test says so. */
function deferred() {
  let resolve!: (v: unknown) => void, reject!: (e: unknown) => void;
  api.previewDrawing.mockReturnValueOnce(new Promise((ok, ko) => { resolve = ok; reject = ko; }));
  return { resolve: (v: unknown) => act(async () => resolve(v)), reject: (e: unknown) => act(async () => reject(e)) };
}

beforeEach(() => { api.previewDrawing.mockReset(); localStorage.clear(); });
afterEach(cleanup);

describe('DrawingPreview (#117)', () => {
  it('W1 the button is disabled while the description is blank', () => {
    render(<DrawingPreview description="  " lang="ko" />);
    expect(button().disabled).toBe(true);
    fireEvent.click(button());
    expect(api.previewDrawing).not.toHaveBeenCalled();
  });
  it('W2 a click shows the busy label, sends description, lang and slug, then draws the answer', async () => {
    const d = deferred();
    render(<DrawingPreview description={DESC} lang="en" slug="hajun" />);
    fireEvent.click(button());
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('Making the drawing…');
    expect(api.previewDrawing).toHaveBeenCalledWith({ description: DESC, lang: 'en', slug: 'hajun' });
    await d.resolve({ drawing: SEED_DRAWINGS.hajun });
    expect(screen.getByRole('img', { name: 'Preview of the student’s drawing' }).querySelectorAll(':scope > *')).toHaveLength(SEED_DRAWINGS.hajun.shapes.length);
    expect(button().textContent).toBe('Preview drawing');
    expect(button().disabled).toBe(false);
  });
  it('W3 { drawing: null } → "그림을 만들지 못했습니다."', async () => {
    localStorage.setItem('remath.ui.lang', 'ko');
    const d = deferred();
    render(<LangProvider><DrawingPreview description={DESC} lang="ko" /></LangProvider>);
    fireEvent.click(button());
    await d.resolve({ drawing: null });
    expect(screen.getByText('그림을 만들지 못했습니다.')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('W4 a rejected call → the error line for its code', async () => {
    const d = deferred();
    render(<DrawingPreview description={DESC} lang="en" />);
    fireEvent.click(button());
    await d.reject(new ApiError(401, { error: { code: 'unauthorized', message: 'login required' } }));
    expect(screen.getByRole('alert').textContent).not.toBe('');
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('W5 editing the description clears the picture, and an answer for the old description is not shown', async () => {
    const first = deferred();
    const { rerender } = render(<DrawingPreview description={DESC} lang="en" />);
    fireEvent.click(button());
    await first.resolve({ drawing: SEED_DRAWINGS.hajun });
    expect(screen.getByRole('img')).toBeTruthy();
    rerender(<DrawingPreview description={DESC + ' Edited.'} lang="en" />);
    expect(screen.queryByRole('img')).toBeNull();
    const second = deferred();
    fireEvent.click(button());
    rerender(<DrawingPreview description={DESC} lang="ko" />);
    await second.resolve({ drawing: SEED_DRAWINGS.noah });
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('W6 a trimmed description over the preview cap disables the button and shows the cap instead of sending', () => {
    const over = 'x'.repeat(DRAWING_DESCRIPTION_MAX + 1), atCap = `  ${'x'.repeat(DRAWING_DESCRIPTION_MAX)}  `;
    const { rerender } = render(<DrawingPreview description={atCap} lang="en" />);
    expect(button().disabled).toBe(false);
    expect(screen.queryByText('Preview works up to 2000 characters.')).toBeNull();
    rerender(<DrawingPreview description={over} lang="en" />);
    expect(button().disabled).toBe(true);
    expect(screen.getByText('Preview works up to 2000 characters.')).toBeTruthy();
    fireEvent.click(button());
    expect(api.previewDrawing).not.toHaveBeenCalled();
    cleanup();
    localStorage.setItem('remath.ui.lang', 'ko');
    render(<LangProvider><DrawingPreview description={over} lang="en" /></LangProvider>);
    expect(button().disabled).toBe(true);
    expect(screen.getByText('미리보기는 2000자까지 됩니다.')).toBeTruthy();
  });
});
