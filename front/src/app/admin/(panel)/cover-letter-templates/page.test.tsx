import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminCoverLetterTemplatesPage from './page';
import { EXAMPLE_COVER_LETTER_TEMPLATE } from '@/lib/coverLetterTemplateExample';

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));

vi.mock('@/lib/api', () => ({
  apiJson: (...args: unknown[]) => apiJsonMock(...args),
}));

const CL_TEMPLATE = {
  id: 'cl1',
  name: 'Starter Cover Letter',
  description: 'Single column letter',
  language: 'en',
  is_active: true,
  template_type: 'cover_letter' as const,
  created_at: '2026-10-01T00:00:00Z',
  latex_length: 180,
};

const CV_TEMPLATE = {
  id: 'cv1',
  name: 'Classic CV',
  language: 'en',
  is_active: true,
  template_type: 'cv' as const,
  created_at: '2026-10-01T00:00:00Z',
  latex_length: 240,
};

// The 8 cover-letter placeholders the API documents for type=cover_letter.
const PLACEHOLDERS = {
  placeholders: [
    {
      name: 'bodyText',
      token: '{{bodyText}}',
      label: 'Body text',
      hint: 'The main body of the letter',
      multiline: true,
    },
    {
      name: 'recipientName',
      token: '{{recipientName}}',
      label: 'Recipient name',
      hint: 'The addressee',
      multiline: false,
    },
  ],
};

const PREVIEW = {
  placeholders: ['bodyText'],
  latex: 'Ada Lovelace',
  image: 'data:image/png;base64,CLPREVIEW',
  error: null as string | null,
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdminCoverLetterTemplatesPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  apiJsonMock.mockReset();
  apiJsonMock.mockImplementation((path: string) => {
    if (path.startsWith('/api/admin/cv-templates/placeholders')) return Promise.resolve(PLACEHOLDERS);
    // The general list endpoint returns every type; the page filters to its own.
    if (path.startsWith('/api/admin/cv-templates?')) return Promise.resolve([CL_TEMPLATE, CV_TEMPLATE]);
    if (path === '/api/admin/cv-templates/preview') return Promise.resolve(PREVIEW);
    return Promise.resolve(CL_TEMPLATE);
  });
});

describe('AdminCoverLetterTemplatesPage', () => {
  it('is headed for cover letters and lists only cover-letter templates', async () => {
    renderPage();

    expect(await screen.findByText('Cover Letter Templates')).toBeTruthy();
    expect(await screen.findByText('Starter Cover Letter')).toBeTruthy();
    // The CV row from the same endpoint is filtered out.
    expect(screen.queryByText('Classic CV')).toBeNull();
  });

  it('documents the cover-letter placeholders, not the CV ones', async () => {
    renderPage();
    await screen.findByText('Starter Cover Letter');
    fireEvent.click(screen.getByRole('button', { name: 'New template' }));

    expect(apiJsonMock).toHaveBeenCalledWith(
      '/api/admin/cv-templates/placeholders?type=cover_letter',
    );
    expect(await screen.findByText('Body text')).toBeTruthy();
    expect(screen.getByText('Recipient name')).toBeTruthy();
  });

  it('seeds a new template from the cover-letter example and has no type selector', async () => {
    renderPage();
    await screen.findByText('Starter Cover Letter');
    fireEvent.click(screen.getByRole('button', { name: 'New template' }));

    expect(
      ((await screen.findByLabelText('LaTeX source')) as HTMLTextAreaElement).value,
    ).toBe(EXAMPLE_COVER_LETTER_TEMPLATE);
    // The type is fixed by the page, so there is nothing to switch.
    expect(screen.queryByLabelText('Template type')).toBeNull();
  });

  it('re-inserts the cover-letter example', async () => {
    renderPage();
    await screen.findByText('Starter Cover Letter');
    fireEvent.click(screen.getByRole('button', { name: 'New template' }));

    const editor = (await screen.findByLabelText('LaTeX source')) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: '\\documentclass{article}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert example' }));
    expect(
      (screen.getByLabelText('LaTeX source') as HTMLTextAreaElement).value,
    ).toBe(EXAMPLE_COVER_LETTER_TEMPLATE);
  });

  it('compiles the live preview against cover-letter sample data', async () => {
    renderPage();
    await screen.findByText('Starter Cover Letter');
    fireEvent.click(screen.getByRole('button', { name: 'New template' }));

    await waitFor(
      () =>
        expect(apiJsonMock).toHaveBeenCalledWith(
          '/api/admin/cv-templates/preview',
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"template_type":"cover_letter"'),
          }),
        ),
      { timeout: 2000 },
    );
  });

  it('creates a cover-letter template stamped with template_type cover_letter', async () => {
    renderPage();
    await screen.findByText('Starter Cover Letter');

    fireEvent.click(screen.getByRole('button', { name: 'New template' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Modern Letter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create template' }));

    await waitFor(() =>
      expect(apiJsonMock).toHaveBeenCalledWith('/api/admin/cv-templates', {
        method: 'POST',
        body: expect.stringContaining('"template_type":"cover_letter"'),
      }),
    );
    // And the name rode along in the same body.
    expect(apiJsonMock).toHaveBeenCalledWith(
      '/api/admin/cv-templates',
      expect.objectContaining({
        body: expect.stringContaining('"name":"Modern Letter"'),
      }),
    );
  });
});
