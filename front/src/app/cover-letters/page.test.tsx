import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CoverLettersPage from './page';

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiJson: apiJsonMock }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CoverLettersPage />
    </QueryClientProvider>,
  );
}

const base = {
  user_id: 'u1',
  job_id: null,
  source: 'manual' as const,
  generated_at: '2026-10-07T10:00:00Z',
  edited: false,
};

beforeEach(() => {
  apiJsonMock.mockReset();
});

describe('CoverLettersPage', () => {
  it('offers Start with AI / Start manually when empty', async () => {
    apiJsonMock.mockResolvedValue([]);
    renderPage();
    const ai = await screen.findByRole('link', { name: 'Start with AI' });
    expect(ai.getAttribute('href')).toBe('/cover-letters/new?mode=ai');
    expect(
      screen.getByRole('link', { name: 'Start manually' }).getAttribute('href'),
    ).toBe('/cover-letters/new?mode=manual');
  });

  it('shows the template name and a Download link for exportable letters', async () => {
    apiJsonMock.mockResolvedValue([
      { ...base, id: 'cl1', title: 'Acme', template_id: 't1', template_name: 'Classic Letter', body_text: 'Hi', content: 'Hi' },
    ]);
    renderPage();
    expect(await screen.findByText(/Classic Letter/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Download' }).getAttribute('href'),
    ).toBe('/cover-letters/cl1?export=1');
  });

  it('disables Download when the letter has no template', async () => {
    apiJsonMock.mockResolvedValue([
      { ...base, id: 'cl2', title: 'Draft', template_id: null, body_text: 'Hi', content: 'Hi' },
    ]);
    renderPage();
    expect(await screen.findByLabelText('Download unavailable')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Download' })).toBeNull();
  });

  it('shows an error state when loading fails', async () => {
    apiJsonMock.mockRejectedValue(new Error('network'));
    renderPage();
    expect(await screen.findByText('Failed to load cover letters.')).toBeTruthy();
  });
});
