import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CoverLetterSection } from './CoverLetterSection';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));

vi.mock('@/lib/api', () => ({
  apiJson: apiJsonMock,
}));

const letter = {
  id: 'cl1',
  job_id: 'j1',
  content: 'Dear Acme, I am excited to apply.',
  generated_at: '2026-10-07T10:00:00Z',
  edited: false,
};

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CoverLetterSection jobId="j1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  apiJsonMock.mockReset();
  apiJsonMock.mockImplementation((path: string) => {
    if (path === '/api/jobs/j1/cover-letters') return Promise.resolve([letter]);
    if (path === '/api/cv-templates/cover-letters')
      return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
    return Promise.resolve({});
  });
});

describe('CoverLetterSection', () => {
  it('generates a draft for the job', async () => {
    apiJsonMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path === '/api/jobs/j1/cover-letters') return Promise.resolve([letter]);
      if (path === '/api/cv-templates/cover-letters')
        return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
      if (path === '/api/jobs/j1/cover-letter' && options?.method === 'POST')
        return Promise.resolve(letter);
      return Promise.resolve({});
    });
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Generate draft' }));
    await waitFor(() =>
      expect(apiJsonMock).toHaveBeenCalledWith('/api/jobs/j1/cover-letter', { method: 'POST' }),
    );
  });

  it('exports the draft as PDF through the cover-letter build endpoint', async () => {
    apiJsonMock.mockImplementation((path: string) => {
      if (path === '/api/jobs/j1/cover-letters') return Promise.resolve([letter]);
      if (path === '/api/cv-templates/cover-letters')
        return Promise.resolve([{ id: 't1', name: 'Classic Letter' }]);
      if (path === '/api/cvs/build/cover-letter')
        return Promise.resolve({ id: 'b1', status: 'queued', field_values: {} });
      if (path === '/api/cvs/build/cover-letter/b1')
        return Promise.resolve({
          id: 'b1',
          status: 'ready',
          pdf_url: '/api/cvs/build/cover-letter/b1/file',
          field_values: {},
        });
      return Promise.resolve({});
    });
    renderSection();
    fireEvent.change(await screen.findByLabelText('Template'), { target: { value: 't1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    await waitFor(() => {
      const call = apiJsonMock.mock.calls.find((args: unknown[]) => args[0] === '/api/cvs/build/cover-letter');
      expect(call).toBeTruthy();
      const payload = JSON.parse((call![1] as { body: string }).body);
      expect(payload.template_id).toBe('t1');
      expect(payload.fields.bodyText).toContain('Dear Acme');
    });
  });

  it('shows an empty state when there are no cover letters', async () => {
    apiJsonMock.mockImplementation((path: string) => {
      if (path === '/api/jobs/j1/cover-letters') return Promise.resolve([]);
      if (path === '/api/cv-templates/cover-letters') return Promise.resolve([]);
      return Promise.resolve({});
    });
    renderSection();
    expect(await screen.findByText(/No cover letters yet/)).toBeTruthy();
  });
});
