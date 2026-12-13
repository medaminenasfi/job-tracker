// The shipped example cover-letter template (MVP4).
//
// Mirrors EXAMPLE_CV_TEMPLATE's guarantees: it only uses packages on the backend
// allowlist and only the 8 documented cover-letter placeholders, and {{bodyText}}
// sits in normal paragraph context (never inside a list, where a multi-line value
// cannot expand). Offered as the admin editor's starting point and "Insert
// example" action when Template type = "Cover letter".
//
// String.raw keeps every backslash literal — a normal template literal would
// silently eat the LaTeX escapes.
export const EXAMPLE_COVER_LETTER_TEMPLATE = String.raw`\documentclass[11pt,a4paper]{article}

% --- Packages (all on the sandbox allowlist) -------------------------------
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage[margin=2.2cm]{geometry}
\usepackage{xcolor}
\usepackage{parskip}
\usepackage[colorlinks=true,linkcolor=accent,urlcolor=accent]{hyperref}

\definecolor{accent}{HTML}{2563EB}

\pagestyle{empty}

\begin{document}

% --- Sender block ------------------------------------------------------------
{\LARGE\bfseries {{fullName}}\par}
\vspace{1pt}
{\color{accent} {{headline}}\par}
\vspace{2pt}
{{email}} \quad {{phone}}

\vspace{6pt}
{\color{accent}\hrule height 0.8pt}
\vspace{10pt}

% --- Date --------------------------------------------------------------------
{{date}}

\vspace{14pt}

% --- Recipient block ---------------------------------------------------------
{{companyName}}\par
Attn: {{recipientName}}

\vspace{12pt}

% --- Body: each newline becomes its own line in the PDF ----------------------
{{bodyText}}

\end{document}
`;
