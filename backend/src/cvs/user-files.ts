import { Logger } from '@nestjs/common';
import { unlink } from 'fs/promises';
import { join } from 'path';
import { generatedCvDir } from '../latex/latex-build.service';

// Uploaded CVs are stored as <cv id>.<pdf|docx> here. CvsService reads the
// same function, so there is one source of truth for the path.
export function cvUploadsDir(): string {
  return join(process.cwd(), 'uploads', 'cvs');
}

export interface UserFiles {
  uploadedCvIds: string[];
  generatedIds: string[];
}

type Queryable = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
};

const logger = new Logger('UserFiles');

/**
 * ON DELETE CASCADE removes a user's rows but not their files on disk. Collect
 * the file ids BEFORE deleting the user row (afterwards they are gone), then
 * pass them to removeUserFiles once the delete has succeeded.
 */
export async function collectUserFiles(
  db: Queryable,
  userId: string,
): Promise<UserFiles> {
  const result = await db.query(
    `SELECT 'cv' AS kind, id FROM cvs WHERE user_id = $1
     UNION ALL SELECT 'generated', id FROM generated_cvs WHERE user_id = $1
     UNION ALL SELECT 'generated', id FROM generated_cover_letters WHERE user_id = $1`,
    [userId],
  );
  const rows = result.rows as { kind: string; id: string }[];
  return {
    uploadedCvIds: rows.filter((r) => r.kind === 'cv').map((r) => r.id),
    generatedIds: rows.filter((r) => r.kind === 'generated').map((r) => r.id),
  };
}

export async function removeUserFiles(files: UserFiles): Promise<void> {
  const paths = [
    ...files.uploadedCvIds.flatMap((id) =>
      ['pdf', 'docx'].map((ext) => join(cvUploadsDir(), `${id}.${ext}`)),
    ),
    ...files.generatedIds.map((id) => join(generatedCvDir(), `${id}.pdf`)),
  ];
  for (const path of paths) {
    try {
      await unlink(path);
    } catch (err) {
      // A file that never existed (e.g. the other extension) is expected;
      // anything else is logged so orphaned files are noticed.
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        logger.warn(`Could not remove a user file (${code ?? 'unknown'})`);
      }
    }
  }
}
