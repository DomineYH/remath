// @vitest-environment jsdom
// #118: the full-transcript modal (history, admin session detail) shows the drawing stored on a student row.
import { cleanup, render, screen } from '@testing-library/react';
import { SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LangProvider } from '../i18n/index.tsx';
import { TranscriptModal } from './TranscriptModal.tsx';

const AT = '2026-11-01T00:00:00.000Z', TITLE = 'Haneul · 가브리엘';
const row = (seq: number, speaker: 'teacher' | 'student', text: string, drawing: typeof SEED_DRAWINGS.hajun | null = null) =>
  ({ seq, speaker, text, leverage: null, object: null, trigger: null, drawing, created_at: AT });

// jsdom has no showModal/close on <dialog>: open and close by the attribute.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(cleanup);

describe('TranscriptModal drawings (#118)', () => {
  it('draws the spec under the student line that showed it, and nothing for the other lines', () => {
    render(<LangProvider><TranscriptModal open title={TITLE} turns={[row(1, 'student', 'hi'), row(2, 'teacher', 'show me'), row(3, 'student', 'look', SEED_DRAWINGS.hajun)]} onClose={() => {}} /></LangProvider>);
    const imgs = screen.getAllByRole('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0].closest('.ln')!.textContent).toContain('look');
    expect(imgs[0].querySelectorAll(':scope > *')).toHaveLength(SEED_DRAWINGS.hajun.shapes.length);
  });
  it('no drawings, no images', () => {
    render(<LangProvider><TranscriptModal open title={TITLE} turns={[row(1, 'student', 'hi'), row(2, 'teacher', 'q')]} onClose={() => {}} /></LangProvider>);
    expect(screen.queryAllByRole('img')).toEqual([]);
  });
});
