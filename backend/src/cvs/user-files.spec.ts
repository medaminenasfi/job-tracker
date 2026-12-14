import { join } from 'path';

const unlinkMock = jest.fn<Promise<void>, [string]>();
jest.mock('fs/promises', () => ({
  unlink: (path: string) => unlinkMock(path),
}));

import { collectUserFiles, removeUserFiles } from './user-files';

describe('user file cleanup on account deletion', () => {
  beforeEach(() => unlinkMock.mockReset().mockResolvedValue(undefined));

  it('collects uploaded CV ids and generated PDF ids for that user only', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        { kind: 'cv', id: 'cv1' },
        { kind: 'generated', id: 'g1' },
        { kind: 'generated', id: 'gl1' },
      ],
    });
    const files = await collectUserFiles({ query }, 'u1');
    expect(files).toEqual({
      uploadedCvIds: ['cv1'],
      generatedIds: ['g1', 'gl1'],
    });
    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM cvs WHERE user_id = $1');
    expect(sql).toContain('FROM generated_cvs WHERE user_id = $1');
    expect(sql).toContain('FROM generated_cover_letters WHERE user_id = $1');
    expect(values).toEqual(['u1']);
  });

  it('removes both possible upload files and every generated PDF', async () => {
    await removeUserFiles({ uploadedCvIds: ['cv1'], generatedIds: ['g1'] });
    const paths = unlinkMock.mock.calls.map(([p]) => p);
    expect(paths).toEqual([
      expect.stringContaining(join('uploads', 'cvs', 'cv1.pdf')),
      expect.stringContaining(join('uploads', 'cvs', 'cv1.docx')),
      expect.stringContaining(join('uploads', 'generated', 'g1.pdf')),
    ]);
  });

  it('keeps going when files are missing or cannot be removed', async () => {
    unlinkMock
      .mockRejectedValueOnce(
        Object.assign(new Error('gone'), { code: 'ENOENT' }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('denied'), { code: 'EACCES' }),
      );
    await expect(
      removeUserFiles({ uploadedCvIds: ['cv1'], generatedIds: ['g1'] }),
    ).resolves.toBeUndefined();
    expect(unlinkMock).toHaveBeenCalledTimes(3);
  });

  it('does nothing for a user without files', async () => {
    await removeUserFiles({ uploadedCvIds: [], generatedIds: [] });
    expect(unlinkMock).not.toHaveBeenCalled();
  });
});
