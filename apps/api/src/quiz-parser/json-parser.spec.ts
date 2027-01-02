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

  it('covers strict RFC 8259 syntax edge cases (escapes, surrogates, numbers, literals, unterminated tokens)', () => {
    // Valid escapes + valid UTF-16 surrogate pair (emoji) + negative/float/exponent numbers
    const valid =
      '{"title":"a\\b\\f\\n\\r\\t\\/\\\\\\"\\u0041\\uD83D\\uDE00 😀","questions":[{"type":"single_choice","prompt":"Q","options":[{"id":"a","text":"1"},{"id":"b","text":"2"}],"correctOptionIds":["a"],"sourceRef":{"documentTitle":"D","page":1}}]}';
    expect(parseQuizJson(valid).valid).toBe(true);

    // Unterminated / invalid syntax cases
    const cases: Array<[string, string]> = [
      ['   ', QUIZ_PARSE_CODES.EMPTY_INPUT],
      ['{"a":', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": 1', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{a: 1}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a" 1}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": 1 2}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['[1', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['[1,]', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['[1 2]', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": "unterminated', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": "\x01"}', QUIZ_PARSE_CODES.INVALID_CONTROL_CHAR],
      ['{"a": "\\u0000"}', QUIZ_PARSE_CODES.INVALID_CONTROL_CHAR],
      ['{"a": "\\u00"}', QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE],
      ['{"a": "\\uZZZZ"}', QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE],
      ['{"a": "\\uDC00"}', QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE],
      ['{"a": "\\uD83D\\u0041"}', QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE],
      ['{"a": "\\x"}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": "\\', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": -}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": 1.}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": 1e}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": 1e+}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": tru}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": nul}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": fals}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": @}', QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR],
      ['{"a": -1.5e-2}', QUIZ_PARSE_CODES.MISSING_REQUIRED_FIELD],
    ];

    for (const [input, expectedCode] of cases) {
      const r = parseQuizJson(input);
      expect(r.valid, `expected invalid for: ${input}`).toBe(false);
      expect(r.errors[0]?.code, `unexpected code for: ${input}`).toBe(expectedCode);
    }
  });

  it('covers schema validation error paths across root, tags, sourceDocument, questions, options, and sourceRef', () => {
    // Non-object root
    const nonObj = parseQuizJson('[]');
    expect(nonObj.errors[0]?.code).toBe(QUIZ_PARSE_CODES.INVALID_TYPE);

    // Empty questions array
    const emptyQ = parseQuizJson('{"title":"T","questions":[]}');
    expect(emptyQ.errors[0]?.code).toBe(QUIZ_PARSE_CODES.NO_VALID_QUESTIONS);

    // Non-array questions & non-array tags & non-object sourceDocument
    const badTop = parseQuizJson(
      JSON.stringify({
        title: 123,
        id: '   ',
        description: 'x'.repeat(2005),
        tags: 'not-array',
        sourceDocument: 'not-object',
        questions: 'not-array',
      }),
    );
    expect(badTop.valid).toBe(false);
    const badTopCodes = badTop.errors.map((e) => e.code);
    expect(badTopCodes).toContain(QUIZ_PARSE_CODES.INVALID_TYPE);
    expect(badTopCodes).toContain(QUIZ_PARSE_CODES.EMPTY_STRING);
    expect(badTopCodes).toContain(QUIZ_PARSE_CODES.FIELD_TOO_LONG);

    // Tag item errors + too many tags
    const badTags = parseQuizJson(
      JSON.stringify({
        title: 'T',
        tags: [123, '   ', 'a'.repeat(55), ...Array.from({ length: 21 }, (_, i) => `t${i}`)],
        questions: [
          {
            type: 'single_choice',
            prompt: 'P',
            options: [
              { id: 'a', text: '1' },
              { id: 'b', text: '2' },
            ],
            correctOptionIds: ['a'],
          },
        ],
      }),
    );
    expect(badTags.errors.some((e) => e.code === QUIZ_PARSE_CODES.INVALID_TYPE)).toBe(true);
    expect(badTags.errors.some((e) => e.code === QUIZ_PARSE_CODES.EMPTY_STRING)).toBe(true);
    expect(badTags.errors.some((e) => e.code === QUIZ_PARSE_CODES.FIELD_TOO_LONG)).toBe(true);
    expect(badTags.errors.some((e) => e.code === QUIZ_PARSE_CODES.TOO_MANY_ITEMS)).toBe(true);

    // Detailed question/option/correct/sourceRef errors
    const badQ = parseQuizJson(
      JSON.stringify({
        title: 'T',
        sourceDocument: { documentId: 'not-uuid' },
        questions: [
          'not-object',
          {
            id: 'dup',
            type: 'invalid_type',
            prompt: '   ',
            options: 'not-array',
            correctOptionIds: 'not-array',
            difficulty: 'extreme',
            sourceRef: 'not-object',
          },
          {
            id: 'dup',
            type: 'multiple_choice',
            prompt: 'x'.repeat(10_005),
            options: [{ id: 'a', text: '1' }, 'bad-opt', { id: 'a', text: '2' }],
            correctOptionIds: [123, '  ', 'a', 'a', 'missing'],
            difficulty: 99,
            sourceRef: {
              documentTitle: 'Doc',
              page: 0,
            },
          },
          {
            type: 42,
            prompt: 'P',
            options: [{ id: 'a', text: 'only one' }],
            correctOptionIds: ['a'],
          },
          {
            type: 'multiple_choice',
            prompt: 'P',
            options: [
              { id: 'a', text: '1' },
              { id: 'b', text: '2' },
            ],
            correctOptionIds: [],
          },
        ],
      }),
    );
    const codes = badQ.errors.map((e) => e.code);
    expect(codes).toContain(QUIZ_PARSE_CODES.DUPLICATE_QUESTION_ID);
    expect(codes).toContain(QUIZ_PARSE_CODES.DUPLICATE_OPTION_ID);
    expect(codes).toContain(QUIZ_PARSE_CODES.DUPLICATE_CORRECT_OPTION_ID);
    expect(codes).toContain(QUIZ_PARSE_CODES.UNKNOWN_CORRECT_OPTION_ID);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_ENUM_VALUE);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_OPTIONS_COUNT);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_CORRECT_COUNT);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_PAGE_NUMBER);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_UUID);
  });

  it('rejects missing type/options/correctOptionIds and long invalid UUID as INVALID_UUID', () => {
    const res = parseQuizJson(
      JSON.stringify({
        title: 'T',
        questions: [
          {
            prompt: 'P',
            sourceRef: {
              documentTitle: 'D',
              documentId: 'x'.repeat(80),
            },
          },
        ],
      }),
    );
    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain(QUIZ_PARSE_CODES.MISSING_REQUIRED_FIELD);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_UUID);
  });
});
