'use client';

// CV Templates admin page. The editor is shared with the Cover Letter Templates
// page (see components/AdminTemplateManager); this page just fixes the type to
// 'cv', so it lists, creates and edits CV templates only.
import { AdminTemplateManager } from '@/components/AdminTemplateManager';

export default function AdminCvTemplatesPage() {
  return <AdminTemplateManager templateType="cv" />;
}
