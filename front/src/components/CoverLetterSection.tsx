'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { apiJson } from '@/lib/api';
import type {
  CoverLetter,
  CvTemplate,
  GeneratedCoverLetter,
} from '@/lib/types';
import { ButtonLoader } from '@/components/ui/Loading';

const POLL_MS = 2000;
const MAX_POLLS = 60;

interface CoverLetterSectionProps {
  jobId: string;
}

// MVP4 cover letters for a job: generate/edit/delete drafts (Phase 1) and
// export one as a PDF through the same sandbox pipeline as CV builds (Phase 2).
export function CoverLetterSection({ jobId }: CoverLetterSectionProps) {
  const queryClient = useQueryClient();
  const lettersQuery = useQuery({
    queryKey: ['coverLetters', jobId],
    queryFn: () => apiJson<CoverLetter[]>(`/api/jobs/${jobId}/cover-letters`),
  });
  const templatesQuery = useQuery({
    queryKey: ['coverLetterTemplates'],
    queryFn: () => apiJson<CvTemplate[]>('/api/cv-templates/cover-letters'),
  });

  const letters = lettersQuery.data ?? [];
  const templates = templatesQuery.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = letters.find((l) => l.id === selectedId) ?? letters[0] ?? null;
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [build, setBuild] = useState<GeneratedCoverLetter | null>(null);
  const [polls, setPolls] = useState(0);

  useEffect(() => {
    setDraft(selected?.content ?? '');
  }, [selected?.id, selected?.content]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ['coverLetters', jobId] });

  const generateMutation = useMutation({
    mutationFn: () =>
      apiJson<CoverLetter>(`/api/jobs/${jobId}/cover-letter`, { method: 'POST' }),
    onSuccess: (created) => {
      setSelectedId(created.id);
      setMessage({ type: 'success', text: 'Draft generated — review and personalize it.' });
      invalidate();
    },
    onError: (e: Error) => setMessage({ type: 'error', text: e.message }),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiJson<CoverLetter>(`/api/jobs/cover-letters/${selected!.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: draft }),
      }),
    onSuccess: () => {
      setMessage({ type: 'success', text: 'Saved' });
      invalidate();
    },
    onError: (e: Error) => setMessage({ type: 'error', text: e.message }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiJson(`/api/jobs/cover-letters/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setSelectedId(null);
      setMessage({ type: 'success', text: 'Deleted' });
      invalidate();
    },
    onError: (e: Error) => setMessage({ type: 'error', text: e.message }),
  });

  const regenerateMutation = useMutation({
    mutationFn: (id: string) =>
      apiJson<CoverLetter>(`/api/jobs/cover-letters/${id}/regenerate`, { method: 'POST' }),
    onSuccess: () => {
      setMessage({ type: 'success', text: 'New draft generated' });
      invalidate();
    },
    onError: (e: Error) => setMessage({ type: 'error', text: e.message }),
  });

  // Poll the export build until ready/failed (server compiles in background).
  useEffect(() => {
    if (!build || build.status === 'ready' || build.status === 'failed') return;
    const id = build.id;
    const timer = setTimeout(async () => {
      setPolls((p) => p + 1);
      try {
        setBuild(await apiJson<GeneratedCoverLetter>(`/api/cvs/build/cover-letter/${id}`));
      } catch (error) {
        setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Status check failed' });
        setBuild(null);
      }
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [build]);

  useEffect(() => {
    if (build && build.status !== 'ready' && build.status !== 'failed' && polls >= MAX_POLLS) {
      setMessage({ type: 'error', text: 'This is taking too long — try again.' });
      setBuild(null);
    }
  }, [build, polls]);

  const exportMutation = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error('Pick a cover letter first');
      if (!templateId) throw new Error('Pick a template first');
      return apiJson<GeneratedCoverLetter>('/api/cvs/build/cover-letter', {
        method: 'POST',
        body: JSON.stringify({
          template_id: templateId,
          fields: {
            fullName: selected.fields?.fullName ?? '',
            date:
              selected.fields?.date ??
              new Date().toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              }),
            companyName: selected.fields?.companyName ?? '',
            bodyText: draft.trim(),
          },
        }),
      });
    },
    onSuccess: (created) => {
      setPolls(0);
      setBuild(created);
      setMessage(null);
    },
    onError: (e: Error) => setMessage({ type: 'error', text: e.message }),
  });

  const pending = build?.status === 'queued' || build?.status === 'compiling';

  return (
    <section className="mb-6 rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-5">
        <h3 className="text-base font-semibold text-foreground">Cover letters</h3>
        <button
          type="button"
          onClick={() => generateMutation.mutate()}
          disabled={generateMutation.isPending}
          className="px-3 py-1.5 bg-accent text-white rounded-lg hover:brightness-110 disabled:opacity-50 transition-colors text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {generateMutation.isPending ? <ButtonLoader label="Generating..." /> : 'Generate draft'}
        </button>
      </div>
      <div className="px-4 py-4 sm:px-5">
        {lettersQuery.isError && (
          <p className="rounded-lg border border-danger/25 bg-danger/5 p-3 text-sm text-danger">
            Failed to load cover letters.
          </p>
        )}
        {!lettersQuery.isLoading && letters.length === 0 && (
          <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
            No cover letters yet — generate a draft to get started.
          </p>
        )}
        {letters.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select
                aria-label="Cover letter"
                value={selected?.id ?? ''}
                onChange={(e) => setSelectedId(e.target.value)}
                className="rounded-lg border border-input px-2 py-1 text-sm text-foreground focus:outline-none focus:border-ring"
              >
                {letters.map((l) => (
                  <option key={l.id} value={l.id}>
                    {new Date(l.generated_at).toLocaleString()}
                    {l.edited ? ' (edited)' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => selected && regenerateMutation.mutate(selected.id)}
                disabled={regenerateMutation.isPending || !selected}
                className="px-3 py-1 border border-border rounded-lg text-sm text-foreground hover:bg-muted disabled:opacity-50"
              >
                {regenerateMutation.isPending ? <ButtonLoader label="Regenerating..." /> : 'Regenerate'}
              </button>
              <button
                type="button"
                onClick={() => selected && deleteMutation.mutate(selected.id)}
                disabled={deleteMutation.isPending || !selected}
                className="px-3 py-1 text-sm text-danger hover:underline disabled:opacity-50"
              >
                Delete
              </button>
            </div>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={8}
              aria-label="Cover letter content"
              className="w-full border border-input rounded-lg px-4 py-2 text-foreground text-sm focus:outline-none focus:border-ring"
            />
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || !selected || draft.trim() === ''}
                className="px-4 py-2 bg-accent text-white rounded-lg hover:brightness-110 disabled:opacity-50 transition-colors text-sm"
              >
                {saveMutation.isPending ? <ButtonLoader label="Saving..." /> : 'Save'}
              </button>
              <span className="text-xs text-muted-foreground">
                AI draft — review and personalize before using it.
              </span>
            </div>

            <div className="mt-4 border-t border-border pt-4">
              <h4 className="mb-2 text-sm font-semibold text-foreground">Export as PDF</h4>
              {templates.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No active cover-letter templates — an admin can add one under CV Templates → Type: cover letter.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Template"
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                    className="rounded-lg border border-input px-2 py-1 text-sm text-foreground focus:outline-none focus:border-ring"
                  >
                    <option value="">Pick a template…</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => exportMutation.mutate()}
                    disabled={exportMutation.isPending || pending || !templateId || draft.trim() === ''}
                    className="px-4 py-2 bg-accent text-white rounded-lg hover:brightness-110 disabled:opacity-50 transition-colors text-sm"
                  >
                    {exportMutation.isPending ? <ButtonLoader label="Starting..." /> : 'Export PDF'}
                  </button>
                </div>
              )}
              {build && (
                <p className="mt-2 text-sm" role="status">
                  {build.status === 'ready' ? (
                    <a
                      href={build.pdf_url ?? `/api/cvs/build/cover-letter/${build.id}/file`}
                      className="inline-flex items-center gap-1 text-accent underline"
                    >
                      <Download className="h-4 w-4" aria-hidden /> Download PDF
                    </a>
                  ) : build.status === 'failed' ? (
                    <span className="text-danger">{build.error_message || 'Export failed'}</span>
                  ) : (
                    <span className="text-muted-foreground">Status: {build.status}…</span>
                  )}
                </p>
              )}
            </div>
          </>
        )}
        {message && (
          <p role="status" className={`mt-2 text-sm ${message.type === 'success' ? 'text-success' : 'text-danger'}`}>
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}
