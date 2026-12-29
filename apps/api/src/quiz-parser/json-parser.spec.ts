import { describe, expect, it } from 'vitest';
import { QUIZ_PARSER_LIMITS, QUIZ_PARSE_CODES } from './constants';
import { parseQuizJson } from './json-parser';

describe('parseQuizJson', () => {
  it('parses a valid schemaVersion 1 Quiz Set with all three question types', () => {
    const input = JSON.stringify(
      {
        schemaVersion: 1,
        id: 'legacy-set-id',
        title: '  Hệ Điều Hành  ',
        description: null,
        tags: ['OS', 'os', '  Hệ   Điều Hành '],
        sourceDocument: {
          documentId: '550e8400-e293-41d4-a716-446655440000',
          documentTitle: 'Operating Systems',
        },
        questions: [
          {
            id: 'q1',
            type: 'single_choice',
            prompt: 'Thuật toán nào gặp Belady?',
            options: [
              { id: 'a', text: 'FIFO' },
              { id: 'b', text: 'LRU' },
            ],
            correctOptionIds: ['a'],
            explanation: '   ',
            difficulty: 'easy',
            sourceRef: {
              documentTitle: 'Operating Systems',
              section: 'Paging',
              page: null,
            },
          },
          {
            type: 'multiple_choice',
            prompt: 'Chọn câu đúng:',
            options: [
              { id: 'a', text: 'A' },
              { id: 'b', text: 'B' },
              { id: 'c', text: 'C' },
            ],
            correctOptionIds: ['a', 'c'],
          },
          {
            type: 'true_false',
            prompt: 'TCP là giao thức hướng kết nối?',
            options: [
              { id: 'a', text: 'Đúng' },
              { id: 'b', text: 'Sai' },
            ],
            correctOptionIds: ['a'],
            sourceRef: {
              documentTitle: 'Networks',
              page: 12,
            },
          },
        ],
      },
      null,
      2,
    );

    const res = parseQuizJson(input);
    expect(res.valid).toBe(true);
    expect(res.canImport).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.quizSet?.title).toBe('Hệ Điều Hành');
    expect(res.quizSet?.description).toBeUndefined();
    expect(res.quizSet?.tags).toEqual(['OS', 'Hệ Điều Hành']);
    expect(res.quizSet?.questions).toHaveLength(3);
    expect(res.quizSet?.questions[0]?.explanation).toBeUndefined();
    expect(res.quizSet?.questions[0]?.sourceRef?.page).toBeUndefined();
    expect(res.stats.validQuestions).toBe(3);
  });

  it('defaults omitted schemaVersion to 1 and strips BOM + CRLF', () => {
    const raw =
      '\uFEFF{\r\n  "title": "Sample",\r\n  "questions": [\r\n    {\r\n      "type": "single_choice",\r\n      "prompt": "Q?",\r\n      "options": [{"id": "a", "text": "1"}, {"id": "b", "text": "2"}],\r\n      "correctOptionIds": ["a"]\r\n    }\r\n  ]\r\n}';
    const res = parseQuizJson(raw);
    expect(res.valid).toBe(true);
    expect(res.quizSet?.schemaVersion).toBe(1);
  });

  it('rejects strict RFC 8259 violations with exact line:column', () => {
    const trailingComma = '{\n  "title": "A",\n}';
    const r1 = parseQuizJson(trailingComma);
    expect(r1.valid).toBe(false);
    expect(r1.errors[0]?.code).toBe(QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR);
    expect(r1.errors[0]?.line).toBe(3);

    const leadingZero = '{\n  "schemaVersion": 01\n}';
    const r2 = parseQuizJson(leadingZero);
    expect(r2.valid).toBe(false);
    expect(r2.errors[0]?.line).toBe(2);
    expect(r2.errors[0]?.column).toBe(20);

    const loneSurrogate = '{"title": "\\uD800"}';
    const r3 = parseQuizJson(loneSurrogate);
    expect(r3.valid).toBe(false);
    expect(r3.errors[0]?.code).toBe(QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE);

    const comment = '{\n  // nope\n  "title": "A"\n}';
    const r4 = parseQuizJson(comment);
    expect(r4.valid).toBe(false);
    expect(r4.errors[0]?.line).toBe(2);

    const trailingToken = '{} extra';
    const r5 = parseQuizJson(trailingToken);
    expect(r5.valid).toBe(false);
    expect(r5.errors[0]?.column).toBe(4);
  });

  it('collects duplicate keys across unicode escapes in Pass 1 and stops before Pass 2', () => {
    const dup = `{\n  "title": "First",\n  "titl\\u0065": "Second",\n  "unknownField": 123\n}`;
    const res = parseQuizJson(dup);
    expect(res.valid).toBe(false);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]?.code).toBe(QUIZ_PARSE_CODES.JSON_DUPLICATE_KEY);
    expect(res.errors[0]?.line).toBe(3);
    expect(res.errors[0]?.column).toBe(3);
  });

  it('rejects deeply nested JSON exceeding maxDepth', () => {
    const depth = QUIZ_PARSER_LIMITS.MAX_JSON_DEPTH + 5;
    const nested = '['.repeat(depth) + ']'.repeat(depth);
    const res = parseQuizJson(nested);
    expect(res.valid).toBe(false);
    expect(res.errors[0]?.code).toBe(QUIZ_PARSE_CODES.JSON_MAX_DEPTH_EXCEEDED);
  });

  it('reports exact line:column for missing required, unknown keys, and cross-field errors', () => {
    const raw = [
      '{',
      '  "schemaVersion": 2,',
      '  "extraTop": true,',
      '  "questions": [',
      '    {',
      '      "type": "true_false",',
      '      "prompt": "P",',
      '      "options": [',
      '        { "id": "a", "text": "Đúng" },',
      '        { "id": "b", "text": "Sai" },',
      '        { "id": "c", "text": "Khác" }',
      '      ],',
      '      "correctOptionIds": ["a", "z"],',
      '      "sourceRef": {',
      '        "documentId": "not-a-uuid",',
      '        "documentTitle": "Doc"',
      '      }',
      '    }',
      '  ]',
      '}',
    ].join('\n');

    const res = parseQuizJson(raw);
    expect(res.valid).toBe(false);
    const byCode = new Map(res.errors.map((e) => [`${e.code}:${e.field ?? ''}`, e]));

    expect(byCode.get('MISSING_REQUIRED_FIELD:title')?.line).toBe(1);
    expect(byCode.get('UNSUPPORTED_SCHEMA_VERSION:schemaVersion')?.line).toBe(2);
    expect(byCode.get('UNKNOWN_FIELD:extraTop')?.line).toBe(3);
    expect(byCode.get('INVALID_OPTIONS_COUNT:questions[0].options')?.line).toBe(8);
    expect(byCode.get('UNKNOWN_CORRECT_OPTION_ID:questions[0].correctOptionIds[1]')?.line).toBe(13);
    expect(byCode.get('INVALID_CORRECT_COUNT:questions[0].correctOptionIds')?.line).toBe(13);
    expect(byCode.get('INVALID_UUID:questions[0].sourceRef.documentId')?.line).toBe(15);
  });

  it('emits non-blocking warning for duplicate option text', () => {
    const raw = JSON.stringify({
      title: 'Warn test',
      questions: [
        {
          type: 'single_choice',
          prompt: 'Q',
          options: [
            { id: 'a', text: 'Same' },
            { id: 'b', text: 'Same' },
          ],
          correctOptionIds: ['a'],
        },
      ],
    });
    const res = parseQuizJson(raw);
    expect(res.valid).toBe(true);
    expect(res.canImport).toBe(true);
    expect(res.warnings[0]?.code).toBe(QUIZ_PARSE_CODES.DUPLICATE_OPTION_TEXT);
  });

  it('rejects files with more than 1,000 questions', () => {
    const questions = Array.from({ length: 1001 }, (_, i) => ({
      type: 'single_choice',
      prompt: `Q${i}`,
      options: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
      ],
      correctOptionIds: ['a'],
    }));
    const res = parseQuizJson(JSON.stringify({ title: 'Too big', questions }));
    expect(res.valid).toBe(false);
    expect(res.canImport).toBe(false);
    expect(res.errors[0]?.code).toBe(QUIZ_PARSE_CODES.TOO_MANY_QUESTIONS);
  });
});
