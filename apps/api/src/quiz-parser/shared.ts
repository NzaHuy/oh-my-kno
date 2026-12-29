import {
  DIFFICULTY_LEVELS,
  QUESTION_TYPES,
  QUIZ_PARSER_LIMITS,
  QUIZ_PARSE_CODES,
  UUID_PATTERN,
  type QuizParseCode,
} from './constants';
import type {
  DiagnosticMeta,
  DifficultyLevel,
  ParseDiagnostic,
  ParsedQuizSet,
  QuestionType,
  QuizParseResult,
} from './types';

export function normalizeTag(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function normalizeTagKey(raw: string): string {
  return normalizeTag(raw).toLowerCase();
}

export function deduplicateTags(rawTags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of rawTags) {
    const normalized = normalizeTag(raw);
    if (normalized.length === 0) {
      continue;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(normalized);
  }

  return result;
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isQuestionType(value: string): value is QuestionType {
  return (QUESTION_TYPES as readonly string[]).includes(value);
}

export function isDifficultyLevel(value: string): value is DifficultyLevel {
  return (DIFFICULTY_LEVELS as readonly string[]).includes(value);
}

export function isTrueFalseOptionPair(options: readonly { text: string }[]): boolean {
  if (options.length !== 2) {
    return false;
  }
  const first = (options[0]?.text ?? '').normalize('NFC').trim().toLowerCase();
  const second = (options[1]?.text ?? '').normalize('NFC').trim().toLowerCase();

  return (
    (first === 'true' && second === 'false') ||
    (first === 'false' && second === 'true') ||
    (first === 'đúng' && second === 'sai') ||
    (first === 'sai' && second === 'đúng')
  );
}

export function inferQuestionType(
  options: readonly { text: string }[],
  correctCount: number,
): QuestionType {
  if (correctCount >= 2) {
    return 'multiple_choice';
  }
  if (correctCount === 1 && isTrueFalseOptionPair(options)) {
    return 'true_false';
  }
  return 'single_choice';
}

export function normalizeLineEndings(raw: string): string {
  const withoutBom = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  return withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function findNullByteLocation(text: string): { line: number; column: number } | null {
  const index = text.indexOf('\u0000');
  if (index === -1) {
    return null;
  }
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: index - lastNewline };
}

export function checkPayloadBytes(raw: string): number {
  return Buffer.byteLength(raw, 'utf8');
}

export function slugifyVietnamese(input: string): string {
  return input
    .normalize('NFC')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

export function buildQuizExportFilename(title: string, format: 'json' | 'md'): string {
  const slug = slugifyVietnamese(title) || 'quiz-set';
  return `${slug}.quiz.${format}`;
}

export function stripMarkdownExtension(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  if (/\.quiz\.md$/i.test(base)) {
    return base.replace(/\.quiz\.md$/i, '');
  }
  if (/\.md$/i.test(base)) {
    return base.replace(/\.md$/i, '');
  }
  return base;
}

function compareDiagnostics(a: ParseDiagnostic, b: ParseDiagnostic): number {
  if (a.line !== b.line) {
    return a.line - b.line;
  }
  const colA = a.column ?? 0;
  const colB = b.column ?? 0;
  if (colA !== colB) {
    return colA - colB;
  }
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}

export class DiagnosticCollector {
  private readonly errorsList: ParseDiagnostic[] = [];
  private readonly warningsList: ParseDiagnostic[] = [];
  private totalErrorCount = 0;
  private totalWarningCount = 0;

  constructor(
    private readonly maxPerSeverity: number = QUIZ_PARSER_LIMITS.MAX_DIAGNOSTICS_PER_SEVERITY,
  ) {}

  private pushBounded(target: ParseDiagnostic[], entry: ParseDiagnostic): void {
    if (this.maxPerSeverity <= 0) {
      return;
    }
    if (target.length < this.maxPerSeverity) {
      target.push(entry);
      return;
    }
    // Keep only the lowest (line, column, code) diagnostics to bound memory on 5 MB inputs
    let worstIdx = 0;
    for (let i = 1; i < target.length; i++) {
      if (compareDiagnostics(target[i]!, target[worstIdx]!) > 0) {
        worstIdx = i;
      }
    }
    if (compareDiagnostics(entry, target[worstIdx]!) < 0) {
      target[worstIdx] = entry;
    }
  }

  addError(params: {
    line: number;
    column?: number;
    endLine?: number;
    endColumn?: number;
    code: QuizParseCode;
    message: string;
    field?: string;
    meta?: DiagnosticMeta;
  }): void {
    this.totalErrorCount++;
    this.pushBounded(this.errorsList, {
      severity: 'error',
      ...params,
    });
  }

  addWarning(params: {
    line: number;
    column?: number;
    endLine?: number;
    endColumn?: number;
    code: QuizParseCode;
    message: string;
    field?: string;
    meta?: DiagnosticMeta;
  }): void {
    this.totalWarningCount++;
    this.pushBounded(this.warningsList, {
      severity: 'warning',
      ...params,
    });
  }

  get errorCount(): number {
    return this.totalErrorCount;
  }

  get warningCount(): number {
    return this.totalWarningCount;
  }

  get hasErrors(): boolean {
    return this.totalErrorCount > 0;
  }

  buildResult(params: {
    format: 'json' | 'md';
    canImport: boolean;
    quizSet: ParsedQuizSet | null;
    totalBlocks: number;
    validQuestions: number;
    invalidQuestions: number;
  }): QuizParseResult {
    const sortedErrors = [...this.errorsList].sort(compareDiagnostics);
    const sortedWarnings = [...this.warningsList].sort(compareDiagnostics);

    const truncatedErrors = this.totalErrorCount > this.maxPerSeverity;
    const truncatedWarnings = this.totalWarningCount > this.maxPerSeverity;

    const errors = truncatedErrors ? sortedErrors.slice(0, this.maxPerSeverity) : sortedErrors;
    const warnings = truncatedWarnings
      ? sortedWarnings.slice(0, this.maxPerSeverity)
      : sortedWarnings;

    return {
      format: params.format,
      valid: this.totalErrorCount === 0,
      canImport: params.canImport,
      quizSet: params.canImport ? params.quizSet : null,
      errors,
      warnings,
      stats: {
        totalBlocks: params.totalBlocks,
        validQuestions: params.validQuestions,
        invalidQuestions: params.invalidQuestions,
        totalErrors: this.totalErrorCount,
        totalWarnings: this.totalWarningCount,
        truncatedErrors,
        truncatedWarnings,
      },
    };
  }
}

export function preflightInput(
  raw: string,
  format: 'json' | 'md',
): { normalized: string } | { failure: QuizParseResult } {
  const bytes = checkPayloadBytes(raw);
  if (bytes > QUIZ_PARSER_LIMITS.MAX_PAYLOAD_BYTES) {
    const collector = new DiagnosticCollector();
    collector.addError({
      line: 1,
      column: 1,
      code: QUIZ_PARSE_CODES.PAYLOAD_TOO_LARGE,
      message: `Payload size (${bytes} bytes) exceeds the 5 MB limit (${QUIZ_PARSER_LIMITS.MAX_PAYLOAD_BYTES} bytes).`,
      meta: { bytes, maxBytes: QUIZ_PARSER_LIMITS.MAX_PAYLOAD_BYTES },
    });
    return {
      failure: collector.buildResult({
        format,
        canImport: false,
        quizSet: null,
        totalBlocks: 0,
        validQuestions: 0,
        invalidQuestions: 0,
      }),
    };
  }

  const normalized = normalizeLineEndings(raw);
  const nullLoc = findNullByteLocation(normalized);
  if (nullLoc) {
    const collector = new DiagnosticCollector();
    collector.addError({
      line: nullLoc.line,
      column: nullLoc.column,
      code: QUIZ_PARSE_CODES.INVALID_CONTROL_CHAR,
      message: 'Input contains a NUL byte (\\u0000), which is not allowed.',
    });
    return {
      failure: collector.buildResult({
        format,
        canImport: false,
        quizSet: null,
        totalBlocks: 0,
        validQuestions: 0,
        invalidQuestions: 0,
      }),
    };
  }

  if (normalized.trim().length === 0) {
    const collector = new DiagnosticCollector();
    collector.addError({
      line: 1,
      column: 1,
      code: QUIZ_PARSE_CODES.EMPTY_INPUT,
      message: 'Input is empty.',
    });
    return {
      failure: collector.buildResult({
        format,
        canImport: false,
        quizSet: null,
        totalBlocks: 0,
        validQuestions: 0,
        invalidQuestions: 0,
      }),
    };
  }

  return { normalized };
}
