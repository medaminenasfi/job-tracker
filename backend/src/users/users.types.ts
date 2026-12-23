export type UserRole = 'USER' | 'ADMIN';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED';

// Shape of a `users` row. Queries select subsets, so callers narrow with Pick<>.
export type UserRow = {
  id: string;
  name: string;
  email: string;
  password_hash: string | null;
  role: UserRole;
  account_status: AccountStatus;
  google_id: string | null;
  avatar_url: string | null;
  auth_provider: string;
  created_at: Date;
  last_login_at: Date | null;
  ai_calls_this_month: number;
  ai_calls_reset_at: Date | null;
};
