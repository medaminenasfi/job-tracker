'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { apiJson } from '@/lib/api';
import type { CoverLetter, Job } from '@/lib/types';
import { DashboardGuard } from '@/components/DashboardGuard';
import { PageHeader } from '@/components/ui/PageHeader';
import { ButtonLoader } from '@/components/ui/Loading';

function NewCoverLetterView() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const jobsQuery = useQuery<Job[]>({
    queryKey: ['jobs'],
    queryFn: () => apiJson('/api/jobs'),
  });
  const [jobId, setJobId] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('job') ?? '';
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const created = await apiJson<CoverLetter>('/api/cover-letters', {
        method: 'POST',
        body: JSON.stringify({ title: title || undefined }),
      });
      if (jobId) {
        await apiJson(`/api/cover-letters/${created.id}/attach`, {
          method: 'POST',
          body: JSON.stringify({ job_id: jobId }),
        });
      }
      return created;
    },
    onSuccess: (created) => {
      const mode =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('mode')
          : null;
      router.replace(`/cover-letters/${created.id}${mode === 'ai' ? '?mode=ai' : ''}`);
    },
  });

  return (
    <div className="min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
      <PageHeader title="New cover letter" subtitle="Name it, optionally attach it to a job, then fill it in." />
      <div className="max-w-xl space-y-4 rounded-xl border border-border bg-card p-5">
        <label className="block text-xs font-medium text-muted-foreground">
          Title
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Senior Engineer — Acme"
            className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-foreground"
          />
        </label>
        <label className="block text-xs font-medium text-muted-foreground" htmlFor="new-job">
          Attach to job (optional)
          <select
            id="new-job"
            value={jobId}
            onChange={(e) => setJobId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-foreground"
          >
            <option value="">Standalone (no job)</option>
            {(jobsQuery.data ?? []).map((j) => (
              <option key={j.id} value={j.id}>
                {j.title} — {j.company}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => createMutation.mutate()}
          disabled={createMutation.isPending}
          className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-50"
        >
          {createMutation.isPending ? <ButtonLoader label="Creating..." /> : 'Create and open builder'}
        </button>
        {createMutation.isError && (
          <p className="text-sm text-danger">{(createMutation.error as Error).message}</p>
        )}
      </div>
    </div>
  );
}

export default function NewCoverLetterPage() {
  return (
    <DashboardGuard>
      <NewCoverLetterView />
    </DashboardGuard>
  );
}
