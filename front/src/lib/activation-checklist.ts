// What has to be true before a template is offered to users.
//
// Why a checklist rather than a single "you can't activate yet" error: an admin
// pressing Activate and getting nothing back has no idea what to fix. Every
// reason is listed at once, so one pass through the editor is enough.
//
// The three requirements are ordered by how cheap they are to notice, and each
// carries its own missing-item detail — "uses unknown placeholders: projects,
// languages" tells the admin which tokens to fix, where a bare "invalid
// placeholders" would not.

/**
 * The placeholder set the API documents per template type. Each mirrors the
 * backend's single source of truth (CV_TEMPLATE_FIELD_META /
 * COVER_LETTER_FIELD_META), so a token the matching builder fills is accepted
 * and anything else is flagged. Keeping them separate means a CV template is
 * not told to drop {{profile}} just because a cover letter has no such field,
 * and vice-versa.
 */
const DOCUMENTED_PLACEHOLDERS: Record<TemplateType, Set<string>> = {
  cv: new Set([
    'fullName',
    'headline',
    'profile',
    'email',
    'phone',
    'links',
    'experience',
    'education',
    'certificates',
    'skills',
  ]),
  cover_letter: new Set([
    'fullName',
    'headline',
    'email',
    'phone',
    'date',
    'companyName',
    'recipientName',
    'bodyText',
  ]),
};

/** Which template type a checklist is being evaluated for. */
export type TemplateType = 'cv' | 'cover_letter';

/** Matches `{{name}}`, tolerating the internal whitespace TeX authoring uses. */
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

/** Every distinct placeholder token in a template source, in source order. */
export function templatePlaceholders(source: string): string[] {
  // Array.from rather than a spread: the project targets ES5, where spreading
  // an iterator is a compile error.
  const found: string[] = [];
  const seen = new Set<string>();
  PLACEHOLDER_RE.lastIndex = 0;
  let match = PLACEHOLDER_RE.exec(source);
  while (match) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      found.push(name);
    }
    match = PLACEHOLDER_RE.exec(source);
  }
  return found;
}

/** Placeholders the API does not document for this type, in source order. */
export function undocumentedPlaceholders(
  source: string,
  type: TemplateType = 'cv',
): string[] {
  const documented = DOCUMENTED_PLACEHOLDERS[type];
  return templatePlaceholders(source).filter((name) => !documented.has(name));
}

export interface ActivationChecklist {
  /** Requirements met, in the order they are displayed. */
  met: string[];
  /** Everything still blocking activation, phrased as instructions. */
  missing: string[];
}

/**
 * Evaluates the pre-activation requirements for a template.
 *
 * @param name            The name users will see in the gallery.
 * @param source          The LaTeX source as authored.
 * @param compiledOk      Whether a Preview has compiled this exact source
 *                         successfully at least once in this session. A template
 *                         that never rendered may reference a package the
 *                         sandbox lacks, so it must not be activated blind.
 * @param type            Which placeholder set to validate against. A cover
 *                         letter and a CV document different fields, so the
 *                         "documented placeholders" check must know which one
 *                         this template is.
 */
export function activationChecklist(
  name: string,
  source: string,
  compiledOk: boolean,
  type: TemplateType = 'cv',
): ActivationChecklist {
  const met: string[] = [];
  const missing: string[] = [];

  if (name.trim()) {
    met.push('Has a name');
  } else {
    missing.push('Give it a name users will recognise in the gallery.');
  }

  if (compiledOk) {
    met.push('Preview compiles');
  } else {
    missing.push('Save a preview that compiles before activating.');
  }

  const unknown = undocumentedPlaceholders(source, type);
  if (unknown.length === 0) {
    met.push('Uses only documented placeholders');
  } else {
    const list = unknown.map((name) => `{{${name}}}`).join(', ');
    missing.push(
      `Replace the undocumented placeholder${unknown.length === 1 ? '' : 's'}: ${list}.`,
    );
  }

  return { met, missing };
}