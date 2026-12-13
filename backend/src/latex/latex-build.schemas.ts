import { z } from 'zod';
import {
  COVER_LETTER_PLACEHOLDERS,
  CV_TEMPLATE_PLACEHOLDERS,
  type CoverLetterPlaceholder,
  type CvTemplatePlaceholder,
} from './latex-template';
import { CvStructuredData as CvStructuredDataType } from '../cvs/cv-schemas';

// Re-export types from latex-template for consumers
export {
  COVER_LETTER_PLACEHOLDERS,
  CV_TEMPLATE_PLACEHOLDERS,
  type CoverLetterPlaceholder,
  type CvTemplatePlaceholder,
  mergeTemplate,
} from './latex-template';

// Per-field caps keep one merged document well under any sane PDF size and stop a
// caller from pushing megabytes into the sandbox.
const FIELD_MAX_LENGTH: Record<CvTemplatePlaceholder, number> = {
  fullName: 200,
  headline: 200,
  profile: 5000,
  email: 300,
  phone: 50,
  links: 2000,
  experience: 20000,
  education: 20000,
  certificates: 5000,
  skills: 5000,
  date: 100,
  companyName: 300,
  bodyText: 20000,
};

// Derived from the single placeholder list so a new placeholder cannot be
// accepted here without also being documented in the templates catalogue.
export const buildCvFieldsSchema = z
  .object(
    Object.fromEntries(
      CV_TEMPLATE_PLACEHOLDERS.map((name) => [
        name,
        z
          .string()
          .trim()
          .max(FIELD_MAX_LENGTH[name], `${name} is too long`)
          .optional(),
      ]),
    ) as Record<CvTemplatePlaceholder, z.ZodOptional<z.ZodString>>,
  )
  .strict();

export const buildCvSchema = z.object({
  template_id: z.string().uuid('Invalid template id'),
  fields: buildCvFieldsSchema.default({}),
});

export type BuildCvInput = z.infer<typeof buildCvSchema>;

// Cover-letter placeholders: a smaller set than the CV's. The list itself lives
// in latex-template.ts (single source of truth for CV and cover-letter); it is
// re-exported from here so existing consumers keep working (AGENTS.md §4).
// bodyText carries the whole letter, so it gets the same generous cap as the CV
// prose fields; the rest are short single-line values.
const COVER_LETTER_FIELD_MAX_LENGTH: Record<CoverLetterPlaceholder, number> = {
  fullName: 200,
  headline: 200,
  email: 300,
  phone: 50,
  date: 100,
  companyName: 300,
  recipientName: 200,
  bodyText: 20000,
};

export const buildCoverLetterFieldsSchema = z
  .object(
    Object.fromEntries(
      COVER_LETTER_PLACEHOLDERS.map((name) => [
        name,
        z
          .string()
          .trim()
          .max(COVER_LETTER_FIELD_MAX_LENGTH[name], `${name} is too long`)
          .optional(),
      ]),
    ) as Record<CoverLetterPlaceholder, z.ZodOptional<z.ZodString>>,
  )
  .strict();

export const buildCoverLetterSchema = z.object({
  template_id: z.string().uuid('Invalid template id'),
  fields: buildCoverLetterFieldsSchema.default({}),
});

export type BuildCoverLetterInput = z.infer<typeof buildCoverLetterSchema>;

// Sample data for the admin preview of a cover-letter template. Values
// deliberately include LaTeX special characters so the preview also
// demonstrates escaping. Mirrors the CV sample data contract.
export const COVER_LETTER_TEMPLATE_SAMPLE_DATA: Record<
  CoverLetterPlaceholder,
  string
> = {
  fullName: 'Ada Lovelace',
  headline: 'Senior Full-Stack Engineer',
  email: 'ada.lovelace@example.com',
  phone: '+33 6 12 34 56 78',
  date: '7 October 2026',
  companyName: 'Analytical Engines Ltd',
  recipientName: 'Hiring Manager',
  bodyText:
    'Dear Hiring Manager,\n\nI am writing to express my interest in the Senior Engineer role at Analytical Engines Ltd. With 8 years of experience building dependable web platforms, I believe I would be a strong addition to your team.\n\nKind regards,\nAda Lovelace',
};

// Human documentation for each cover-letter placeholder, same contract as the
// CV field meta: label, hint, multiline (textarea + line-per-line PDF).
export const COVER_LETTER_FIELD_META: Record<
  CoverLetterPlaceholder,
  { label: string; hint: string; multiline: boolean }
> = {
  fullName: {
    label: 'Full name',
    hint: 'Your name at the top of the letter',
    multiline: false,
  },
  headline: {
    label: 'Headline',
    hint: 'One line under the name, e.g. Senior Full-Stack Engineer',
    multiline: false,
  },
  email: { label: 'Email', hint: 'Contact email address', multiline: false },
  phone: { label: 'Phone', hint: 'Contact phone number', multiline: false },
  date: {
    label: 'Date',
    hint: 'The date at the top of the letter, e.g. 7 October 2026',
    multiline: false,
  },
  companyName: {
    label: 'Company name',
    hint: 'The recipient company',
    multiline: false,
  },
  recipientName: {
    label: 'Recipient name',
    hint: 'The addressee, e.g. Hiring Manager',
    multiline: false,
  },
  bodyText: {
    label: 'Body text',
    hint: 'The main body of the letter; each newline becomes its own line in the PDF',
    multiline: true,
  },
};

// Generated row types
export type GeneratedCoverLetterRow = {
  id: string;
  user_id: string;
  template_id: string;
  field_values: Record<string, string>;
  pdf_url: string | null;
  status: 'queued' | 'compiling' | 'ready' | 'failed';
  error_message: string | null;
  created_at: string;
};

// Re-export commonly used types
export type BuildFieldValues = z.infer<typeof buildCvFieldsSchema>;
export type BuildTemplate = {
  id: string;
  name: string;
  latex_source: string;
};
export type CvTemplateSummary = {
  id: string;
  name: string;
  description: string | null;
  preview_image_url: string | null;
  language: string;
  latex_source: string;
};
export type CvStructuredData = CvStructuredDataType;
export const GENERIC_ERRORS: Record<string, string> = {
  timeout: 'Compilation timed out. Try again or simplify your template.',
  compile_failed: 'The template could not be compiled.',
  no_output: 'The compiler produced no output.',
  sandbox_unavailable: 'The LaTeX sandbox is unavailable. Try again later.',
};
