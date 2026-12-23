import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsRepository } from './jobs.repository';

describe('JobsService', () => {
  let repo: jest.Mocked<
    Pick<
      JobsRepository,
      'create' | 'findAll' | 'findOne' | 'update' | 'updateStatus' | 'delete'
    >
  >;
  let service: JobsService;

  beforeEach(() => {
    repo = {
      create: jest.fn().mockResolvedValue({ id: 'job-1' }),
      findAll: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ id: 'job-1' }),
      update: jest.fn().mockResolvedValue({ id: 'job-1' }),
      updateStatus: jest.fn().mockResolvedValue({ id: 'job-1' }),
      delete: jest.fn().mockResolvedValue(true),
    };
    service = new JobsService(repo as unknown as JobsRepository);
  });

  it('scopes every read/write to the authenticated user id', async () => {
    await service.findAll('user-A');
    await service.findOne('user-A', 'job-1');
    await service.update('user-A', 'job-1', { notes: 'x' });
    await service.updateStatus('user-A', 'job-1', 'APPLIED');
    await service.remove('user-A', 'job-1');

    expect(repo.findAll).toHaveBeenCalledWith('user-A', {});
    expect(repo.findOne).toHaveBeenCalledWith('user-A', 'job-1');
    expect(repo.update).toHaveBeenCalledWith('user-A', 'job-1', { notes: 'x' });
    expect(repo.updateStatus).toHaveBeenCalledWith(
      'user-A',
      'job-1',
      'APPLIED',
    );
    expect(repo.delete).toHaveBeenCalledWith('user-A', 'job-1');
  });

  it('validates and forwards parsed list filters', async () => {
    await service.findAll('user-A', {
      status: 'APPLIED',
      source: 'linkedin',
      search: '  acme  ',
    });
    expect(repo.findAll).toHaveBeenCalledWith('user-A', {
      status: 'APPLIED',
      source: 'linkedin',
      search: 'acme',
    });
  });

  it('forwards a custom status list filter', () => {
    void service.findAll('user-A', { status: 'Phone screen' });
    expect(repo.findAll).toHaveBeenCalledWith('user-A', {
      status: 'Phone screen',
    });
  });

  it('validates and forwards parsed data on create', async () => {
    await service.create('user-A', {
      title: 'Eng',
      company: 'Acme',
      url: 'https://s/1',
      source: 'manual',
    });
    expect(repo.create).toHaveBeenCalledWith('user-A', {
      title: 'Eng',
      company: 'Acme',
      url: 'https://s/1',
      source: 'manual',
    });
  });

  it('rejects an invalid create, logs the failed extraction, and never hits the DB', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    await expect(
      service.create('user-A', {
        title: '',
        company: '',
        source: 'linkedin',
        url: 'https://li/1',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('source=linkedin'),
    );
    warn.mockRestore();
  });

  it('accepts a custom status name for updates', async () => {
    await expect(
      service.updateStatus('user-A', 'job-1', 'Phone screen'),
    ).resolves.toEqual({ id: 'job-1' });
    expect(repo.updateStatus).toHaveBeenCalledWith(
      'user-A',
      'job-1',
      'Phone screen',
    );
  });

  it('rejects a blank update status', async () => {
    await expect(
      service.update('user-A', 'job-1', { status: ' ' }),
    ).rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });
});

