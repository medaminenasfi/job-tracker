import { z } from 'zod';

export const generateCoverLetterSchema = z.object({
  job_id: z.string().uuid('Invalid job id'),
});

export const generateOptionsSchema = z.object({
  tone: z.string().trim().max(100).optional(),
  language: z.string().trim().max(60).optional(),
  description: z.string().trim().max(20000).optional(),
});

export const createCoverLetterSchema = z.object({
  title: z.string().trim().max(200).optional(),
  template_id: z.string().uuid().optional(),
  fields: z.record(z.string(), z.string().max(20000)).optional(),
  body_text: z.string().max(50000).optional(),
});

export const updateFieldsSchema = z.object({
  title: z.string().trim().max(200).optional(),
  fields: z.record(z.string(), z.string().max(20000)).optional(),
  body_text: z.string().max(50000).optional(),
  // The chosen cover-letter template; null clears it.
  template_id: z.string().uuid('Invalid template id').nullable().optional(),
});

// job_id null detaches the letter from its job.
export const attachSchema = z.object({
  job_id: z.string().uuid('Invalid job id').nullable(),
});

export const rewriteSchema = z.object({
  action: z.enum(['shorter', 'more_formal', 'translate']),
  target_language: z.string().trim().max(60).optional(),
});

export const updateCoverLetterSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Content is required')
    .max(50000, 'Content too long'),
});

export type GenerateCoverLetterInput = z.infer<
  typeof generateCoverLetterSchema
>;
export type UpdateCoverLetterInput = z.infer<typeof updateCoverLetterSchema>;
