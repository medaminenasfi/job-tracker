// Cover letter generation service (MVP4 Phase 1).
// Generates an editable, job-specific draft using job data + user profile + optional CV.

import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { AiService } from '../ai/ai.service';
import { DbService } from '../db/db.service';
import type { CvStructuredData } from '../cvs/cv-schemas';
import {
  CoverLetter,
  CoverLetterFields,
  CoverLetterSource,
} from './cover-letter.types';

export interface GenerateOptions {
  tone?: string;
  language?: string;
  description?: string;
}

interface ProfileContext {
  name: string | null;
  email: string | null;
  headline: string | null;
  bio: string | null;
  skills: string[] | null;
}

interface JobContext {
  title: string;
  company: string;
  description: string | null;
}

/**
 * AI fill writes the non-body template fields too (MVP4 Phase 5), but only the
 * EMPTY ones — a value the user typed is never overwritten. Pure so it can be
 * tested without the database.
 */
export function mergeAutoFields(
  existing: CoverLetterFields | null | undefined,
  ctx: {
    profile: ProfileContext;
    cv: Partial<CvStructuredData> | null;
    company: string | null;
    today?: Date;
  },
): CoverLetterFields {
  const suggested: CoverLetterFields = {
    fullName: ctx.cv?.fullName || ctx.profile.name || undefined,
    headline: ctx.profile.headline || undefined,
    email: ctx.cv?.email || ctx.profile.email || undefined,
    phone: ctx.cv?.phone || undefined,
    date: (ctx.today ?? new Date()).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    companyName: ctx.company || undefined,
  };
  const merged: CoverLetterFields = { ...(existing ?? {}) };
  for (const [key, value] of Object.entries(suggested) as [
    keyof CoverLetterFields,
    string | undefined,
  ][]) {
    if (value && !merged[key]?.trim()) merged[key] = value;
  }
  return merged;
}

// Single column list so every SELECT / RETURNING stays in sync with the
// CoverLetter type (AGENTS.md §4 — no duplicated column lists).
const COVER_LETTER_COLUMNS =
  'id, user_id, job_id, title, source, template_id, fields, body_text, content, previous_content, generated_at, edited, updated_at';

@Injectable()
export class CoverLetterService {
  constructor(
    private readonly ai: AiService,
    private readonly db: DbService,
  ) {}

  // Generate a cover letter draft for a job.
  async generate(
    jobId: string,
    userId: string,
    options: GenerateOptions = {},
  ): Promise<CoverLetter> {
    // Verify job ownership
    const job = await this.getJobOrThrow(jobId, userId);

    // Get user profile
    const profile = await this.getProfile(userId);

    // The job's CV, or the user's default CV when none is linked
    const cv = await this.getCv(jobId, userId);

    // Build prompt (pasted description overrides the saved job description)
    const prompt = this.buildPrompt(
      { ...job, description: options.description ?? job.description },
      cv.text,
      profile,
      options,
    );

    // Call AI (shared monthly cap + metering, same as every other AI action)
    await this.ai.enforceMonthlyCap(userId);
    const content = await this.ai.completeText(prompt);
    await this.ai.recordCall(userId);

    const fields = mergeAutoFields(
      {},
      { profile, cv: cv.structured, company: job.company },
    );
    return this.store(userId, jobId, content, this.deriveTitle(job), fields);
  }

  // List all cover letters for a job
  async listByJob(jobId: string, userId: string): Promise<CoverLetter[]> {
    await this.assertJobOwnership(jobId, userId);
    const result = await this.db.query(
      `SELECT ${COVER_LETTER_COLUMNS}
       FROM cover_letters WHERE job_id = $1 ORDER BY generated_at DESC`,
      [jobId],
    );
    return result.rows as CoverLetter[];
  }

  // Get a single cover letter
  async getById(id: string, userId: string): Promise<CoverLetter | null> {
    const result = await this.db.query(
      `SELECT ${COVER_LETTER_COLUMNS}
       FROM cover_letters WHERE id = $1`,
      [id],
    );
    const row = result.rows[0] as CoverLetter | undefined;
    if (!row) return null;
    await this.assertOwnership(row, userId);
    return row;
  }

