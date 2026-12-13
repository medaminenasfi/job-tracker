import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private pool: Pool;

  constructor() {
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
    });
  }

  async onModuleInit() {
    await this.pool.connect();
    await this.initSchema();
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  get query() {
    return this.pool.query.bind(this.pool);
  }

  private async initSchema() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        email text UNIQUE NOT NULL,
        password_hash text NOT NULL,
        created_at timestamptz DEFAULT now()
      );

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'job_status') THEN
          CREATE TYPE job_status AS ENUM (
            'SAVED', 'APPLIED', 'ACCEPTED', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN'
          );
        END IF;
      END
      $$;

      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'job_status' AND e.enumlabel = 'SCREENING'
        ) AND NOT EXISTS (
          SELECT 1 FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'job_status' AND e.enumlabel = 'ACCEPTED'
        ) THEN
          ALTER TYPE job_status RENAME VALUE 'SCREENING' TO 'ACCEPTED';
        END IF;
      END
      $$;

      CREATE TABLE IF NOT EXISTS jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
        title text NOT NULL,
        company text NOT NULL,
        location text,
        url text,
        source text,
        description text,
        salary text,
        employment_type text,
        status job_status NOT NULL DEFAULT 'SAVED',
        notes text,
        saved_at timestamptz DEFAULT now(),
        applied_at timestamptz,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now()
      );

      ALTER TABLE jobs ALTER COLUMN status TYPE text USING status::text;

      CREATE TABLE IF NOT EXISTS job_statuses (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
        name text NOT NULL,
        color text NOT NULL DEFAULT 'slate',
        position integer NOT NULL DEFAULT 0,
        is_default boolean NOT NULL DEFAULT false,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now(),
        UNIQUE (user_id, name)
      );
      CREATE INDEX IF NOT EXISTS idx_job_statuses_user_id ON job_statuses(user_id);

      INSERT INTO job_statuses (user_id, name, color, position, is_default)
      SELECT u.id, defaults.name, defaults.color, defaults.position, true
      FROM users u
      CROSS JOIN (VALUES
        ('SAVED', 'sky', 0), ('APPLIED', 'blue', 1), ('ACCEPTED', 'violet', 2),
        ('INTERVIEW', 'amber', 3), ('OFFER', 'emerald', 4), ('REJECTED', 'rose', 5),
        ('WITHDRAWN', 'slate', 6)
      ) AS defaults(name, color, position)
      WHERE NOT EXISTS (
        SELECT 1 FROM job_statuses s
        WHERE s.user_id = u.id AND lower(s.name) = lower(defaults.name)
      );

      UPDATE jobs SET status = 'ACCEPTED'::job_status
       WHERE status::text = 'SCREENING';

      CREATE INDEX IF NOT EXISTS idx_jobs_user_id ON jobs(user_id);

      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS match_score int;
      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS match_skills_matched text[];
      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS match_skills_missing text[];
      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS match_computed_at timestamptz;

      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS follow_up_at timestamptz;
      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS follow_up_sent boolean DEFAULT false;

      CREATE TABLE IF NOT EXISTS notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
        job_id uuid REFERENCES jobs(id) ON DELETE CASCADE,
        type text NOT NULL,
        body text NOT NULL,
        read boolean NOT NULL DEFAULT false,
        created_at timestamptz DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_user_url ON jobs(user_id, url) WHERE url IS NOT NULL;

      -- Multiple managed notes per job. Each note belongs to both a job and its
      -- user (denormalized user_id so ownership checks never need a join and
      -- rows cannot be orphaned if a job is deleted).
      CREATE TABLE IF NOT EXISTS job_notes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        job_id uuid REFERENCES jobs(id) ON DELETE CASCADE NOT NULL,
        user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
        body text NOT NULL,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_job_notes_job_id ON job_notes(job_id);
      CREATE INDEX IF NOT EXISTS idx_job_notes_user_id ON job_notes(user_id);

      -- One-time backfill: fold each legacy single jobs.notes value into job_notes
      -- so notes saved before the multi-note manager still show up in it. The
      -- NOT EXISTS guard makes this idempotent (a no-op once migrated), and the
      -- follow-up UPDATE clears the legacy column only where a row was copied.
      INSERT INTO job_notes (job_id, user_id, body)
      SELECT j.id, j.user_id, trim(j.notes)
        FROM jobs j
       WHERE j.notes IS NOT NULL
         AND trim(j.notes) <> ''
         AND NOT EXISTS (SELECT 1 FROM job_notes n WHERE n.job_id = j.id);

      UPDATE jobs SET notes = NULL
       WHERE notes IS NOT NULL
         AND trim(notes) <> ''
         AND EXISTS (SELECT 1 FROM job_notes n WHERE n.job_id = jobs.id);

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
        token_hash text NOT NULL,
        expires_at timestamptz NOT NULL,
        created_at timestamptz DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash);

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
          CREATE TYPE user_role AS ENUM ('USER', 'ADMIN');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'account_status') THEN
          CREATE TYPE account_status AS ENUM ('ACTIVE', 'SUSPENDED');
        END IF;
      END
      $$;

      -- ADD COLUMN IF NOT EXISTS so already-provisioned user tables gain the
      -- admin columns without a destructive migration.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS role user_role NOT NULL DEFAULT 'USER';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status account_status NOT NULL DEFAULT 'ACTIVE';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;

      -- Google sign-in (Phase 9): google_id/avatar_url/auth_provider, and a
      -- nullable password_hash so Google-only users can exist without a password.
      -- The partial unique index enforces one account per Google id while allowing
      -- many NULLs (local-only users).
      ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id text;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url text;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'local';
      ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS admin_invites (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        token_hash text UNIQUE NOT NULL,
        created_by uuid REFERENCES users(id),
        expires_at timestamptz NOT NULL,
        used_at timestamptz
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id uuid REFERENCES users(id),
        action text NOT NULL,
        target_type text,
        target_id uuid,
        created_at timestamptz DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES users(id) ON DELETE CASCADE NOT NULL,
        token_hash text UNIQUE NOT NULL,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_hash ON password_reset_tokens(token_hash);
      CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id);

      ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_calls_this_month int NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_calls_reset_at timestamptz;

      CREATE TABLE IF NOT EXISTS user_profiles (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        headline text,
        years_experience int,
        skills text[],
        bio text,
        updated_at timestamptz DEFAULT now()
      );
    `);

    // MVP3 Phase 1 — CV upload & text extraction. jobs.cv_id references the
    // CV the application was submitted with; SET NULL keeps jobs intact
    // when a CV is deleted.
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS cvs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label text NOT NULL,
        source text NOT NULL DEFAULT 'uploaded',
        file_url text,
        parsed_text text,
        is_default boolean NOT NULL DEFAULT false,
        created_at timestamptz DEFAULT now()
      );

      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS cv_id uuid REFERENCES cvs(id) ON DELETE SET NULL;

      ALTER TABLE cvs ADD COLUMN IF NOT EXISTS structured_data jsonb;
      ALTER TABLE cvs ADD COLUMN IF NOT EXISTS parse_method text;
      ALTER TABLE cvs ADD COLUMN IF NOT EXISTS parse_status text NOT NULL DEFAULT 'pending';
      ALTER TABLE cvs ADD COLUMN IF NOT EXISTS parsed_at timestamptz;
    `);

    // MVP3 Phase 3 — admin-authored LaTeX templates. latex_source is only ever
    // written through ADMIN-guarded endpoints; `language` is reserved for
    // MVP7's localisation of the template gallery.
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS cv_templates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        description text,
        preview_image_url text,
        latex_source text NOT NULL,
        language text NOT NULL DEFAULT 'en',
        is_active boolean NOT NULL DEFAULT true,
        created_by uuid REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamptz DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS idx_cv_templates_is_active ON cv_templates(is_active);
    `);

    // MVP3 Phase 4 — one row per requested PDF build. `field_values` holds the
    // user's escaped-at-compile-time values; the LaTeX source stays on the
    // template, never on the build.
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS generated_cvs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_id uuid NOT NULL REFERENCES cv_templates(id) ON DELETE RESTRICT,
        field_values jsonb NOT NULL,
        pdf_url text,
        status text NOT NULL DEFAULT 'queued',
        error_message text,
        created_at timestamptz DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS idx_generated_cvs_user_id ON generated_cvs(user_id, created_at DESC);
    `);

    // MVP4 Phase 1 — cover letter drafts stored per job
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS cover_letters (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        content text NOT NULL,
        generated_at timestamptz DEFAULT now(),
        edited boolean DEFAULT false
      );
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_cover_letters_job_id ON cover_letters(job_id);
    `);

    // MVP4 Phase 1 (9-phase redesign) — evolve cover_letters from a job-attached
    // AI draft into a first-class artifact: it can exist standalone, be filled
    // manually or by AI, carry the 8 template fields, and keep a prior version
    // so a regenerate can be undone. ADDITIVE ONLY — no existing column is
    // dropped or rewritten, and existing rows keep all their current values.
    await this.pool.query(`
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id) ON DELETE CASCADE;
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS title text;
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'ai' CHECK (source IN ('ai', 'manual'));
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS template_id uuid REFERENCES cv_templates(id) ON DELETE SET NULL;
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS fields jsonb NOT NULL DEFAULT '{}';
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS body_text text NOT NULL DEFAULT '';
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS previous_content text;
      ALTER TABLE cover_letters ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
    `);

    // A cover letter may now exist without a job. Existing rows keep their job_id.
    await this.pool.query(`
      ALTER TABLE cover_letters ALTER COLUMN job_id DROP NOT NULL;
    `);

    // Manual letters carry their prose in body_text and may leave content empty,
    // so content keeps its NOT NULL constraint but gains a safe default.
    await this.pool.query(`
      ALTER TABLE cover_letters ALTER COLUMN content SET DEFAULT '';
    `);

    // Backfill ownership for pre-existing rows from their job. This only fills
    // the NEW user_id column (never touches existing data); rows whose job is
    // already gone simply stay NULL and are ignored by user-scoped queries.
    await this.pool.query(`
      UPDATE cover_letters cl SET user_id = j.user_id
      FROM jobs j WHERE cl.user_id IS NULL AND cl.job_id = j.id;
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_cover_letters_user_id ON cover_letters(user_id, generated_at DESC);
    `);

    // MVP4 Phase 2 — template_type for cv vs cover_letter templates
    await this.pool.query(`
      ALTER TABLE cv_templates ADD COLUMN IF NOT EXISTS template_type text NOT NULL DEFAULT 'cv'
      CHECK (template_type IN ('cv', 'cover_letter'));
    `);

    // MVP4 Phase 3 — which cover letter was used for this application.
    await this.pool.query(`
      ALTER TABLE jobs ADD COLUMN IF NOT EXISTS cover_letter_id uuid REFERENCES cover_letters(id) ON DELETE SET NULL;
    `);

    // MVP4 Phase 2 — generated cover letters (sibling to generated_cvs)
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS generated_cover_letters (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_id uuid NOT NULL REFERENCES cv_templates(id) ON DELETE RESTRICT,
        field_values jsonb NOT NULL,
        pdf_url text,
        status text NOT NULL DEFAULT 'queued',
        error_message text,
        created_at timestamptz DEFAULT now()
      );
    `);

    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_generated_cover_letters_user_id ON generated_cover_letters(user_id, created_at DESC);
    `);
  }
}
