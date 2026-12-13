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
});
