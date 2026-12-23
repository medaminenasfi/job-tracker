jest.mock('@nestjs/jwt', () => ({
  JwtService: class JwtService {},
}));

import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminRepository } from './admin.repository';
import { AuthService } from '../auth/auth.service';
import { ADMIN_COOKIE } from '../auth/auth.cookies';
import {
  LatexPreviewService,
  PreviewSupersededException,
} from '../latex/latex-preview.service';

describe('AdminService', () => {
  let repo: jest.Mocked<
    Pick<
      AdminRepository,
      | 'getUser'
      | 'countAdmins'
      | 'updateUserStatus'
      | 'updateUserRole'
      | 'deleteUser'
      | 'deleteJob'
      | 'getJob'
      | 'writeAuditLog'
      | 'consumeInvite'
      | 'createInvite'
      | 'listCvTemplates'
      | 'getCvTemplate'
      | 'createCvTemplate'
      | 'updateCvTemplate'
      | 'deleteCvTemplate'
      | 'countGeneratedCvsForTemplate'
    >
  >;
  let auth: jest.Mocked<
    Pick<
      AuthService,
      'verifyCredentials' | 'createUser' | 'issueSession' | 'refresh' | 'logout'
    >
  >;
  let previews: jest.Mocked<Pick<LatexPreviewService, 'renderAdminPreview'>>;
  let service: AdminService;

  beforeEach(() => {
    repo = {
      getUser: jest.fn(),
      countAdmins: jest.fn(),
      updateUserStatus: jest
        .fn()
        .mockResolvedValue({ id: 'u2', account_status: 'SUSPENDED' }),
      updateUserRole: jest.fn().mockResolvedValue({ id: 'u2', role: 'USER' }),
      deleteUser: jest.fn().mockResolvedValue(undefined),
      deleteJob: jest.fn().mockResolvedValue(undefined),
      getJob: jest.fn(),
      writeAuditLog: jest.fn().mockResolvedValue(undefined),
      consumeInvite: jest.fn(),
      createInvite: jest.fn(),
      listCvTemplates: jest.fn().mockResolvedValue([]),
      getCvTemplate: jest.fn(),
      createCvTemplate: jest.fn(),
      updateCvTemplate: jest.fn(),
      deleteCvTemplate: jest.fn().mockResolvedValue(undefined),
      countGeneratedCvsForTemplate: jest.fn().mockResolvedValue(0),
    };
    auth = {
      verifyCredentials: jest.fn(),
      createUser: jest.fn(),
      issueSession: jest.fn().mockResolvedValue({ accessToken: 'tok' }),
      refresh: jest.fn().mockResolvedValue({ accessToken: 'refreshed' }),
      logout: jest.fn().mockResolvedValue({ message: 'Logged out' }),
    };
    previews = {
      renderAdminPreview: jest
        .fn()
        .mockResolvedValue({ png: Buffer.from('png-bytes'), cached: false }),
    };
    service = new AdminService(
      repo as unknown as AdminRepository,
      auth as unknown as AuthService,
      previews as unknown as LatexPreviewService,
    );
  });

  describe('login', () => {
    it('issues a session for an active ADMIN', async () => {
      auth.verifyCredentials.mockResolvedValue({
        id: 'a1',
        role: 'ADMIN',
        account_status: 'ACTIVE',
      } as never);
      const result = await service.login({
        email: 'a@x.com',
        password: 'secret1',
      });
      expect(result.accessToken).toBe('tok');
      expect(auth.issueSession).toHaveBeenCalledWith(
        'a1',
        'ADMIN',
        undefined,
        ADMIN_COOKIE,
      );
    });

    it('rejects a non-admin with 403', async () => {
      auth.verifyCredentials.mockResolvedValue({
        id: 'u1',
        role: 'USER',
        account_status: 'ACTIVE',
      } as never);
      await expect(
        service.login({ email: 'u@x.com', password: 'secret1' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(auth.issueSession).not.toHaveBeenCalled();
    });

    it('rejects a suspended admin', async () => {
      auth.verifyCredentials.mockResolvedValue({
        id: 'a1',
        role: 'ADMIN',
        account_status: 'SUSPENDED',
      } as never);
      await expect(
        service.login({ email: 'a@x.com', password: 'secret1' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an invalid payload without hitting the DB', async () => {
      await expect(
        service.login({ email: 'not-an-email', password: 'x' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(auth.verifyCredentials).not.toHaveBeenCalled();
    });
  });

  describe('register (invite only)', () => {
    it('creates an ADMIN when the invite token is valid', async () => {
      repo.consumeInvite.mockResolvedValue('invite-1');
      auth.createUser.mockResolvedValue('a2');
      const result = await service.register({
        name: 'A',
        email: 'a@x.com',
        password: 'secret1',
        token: 'raw',
      });
      expect(repo.consumeInvite).toHaveBeenCalledWith('raw');
      expect(auth.createUser).toHaveBeenCalledWith(
        'A',
        'a@x.com',
        'secret1',
        'ADMIN',
      );
      expect(result.accessToken).toBe('tok');
    });

    it('rejects an invalid/expired/used invite', async () => {
      repo.consumeInvite.mockResolvedValue(null);
      await expect(
        service.register({
          name: 'A',
          email: 'a@x.com',
          password: 'secret1',
          token: 'bad',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(auth.createUser).not.toHaveBeenCalled();
    });
  });

  describe('admin session (independent cookie)', () => {
    const res = {} as never;

    it('refresh delegates to AuthService with the ADMIN cookie', async () => {
      const result = await service.refresh('admin-refresh', res);
      expect(auth.refresh).toHaveBeenCalledWith(
        'admin-refresh',
        res,
        ADMIN_COOKIE,
      );
      expect(result.accessToken).toBe('refreshed');
    });

    it('logout delegates to AuthService with the ADMIN cookie', async () => {
      const result = await service.logout('admin-refresh', res);
      expect(auth.logout).toHaveBeenCalledWith(
        'admin-refresh',
        res,
        ADMIN_COOKIE,
      );
      expect(result).toEqual({ message: 'Logged out' });
    });
  });

  describe('updateUserStatus', () => {
    it('suspends another user and writes an audit log', async () => {
      repo.getUser.mockResolvedValue({ id: 'u2', role: 'USER' } as never);
      await service.updateUserStatus('a1', 'u2', { status: 'SUSPENDED' });
      expect(repo.updateUserStatus).toHaveBeenCalledWith('u2', 'SUSPENDED');
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'USER_SUSPENDED',
        'user',
        'u2',
      );
    });

    it('refuses to suspend the acting admin themselves', async () => {
      await expect(
        service.updateUserStatus('a1', 'a1', { status: 'SUSPENDED' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.updateUserStatus).not.toHaveBeenCalled();
    });

    it('throws 404 for an unknown user', async () => {
      repo.getUser.mockResolvedValue(null);
      await expect(
        service.updateUserStatus('a1', 'ghost', { status: 'SUSPENDED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an invalid status', async () => {
      await expect(
        service.updateUserStatus('a1', 'u2', { status: 'BANNED' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('updateUserRole', () => {
    it('refuses to demote the acting admin themselves', async () => {
      await expect(
        service.updateUserRole('a1', 'a1', { role: 'USER' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.updateUserRole).not.toHaveBeenCalled();
    });

    it('refuses to demote the last remaining admin', async () => {
      repo.getUser.mockResolvedValue({ id: 'a2', role: 'ADMIN' } as never);
      repo.countAdmins.mockResolvedValue(1);
      await expect(
        service.updateUserRole('a1', 'a2', { role: 'USER' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.updateUserRole).not.toHaveBeenCalled();
    });

    it('demotes an admin when another admin remains and logs it', async () => {
      repo.getUser.mockResolvedValue({ id: 'a2', role: 'ADMIN' } as never);
      repo.countAdmins.mockResolvedValue(2);
      await service.updateUserRole('a1', 'a2', { role: 'USER' });
      expect(repo.updateUserRole).toHaveBeenCalledWith('a2', 'USER');
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'USER_DEMOTED',
        'user',
        'a2',
      );
    });

    it('promotes a user to admin and logs it', async () => {
      repo.getUser.mockResolvedValue({ id: 'u2', role: 'USER' } as never);
      await service.updateUserRole('a1', 'u2', { role: 'ADMIN' });
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'USER_PROMOTED',
        'user',
        'u2',
      );
    });
  });

  describe('deleteUser', () => {
    it('refuses to delete the acting admin themselves', async () => {
      await expect(service.deleteUser('a1', 'a1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repo.deleteUser).not.toHaveBeenCalled();
    });

    it('refuses to delete the last remaining admin', async () => {
      repo.getUser.mockResolvedValue({ id: 'a2', role: 'ADMIN' } as never);
      repo.countAdmins.mockResolvedValue(1);
      await expect(service.deleteUser('a1', 'a2')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repo.deleteUser).not.toHaveBeenCalled();
    });

    it('deletes another user and logs it', async () => {
      repo.getUser.mockResolvedValue({ id: 'u2', role: 'USER' } as never);
      await service.deleteUser('a1', 'u2');
      expect(repo.deleteUser).toHaveBeenCalledWith('u2');
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'USER_DELETED',
        'user',
        'u2',
      );
    });
  });

  describe('deleteJob', () => {
    it('deletes an existing job and logs it', async () => {
      repo.getJob.mockResolvedValue({ id: 'j1' } as never);
      await service.deleteJob('a1', 'j1');
      expect(repo.deleteJob).toHaveBeenCalledWith('j1');
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'JOB_DELETED',
        'job',
        'j1',
      );
    });

    it('throws 404 for an unknown job', async () => {
      repo.getJob.mockResolvedValue(null);
      await expect(service.deleteJob('a1', 'ghost')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.deleteJob).not.toHaveBeenCalled();
    });
  });

  describe('createInvite', () => {
    it('returns the raw token once and never the hash', async () => {
      repo.createInvite.mockResolvedValue('raw-token');
      const result = await service.createInvite('a1', {});
      expect(result.token).toBe('raw-token');
      expect(repo.createInvite).toHaveBeenCalledWith('a1', expect.any(Date));
    });
  });

  describe('createUser (admin-only)', () => {
    it('creates a USER, logs USER_CREATED, and returns the safe row', async () => {
      auth.createUser.mockResolvedValue('u9');
      repo.getUser.mockResolvedValue({
        id: 'u9',
        role: 'USER',
        email: 'u@x.com',
      } as never);
      const result = await service.createUser('a1', {
        name: 'U',
        email: 'u@x.com',
        password: 'secret1',
        role: 'USER',
      });
      expect(auth.createUser).toHaveBeenCalledWith(
        'U',
        'u@x.com',
        'secret1',
        'USER',
      );
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'USER_CREATED',
        'user',
        'u9',
      );
      expect(result).toEqual({ id: 'u9', role: 'USER', email: 'u@x.com' });
    });

    it('creates an ADMIN and logs ADMIN_CREATED', async () => {
      auth.createUser.mockResolvedValue('a9');
      repo.getUser.mockResolvedValue({ id: 'a9', role: 'ADMIN' } as never);
      await service.createUser('a1', {
        name: 'A',
        email: 'a@x.com',
        password: 'secret1',
        role: 'ADMIN',
      });
      expect(auth.createUser).toHaveBeenCalledWith(
        'A',
        'a@x.com',
        'secret1',
        'ADMIN',
      );
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'ADMIN_CREATED',
        'user',
        'a9',
      );
    });

    it('rejects an invalid role without hitting the DB', async () => {
      await expect(
        service.createUser('a1', {
          name: 'A',
          email: 'a@x.com',
          password: 'secret1',
          role: 'SUPERUSER',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(auth.createUser).not.toHaveBeenCalled();
    });

    it('rejects a short password without hitting the DB', async () => {
      await expect(
        service.createUser('a1', {
          name: 'A',
          email: 'a@x.com',
          password: 'x',
          role: 'USER',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(auth.createUser).not.toHaveBeenCalled();
    });
  });

  describe('cover-letter template activation checklist (MVP4 Phase 4)', () => {
    const CL =
      '\\documentclass{letter}\\begin{document}{{fullName}} {{bodyText}}\\end{document}';

    it('activates a named template once it compiles', async () => {
      repo.createCvTemplate.mockResolvedValue({
        id: 't1',
        name: 'Formal',
      } as never);
      await service.createCvTemplate('a1', {
        name: 'Formal',
        latex_source: CL,
        template_type: 'cover_letter',
        is_active: true,
      });
      expect(previews.renderAdminPreview).toHaveBeenCalledWith(
        'a1:activate',
        CL,
        'cover_letter',
      );
      expect(repo.createCvTemplate).toHaveBeenCalled();
    });

    it('blocks activation with a placeholder name', async () => {
      await expect(
        service.createCvTemplate('a1', {
          name: 'Untitled',
          latex_source: CL,
          template_type: 'cover_letter',
          is_active: true,
        }),
      ).rejects.toThrow(/real name/);
      expect(repo.createCvTemplate).not.toHaveBeenCalled();
    });

    it('blocks activation when the template does not compile, showing the error', async () => {
      previews.renderAdminPreview.mockRejectedValueOnce(
        new BadRequestException({
          message: 'LaTeX compile failed',
          latexError: { line: 4, message: 'Undefined control sequence' },
        }),
      );
      await expect(
        service.createCvTemplate('a1', {
          name: 'Formal',
          latex_source: CL,
          template_type: 'cover_letter',
          is_active: true,
        }),
      ).rejects.toThrow(/line 4: Undefined control sequence/);
      expect(repo.createCvTemplate).not.toHaveBeenCalled();
    });

    it('lets an inactive draft be saved without compiling', async () => {
      repo.createCvTemplate.mockResolvedValue({ id: 't1' } as never);
      await service.createCvTemplate('a1', {
        name: 'Draft',
        latex_source: CL,
        template_type: 'cover_letter',
        is_active: false,
      });
      expect(previews.renderAdminPreview).not.toHaveBeenCalled();
    });

    it('re-checks when an inactive template is switched on', async () => {
      repo.getCvTemplate.mockResolvedValue({
        id: 't1',
        name: 'Untitled',
        latex_source: CL,
        is_active: false,
        template_type: 'cover_letter',
      } as never);
      await expect(
        service.updateCvTemplate('a1', 't1', { is_active: true }),
      ).rejects.toThrow(/real name/);
      expect(repo.updateCvTemplate).not.toHaveBeenCalled();
    });
  });

  describe('CV templates', () => {
    it('creates a template, audits it and returns the stored row', async () => {
      repo.createCvTemplate.mockResolvedValue({
        id: 't1',
        name: 'Classic',
      } as never);
      const result = await service.createCvTemplate('a1', {
        name: 'Classic',
        latex_source: '{{fullName}}',
      });
      expect(repo.createCvTemplate).toHaveBeenCalledWith(
        {
          name: 'Classic',
          latex_source: '{{fullName}}',
          language: 'en',
          is_active: true,
          template_type: 'cv',
        },
        'a1',
      );
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'CV_TEMPLATE_CREATED',
        'cv_template',
        't1',
      );
      expect(result).toEqual({ id: 't1', name: 'Classic' });
    });

    it('rejects a template with an unknown placeholder', async () => {
      await expect(
        service.createCvTemplate('a1', {
          name: 'Bad',
          latex_source: '{{user_email}}',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.createCvTemplate).not.toHaveBeenCalled();
    });

    it('rejects a template embedding a dangerous LaTeX primitive', async () => {
      await expect(
        service.createCvTemplate('a1', {
          name: 'Bad',
          latex_source: '\\input{/etc/passwd}',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.createCvTemplate).not.toHaveBeenCalled();
    });

    it('rejects an empty patch', async () => {
      repo.getCvTemplate.mockResolvedValue({ id: 't1' } as never);
      await expect(
        service.updateCvTemplate('a1', 't1', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.updateCvTemplate).not.toHaveBeenCalled();
    });

    it('updates a template without re-validating latex when only the name changes', async () => {
      repo.getCvTemplate.mockResolvedValue({
        id: 't1',
        template_type: 'cv',
      } as never);
      repo.updateCvTemplate.mockResolvedValue({
        id: 't1',
        name: 'Renamed',
      } as never);
      const result = await service.updateCvTemplate('a1', 't1', {
        name: 'Renamed',
      });
      expect(repo.updateCvTemplate).toHaveBeenCalledWith('t1', {
        name: 'Renamed',
        template_type: 'cv',
      });
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'CV_TEMPLATE_UPDATED',
        'cv_template',
        't1',
      );
      expect(result).toEqual({ id: 't1', name: 'Renamed' });
    });

    it('validates latex on update and 404s for an unknown template', async () => {
      repo.getCvTemplate.mockResolvedValue(null);
      await expect(
        service.updateCvTemplate('a1', 'missing', {
          latex_source: '\\write18{id}',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.updateCvTemplate).not.toHaveBeenCalled();
    });

    it('rejects invalid latex on update for existing template', async () => {
      repo.getCvTemplate.mockResolvedValue({
        id: 't1',
        latex_source: '{{fullName}}',
      } as never);
      await expect(
        service.updateCvTemplate('a1', 't1', {
          latex_source: '\\write18{id}',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.updateCvTemplate).not.toHaveBeenCalled();
    });

    it('rejects invalid patch', async () => {
      repo.getCvTemplate.mockResolvedValue({ id: 't1' } as never);
      await expect(
        service.updateCvTemplate('a1', 't1', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.updateCvTemplate).not.toHaveBeenCalled();
    });

    it('lists templates including inactive ones when asked', async () => {
      await service.listCvTemplates({ include_inactive: 'true' });
      expect(repo.listCvTemplates).toHaveBeenCalledWith(true);
      await service.listCvTemplates({});
      expect(repo.listCvTemplates).toHaveBeenCalledWith(false);
    });

    it('previews a template with sample data, escaped values and an image', async () => {
      const result = await service.previewCvTemplate('a1', {
        latex_source: 'Name: {{fullName}}\\ Contact: {{email}}',
      });
      expect(result.placeholders).toEqual(['fullName', 'email']);
      expect(result.latex).not.toContain('{{');
      expect(result.latex).toContain('Ada Lovelace');
      // The image is rendered through the same sandbox path and returned inline.
      expect(previews.renderAdminPreview).toHaveBeenCalledWith(
        'a1',
        'Name: {{fullName}}\\ Contact: {{email}}',
        'cv',
      );
      expect(result.image).toBe(
        `data:image/png;base64,${Buffer.from('png-bytes').toString('base64')}`,
      );
      expect(result.error).toBeNull();
    });

    it('keeps the merged source but reports a null image when the sandbox is down', async () => {
      previews.renderAdminPreview.mockRejectedValue(
        new ServiceUnavailableException(
          'Live preview is unavailable right now.',
        ),
      );
      const result = await service.previewCvTemplate('a1', {
        latex_source: 'Name: {{fullName}}',
      });
      expect(result.placeholders).toEqual(['fullName']);
      expect(result.latex).toContain('Ada Lovelace');
      expect(result.image).toBeNull();
      expect(result.error).toBe('Live preview is unavailable right now.');
    });

    // The editor marks the failing line from this; the raw pdflatex log is never
    // part of the response, only the summarizer's line number and message.
    it('returns the failing line so the editor can mark it', async () => {
      previews.renderAdminPreview.mockRejectedValue(
        new UnprocessableEntityException({
          message: 'Unknown LaTeX command.',
          error: 'Unprocessable Entity',
          latexError: { line: 12, message: 'Unknown LaTeX command.' },
        }),
      );

      const result = await service.previewCvTemplate('a1', {
        latex_source: 'Name: {{fullName}}',
      });

      expect(result.latexError).toEqual({
        line: 12,
        message: 'Unknown LaTeX command.',
      });
      expect(result.error).toBe('Unknown LaTeX command.');
    });

    it('reports no line for failures that are not about the source', async () => {
      previews.renderAdminPreview.mockRejectedValue(
        new ServiceUnavailableException(
          'Live preview is unavailable right now.',
        ),
      );
      const result = await service.previewCvTemplate('a1', {
        latex_source: 'Name: {{fullName}}',
      });
      expect(result.latexError).toBeNull();
    });

    it('lets a superseded preview propagate its 409 instead of degrading', async () => {
      previews.renderAdminPreview.mockRejectedValue(
        new PreviewSupersededException(),
      );
      await expect(
        service.previewCvTemplate('a1', { latex_source: 'Name: {{fullName}}' }),
      ).rejects.toBeInstanceOf(PreviewSupersededException);
    });

    it('rejects an invalid preview payload', async () => {
      await expect(service.previewCvTemplate('a1', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.previewCvTemplate('a1', { latex_source: '{{nope}}' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(previews.renderAdminPreview).not.toHaveBeenCalled();
    });

    it('404s when getting or deleting an unknown template', async () => {
      repo.getCvTemplate.mockResolvedValue(null);
      await expect(service.getCvTemplate('nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.deleteCvTemplate('a1', 'nope'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.deleteCvTemplate).not.toHaveBeenCalled();
    });

    it('deletes an existing template and audits it', async () => {
      repo.getCvTemplate.mockResolvedValue({ id: 't1' } as never);
      const result = await service.deleteCvTemplate('a1', 't1');
      expect(repo.deleteCvTemplate).toHaveBeenCalledWith('t1');
      expect(repo.writeAuditLog).toHaveBeenCalledWith(
        'a1',
        'CV_TEMPLATE_DELETED',
        'cv_template',
        't1',
      );
      expect(result).toEqual({ deleted: true });
    });

    it('refuses to delete a template that produced generated CVs', async () => {
      repo.getCvTemplate.mockResolvedValue({ id: 't1' } as never);
      repo.countGeneratedCvsForTemplate.mockResolvedValue(2);
      await expect(service.deleteCvTemplate('a1', 't1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repo.deleteCvTemplate).not.toHaveBeenCalled();
    });

    it('exposes the documented placeholder set with field metadata', () => {
      const { placeholders } = service.getCvTemplatePlaceholders();
      expect(placeholders.map((p) => p.token)).toContain('{{fullName}}');
      expect(placeholders).toHaveLength(13);
      // Each entry documents the field for the admin editor, and flags the
      // multi-line ones (each line becomes its own line in the PDF).
      const experience = placeholders.find((p) => p.name === 'experience');
      expect(experience).toMatchObject({
        token: '{{experience}}',
        label: 'Experience',
        multiline: true,
      });
      expect(experience?.hint.length).toBeGreaterThan(0);
      expect(placeholders.find((p) => p.name === 'email')).toMatchObject({
        multiline: false,
      });
    });
  });
});
