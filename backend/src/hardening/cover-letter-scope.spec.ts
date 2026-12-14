// Phase 4 hardening: cross-user isolation for cover-letter endpoints + the
// cover-letter PDF export path, and shared caps on the AI + compile budgets.
jest.mock('@nestjs/jwt', () => ({
  JwtService: class JwtService {},
}));

import { Test } from '@nestjs/testing';
import { CoverLetterService } from '../cover-letter/cover-letter.service';
import { LatexBuildService } from '../latex/latex-build.service';
import { LatexCompilerService } from '../latex/latex-compiler.service';
import { DbService } from '../db/db.service';
import { AiService } from '../ai/ai.service';

describe('cover-letter scoping (Phase 4 hardening)', () => {
  let db: { query: jest.Mock };
  let ai: {
    completeText: jest.Mock;
    enforceMonthlyCap: jest.Mock;
    recordCall: jest.Mock;
  };

  beforeEach(() => {
    db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    ai = {
      completeText: jest.fn().mockResolvedValue('draft'),
      enforceMonthlyCap: jest.fn().mockResolvedValue(undefined),
      recordCall: jest.fn().mockResolvedValue(undefined),
    };
  });

  async function setupCoverLetters() {
    const module = await Test.createTestingModule({
      providers: [
        CoverLetterService,
        { provide: DbService, useValue: db },
        { provide: AiService, useValue: ai },
      ],
    }).compile();
    return module.get(CoverLetterService);
  }

  it('listByJob checks job ownership before reading letters', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }); // ownership check: not found
    await expect(
      setupCoverLetters().then((s) => s.listByJob('job-foreign', 'u1')),
    ).rejects.toThrow();
    const calls = db.query.mock.calls as [string, unknown[]][];
    expect(calls[0][1]).toEqual(['job-foreign', 'u1']);
  });

  it('getById resolves the letter then verifies its job belongs to the user', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] })
      .mockResolvedValueOnce({ rows: [] }); // ownership check fails
    const service = await setupCoverLetters();
    await expect(service.getById('cl1', 'u1')).rejects.toThrow();
  });

  it("update cannot touch another user's letter", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] })
      .mockResolvedValueOnce({ rows: [] }); // ownership check fails
    const service = await setupCoverLetters();
    await expect(service.update('cl1', 'u1', 'x')).rejects.toThrow();
  });

  it('generate enforces the shared monthly AI cap and records the call', async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: 'j1', title: 'T', company: 'C', description: null }],
      }) // job
      .mockResolvedValueOnce({
        rows: [{ headline: null, bio: null, skills: [] }],
      }) // profile
      .mockResolvedValueOnce({ rows: [] }) // cv_id lookup
      .mockResolvedValueOnce({ rows: [] }) // default CV fallback
      .mockResolvedValueOnce({ rows: [{ id: 'cl1' }] }); // insert
    const service = await setupCoverLetters();
    await service.generate('j1', 'u1');
    expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
    expect(ai.recordCall).toHaveBeenCalledWith('u1');
  });

  it('regenerate enforces the shared monthly AI cap and records the call', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'cl1', job_id: 'j1' }] }) // getById
      .mockResolvedValueOnce({ rows: [{ id: 'j1' }] }) // ownership
      .mockResolvedValueOnce({
        rows: [{ id: 'j1', title: 'T', company: 'C', description: null }],
      }) // job
      .mockResolvedValueOnce({
        rows: [{ headline: null, bio: null, skills: [] }],
      }) // profile
      .mockResolvedValueOnce({ rows: [] }) // cv_id
      .mockResolvedValueOnce({ rows: [] }) // default CV fallback
      .mockResolvedValueOnce({ rows: [{ id: 'cl1' }] }); // update
    const service = await setupCoverLetters();
    await service.regenerate('cl1', 'u1');
    expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
    expect(ai.recordCall).toHaveBeenCalledWith('u1');
  });

  it('generated_cover_letters reads and writes are scoped by user_id', async () => {
    const compiler = {
      compile: jest.fn(),
      assertAvailable: jest.fn().mockResolvedValue(undefined),
    };
    const service = new LatexBuildService(
      db as unknown as DbService,
      compiler as unknown as LatexCompilerService,
    );
    db.query.mockResolvedValueOnce({
      rows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Classic',
          latex_source: '{{companyName}}',
        },
      ],
    });
    db.query.mockResolvedValueOnce({ rows: [{ count: '0' }] }); // shared build quota
    db.query.mockResolvedValueOnce({ rows: [{ id: 'g1' }] });
    await service.buildCoverLetter('u1', {
      template_id: '11111111-1111-4111-8111-111111111111',
      fields: { companyName: 'Acme' },
    });
    const calls = db.query.mock.calls as [string, unknown[]][];
    const insert = calls.find((c) =>
      c[0].includes('INSERT INTO generated_cover_letters'),
    );
    expect(insert).toBeDefined();
    expect(insert![1][1]).toBe('u1');

    db.query.mockResolvedValueOnce({ rows: [] });
    await expect(service.findCoverLetter('u1', 'g1')).rejects.toThrow();
    const findCall = calls
      .concat(db.query.mock.calls as [string, unknown[]][])
      .find((c) =>
        c[0].includes(
          'FROM generated_cover_letters WHERE id = $1 AND user_id = $2',
        ),
      );
    expect(findCall).toBeDefined();
  });

  it('buildCoverLetter rejects an unknown/inactive cover_letter template', async () => {
    const compiler = {
      compile: jest.fn(),
      assertAvailable: jest.fn().mockResolvedValue(undefined),
    };
    const service = new LatexBuildService(
      db as unknown as DbService,
      compiler as unknown as LatexCompilerService,
    );
    db.query.mockResolvedValueOnce({ rows: [] }); // template lookup: nothing
    await expect(
      service.buildCoverLetter('u1', {
        template_id: '11111111-1111-4111-8111-111111111111',
        fields: {},
      }),
    ).rejects.toThrow();
  });

  // Resource-route methods (Phase 5): every one resolves the letter
  // through getById first, so a foreign user_id is a 404, never a
  // leak or a write.
  it("updateFields cannot modify another user's letter", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'cl1', user_id: 'u2' }],
    });
    const service = await setupCoverLetters();
    await expect(
      service.updateFields('cl1', 'u1', { body_text: 'x' }),
    ).rejects.toThrow();
    const calls = db.query.mock.calls as [string, unknown[]][];
    expect(calls.some((c) => c[0].includes('UPDATE cover_letters'))).toBe(
      false,
    );
  });

  it("attachToJob cannot link another user's letter", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'cl1', user_id: 'u2' }],
    });
    const service = await setupCoverLetters();
    await expect(service.attachToJob('cl1', 'u1', 'j1')).rejects.toThrow();
    const calls = db.query.mock.calls as [string, unknown[]][];
    expect(
      calls.some((c) => c[0].includes('UPDATE cover_letters SET job_id')),
    ).toBe(false);
  });

  it("duplicate cannot copy another user's letter", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'cl1', user_id: 'u2' }],
    });
    const service = await setupCoverLetters();
    await expect(service.duplicate('cl1', 'u1')).rejects.toThrow();
    const calls = db.query.mock.calls as [string, unknown[]][];
    expect(calls.some((c) => c[0].includes('INSERT INTO cover_letters'))).toBe(
      false,
    );
  });

  it("rewriteBody cannot rewrite another user's letter and makes no AI call", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'cl1', user_id: 'u2', body_text: 'secret' }],
    });
    const service = await setupCoverLetters();
    await expect(service.rewriteBody('cl1', 'u1', 'shorter')).rejects.toThrow();
    expect(ai.completeText).not.toHaveBeenCalled();
    expect(ai.enforceMonthlyCap).not.toHaveBeenCalled();
  });

  it('rewriteBody on an owned letter enforces the shared AI cap and stashes the old body', async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: 'cl1', user_id: 'u1', body_text: 'old body' }],
      }) // getById
      .mockResolvedValueOnce({ rows: [{ id: 'cl1' }] }); // update
    const service = await setupCoverLetters();
    await service.rewriteBody('cl1', 'u1', 'more_formal');
    expect(ai.enforceMonthlyCap).toHaveBeenCalledWith('u1');
    expect(ai.recordCall).toHaveBeenCalledWith('u1');
    const calls = db.query.mock.calls as [string, unknown[]][];
    const update = calls.find((c) => c[0].includes('UPDATE cover_letters'));
    expect(update![1]).toEqual(['draft', 'cl1', 'old body']);
  });

  it("restorePrevious cannot restore another user's letter", async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'cl1', user_id: 'u2', previous_content: 'secret' }],
    });
    const service = await setupCoverLetters();
    await expect(service.restorePrevious('cl1', 'u1')).rejects.toThrow();
    const calls = db.query.mock.calls as [string, unknown[]][];
    expect(calls.some((c) => c[0].includes('UPDATE cover_letters'))).toBe(
      false,
    );
  });

  it('create stamps user_id, source=manual and never calls the AI', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'cl1' }] });
    const service = await setupCoverLetters();
    await service.create('u1', { title: 'Mine', body_text: 'hi' });
    const calls = db.query.mock.calls as [string, unknown[]][];
    const insert = calls.find((c) =>
      c[0].includes('INSERT INTO cover_letters'),
    );
    expect(insert).toBeDefined();
    // source is a SQL literal, so the params are user_id, title, template_id, fields, body_text
    expect(insert![1][0]).toBe('u1');
    expect(insert![0]).toContain("'manual'");
    expect(ai.completeText).not.toHaveBeenCalled();
  });
});
