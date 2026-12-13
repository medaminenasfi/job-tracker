'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { Copy, Trash2 } from 'lucide-react';
import { apiJson } from '@/lib/api';
import type { CoverLetter } from '@/lib/types';

export default function CoverLettersPage() {
  const queryClient = useQueryClient();
  const lettersQuery = useQuery<CoverLetter[]>({
    queryKey: ['coverLetters'],
    queryFn: () => apiJson('/api/cover-letters'),
  });
  const letters = lettersQuery.data ?? [];

  const duplicateMutation = useMutation({
    mutationFn: (id: string) =>
      apiJson<CoverLetter>(`/api/cover-letters/${id}/duplicate`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coverLetters'] }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiJson(`/api/cover-letters/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coverLetters'] }),
  });

  return (
    <div className="min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
      <div className="flex items-center justify-between border-b border-border/80 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            Cover Letters
          </h1>
          <p className="text-muted-foreground text-xs sm:text-sm mt-1">
            Drafts filled manually or with AI — open one to edit, preview and export.
          </p>
        </div>
        <Link
          href="/cover-letters/new"
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:brightness-110"
        >
          New cover letter
        </Link>
      </div>

      {lettersQuery.isError && (
        <p className="rounded-lg border border-danger/25 bg-danger/5 p-3 text-sm text-danger">
          Failed to load cover letters.
        </p>
      )}
      {!lettersQuery.isLoading && letters.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          No cover letters yet — create your first one.
        </p>
      )}

      <ul className="space-y-2">
        {letters.map((l) => (
          <li
            key={l.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-4"
          >
            <div className="min-w-0">
              <p className="truncate font-medium text-foreground">{l.title ?? 'Untitled'}</p>
              <p className="text-xs text-muted-foreground">
                {l.template_id ? 'Template set' : 'No template'} · updated{' '}
                {new Date(l.updated_at ?? l.generated_at).toLocaleDateString()}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  l.source === 'ai'
                    ? 'bg-accent/10 text-accent'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {l.source === 'ai' ? 'AI' : 'Manual'}
              </span>
              {l.edited && (
                <span className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
                  Edited
                </span>
              )}
              <Link href={`/cover-letters/${l.id}`} className="text-sm text-accent underline">
                Open
              </Link>
              <button
                type="button"
                aria-label="Duplicate"
                onClick={() => duplicateMutation.mutate(l.id)}
                className="p-1.5 text-muted-foreground hover:text-foreground"
              >
                <Copy className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                aria-label="Delete"
                onClick={() => deleteMutation.mutate(l.id)}
                className="p-1.5 text-danger hover:opacity-80"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