  // Update (edit) a cover letter
  async update(
    id: string,
    userId: string,
    content: string,
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');

    const result = await this.db.query(
      `UPDATE cover_letters
       SET content = $1, body_text = $1, edited = true, updated_at = now()
       WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [content, id],
    );
    if (!result.rows[0]) throw new NotFoundException('Cover letter not found');
    return result.rows[0] as CoverLetter;
  }

  // AI fill for an existing letter: from its job, or — for a standalone
  // letter — from a pasted job description (MVP4 Phase 3). The current body is
  // stashed in previous_content so the UI can restore it.
  async regenerate(
    id: string,
    userId: string,
    options: GenerateOptions = {},
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');

    let job: JobContext;
    if (existing.job_id) {
      const saved = await this.getJobOrThrow(existing.job_id, userId);
      job = { ...saved, description: options.description ?? saved.description };
    } else {
      if (!options.description) {
        throw new BadRequestException(
          'Paste a job description (or attach the letter to a job) to generate with AI',
        );
      }
      const title = existing.title?.trim();
      job = {
        title:
          title && !/^untitled/i.test(title) ? title : 'the advertised role',
        company: existing.fields?.companyName?.trim() || 'the company',
        description: options.description,
      };
    }

    const profile = await this.getProfile(userId);
    const cv = await this.getCv(existing.job_id, userId);

    const prompt = this.buildPrompt(job, cv.text, profile, options);
    await this.ai.enforceMonthlyCap(userId);
    const content = await this.ai.completeText(prompt);
    await this.ai.recordCall(userId);

    const fields = mergeAutoFields(existing.fields, {
      profile,
      cv: cv.structured,
      company: existing.job_id ? job.company : null,
    });
    const previous = existing.body_text || existing.content || null;

    const result = await this.db.query(
      `UPDATE cover_letters
        SET content = $1, body_text = $1, edited = false, source = 'ai',
            fields = $4, generated_at = now(), updated_at = now(),
            previous_content = $3
        WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [content, id, previous, JSON.stringify(fields)],
    );
    if (!result.rows[0]) throw new NotFoundException('Cover letter not found');
    return result.rows[0] as CoverLetter;
  }

