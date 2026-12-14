import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CoverLetterBuilder } from './CoverLetterBuilder';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));

vi.mock('@/lib/api', () => ({
  apiJson: apiJsonMock,
}));

const letter = {
  id: 'cl1',
  user_id: 'u1',
  job_id: null,
  title: 'Acme application',
  source: 'manual',
  template_id: 't1',
  fields: { fullName: 'Ada Lovelace' },
  body_text: 'Dear Acme, I am excited to apply.',
  content: 'Dear Acme, I am excited to apply.',
  generated_at: '2026-10-07T10:00:00Z',
  edited: true,
};

function renderBuilder() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CoverLetterBuilder letterId="cl1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  apiJsonMock.mockReset();
  apiJsonMock.mockImplementation((path: string) => {
    if (path === '/api/jobs/cover-letters/cl1') return Promise.resolve(letter);
    if (path === '/api/cv-templates/cover-letters')
      return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
    if (path === '/api/jobs') return Promise.resolve([]);
    return Promise.resolve({});
  });
});

describe('CoverLetterBuilder', () => {
  it('hydrates the editor from the letter', async () => {
    renderBuilder();
    const title = await screen.findByLabelText('Title');
    expect((title as HTMLInputElement).value).toBe('Acme application');
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    const body = (await screen.findByLabelText('Body text')) as HTMLTextAreaElement;
    expect(body.value).toBe('Dear Acme, I am excited to apply.');
  });

  it('saves fields and body to the standalone fields endpoint', async () => {
    apiJsonMock.mockImplementation((path: string) => {
      if (path === '/api/jobs/cover-letters/cl1') return Promise.resolve(letter);
      if (path === '/api/cv-templates/cover-letters')
        return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
      if (path === '/api/jobs') return Promise.resolve([]);
      if (path === '/api/cover-letters/cl1/fields') return Promise.resolve(letter);
      return Promise.resolve({});
    });
    renderBuilder();
    fireEvent.click(await screen.findByRole('button', { name: /Next/ }));
    const body = await screen.findByLabelText('Body text');
    fireEvent.change(body, { target: { value: 'Updated body' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const call = apiJsonMock.mock.calls.find(
        (args: unknown[]) =>
          args[0] === '/api/cover-letters/cl1/fields' &&
          (args[1] as { method?: string })?.method === 'PATCH',
      );
      expect(call).toBeTruthy();
      const payload = JSON.parse((call![1] as { body: string }).body);
      expect(payload.body_text).toBe('Updated body');
      expect(payload.fields).toEqual({ fullName: 'Ada Lovelace' });
    });
  });

  it('exports the letter as PDF with the template and body', async () => {
    apiJsonMock.mockImplementation((path: string) => {
      if (path === '/api/jobs/cover-letters/cl1') return Promise.resolve(letter);
      if (path === '/api/cv-templates/cover-letters')
        return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
      if (path === '/api/jobs') return Promise.resolve([]);
      if (path === '/api/cvs/build/cover-letter')
        return Promise.resolve({ id: 'b1', status: 'queued' });
      if (path === '/api/cvs/build/cover-letter/b1')
        return Promise.resolve({ id: 'b1', status: 'ready', pdf_url: '/file' });
      return Promise.resolve({});
    });
    renderBuilder();
    // Step 1: pick the template, then walk to Preview & export.
    fireEvent.click(await screen.findByText('Classic Letter'));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Export PDF' }));
    await waitFor(() => {
      const call = apiJsonMock.mock.calls.find(
        (args: unknown[]) => args[0] === '/api/cvs/build/cover-letter',
      );
      expect(call).toBeTruthy();
      const payload = JSON.parse((call![1] as { body: string }).body);
      expect(payload.template_id).toBe('t1');
      expect(payload.fields.bodyText).toContain('Dear Acme');
    });
  });

  it('shows an error state when the letter fails to load', async () => {
    apiJsonMock.mockRejectedValue(new Error('network'));
    renderBuilder();
    expect(await screen.findByText(/Failed to load this cover letter/)).toBeTruthy();
  });
  it('auto-starts the PDF export when opened with ?export=1', async () => {
    window.history.pushState({}, '', '/cover-letters/cl1?export=1');
    renderBuilder();
    await waitFor(() =>
      expect(apiJsonMock).toHaveBeenCalledWith(
        '/api/cvs/build/cover-letter',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    window.history.pushState({}, '', '/');
  });

  it('does not auto-export without a template', async () => {
    window.history.pushState({}, '', '/cover-letters/cl1?export=1');
    apiJsonMock.mockImplementation((path: string) => {
      if (path === '/api/jobs/cover-letters/cl1')
        return Promise.resolve({ ...letter, template_id: null });
      if (path === '/api/cv-templates/cover-letters') return Promise.resolve([]);
      return Promise.resolve([]);
    });
    renderBuilder();
    await screen.findByLabelText('Title');
    expect(apiJsonMock).not.toHaveBeenCalledWith('/api/cvs/build/cover-letter', expect.anything());
    window.history.pushState({}, '', '/');
  });

  // Routes the standard reads plus any per-test overrides.
  function routeApi(
    extra: Record<string, unknown> = {},
    base: Record<string, unknown> = letter,
  ) {
    apiJsonMock.mockImplementation((path: string) => {
      if (path in extra) {
        const v = extra[path];
        return typeof v === 'function' ? (v as () => unknown)() : Promise.resolve(v);
      }
      if (path === '/api/jobs/cover-letters/cl1') return Promise.resolve(base);
      if (path === '/api/cv-templates/cover-letters')
        return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
      if (path === '/api/jobs')
        return Promise.resolve([{ id: 'j1', title: 'Engineer', company: 'Acme' }]);
      return Promise.resolve({});
    });
  }
  const callTo = (path: string) =>
    apiJsonMock.mock.calls.find((args: unknown[]) => args[0] === path);
  const bodyOf = (path: string) =>
    JSON.parse((callTo(path)![1] as { body: string }).body);

  async function openFillStep(mode: 'Manual' | 'AI' = 'AI') {
    fireEvent.click(await screen.findByRole('button', { name: /Next/ }));
    fireEvent.click(screen.getByRole('button', { name: mode }));
  }

  it('shows the AI result in the editor after a rewrite (regression)', async () => {
    routeApi({
      '/api/cover-letters/cl1/rewrite': { ...letter, body_text: 'Short version.', content: 'Short version.' },
    });
    renderBuilder();
    await openFillStep();
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }));
    await waitFor(() =>
      expect((screen.getByLabelText('Body text') as HTMLTextAreaElement).value).toBe(
        'Short version.',
      ),
    );
  });

  it('flushes unsaved edits before an AI rewrite so they are not lost', async () => {
    routeApi({ '/api/cover-letters/cl1/rewrite': letter });
    renderBuilder();
    await openFillStep();
    fireEvent.change(screen.getByLabelText('Body text'), { target: { value: 'My new text' } });
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }));
    await waitFor(() => expect(callTo('/api/cover-letters/cl1/rewrite')).toBeTruthy());
    expect(bodyOf('/api/cover-letters/cl1/fields').body_text).toBe('My new text');
    const order = apiJsonMock.mock.calls.map((c: unknown[]) => c[0]);
    expect(order.indexOf('/api/cover-letters/cl1/fields')).toBeLessThan(
      order.indexOf('/api/cover-letters/cl1/rewrite'),
    );
  });

  it('persists the chosen template with the letter', async () => {
    routeApi({ '/api/cover-letters/cl1/fields': letter }, { ...letter, template_id: null });
    renderBuilder();
    fireEvent.click(await screen.findByText('Classic Letter'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(callTo('/api/cover-letters/cl1/fields')).toBeTruthy());
    expect(bodyOf('/api/cover-letters/cl1/fields').template_id).toBe('t1');
  });

  it('generates a standalone letter from a pasted job description', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    routeApi(
      { '/api/jobs/cover-letters/cl1/regenerate': { ...letter, body_text: 'AI draft', source: 'ai' } },
      { ...letter, body_text: '', content: '', edited: false },
    );
    renderBuilder();
    await openFillStep();
    const generate = screen.getByRole('button', { name: 'Generate with AI' });
    expect((generate as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Job description'), {
      target: { value: 'We need a Go engineer' },
    });
    fireEvent.click(generate);
    await waitFor(() =>
      expect((screen.getByLabelText('Body text') as HTMLTextAreaElement).value).toBe('AI draft'),
    );
    expect(bodyOf('/api/jobs/cover-letters/cl1/regenerate').description).toBe(
      'We need a Go engineer',
    );
    // Nothing edited to lose, so no confirmation was needed.
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('confirms before replacing edited text, and aborts on cancel', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    routeApi({}, { ...letter, job_id: 'j1' });
    renderBuilder();
    await openFillStep();
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate with AI' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(callTo('/api/jobs/cover-letters/cl1/regenerate')).toBeUndefined();
    confirmSpy.mockRestore();
  });

  it('shows the attached job and can detach it', async () => {
    routeApi(
      { '/api/cover-letters/cl1/attach': { ...letter, job_id: null } },
      { ...letter, job_id: 'j1' },
    );
    renderBuilder();
    await openFillStep('Manual');
    const select = (await screen.findByLabelText('Attach to job:')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('j1'));
    fireEvent.change(select, { target: { value: '' } });
    await waitFor(() => expect(callTo('/api/cover-letters/cl1/attach')).toBeTruthy());
    expect(bodyOf('/api/cover-letters/cl1/attach')).toEqual({ job_id: null });
  });

  it('explains why export is disabled when the body is empty', async () => {
    routeApi({}, { ...letter, body_text: '', content: '' });
    renderBuilder();
    fireEvent.click(await screen.findByRole('button', { name: /Next/ }));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    const exportBtn = (await screen.findByRole('button', { name: 'Export PDF' })) as HTMLButtonElement;
    expect(exportBtn.disabled).toBe(true);
    expect(screen.getByText(/Write or generate the body text first/)).toBeTruthy();
  });
});