describe('JobsService cover_letter_id ownership (MVP4 Phase 3)', () => {
  it('rejects a cover_letter_id the user does not own', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const repo = { update: jest.fn() };
    const service = new JobsService(
      repo as unknown as JobsRepository,
      db as never,
    );
    await expect(
      service.update('user-A', 'job-1', {
        cover_letter_id: '11111111-1111-4111-8111-111111111111',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('accepts and forwards an owned cover_letter_id', async () => {
    const db = {
      query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }),
    };
    const repo = { update: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const service = new JobsService(
      repo as unknown as JobsRepository,
      db as never,
    );
    await service.update('user-A', 'job-1', {
      cover_letter_id: '11111111-1111-4111-8111-111111111111',
    });
    expect(repo.update).toHaveBeenCalledWith('user-A', 'job-1', {
      cover_letter_id: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('checks ownership on the letter itself, so a standalone letter (no job) can be linked', async () => {
    const db = {
      query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }),
    };
    const repo = { update: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const service = new JobsService(
      repo as unknown as JobsRepository,
      db as never,
    );
    await service.update('user-A', 'job-1', {
      cover_letter_id: '11111111-1111-4111-8111-111111111111',
    });
    const [sql, values] = db.query.mock.calls[0] as [string, unknown[]];
    // Standalone letters have job_id NULL, so a JOIN through jobs would reject them.
    expect(sql).not.toContain('JOIN jobs');
    expect(sql).toContain('FROM cover_letters WHERE id = $1 AND user_id = $2');
    expect(values).toEqual(['11111111-1111-4111-8111-111111111111', 'user-A']);
  });

  it('clears the link on empty string', async () => {
    const db = { query: jest.fn() };
    const repo = { update: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const service = new JobsService(
      repo as unknown as JobsRepository,
      db as never,
    );
    await service.update('user-A', 'job-1', { cover_letter_id: '' });
    expect(repo.update).toHaveBeenCalledWith('user-A', 'job-1', {
      cover_letter_id: null,
    });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('JobsService missing/foreign job handling', () => {
  let repo: jest.Mocked<
    Pick<
      JobsRepository,
      'create' | 'findAll' | 'findOne' | 'update' | 'updateStatus' | 'delete'
    >
  >;
  let service: JobsService;

  beforeEach(() => {
    repo = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
      updateStatus: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(false),
    };
    service = new JobsService(repo as unknown as JobsRepository);
  });

  it('throws NotFound (not an empty 200) when the job is missing or foreign', async () => {
    await expect(service.findOne('user-B', 'job-1')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.update('user-B', 'job-1', { notes: 'x' }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.updateStatus('user-B', 'job-1', 'APPLIED'),
    ).rejects.toThrow(NotFoundException);
    await expect(service.remove('user-B', 'job-1')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('JobsService status check for brand-new accounts (regression)', () => {
  // Simulates job_statuses: empty until the default seed INSERT runs.
  function statusDb(options: { seedable: boolean }) {
    let seeded = false;
    return {
      query: jest.fn((sql: string) => {
        if (
          sql.startsWith(
            'SELECT 1 FROM job_statuses WHERE user_id = $1 AND name',
          )
        )
          return Promise.resolve({ rows: seeded ? [{ '?column?': 1 }] : [] });
        if (sql.includes('LIMIT 1')) return Promise.resolve({ rows: [] });
        if (sql.includes('INSERT INTO job_statuses')) {
          seeded = options.seedable;
          return Promise.resolve({ rows: [] });
        }
        return Promise.resolve({ rows: [] });
      }),
    };
  }

  it('seeds the default statuses so the first saved job is accepted', async () => {
    const db = statusDb({ seedable: true });
    const repo = { create: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const service = new JobsService(
      repo as unknown as JobsRepository,
      db as never,
    );
    await service.create('new-user', {
      title: 'Engineer',
      company: 'Acme',
      status: 'SAVED',
    });
    expect(repo.create).toHaveBeenCalled();
    const seed = db.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO job_statuses'),
    );
    expect(seed?.[0]).toContain('ON CONFLICT (user_id, name) DO NOTHING');
  });

  it('still rejects a status that does not exist after seeding', async () => {
    const db = statusDb({ seedable: false });
    const repo = { create: jest.fn() };
    const service = new JobsService(
      repo as unknown as JobsRepository,
      db as never,
    );
    await expect(
      service.create('new-user', {
        title: 'Engineer',
        company: 'Acme',
        status: 'NOT_A_STATUS',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });
});
