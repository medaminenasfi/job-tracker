// Shape of a `jobs` row as returned by `SELECT *` / `RETURNING *`.
export type JobRow = {
  id: string;
  user_id: string;
  title: string;
  company: string;
  location: string | null;
  url: string | null;
  source: string | null;
  description: string | null;
  salary: string | null;
  employment_type: string | null;
  status: string;
  notes: string | null;
  saved_at: Date | null;
  applied_at: Date | null;
  created_at: Date;
  updated_at: Date;
  match_score: number | null;
  match_skills_matched: string[] | null;
  match_skills_missing: string[] | null;
  match_computed_at: Date | null;
  follow_up_at: Date | null;
  follow_up_sent: boolean | null;
  cv_id: string | null;
  cover_letter_id: string | null;
};
