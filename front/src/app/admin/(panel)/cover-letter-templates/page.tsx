'use client';

// Cover Letter Templates admin page — the mirror of CV Templates, scoped to
// cover-letter templates only. Same shared editor (components/AdminTemplateManager),
// fixed to type 'cover_letter': it lists, creates and edits cover-letter
// templates, documents the 8 cover-letter placeholders, seeds new templates from
// the cover-letter example, and previews against cover-letter sample data.
import { AdminTemplateManager } from '@/components/AdminTemplateManager';

export default function AdminCoverLetterTemplatesPage() {
  return <AdminTemplateManager templateType="cover_letter" />;
}
