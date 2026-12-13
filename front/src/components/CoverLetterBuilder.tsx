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
  const [dirty, setDirty] = useState(false);
  const [build, setBuild] = useState<GeneratedCoverLetter | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hydrate the editor from the loaded letter (once per letter).
  useEffect(() => {
    if (!letter) return;
    setFields(letter.fields ?? {});
    setBody(letter.body_text || letter.content || '');
    setTitle(letter.title ?? '');
    setTemplateId(letter.template_id ?? '');
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letter?.id]);

  // Unsaved-changes guard.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const markDirty = () => setDirty(true);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiJson<CoverLetter>(`/api/cover-letters/${letterId}/fields`, {
        method: 'PATCH',
        body: JSON.stringify({ title, fields, body_text: body }),
      }),
    onSuccess: () => {
      setDirty(false);
      queryClient.invalidateQueries({ queryKey: ['coverLetters'] });
    },
  });

  // Autosave (debounced) whenever fields/body change after hydration.
  useEffect(() => {
    if (!letter || !dirty) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveMutation.mutate(), 800);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, body, title, dirty]);

  const regenerateMutation = useMutation({
    mutationFn: () =>
      apiJson<CoverLetter>(`/api/jobs/cover-letters/${letterId}/regenerate`, {
        method: 'POST',
        body: JSON.stringify({ tone, language: language || undefined }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['coverLetter', letterId] });
      queryClient.invalidateQueries({ queryKey: ['coverLetters'] });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      apiJson<CoverLetter>(`/api/jobs/cover-letters/${letterId}/restore-previous`, {
        method: 'POST',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coverLetter', letterId] }),
  });

  const rewriteMutation = useMutation({
    mutationFn: (action: 'shorter' | 'more_formal' | 'translate') =>
      apiJson<CoverLetter>(`/api/cover-letters/${letterId}/rewrite`, {
        method: 'POST',
        body: JSON.stringify({ action, target_language: language || undefined }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coverLetter', letterId] }),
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
    mutationFn: (jobId: string) =>
      apiJson(`/api/cover-letters/${letterId}/attach`, {
        method: 'POST',
        body: JSON.stringify({ job_id: jobId }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coverLetter', letterId] }),
  });

  const signature = useMemo(
    () => JSON.stringify({ templateId, fields, body }),
    [templateId, fields, body],
  );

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
              {letter.job_id ? (
                <button
                  type="button"
                  onClick={() => {
                    if (confirm('Regenerate from the job? The current version is kept as "previous version" so you can restore it.')) {
                      regenerateMutation.mutate();
                    }
                  }}
                  disabled={regenerateMutation.isPending}
                  className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white"
                >
                  {regenerateMutation.isPending ? <ButtonLoader label="Regenerating..." /> : 'Regenerate from job'}
                </button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  This letter is standalone — attach it to a job below to enable AI regeneration.
                </p>
              )}
              {letter.previous_content && (
                <button
                  type="button"
                  onClick={() => restoreMutation.mutate()}
                  className="ml-2 rounded-lg border border-border px-3 py-1.5 text-sm"
                >
                  Restore previous version
                </button>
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
                <button
                  type="button"
                  onClick={() => rewriteMutation.mutate('shorter')}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm"
                >
                  Shorter
                </button>
                <button
                  type="button"
                  onClick={() => rewriteMutation.mutate('more_formal')}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm"
                >
                  More formal
                </button>
                <button
                  type="button"
                  onClick={() => rewriteMutation.mutate('translate')}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm"
                >
                  Translate
                </button>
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
              defaultValue=""
              onChange={(e) => e.target.value && attachMutation.mutate(e.target.value)}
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
              disabled={!templateId || exportMutation.isPending}
              className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              {exportMutation.isPending ? <ButtonLoader label="Starting..." /> : 'Export PDF'}
            </button>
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
