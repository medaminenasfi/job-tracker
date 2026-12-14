'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '@/lib/api';
import type {
  CoverLetter,
  CoverLetterField,
  CvTemplate,
  GeneratedCoverLetter,
  Job,
} from '@/lib/types';
import { ButtonLoader } from '@/components/ui/Loading';
import { SplitPreviewPane } from '@/components/SplitPreviewPane';

const FIELD_LABELS: { name: CoverLetterField; label: string }[] = [
  { name: 'fullName', label: 'Full name' },
  { name: 'headline', label: 'Headline' },
  { name: 'email', label: 'Email' },
  { name: 'phone', label: 'Phone' },
  { name: 'date', label: 'Date' },
  { name: 'companyName', label: 'Company name' },
  { name: 'recipientName', label: 'Recipient name' },
];

const STEPS = ['Template', 'Fill', 'Preview & export'] as const;

export function CoverLetterBuilder({ letterId }: { letterId: string }) {
  const queryClient = useQueryClient();
  const letterQuery = useQuery<CoverLetter>({
    queryKey: ['coverLetter', letterId],
    queryFn: () => apiJson(`/api/jobs/cover-letters/${letterId}`),
  });
  const letter = letterQuery.data;

  const templatesQuery = useQuery<CvTemplate[]>({
    queryKey: ['coverLetterTemplates'],
    queryFn: () => apiJson('/api/cv-templates/cover-letters'),
  });
  const templates = templatesQuery.data ?? [];

  const jobsQuery = useQuery<Job[]>({
    queryKey: ['jobs'],
    queryFn: () => apiJson('/api/jobs'),
  });
  const jobs = jobsQuery.data ?? [];

  const [step, setStep] = useState(0);
  const [fields, setFields] = useState<Partial<Record<CoverLetterField, string>>>({});
  const [body, setBody] = useState('');
  const [title, setTitle] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [fillMode, setFillMode] = useState<'manual' | 'ai'>(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('mode') === 'ai'
      ? 'ai'
      : 'manual',
  );
  const autoExported = useRef(false);
  const [tone, setTone] = useState('Professional');
  const [language, setLanguage] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [dirty, setDirty] = useState(false);
  const [build, setBuild] = useState<GeneratedCoverLetter | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load a letter into the editor. Runs on first load AND after every
  // server-side change (AI fill, rewrite, restore) — otherwise the editor keeps
  // showing, previewing, exporting and autosaving the stale text.
  const hydrate = (next: CoverLetter) => {
    setFields(next.fields ?? {});
    setBody(next.body_text || next.content || '');
    setTitle(next.title ?? '');
    setTemplateId(next.template_id ?? '');
    setDirty(false);
  };

  useEffect(() => {
    if (letter) hydrate(letter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letter?.id]);

  // Unsaved-changes guard: tab close/reload, and in-app link navigation
  // (Next.js client routing never fires beforeunload).
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    const onLinkClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href]');
      if (!link || link.getAttribute('target') === '_blank') return;
      if (!confirm('You have unsaved changes. Leave this page anyway?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', handler);
    document.addEventListener('click', onLinkClick, true);
    return () => {
      window.removeEventListener('beforeunload', handler);
      document.removeEventListener('click', onLinkClick, true);
    };
  }, [dirty]);

  const markDirty = () => setDirty(true);

  const persist = () =>
    apiJson<CoverLetter>(`/api/cover-letters/${letterId}/fields`, {
      method: 'PATCH',
      body: JSON.stringify({
        title,
        fields,
        body_text: body,
        template_id: templateId || null,
      }),
    });

  const saveMutation = useMutation({
    mutationFn: persist,
    onSuccess: (saved) => {
      setDirty(false);
      if (saved?.id) queryClient.setQueryData(['coverLetter', letterId], saved);
      queryClient.invalidateQueries({ queryKey: ['coverLetters'] });
    },
  });

  // AI actions run on the server copy, so unsaved edits are flushed first and
  // the returned letter is loaded back into the editor.
  const runServerAction = async (action: () => Promise<CoverLetter>) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (dirty) await persist();
    return action();
  };
  const onServerResult = (next: CoverLetter) => {
    queryClient.setQueryData(['coverLetter', letterId], next);
    hydrate(next);
    queryClient.invalidateQueries({ queryKey: ['coverLetters'] });
  };

  // Autosave (debounced) whenever fields/body change after hydration.
  useEffect(() => {
    if (!letter || !dirty) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveMutation.mutate(), 800);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, body, title, templateId, dirty]);

  const regenerateMutation = useMutation({
    mutationFn: () =>
      runServerAction(() =>
        apiJson<CoverLetter>(`/api/jobs/cover-letters/${letterId}/regenerate`, {
          method: 'POST',
          body: JSON.stringify({
            tone,
            language: language || undefined,
            description: jobDescription.trim() || undefined,
          }),
        }),
      ),
    onSuccess: onServerResult,
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      apiJson<CoverLetter>(`/api/jobs/cover-letters/${letterId}/restore-previous`, {
        method: 'POST',
      }),
    onSuccess: onServerResult,
  });

  const rewriteMutation = useMutation({
    mutationFn: (action: 'shorter' | 'more_formal' | 'translate') =>
      runServerAction(() =>
        apiJson<CoverLetter>(`/api/cover-letters/${letterId}/rewrite`, {
          method: 'POST',
          body: JSON.stringify({ action, target_language: language || undefined }),
        }),
      ),
    onSuccess: onServerResult,
  });

  const exportMutation = useMutation({
    mutationFn: () =>
      apiJson<GeneratedCoverLetter>('/api/cvs/build/cover-letter', {
        method: 'POST',
        body: JSON.stringify({
          template_id: templateId,
          fields: { ...fields, bodyText: body },
        }),
      }),
    onSuccess: (created) => setBuild(created),
  });

  // "Download" from the list opens the builder with ?export=1: jump to the
  // preview step and start the export once the letter is hydrated.
  useEffect(() => {
    if (autoExported.current || !letter || !templateId || !body.trim()) return;
    if (new URLSearchParams(window.location.search).get('export') !== '1') return;
    autoExported.current = true;
    setStep(2);
    exportMutation.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letter?.id, templateId, body]);

  // Poll export status.
  useEffect(() => {
    if (!build || build.status === 'ready' || build.status === 'failed') return;
    const id = build.id;
    const timer = setTimeout(async () => {
      try {
        setBuild(await apiJson(`/api/cvs/build/cover-letter/${id}`));
      } catch {
        setBuild(null);
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, [build]);

  const attachMutation = useMutation({
    mutationFn: (jobId: string | null) =>
      apiJson<CoverLetter>(`/api/cover-letters/${letterId}/attach`, {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId }),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(['coverLetter', letterId], next);
      // Job Details shows the attached letter (jobs.cover_letter_id).
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      queryClient.invalidateQueries({ queryKey: ['coverLetters'] });
    },
  });

  const signature = useMemo(
    () => JSON.stringify({ templateId, fields, body }),
    [templateId, fields, body],
  );

  const aiBusy = regenerateMutation.isPending || rewriteMutation.isPending;
  const buildInFlight =
    exportMutation.isPending ||
    build?.status === 'queued' ||
    build?.status === 'compiling';
  // Why the export button is disabled, or null when it is usable.
  const exportBlocker = !templateId
    ? 'Pick a template first (step 1).'
    : !body.trim()
      ? 'Write or generate the body text first (step 2).'
      : buildInFlight
        ? 'An export is already in progress.'
        : null;
  const aiError =
    (regenerateMutation.error ?? rewriteMutation.error ?? restoreMutation.error) as
      | Error
      | null;

  const generateWithAi = () => {
    if (!letter?.job_id && !jobDescription.trim()) return;
    // Only confirm when there is edited text to lose; it stays restorable.
    const hasEdits = body.trim() && (dirty || letter?.edited);
    if (
      hasEdits &&
      !confirm(
        'Replace the current text with a new AI draft? Your version is kept as "previous version" so you can restore it.',
      )
    ) {
      return;
    }
    regenerateMutation.mutate();
  };

  if (letterQuery.isError) {
    return <p className="text-sm text-danger">Failed to load this cover letter.</p>;
  }
  if (!letter) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="space-y-4">
      <ol className="flex gap-2 text-xs font-semibold text-muted-foreground">
        {STEPS.map((label, i) => (
          <li
            key={label}
            className={`rounded-full px-3 py-1 ${
              i === step ? 'bg-accent text-white' : 'bg-muted'
            }`}
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      <input
        value={title}
        onChange={(e) => { setTitle(e.target.value); markDirty(); }}
        placeholder="Cover letter title"
        aria-label="Title"
        className="w-full rounded-lg border border-input px-3 py-2 text-lg font-bold text-foreground focus:outline-none focus:border-ring"
      />

      {step === 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Pick a template</h3>
          {templates.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No active cover-letter templates — ask an admin to add one.
            </p>
          )}
          <ul className="grid gap-2 sm:grid-cols-2">
            {templates.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => { setTemplateId(t.id); markDirty(); }}
                  className={`w-full rounded-lg border p-3 text-left text-sm ${
                    templateId === t.id ? 'border-accent bg-accent/5' : 'border-border bg-card'
                  }`}
                >
                  {t.name}
                  {t.description ? (
                    <span className="block text-xs text-muted-foreground">{t.description}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-3">
          <div className="flex gap-2 text-sm">
            <button
              type="button"
              onClick={() => setFillMode('manual')}
              className={`rounded-lg px-3 py-1.5 ${fillMode === 'manual' ? 'bg-accent text-white' : 'bg-muted'}`}
            >
              Manual
            </button>
            <button
              type="button"
              onClick={() => setFillMode('ai')}
              className={`rounded-lg px-3 py-1.5 ${fillMode === 'ai' ? 'bg-accent text-white' : 'bg-muted'}`}
            >
              AI
            </button>
          </div>

          {fillMode === 'manual' ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {FIELD_LABELS.map(({ name, label }) => (
                <label key={name} className="text-xs font-medium text-muted-foreground">
                  {label}
                  <input
                    value={fields[name] ?? ''}
                    onChange={(e) => {
                      setFields((f) => ({ ...f, [name]: e.target.value }));
                      markDirty();
                    }}
                    className="mt-1 w-full rounded-lg border border-input px-2 py-1 text-sm text-foreground focus:outline-none focus:border-ring"
                  />
                </label>
              ))}
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-border bg-card p-3">
              <label className="block text-xs font-medium text-muted-foreground">
                {letter.job_id
                  ? 'Job description (optional — overrides the saved job’s description)'
                  : 'Paste the job description'}
                <textarea
                  value={jobDescription}
                  onChange={(e) => setJobDescription(e.target.value)}
                  rows={4}
                  aria-label="Job description"
                  className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm text-foreground focus:outline-none focus:border-ring"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={generateWithAi}
                  disabled={aiBusy || (!letter.job_id && !jobDescription.trim())}
                  className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-50"
                >
                  {regenerateMutation.isPending ? (
                    <ButtonLoader label="Generating..." />
                  ) : body.trim() ? (
                    'Regenerate with AI'
                  ) : (
                    'Generate with AI'
                  )}
                </button>
                {letter.previous_content && (
                  <button
                    type="button"
                    onClick={() => restoreMutation.mutate()}
                    disabled={aiBusy || restoreMutation.isPending}
                    className="rounded-lg border border-border px-3 py-1.5 text-sm"
                  >
                    Restore previous version
                  </button>
                )}
              </div>
              {!letter.job_id && !jobDescription.trim() && (
                <p className="text-xs text-muted-foreground">
                  Paste a job description (or attach the letter to a job below) to generate with AI.
                </p>
              )}
              {aiError && (
                <p role="alert" className="text-xs text-danger">
                  {aiError.message || 'The AI request failed.'}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  aria-label="Tone"
                  className="rounded-lg border border-input px-2 py-1 text-sm"
                >
                  <option>Professional</option>
                  <option>Friendly</option>
                  <option>Concise</option>
                  <option>Formal</option>
                </select>
                <input
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  placeholder="Language (optional)"
                  aria-label="Language"
                  className="rounded-lg border border-input px-2 py-1 text-sm"
                />
                {(
                  [
                    ['shorter', 'Shorter'],
                    ['more_formal', 'More formal'],
                    ['translate', 'Translate'],
                  ] as const
                ).map(([action, label]) => (
                  <button
                    key={action}
                    type="button"
                    onClick={() => rewriteMutation.mutate(action)}
                    disabled={aiBusy || !body.trim()}
                    className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <label className="block text-xs font-medium text-muted-foreground">
            Body text
            <textarea
              value={body}
              onChange={(e) => { setBody(e.target.value); markDirty(); }}
              rows={12}
              aria-label="Body text"
              className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm text-foreground focus:outline-none focus:border-ring"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="attach-job">
              Attach to job:
            </label>
            <select
              id="attach-job"
              value={letter.job_id ?? ''}
              disabled={attachMutation.isPending}
              onChange={(e) => attachMutation.mutate(e.target.value || null)}
              className="rounded-lg border border-input px-2 py-1 text-sm"
            >
              <option value="">None</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title} — {j.company}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <SplitPreviewPane
            signature={signature}
            enabled={Boolean(templateId)}
            fetchPreview={(signal) =>
              apiJson<{ image: string | null }>('/api/cvs/build/cover-letter/preview', {
                method: 'POST',
                body: JSON.stringify({ template_id: templateId, fields: { ...fields, bodyText: body } }),
                signal,
              })
            }
            title="Live preview"
            subtitle={templates.find((t) => t.id === templateId)?.name}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportMutation.mutate()}
              disabled={exportBlocker !== null}
              title={exportBlocker ?? undefined}
              aria-describedby={exportBlocker ? 'export-blocker' : undefined}
              className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              {exportMutation.isPending ? <ButtonLoader label="Starting..." /> : 'Export PDF'}
            </button>
            {exportBlocker && (
              <span id="export-blocker" className="text-xs text-muted-foreground">
                {exportBlocker}
              </span>
            )}
            {exportMutation.error && (
              <span role="alert" className="text-xs text-danger">
                {(exportMutation.error as Error).message || 'Export failed'}
              </span>
            )}
            {build && (
              <span className="text-sm">
                {build.status === 'ready' ? (
                  <a
                    href={build.pdf_url ?? `/api/cvs/build/cover-letter/${build.id}/file`}
                    className="text-accent underline"
                  >
                    Download PDF
                  </a>
                ) : build.status === 'failed' ? (
                  <span className="text-danger">{build.error_message || 'Export failed'}</span>
                ) : (
                  <span className="text-muted-foreground">Status: {build.status}…</span>
                )}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border pt-4">
        <button type="button" disabled={step === 0} onClick={() => setStep((s) => s - 1)} className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50">
          Back
        </button>
        <button type="button" disabled={step === STEPS.length - 1} onClick={() => setStep((s) => s + 1)} className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50">
          Next
        </button>
        <button type="button" onClick={() => saveMutation.mutate()} className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white">
          {saveMutation.isPending ? <ButtonLoader label="Saving..." /> : 'Save'}
        </button>
        {dirty && <span className="text-xs text-warning">Unsaved changes</span>}
      </div>
    </div>
  );
}
