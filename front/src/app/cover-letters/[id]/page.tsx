'use client';

import { useParams } from 'next/navigation';
import { DashboardGuard } from '@/components/DashboardGuard';
import { PageHeader } from '@/components/ui/PageHeader';
import { CoverLetterBuilder } from '@/components/CoverLetterBuilder';

function CoverLetterEditorView() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? '';
  return (
    <div className="min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
      <PageHeader
        title="Cover letter builder"
        subtitle="Pick a template, fill it in, then preview and export."
      />
      {id && <CoverLetterBuilder letterId={id} />}
    </div>
  );
}

export default function CoverLetterEditorPage() {
  return (
    <DashboardGuard>
      <CoverLetterEditorView />
    </DashboardGuard>
  );
}