  // Restore the version stashed before the last regenerate.
  async restorePrevious(id: string, userId: string): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    if (!existing.previous_content) {
      throw new BadRequestException('No previous version to restore');
    }
    const result = await this.db.query(
      `UPDATE cover_letters
        SET content = $1, body_text = $1, previous_content = NULL, edited = true, updated_at = now()
        WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [existing.previous_content, id],
    );
    if (!result.rows[0]) throw new NotFoundException('Cover letter not found');
    return result.rows[0] as CoverLetter;
  }

  // List every cover letter the user owns (standalone + job-attached).
  async list(userId: string): Promise<CoverLetter[]> {
    const result = await this.db.query(
      `SELECT ${COVER_LETTER_COLUMNS},
              (SELECT t.name FROM cv_templates t WHERE t.id = cover_letters.template_id) AS template_name
       FROM cover_letters WHERE user_id = $1 ORDER BY updated_at DESC`,
      [userId],
    );
    return result.rows as CoverLetter[];
  }

  // Create a standalone cover letter (no job, source = manual). The fields/prose
  // come straight from the client — zero AI calls.
  async create(
    userId: string,
    data: {
      title?: string;
      template_id?: string;
      fields?: Record<string, string>;
      body_text?: string;
    },
  ): Promise<CoverLetter> {
    if (data.template_id)
      await this.assertCoverLetterTemplate(data.template_id);
    const result = await this.db.query(
      `INSERT INTO cover_letters (user_id, title, source, template_id, fields, body_text, content, edited)
       VALUES ($1, $2, 'manual', $3, $4, $5, $5, true)
       RETURNING ${COVER_LETTER_COLUMNS}`,
      [
        userId,
        data.title ?? 'Untitled cover letter',
        data.template_id ?? null,
        JSON.stringify(data.fields ?? {}),
        data.body_text ?? '',
      ],
    );
    return result.rows[0] as CoverLetter;
  }

  // Duplicate an owned letter (new row, same content, new title with "(copy)").
  async duplicate(id: string, userId: string): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    const result = await this.db.query(
      `INSERT INTO cover_letters (user_id, job_id, title, source, template_id, fields, body_text, content, edited)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING ${COVER_LETTER_COLUMNS}`,
      [
        userId,
        existing.job_id,
        `${existing.title ?? 'Untitled'} (copy)`.slice(0, 200),
        existing.source,
        existing.template_id,
        JSON.stringify(existing.fields ?? {}),
        existing.body_text,
        existing.content,
        existing.edited,
      ],
    );
    return result.rows[0] as CoverLetter;
  }

  // Attach a letter to a job, or detach it (jobId = null). Must own both. One
  // statement keeps both sides of the link in step atomically: the letter's
  // job_id AND jobs.cover_letter_id ("the letter used" shown on Job Details),
  // unlinking whichever other job of this user pointed at the letter before.
  async attachToJob(
    id: string,
    userId: string,
    jobId: string | null,
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    if (jobId) await this.assertJobOwnership(jobId, userId);
    const result = await this.db.query(
      `WITH unlinked AS (
         UPDATE jobs SET cover_letter_id = NULL
          WHERE cover_letter_id = $2 AND user_id = $3
            AND id IS DISTINCT FROM $1::uuid
       ), linked AS (
         UPDATE jobs SET cover_letter_id = $2
          WHERE id = $1::uuid AND user_id = $3
       )
       UPDATE cover_letters SET job_id = $1::uuid, updated_at = now()
        WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [jobId, id, userId],
    );
    return result.rows[0] as CoverLetter;
  }

  // Rewrite the body via AI (shorter / more formal / translate). Stashes the
  // prior version in previous_content; shared AI cap + metering apply.
  async rewriteBody(
    id: string,
    userId: string,
    action: 'shorter' | 'more_formal' | 'translate',
    targetLanguage?: string,
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    if (!existing.body_text?.trim()) {
      throw new BadRequestException(
        'This cover letter has no body text to rewrite',
      );
    }
    const instruction =
      action === 'shorter'
        ? 'Make this cover letter shorter (about half the length), keeping the same structure and key points.'
        : action === 'more_formal'
          ? 'Rewrite this cover letter in a more formal tone, keeping the same structure and key points.'
          : `Translate this cover letter to ${targetLanguage || 'English'}, keeping the same structure and key points.`;
    const prompt = `${instruction}\n\nCover letter:\n${existing.body_text}\n\nOutput the rewritten letter only, plain text, no markdown.`;
    await this.ai.enforceMonthlyCap(userId);
    const content = await this.ai.completeText(prompt);
    await this.ai.recordCall(userId);
    const result = await this.db.query(
      `UPDATE cover_letters
        SET content = $1, body_text = $1, previous_content = $3, edited = true, updated_at = now()
        WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [content, id, existing.body_text],
    );
    return result.rows[0] as CoverLetter;
  }

  // Update template fields + body without any AI call (the manual fill path).
  async updateFields(
    id: string,
    userId: string,
    data: {
      fields?: Record<string, string>;
      body_text?: string;
      title?: string;
      template_id?: string | null;
    },
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    if (data.template_id)
      await this.assertCoverLetterTemplate(data.template_id);
    const sets: string[] = ['updated_at = now()'];
    const values: unknown[] = [];
    let idx = 1;
    if (data.fields !== undefined) {
      sets.push(`fields = $${idx++}`);
      values.push(JSON.stringify(data.fields));
    }
    if (data.body_text !== undefined) {
      sets.push(`body_text = $${idx}`);
      sets.push(`content = $${idx}`);
      idx++;
      values.push(data.body_text);
    }
    if (data.title !== undefined) {
      sets.push(`title = $${idx++}`);
      values.push(data.title);
    }
    if (data.template_id !== undefined) {
      sets.push(`template_id = $${idx++}`);
      values.push(data.template_id);
    }
    sets.push('edited = true');
    values.push(id);
    const result = await this.db.query(
      `UPDATE cover_letters SET ${sets.join(', ')} WHERE id = $${idx} RETURNING ${COVER_LETTER_COLUMNS}`,
      values,
    );
    return result.rows[0] as CoverLetter;
  }

  async delete(id: string, userId: string): Promise<void> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    await this.db.query('DELETE FROM cover_letters WHERE id = $1', [id]);
  }

  // --- Private helpers ---

  private async getJobOrThrow(
    jobId: string,
    userId: string,
  ): Promise<JobContext & { id: string }> {
    const result = await this.db.query(
      `SELECT id, title, company, description FROM jobs WHERE id = $1 AND user_id = $2`,
      [jobId, userId],
    );
    const job = result.rows[0] as (JobContext & { id: string }) | undefined;
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  public async assertJobOwnership(jobId: string, userId: string) {
    const result = await this.db.query(
      'SELECT 1 FROM jobs WHERE id = $1 AND user_id = $2',
      [jobId, userId],
    );
    if (!result.rows[0]) throw new NotFoundException('Job not found');
  }

  // Ownership for a resolved letter. New letters carry user_id directly;
  // legacy rows (created before user_id existed and not backfilled because their
  // job is gone) fall back to verifying through the job. A letter that belongs
  // to someone else is a 404, never a leak.
  private async assertOwnership(
    letter: { user_id?: string | null; job_id?: string | null },
    userId: string,
  ): Promise<void> {
    if (letter.user_id) {
      if (letter.user_id !== userId)
        throw new NotFoundException('Cover letter not found');
      return;
    }
    if (!letter.job_id) throw new NotFoundException('Cover letter not found');
    await this.assertJobOwnership(letter.job_id, userId);
  }

  private async assertCoverLetterTemplate(templateId: string): Promise<void> {
    const t = await this.db.query(
      `SELECT 1 FROM cv_templates WHERE id = $1 AND template_type = 'cover_letter'`,
      [templateId],
    );
    if (!t.rows[0])
      throw new BadRequestException('Unknown cover-letter template');
  }

  private deriveTitle(job: { title: string; company?: string | null }): string {
    return job.company ? `${job.title} — ${job.company}` : job.title;
  }

  // Account contact details + profile in one query; the profile row may not
  // exist yet (LEFT JOIN).
  private async getProfile(userId: string): Promise<ProfileContext> {
    const result = await this.db.query(
      `SELECT u.name, u.email, p.headline, p.bio, p.skills
         FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    const row = result.rows[0] as Partial<ProfileContext> | undefined;
    return {
      name: row?.name ?? null,
      email: row?.email ?? null,
      headline: row?.headline ?? null,
      bio: row?.bio ?? null,
      skills: row?.skills ?? [],
    };
  }

  // The CV linked to the job, else the user's default CV (standalone letters
  // and jobs without a CV still get CV context). Always scoped to the user.
  private async getCv(
    jobId: string | null,
    userId: string,
  ): Promise<{
    text: string | null;
    structured: Partial<CvStructuredData> | null;
  }> {
    let cvId: string | null = null;
    if (jobId) {
      const jobResult = await this.db.query(
        `SELECT cv_id FROM jobs WHERE id = $1 AND user_id = $2`,
        [jobId, userId],
      );
      cvId =
        (jobResult.rows[0] as { cv_id?: string | null } | undefined)?.cv_id ??
        null;
    }
    const cvResult = cvId
      ? await this.db.query(
          `SELECT parsed_text, structured_data FROM cvs WHERE id = $1 AND user_id = $2`,
          [cvId, userId],
        )
      : await this.db.query(
          `SELECT parsed_text, structured_data FROM cvs
            WHERE user_id = $1 AND is_default = true LIMIT 1`,
          [userId],
        );
    const row = cvResult.rows[0] as
      | {
          parsed_text?: string | null;
          structured_data?: Partial<CvStructuredData> | null;
        }
      | undefined;
    return {
      text: row?.parsed_text || null,
      structured: row?.structured_data ?? null,
    };
  }

  private buildPrompt(
    job: JobContext,
    cvText: string | null,
    profile: ProfileContext,
    options: GenerateOptions = {},
  ): string {
    const skills = Array.isArray(profile?.skills)
      ? profile.skills.join(', ')
      : '';
    const toneLine = options.tone
      ? `Tone: ${options.tone}.\n`
      : 'Tone: Professional, confident, specific.\n';
    const langLine = options.language
      ? `Write the letter in ${options.language}.\n`
      : '';
    return `
You are an expert career coach writing a tailored cover letter.
Job: ${job.title} at ${job.company}
Description: ${job.description || 'Not provided'}

Candidate profile summary:
${profile?.headline ? `Headline: ${profile.headline}\n` : ''}${profile?.bio ? `Bio: ${profile.bio}\n` : ''}${skills ? `Skills: ${skills}` : ''}

${cvText ? `Candidate CV:\n${cvText}` : ''}

Write a professional cover letter (3-4 paragraphs) that:
1. Opens with the specific role and company
2. Highlights 2-3 most relevant achievements/skills from the profile/CV
3. Shows genuine interest in the company/role
4. Closes with a clear call to action

${toneLine}${langLine}No generic filler.
Length: 250-400 words. Plain text only, no markdown.
`.trim();
  }

  private async store(
    userId: string,
    jobId: string | null,
    content: string,
    title: string | null,
    fields: CoverLetterFields = {},
    source: CoverLetterSource = 'ai',
  ): Promise<CoverLetter> {
    const result = await this.db.query(
      `INSERT INTO cover_letters (user_id, job_id, title, source, content, body_text, fields)
       VALUES ($1, $2, $3, $4, $5, $5, $6)
       RETURNING ${COVER_LETTER_COLUMNS}`,
      [userId, jobId, title, source, content, JSON.stringify(fields)],
    );
    return result.rows[0] as CoverLetter;
  }
}
