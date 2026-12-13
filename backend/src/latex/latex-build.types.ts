// Type definitions for the LaTeX build service

// Build status enum
export type BuildStatus = 'queued' | 'compiling' | 'ready' | 'failed';

// Row types for database queries
export type GeneratedCvRow = {
  id: string;
  user_id: string;
  template_id: string;
  field_values: Record<string, string>;
  pdf_url: string | null;
  status: 'queued' | 'compiling' | 'ready' | 'failed';
  error_message: string | null;
  created_at: string;
};

export type GeneratedCoverLetterRow = {
  id: string;
  user_id: string;
  template_id: string;
  field_values: Record<string, string>;
  pdf_url: string | null;
  status: 'queued' | 'compiling' | 'ready' | 'failed';
  error_message: string | null;
  created_at: string;
};

export type BuildTemplate = {
  id: string;
  name: string;
  latex_source: string;
};

export type CvTemplateSummary = {
  id: string;
  name: string;
  description: string | null;
  preview_image_url: string | null;
  language: string;
};
