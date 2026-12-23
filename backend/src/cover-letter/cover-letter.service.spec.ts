// Unit tests for CoverLetterService. These assert the *actual* SQL and query
// params (not just that db.query was called), which is what catches the
// `WHERE id = $1` param-collision class of bug: an update whose WHERE clause
// binds the content instead of the id silently affects zero rows.
import { NotFoundException } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { CoverLetterService, mergeAutoFields } from './cover-letter.service';
import { DbService } from '../db/db.service';
import { AiService } from '../ai/ai.service';

type QueryCall = [string, unknown[]];

describe('CoverLetterService', () => {
  let db: { query: jest.Mock };
  let ai: {
    completeText: jest.Mock<Promise<string>, [string, ...unknown[]]>;
    enforceMonthlyCap: jest.Mock;
    recordCall: jest.Mock;
  };
  let service: CoverLetterService;

  beforeEach(() => {
    db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    ai = {
      completeText: jest
        .fn<Promise<string>, [string, ...unknown[]]>()
        .mockResolvedValue('draft text'),
      enforceMonthlyCap: jest.fn().mockResolvedValue(undefined),
      recordCall: jest.fn().mockResolvedValue(undefined),
    };
    // Constructor order is (ai, db).
    service = new CoverLetterService(
      ai as unknown as AiService,
      db as unknown as DbService,
    );
  });

  const calls = () => db.query.mock.calls as QueryCall[];
  const findCall = (fragment: string) =>
    calls().find((c) => c[0].includes(fragment));

  describe('update', () => {
    beforeEach(() => {
      // getById -> SELECT the row, then assertJobOwnership -> SELECT 1 FROM jobs
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] })
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    });

    it('persists the edit by binding the id (not the content) in WHERE', async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: 'cl1', job_id: 'j1', content: 'new', edited: true }],
      });

      const result = await service.update('cl1', 'u1', 'new');

      const update = findCall('UPDATE cover_letters');
      expect(update).toBeDefined();
      // The regression guard: WHERE must use $2 (the id), never $1 (the content).
      expect(update![0]).toContain('WHERE id = $2');
      expect(update![0]).not.toContain('WHERE id = $1');
      expect(update![1]).toEqual(['new', 'cl1']);
      expect(result).toEqual({
        id: 'cl1',
        job_id: 'j1',
        content: 'new',
        edited: true,
      });
    });

    it('marks the letter as edited', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: 'cl1', edited: true }] });
      await service.update('cl1', 'u1', 'new');
      expect(findCall('UPDATE cover_letters')![0]).toContain('edited = true');
    });

    it('throws instead of silently returning undefined when no row is updated', async () => {
      db.query.mockResolvedValueOnce({ rows: [] }); // UPDATE matched nothing
      await expect(service.update('cl1', 'u1', 'new')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rejects when the letter does not exist / is not owned', async () => {
      db.query.mockReset();
      db.query.mockResolvedValueOnce({ rows: [] }); // getById finds nothing
      await expect(service.update('missing', 'u1', 'x')).rejects.toThrow(
        NotFoundException,
      );
      expect(findCall('UPDATE cover_letters')).toBeUndefined();
    });
  });

  // Routes each query by its SQL so tests don't depend on call order.
  function routeQueries(routes: {
    letter?: Record<string, unknown> | null;
    job?: Record<string, unknown> | null;
    profile?: Record<string, unknown>;
    jobCv?: Record<string, unknown>;
    defaultCv?: Record<string, unknown>;
    updated?: Record<string, unknown> | null;
  }) {
    db.query.mockImplementation((sql: string) => {
      const one = (row?: Record<string, unknown> | null) =>
        Promise.resolve({ rows: row ? [row] : [] });
      if (sql.includes('FROM cover_letters WHERE id = $1'))
        return one(routes.letter);
      if (sql.includes('SELECT 1 FROM jobs'))
        return one(routes.job ? {} : null);
      if (sql.includes('SELECT id, title, company, description FROM jobs'))
        return one(routes.job);
      if (sql.includes('FROM users u LEFT JOIN user_profiles'))
        return one(
          routes.profile ?? { name: 'Ada Lovelace', email: 'ada@x.io' },
        );
      if (sql.includes('SELECT cv_id FROM jobs')) return one(routes.jobCv);
      if (sql.includes('is_default = true')) return one(routes.defaultCv);
      if (sql.includes('UPDATE cover_letters') || sql.includes('INSERT INTO'))
        return one(
          routes.updated === undefined ? { id: 'cl1' } : routes.updated,
        );
      return one(null);
    });
  }

  const JOB = { id: 'j1', title: 'T', company: 'C', description: null };

  describe('regenerate', () => {
    it('rebinds the id in WHERE and enforces the shared AI cap', async () => {
      routeQueries({
        letter: { id: 'cl1', user_id: 'u1', job_id: 'j1', body_text: 'old' },
        job: JOB,
        updated: { id: 'cl1', content: 'draft text' },
      });

      const result = await service.regenerate('cl1', 'u1');

      const update = findCall('UPDATE cover_letters');
      expect(update![0]).toContain('WHERE id = $2');
      expect(update![1].slice(0, 3)).toEqual(['draft text', 'cl1', 'old']);
      expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
      expect(ai.recordCall).toHaveBeenCalledWith('u1');
      expect(result.content).toBe('draft text');
    });

    it("marks the letter source='ai' (a manual letter filled by AI)", async () => {
      routeQueries({
        letter: { id: 'cl1', user_id: 'u1', job_id: 'j1', source: 'manual' },
        job: JOB,
      });
      await service.regenerate('cl1', 'u1');
      expect(findCall('UPDATE cover_letters')![0]).toContain("source = 'ai'");
    });

    it('fills only empty template fields, never overwriting typed ones', async () => {
      routeQueries({
        letter: {
          id: 'cl1',
          user_id: 'u1',
          job_id: 'j1',
          fields: { fullName: 'Typed Name' },
        },
        job: JOB,
      });
      await service.regenerate('cl1', 'u1');
      const fields = JSON.parse(
        findCall('UPDATE cover_letters')![1][3] as string,
      ) as Record<string, string>;
      expect(fields.fullName).toBe('Typed Name');
      expect(fields.email).toBe('ada@x.io');
      expect(fields.companyName).toBe('C');
    });

    it('generates a standalone letter from a pasted description', async () => {
      routeQueries({
        letter: {
          id: 'cl1',
          user_id: 'u1',
          job_id: null,
          title: 'Untitled cover letter',
        },
        defaultCv: { parsed_text: 'CV TEXT', structured_data: null },
      });
      await service.regenerate('cl1', 'u1', {
        description: 'We need a Go dev',
      });
      const prompt = ai.completeText.mock.calls[0][0];
      expect(prompt).toContain('We need a Go dev');
      // Standalone letters still get the user's default CV as context.
      expect(prompt).toContain('CV TEXT');
      expect(findCall('SELECT cv_id FROM jobs')).toBeUndefined();
    });

    it('rejects a standalone letter with no description, without an AI call', async () => {
      routeQueries({ letter: { id: 'cl1', user_id: 'u1', job_id: null } });
      await expect(service.regenerate('cl1', 'u1')).rejects.toThrow(
        BadRequestException,
      );
      expect(ai.completeText).not.toHaveBeenCalled();
    });

    it('throws instead of silently returning undefined when no row is updated', async () => {
      routeQueries({
        letter: { id: 'cl1', user_id: 'u1', job_id: 'j1' },
        job: JOB,
        updated: null,
      });
      await expect(service.regenerate('cl1', 'u1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('generate', () => {
    it('enforces the shared monthly cap and records the call', async () => {
      routeQueries({ job: JOB, updated: { id: 'cl1', content: 'draft text' } });

      await service.generate('j1', 'u1');

      expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
      expect(ai.recordCall).toHaveBeenCalledWith('u1');
      const insert = findCall('INSERT INTO cover_letters');
      expect(insert).toBeDefined();
      // New model: AI letters record their owner, a derived title and source.
      expect(insert![1].slice(0, 5)).toEqual([
        'u1',
        'j1',
        'T — C',
        'ai',
        'draft text',
      ]);
      const fields = JSON.parse(insert![1][5] as string) as Record<
        string,
        string
      >;
      expect(fields).toMatchObject({
        fullName: 'Ada Lovelace',
        companyName: 'C',
      });
    });
  });

  describe('mergeAutoFields', () => {
    const profile = {
      name: 'Ada',
      email: 'a@x.io',
      headline: 'Engineer',
      bio: null,
      skills: [],
    };

    it('prefers CV contact details over the account', () => {
      const out = mergeAutoFields(
        {},
        {
          profile,
          cv: { fullName: 'Ada L.', email: 'cv@x.io', phone: '+1 555' },
          company: 'Acme',
          today: new Date('2026-12-14T00:00:00Z'),
        },
      );
      expect(out).toEqual({
        fullName: 'Ada L.',
        headline: 'Engineer',
        email: 'cv@x.io',
        phone: '+1 555',
        date: '14 December 2026',
        companyName: 'Acme',
      });
    });

    it('keeps whitespace-only fields fillable but never overwrites real values', () => {
      const out = mergeAutoFields(
        { fullName: '  ', recipientName: 'Ms Smith', companyName: 'Mine' },
        { profile, cv: null, company: 'Acme' },
      );
      expect(out.fullName).toBe('Ada');
      expect(out.recipientName).toBe('Ms Smith');
      expect(out.companyName).toBe('Mine');
      expect(out.phone).toBeUndefined();
    });
  });

  describe('manual paths make zero AI calls (Phase 7)', () => {
    it('create stamps source=manual, user_id, title and never calls the AI', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: 'cl1' }] }); // INSERT
      await service.create('u1', { title: 'My letter', body_text: 'Hi' });
      const insert = findCall('INSERT INTO cover_letters');
      expect(insert![0]).toContain('source, template_id');
      expect(insert![0]).toContain("VALUES ($1, $2, 'manual'");
      expect(ai.completeText).not.toHaveBeenCalled();
      expect(ai.enforceMonthlyCap).not.toHaveBeenCalled();
    });

    it('updateFields persists without any AI call', async () => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', user_id: 'u1' }] }) // getById
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', body_text: 'x' }] }); // UPDATE
      await service.updateFields('cl1', 'u1', {
        body_text: 'x',
        fields: { fullName: 'A' },
      });
      expect(ai.completeText).not.toHaveBeenCalled();
      expect(ai.enforceMonthlyCap).not.toHaveBeenCalled();
    });
  });

  describe('restorePrevious', () => {
    it('restores previous_content and clears it', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'cl1',
              user_id: 'u1',
              previous_content: 'old text',
              body_text: 'new',
            },
          ],
        }) // getById
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', content: 'old text' }] }); // UPDATE
      await service.restorePrevious('cl1', 'u1');
      const update = findCall('UPDATE cover_letters');
      expect(update![0]).toContain('previous_content = NULL');
      expect(update![1]).toEqual(['old text', 'cl1']);
      expect(ai.completeText).not.toHaveBeenCalled();
    });

    it('rejects when there is nothing to restore', async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: 'cl1', user_id: 'u1', previous_content: null }],
      });
      await expect(service.restorePrevious('cl1', 'u1')).rejects.toThrow();
    });
  });

  describe('rewriteBody', () => {
    it('stashes the old body in previous_content and calls the AI once', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [{ id: 'cl1', user_id: 'u1', body_text: 'old body' }],
        }) // getById
        .mockResolvedValueOnce({
          rows: [{ id: 'cl1', body_text: 'draft text' }],
        }); // UPDATE
      await service.rewriteBody('cl1', 'u1', 'shorter');
      expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
      expect(ai.recordCall).toHaveBeenCalledWith('u1');
      const update = findCall('UPDATE cover_letters');
      expect(update![1]).toEqual(['draft text', 'cl1', 'old body']);
    });

    it('rejects an empty body without calling the AI', async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: 'cl1', user_id: 'u1', body_text: '' }],
      });
      await expect(
        service.rewriteBody('cl1', 'u1', 'shorter'),
      ).rejects.toThrow();
      expect(ai.completeText).not.toHaveBeenCalled();
    });
  });

  describe('attachToJob', () => {
    it('owns both letter and job before linking, and links both sides', async () => {
      routeQueries({
        letter: { id: 'cl1', user_id: 'u1', job_id: null },
        job: JOB,
        updated: { id: 'cl1', job_id: 'j1' },
      });
      await service.attachToJob('cl1', 'u1', 'j1');
      const update = findCall('UPDATE cover_letters SET job_id');
      expect(update![1]).toEqual(['j1', 'cl1', 'u1']);
      // jobs.cover_letter_id is set on the new job and cleared on any other
      // job of THIS user that pointed at the letter — in the same statement.
      expect(update![0]).toContain('UPDATE jobs SET cover_letter_id = $2');
      expect(update![0]).toContain('UPDATE jobs SET cover_letter_id = NULL');
      expect(update![0]).toMatch(/cover_letter_id = \$2 AND user_id = \$3/);
    });

    it('detaches with job_id null without a job ownership lookup', async () => {
      routeQueries({ letter: { id: 'cl1', user_id: 'u1', job_id: 'j1' } });
      await service.attachToJob('cl1', 'u1', null);
      expect(findCall('SELECT 1 FROM jobs')).toBeUndefined();
      expect(findCall('UPDATE cover_letters SET job_id')![1]).toEqual([
        null,
        'cl1',
        'u1',
      ]);
    });

    it('rejects attaching to a job the user does not own', async () => {
      routeQueries({ letter: { id: 'cl1', user_id: 'u1', job_id: null } });
      await expect(
        service.attachToJob('cl1', 'u1', 'foreign-job'),
      ).rejects.toThrow();
      expect(findCall('UPDATE cover_letters SET job_id')).toBeUndefined();
    });
  });

  describe('updateFields template_id', () => {
    it('persists a valid cover-letter template choice', async () => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', user_id: 'u1' }] }) // getById
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // template check
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', template_id: 't1' }] });
      await service.updateFields('cl1', 'u1', { template_id: 't1' });
      const update = findCall('UPDATE cover_letters SET');
      expect(update![0]).toContain('template_id = $1');
      expect(update![1]).toEqual(['t1', 'cl1']);
    });

    it('rejects a CV (non cover-letter) or unknown template', async () => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', user_id: 'u1' }] })
        .mockResolvedValueOnce({ rows: [] });
      await expect(
        service.updateFields('cl1', 'u1', { template_id: 'cv-t' }),
      ).rejects.toThrow(BadRequestException);
      expect(findCall('UPDATE cover_letters SET')).toBeUndefined();
    });
  });

  describe('delete', () => {
    it('scopes the delete to the resolved letter id', async () => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] }) // getById
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // assertJobOwnership
        .mockResolvedValueOnce({ rows: [] }); // DELETE

      await service.delete('cl1', 'u1');

      const del = findCall('DELETE FROM cover_letters');
      expect(del![0]).toContain('WHERE id = $1');
      expect(del![1]).toEqual(['cl1']);
    });

    it('rejects when the letter does not exist', async () => {
      db.query.mockReset();
      db.query.mockResolvedValueOnce({ rows: [] });
      await expect(service.delete('missing', 'u1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
