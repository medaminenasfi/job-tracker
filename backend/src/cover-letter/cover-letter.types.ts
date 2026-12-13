import type { CoverLetterPlaceholder } from '../latex/latex-build.schemas';

// How a letter's content was produced. Manual letters never call the AI (and are
// never gated); AI letters go through the shared monthly cap.
export type CoverLetterSource = 'ai' | 'manual';

// The 8 template field values a letter carries. Derived from the same
// COVER_LETTER_PLACEHOLDERS list that drives the LaTeX build schema, so the two
// can never drift apart.
export type CoverLetterFields = Partial<Record<CoverLetterPlaceholder, string>>;

export interface CoverLetter {
  id: string;
  // Owner. Nullable in the type only because pre-existing rows are backfilled
  // lazily; every letter created from now on sets it.
  user_id: string | null;
  // Nullable: a cover letter can exist standalone, not attached to any job.
  job_id: string | null;
  title: string | null;
  source: CoverLetterSource;
  template_id: string | null;
  fields: CoverLetterFields;
  body_text: string;
  // Latest AI draft prose (kept for AI letters); may be '' for manual letters.
  content: string;
  // Prior version, stashed before a regenerate so the UI can offer a restore.
  previous_content: string | null;
  generated_at: string;
  edited: boolean;
  updated_at: string;
}
