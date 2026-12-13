// Cover letter generation service (MVP4 Phase 1).
// Generates an editable, job-specific draft using job data + user profile + optional CV.

import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { AiService } from '../ai/ai.service';
import { DbService } from '../db/db.service';
import { CoverLetter, CoverLetterSource } from './cover-letter.types';

export interface GenerateOptions {
  tone?: string;
  language?: string;
  description?: string;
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

    // Get CV text if linked
    const cvText = await this.getCvText(jobId, userId);

    // Build prompt (pasted description overrides the saved job description)
    const prompt = this.buildPrompt(
      { ...job, description: options.description ?? job.description },
      cvText,
      profile,
      options,
    );

    // Call AI (shared monthly cap + metering, same as every other AI action)
    await this.ai.enforceMonthlyCap(userId);
    const content = await this.ai.completeText(prompt);
    await this.ai.recordCall(userId);

    // Store draft
    return this.store(userId, jobId, content, this.deriveTitle(job));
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
    const row = result.rows[0];
    if (!row) return null;
    await this.assertOwnership(row, userId);
    return row as CoverLetter;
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

  // Regenerate (replace) a cover letter
  async regenerate(
    id: string,
    userId: string,
    options: GenerateOptions = {},
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');

    // Regenerating rebuilds the draft from its job. A standalone letter (no job)
    // has nothing to regenerate from — the user edits it directly instead.
    if (!existing.job_id) {
      throw new BadRequestException('This cover letter is not linked to a job');
    }

    const job = await this.getJobOrThrow(existing.job_id, userId);

    // Get fresh profile and CV
    const profile = await this.getProfile(userId);
    const cvText = await this.getCvText(job.id, userId);

    const prompt = this.buildPrompt(
      { ...job, description: options.description ?? job.description },
      cvText,
      profile,
      options,
    );
    await this.ai.enforceMonthlyCap(userId);
    const content = await this.ai.completeText(prompt);
    await this.ai.recordCall(userId);

    const result = await this.db.query(
      `UPDATE cover_letters
        SET content = $1, body_text = $1, edited = false, generated_at = now(),
            updated_at = now(), previous_content = $3
        WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [content, id, existing.content],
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
    if (data.template_id) {
      const t = await this.db.query(
        `SELECT 1 FROM cv_templates WHERE id = $1 AND template_type = 'cover_letter'`,
        [data.template_id],
      );
      if (!t.rows[0])
        throw new BadRequestException('Unknown cover-letter template');
    }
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

  // Attach a letter to a job (must own both; the letter is detached first by
  // allowing job_id to be overwritten — one letter, one job).
  async attachToJob(
    id: string,
    userId: string,
    jobId: string,
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
    await this.assertJobOwnership(jobId, userId);
    const result = await this.db.query(
      `UPDATE cover_letters SET job_id = $1, updated_at = now()
       WHERE id = $2 RETURNING ${COVER_LETTER_COLUMNS}`,
      [jobId, id],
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
    },
  ): Promise<CoverLetter> {
    const existing = await this.getById(id, userId);
    if (!existing) throw new NotFoundException('Cover letter not found');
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

  private async getJobOrThrow(jobId: string, userId: string) {
    const result = await this.db.query(
      `SELECT id, title, company, description FROM jobs WHERE id = $1 AND user_id = $2`,
      [jobId, userId],
    );
    if (!result.rows[0]) throw new NotFoundException('Job not found');
    return result.rows[0];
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

  private deriveTitle(job: { title: string; company?: string | null }): string {
    return job.company ? `${job.title} — ${job.company}` : job.title;
  }

  private async getProfile(userId: string) {
    const result = await this.db.query(
      `SELECT headline, bio, skills FROM user_profiles WHERE user_id = $1`,
      [userId],
    );
    return result.rows[0] || { headline: null, bio: null, skills: [] };
  }

  private async getCvText(
    jobId: string,
    userId: string,
  ): Promise<string | null> {
    const jobResult = await this.db.query(
      `SELECT cv_id FROM jobs WHERE id = $1 AND user_id = $2`,
      [jobId, userId],
    );
    const cvId = jobResult.rows[0]?.cv_id;
    if (!cvId) return null;

    const cvResult = await this.db.query(
      `SELECT parsed_text FROM cvs WHERE id = $1 AND user_id = $2`,
      [cvId, userId],
    );
    return cvResult.rows[0]?.parsed_text || null;
  }

  private buildPrompt(
    job: { title: string; company: string; description: string | null },
    cvText: string | null,
    profile: {
      headline: string | null;
      bio: string | null;
      skills: string[] | null;
    },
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
    source: CoverLetterSource = 'ai',
  ): Promise<CoverLetter> {
    const result = await this.db.query(
      `INSERT INTO cover_letters (user_id, job_id, title, source, content, body_text)
       VALUES ($1, $2, $3, $4, $5, $5)
       RETURNING ${COVER_LETTER_COLUMNS}`,
      [userId, jobId, title, source, content],
    );
    return result.rows[0] as CoverLetter;
  }

  private async getUserIdFromJob(jobId: string): Promise<string> {
    const result = await this.db.query(
      'SELECT user_id FROM jobs WHERE id = $1',
      [jobId],
    );
    return result.rows[0]?.user_id;
  }
}
