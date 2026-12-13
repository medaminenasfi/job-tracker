// Unit tests for CoverLetterService. These assert the *actual* SQL and query
// params (not just that db.query was called), which is what catches the
// `WHERE id = $1` param-collision class of bug: an update whose WHERE clause
// binds the content instead of the id silently affects zero rows.
import { NotFoundException } from '@nestjs/common';
import { CoverLetterService } from './cover-letter.service';
import { DbService } from '../db/db.service';
import { AiService } from '../ai/ai.service';

type QueryCall = [string, unknown[]];

describe('CoverLetterService', () => {
  let db: { query: jest.Mock };
  let ai: {
    completeText: jest.Mock;
    enforceMonthlyCap: jest.Mock;
    recordCall: jest.Mock;
  };
  let service: CoverLetterService;

  beforeEach(() => {
    db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    ai = {
      completeText: jest.fn().mockResolvedValue('draft text'),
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

  describe('regenerate', () => {
    beforeEach(() => {
      db.query
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] }) // getById
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // assertJobOwnership
        .mockResolvedValueOnce({
          rows: [{ id: 'j1', title: 'T', company: 'C', description: null }],
        }) // getJobOrThrow
        .mockResolvedValueOnce({
          rows: [{ headline: null, bio: null, skills: [] }],
        }) // getProfile
        .mockResolvedValueOnce({ rows: [] }); // getCvText (job lookup, no cv)
    });

    it('rebinds the id in WHERE and enforces the shared AI cap', async () => {
      db.query.mockResolvedValueOnce({
        rows: [
          { id: 'cl1', job_id: 'j1', content: 'draft text', edited: false },
        ],
      });

      const result = await service.regenerate('cl1', 'u1');

      const update = findCall('UPDATE cover_letters');
      expect(update![0]).toContain('WHERE id = $2');
      expect(update![1]).toEqual(['draft text', 'cl1', undefined]);
      expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
      expect(ai.recordCall).toHaveBeenCalledWith('u1');
      expect(result.content).toBe('draft text');
    });

    it('throws instead of silently returning undefined when no row is updated', async () => {
      db.query.mockResolvedValueOnce({ rows: [] });
      await expect(service.regenerate('cl1', 'u1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('generate', () => {
    it('enforces the shared monthly cap and records the call', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [{ id: 'j1', title: 'T', company: 'C', description: null }],
        }) // getJobOrThrow
        .mockResolvedValueOnce({
          rows: [{ headline: null, bio: null, skills: [] }],
        }) // getProfile
        .mockResolvedValueOnce({ rows: [] }) // getCvText job lookup
        .mockResolvedValueOnce({
          rows: [{ id: 'cl1', content: 'draft text' }],
        }); // INSERT

      await service.generate('j1', 'u1');

      expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
      expect(ai.recordCall).toHaveBeenCalledWith('u1');
      const insert = findCall('INSERT INTO cover_letters');
      expect(insert).toBeDefined();
      // New model: AI letters record their owner, a derived title and source.
      expect(insert![1]).toEqual(['u1', 'j1', 'T — C', 'ai', 'draft text']);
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
    it('owns both letter and job before linking', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [{ id: 'cl1', user_id: 'u1', job_id: null }],
        }) // getById
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // assertJobOwnership
        .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] });
      await service.attachToJob('cl1', 'u1', 'j1');
      const update = findCall('UPDATE cover_letters SET job_id');
      expect(update![1]).toEqual(['j1', 'cl1']);
    });

    it('rejects attaching to a job the user does not own', async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [{ id: 'cl1', user_id: 'u1', job_id: null }],
        }) // getById
        .mockResolvedValueOnce({ rows: [] }); // assertJobOwnership fails
      await expect(
        service.attachToJob('cl1', 'u1', 'foreign-job'),
      ).rejects.toThrow();
      expect(findCall('UPDATE cover_letters SET job_id')).toBeUndefined();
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
