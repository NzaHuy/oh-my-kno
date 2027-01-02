import type { DIFFICULTY_LEVELS, QUESTION_TYPES, QuizParseCode } from './constants';

export type QuestionType = (typeof QUESTION_TYPES)[number];
export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export interface ParsedQuizOption {
  id: string;
  text: string;
}

export interface ParsedSourceDocument {
  documentId?: string;
  documentTitle: string;
}

export interface ParsedSourceRef {
  documentId?: string;
  documentTitle: string;
  section?: string;
  page?: number;
}

export interface ParsedQuestion {
  id?: string;
  type: QuestionType;
  prompt: string;
  options: ParsedQuizOption[];
  correctOptionIds: string[];
  explanation?: string;
  difficulty?: DifficultyLevel;
  sourceRef?: ParsedSourceRef;
}

export interface ParsedQuizSet {
  schemaVersion: 1;
  id?: string;
  title: string;
  description?: string;
  tags: string[];
  sourceDocument?: ParsedSourceDocument;
  questions: ParsedQuestion[];
}

export type DiagnosticSeverity = 'error' | 'warning';

export type DiagnosticMeta = Record<string, string | number | boolean>;

export interface ParseDiagnostic {
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  severity: DiagnosticSeverity;
  code: QuizParseCode;
  message: string;
  field?: string;
  meta?: DiagnosticMeta;
}

export interface QuizParseStats {
  totalBlocks: number;
  validQuestions: number;
  invalidQuestions: number;
  totalErrors: number;
  totalWarnings: number;
  truncatedErrors: boolean;
  truncatedWarnings: boolean;
}

export interface QuizParseResult {
  format: 'json' | 'md';
  valid: boolean;
  canImport: boolean;
  quizSet: ParsedQuizSet | null;
  errors: ParseDiagnostic[];
  warnings: ParseDiagnostic[];
  stats: QuizParseStats;
}

export interface MarkdownParseOptions {
  filename?: string;
}
