import { describe, expect, it } from 'vitest';
import { QUIZ_PARSER_LIMITS, QUIZ_PARSE_CODES } from './constants';
import {
  buildQuizExportFilename,
  deduplicateTags,
  inferQuestionType,
  normalizeTagKey,
  preflightInput,
  DiagnosticCollector,
} from './shared';

describe('quiz-parser shared helpers', () => {
  it('normalizes and deduplicates tags case-insensitively while preserving first-seen casing', () => {
    expect(deduplicateTags(['  Hệ   Điều Hành  ', 'hệ điều hành', 'OS', '  ', 'os'])).toEqual([
      'Hệ Điều Hành',
      'OS',
    ]);
    expect(normalizeTagKey('  Hệ\u0020\u0020Điều  Hành ')).toBe('hệ điều hành');
    expect(normalizeTagKey('e\u0301')).toBe('é');
  });

  it('infers question types accurately', () => {
    expect(inferQuestionType([{ text: 'A' }, { text: 'B' }], 2)).toBe('multiple_choice');
    expect(inferQuestionType([{ text: 'Đúng' }, { text: 'Sai' }], 1)).toBe('true_false');
    expect(inferQuestionType([{ text: 'false' }, { text: 'TRUE' }], 1)).toBe('true_false');
    expect(inferQuestionType([{ text: 'True' }, { text: 'True' }], 1)).toBe('single_choice');
    expect(inferQuestionType([{ text: 'True' }, { text: 'False' }, { text: 'Other' }], 1)).toBe(
      'single_choice',
    );
    expect(inferQuestionType([{ text: 'A' }, { text: 'B' }], 1)).toBe('single_choice');
  });

  it('slugifies Vietnamese titles for export filenames', () => {
    expect(buildQuizExportFilename('Hệ Điều Hành: Chương 1', 'json')).toBe(
      'he-dieu-hanh-chuong-1.quiz.json',
    );
    expect(buildQuizExportFilename('Đại số tuyến tính', 'md')).toBe('dai-so-tuyen-tinh.quiz.md');
    expect(buildQuizExportFilename('   !!!   ', 'json')).toBe('quiz-set.quiz.json');
  });

  it('rejects oversized UTF-8 payloads and NUL bytes in preflight', () => {
    // 2.6M 'đ' characters => ~5.2 MB UTF-8 bytes
    const oversized = 'đ'.repeat(QUIZ_PARSER_LIMITS.MAX_PAYLOAD_BYTES / 2 + 10);
    const overRes = preflightInput(oversized, 'json');
    expect('failure' in overRes).toBe(true);
    if ('failure' in overRes) {
      expect(overRes.failure.errors[0]?.code).toBe(QUIZ_PARSE_CODES.PAYLOAD_TOO_LARGE);
      expect(overRes.failure.canImport).toBe(false);
    }

    const nulRes = preflightInput('line1\nli\u0000ne2', 'md');
    expect('failure' in nulRes).toBe(true);
    if ('failure' in nulRes) {
      expect(nulRes.failure.errors[0]?.code).toBe(QUIZ_PARSE_CODES.INVALID_CONTROL_CHAR);
      expect(nulRes.failure.errors[0]?.line).toBe(2);
      expect(nulRes.failure.errors[0]?.column).toBe(3);
    }
  });

  it('sorts diagnostics deterministically and caps output at 200 per severity', () => {
    const collector = new DiagnosticCollector();
    for (let i = 210; i >= 1; i--) {
      collector.addError({
        line: i,
        column: 1,
        code: QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
        message: `err ${i}`,
      });
    }
    const result = collector.buildResult({
      format: 'json',
      canImport: false,
      quizSet: null,
      totalBlocks: 0,
      validQuestions: 0,
      invalidQuestions: 0,
    });
    expect(result.errors).toHaveLength(200);
    expect(result.errors[0]?.line).toBe(1);
    expect(result.errors[199]?.line).toBe(200);
    expect(result.stats.totalErrors).toBe(210);
    expect(result.stats.truncatedErrors).toBe(true);
  });
});
