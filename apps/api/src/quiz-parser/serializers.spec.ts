import { describe, expect, it } from 'vitest';
import { parseQuizJson } from './json-parser';
import { parseQuizMarkdown } from './markdown-parser';
import { SAMPLE_QUIZ_JSON, SAMPLE_QUIZ_MARKDOWN, SAMPLE_QUIZ_SET } from './sample-templates';
import { serializeQuizSetToJson, serializeQuizSetToMarkdown } from './serializers';
import type { ParsedQuizSet } from './types';

describe('quiz-parser serializers & sample templates', () => {
  it('validates built-in Vietnamese JSON and Markdown sample templates with zero errors and warnings', () => {
    const jsonRes = parseQuizJson(SAMPLE_QUIZ_JSON);
    expect(jsonRes.valid).toBe(true);
    expect(jsonRes.canImport).toBe(true);
    expect(jsonRes.errors).toEqual([]);
    expect(jsonRes.warnings).toEqual([]);
    expect(jsonRes.quizSet?.questions).toHaveLength(3);

    const mdRes = parseQuizMarkdown(SAMPLE_QUIZ_MARKDOWN);
    expect(mdRes.valid).toBe(true);
    expect(mdRes.canImport).toBe(true);
    expect(mdRes.errors).toEqual([]);
    expect(mdRes.warnings).toEqual([]);
    expect(mdRes.quizSet?.questions).toHaveLength(3);
  });

  it('round-trips a complex Quiz Set losslessly through both JSON and Markdown', () => {
    const complex: ParsedQuizSet = {
      schemaVersion: 1,
      title: 'C# & OS: Ôn tập tổng hợp',
      description: 'Dòng 1: giới thiệu\nDòng 2: chi tiết',
      tags: ['csharp', 'os'],
      sourceDocument: {
        documentId: '550e8400-e293-41d4-a716-446655440000',
        documentTitle: 'C# Basics #1',
      },
      questions: [
        {
          type: 'single_choice',
          prompt: 'Đâu là câu trả lời đúng cho `True`/`False`?',
          options: [
            { id: 'a', text: 'True' },
            { id: 'b', text: 'False' },
          ],
          correctOptionIds: ['a'],
          difficulty: 'medium',
          explanation: 'Giữ nguyên type override `single_choice` dù text là True/False.',
          sourceRef: {
            documentId: '550e8400-e293-41d4-a716-446655440000',
            documentTitle: 'C# Basics #1',
            section: 'Generics; Constraints',
            page: 7,
          },
        },
        {
          type: 'multiple_choice',
          prompt: 'Chọn đáp án chứa code:',
          options: [
            { id: 'a', text: 'Đoạn mã:\n\n```ts\nconst a = 1;\n```' },
            { id: 'b', text: 'Phương án thường' },
          ],
          correctOptionIds: ['a', 'b'],
          explanation: 'Giải thích nhiều dòng.\n\nDòng thứ hai.',
        },
      ],
    };

    const jsonOut = serializeQuizSetToJson(complex);
    const jsonParsed = parseQuizJson(jsonOut);
    expect(jsonParsed.valid).toBe(true);
    expect(jsonParsed.warnings).toEqual([]);
    expect(jsonParsed.quizSet).toEqual(complex);

    const mdOut = serializeQuizSetToMarkdown(complex);
    const mdParsed = parseQuizMarkdown(mdOut);
    expect(mdParsed.valid).toBe(true);
    expect(mdParsed.warnings).toEqual([]);
    expect(mdParsed.quizSet?.title).toBe(complex.title);
    expect(mdParsed.quizSet?.description).toBe(complex.description);
    expect(mdParsed.quizSet?.tags).toEqual(complex.tags);
    expect(mdParsed.quizSet?.sourceDocument).toEqual(complex.sourceDocument);
    expect(mdParsed.quizSet?.questions).toEqual(complex.questions);
  });

  it('never emits null values in serialized JSON', () => {
    const out = serializeQuizSetToJson(SAMPLE_QUIZ_SET);
    const parsed: unknown = JSON.parse(out);
    const hasNullValue = (value: unknown): boolean => {
      if (value === null) {
        return true;
      }
      if (Array.isArray(value)) {
        return value.some(hasNullValue);
      }
      if (typeof value === 'object' && value !== null) {
        return Object.values(value).some(hasNullValue);
      }
      return false;
    };
    expect(hasNullValue(parsed)).toBe(false);
  });
});
