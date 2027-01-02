import { describe, expect, it } from 'vitest';
import { QUIZ_PARSE_CODES } from './constants';
import { parseQuizMarkdown } from './markdown-parser';

describe('parseQuizMarkdown', () => {
  it('parses frontmatter, H2/H3 prompts, metadata comments, options, explanations, and type inference', () => {
    const md = [
      '---',
      'title: Hệ Điều Hành',
      'description: Ôn tập chương bộ nhớ ảo',
      'tags:',
      '  - OS',
      '  - os',
      '  - exam-prep',
      'sourceDocument: Operating Systems',
      'sourceDocumentId: 550e8400-e293-41d4-a716-446655440000',
      '---',
      '',
      'Đoạn giới thiệu trước câu hỏi đầu tiên sẽ được bỏ qua êm.',
      '',
      '### Q1: Thuật toán nào gặp Belady?',
      '<!-- difficulty: medium; source: Operating Systems#Paging; sourceId: 550e8400-e293-41d4-a716-446655440000 -->',
      '',
      '- [x] FIFO',
      '- [ ] LRU',
      '- [ ] Optimal',
      '',
      '> **Explanation:** FIFO có thể tăng số lỗi trang khi tăng số khung.',
      '',
      '---',
      '',
      '## 2. Chọn phát biểu đúng:',
      '<!-- difficulty: hard; source: C# Basics; section: Generics -->',
      '* [x] Phương án A',
      '+ [X] Phương án B',
      '- [ ] Phương án C',
      '',
      '> **Giải thích:** Hai phương án đầu đều đúng.',
      '',
      '### 3NF là dạng chuẩn thứ ba?',
      '- [x] Đúng',
      '- [ ] Sai',
    ].join('\n');

    const res = parseQuizMarkdown(md);
    expect(res.valid).toBe(true);
    expect(res.canImport).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.quizSet?.title).toBe('Hệ Điều Hành');
    expect(res.quizSet?.tags).toEqual(['OS', 'exam-prep']);
    expect(res.quizSet?.sourceDocument).toEqual({
      documentId: '550e8400-e293-41d4-a716-446655440000',
      documentTitle: 'Operating Systems',
    });

    const [q1, q2, q3] = res.quizSet!.questions;
    expect(q1?.type).toBe('single_choice');
    expect(q1?.options.map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(q1?.correctOptionIds).toEqual(['a']);
    expect(q1?.sourceRef).toEqual({
      documentId: '550e8400-e293-41d4-a716-446655440000',
      documentTitle: 'Operating Systems',
      section: 'Paging',
    });
    expect(q1?.explanation).toContain('FIFO có thể tăng số lỗi trang');

    expect(q2?.type).toBe('multiple_choice');
    expect(q2?.correctOptionIds).toEqual(['a', 'b']);
    expect(q2?.sourceRef).toEqual({
      documentTitle: 'C# Basics',
      section: 'Generics',
    });
    expect(q2?.explanation).toBe('Hai phương án đầu đều đúng.');

    // "3NF" without [:.)] delimiter must NOT be stripped
    expect(q3?.prompt).toBe('3NF là dạng chuẩn thứ ba?');
    expect(q3?.type).toBe('true_false');
  });

  it('handles fenced code blocks, single-line $$, and indented multi-line options safely', () => {
    const md = [
      '# Code Quiz',
      '',
      '### Q1',
      'Đoạn code sau in gì?',
      '```ts',
      '### Đây không phải câu hỏi mới',
      '- [x] Cũng không phải option',
      '```',
      '',
      '- [x] Option có code:',
      '',
      '  ```js',
      '  console.log(1);',
      '  ```',
      '- [ ] Option có công thức $$E = mc^2$$ trên một dòng',
      '',
      '> **Explanation:** Giải thích có code:',
      '> ```ts',
      '> const x = 1;',
      '> ```',
    ].join('\n');

    const res = parseQuizMarkdown(md);
    expect(res.valid).toBe(true);
    expect(res.quizSet?.title).toBe('Code Quiz');
    expect(res.quizSet?.questions).toHaveLength(1);
    const q = res.quizSet!.questions[0]!;
    expect(q.prompt).toContain('### Đây không phải câu hỏi mới');
    expect(q.options[0]?.text).toContain('console.log(1);');
    expect(q.explanation).toContain('const x = 1;');
  });

  it('does not split "C# Basics" on # and supports page metadata + #page=<n> alias', () => {
    const md = [
      '### Q1: C# test',
      '<!-- source: C# Basics; page: 42 -->',
      '- [x] Yes',
      '- [ ] No',
      '',
      '### Q2: Alias test',
      '<!-- source: Networks#page=15 -->',
      '- [x] Yes',
      '- [ ] No',
    ].join('\n');

    const res = parseQuizMarkdown(md, { filename: 'my-study-set.quiz.md' });
    expect(res.valid).toBe(true);
    expect(res.quizSet?.title).toBe('my-study-set');
    expect(res.quizSet?.questions[0]?.sourceRef).toEqual({
      documentTitle: 'C# Basics',
      page: 42,
    });
    expect(res.quizSet?.questions[1]?.sourceRef).toEqual({
      documentTitle: 'Networks',
      page: 15,
    });
  });

  it('supports partial import when one block is malformed and reports line-numbered diagnostics', () => {
    const md = [
      '### Q1: Câu hợp lệ',
      '- [x] A',
      '- [ ] B',
      '',
      '### Q2: Thiếu đáp án đúng',
      '- [ ] A',
      '- [ ] B',
      '',
      '### Q3: Invalid type override',
      '<!-- type: essay -->',
      '- [x] A',
      '- [ ] B',
      '',
      '### Q4: Unclosed fence',
      '```py',
      'print(1)',
      '- [x] A',
      '- [ ] B',
    ].join('\n');

    const res = parseQuizMarkdown(md);
    expect(res.valid).toBe(false);
    expect(res.canImport).toBe(true);
    expect(res.stats.totalBlocks).toBe(4);
    expect(res.stats.validQuestions).toBe(1);
    expect(res.stats.invalidQuestions).toBe(3);

    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain(QUIZ_PARSE_CODES.NO_CORRECT_OPTION);
    expect(codes).toContain(QUIZ_PARSE_CODES.INVALID_TYPE_OVERRIDE);
    expect(codes).toContain(QUIZ_PARSE_CODES.UNCLOSED_FENCE);
    expect(res.errors.find((e) => e.code === QUIZ_PARSE_CODES.UNCLOSED_FENCE)?.line).toBe(15);
  });

  it('emits warnings for unknown metadata, invalid difficulty, invalid sourceId, duplicate option text, and trailing content', () => {
    const md = [
      '---',
      'title: Warn Test',
      'author: Someone',
      '---',
      '',
      '### Q1: Câu hỏi',
      '<!-- difficulty: impossible; foo: bar; source: Doc; sourceId: not-uuid -->',
      '- [x] Same',
      '- [ ] Same',
      '',
      '> Explanation text',
      '',
      'Random unexpected trailing line',
    ].join('\n');

    const res = parseQuizMarkdown(md);
    expect(res.valid).toBe(true);
    expect(res.canImport).toBe(true);
    const wCodes = res.warnings.map((w) => w.code);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.UNKNOWN_FRONTMATTER_KEY);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.INVALID_DIFFICULTY);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.UNKNOWN_METADATA_KEY);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.INVALID_SOURCE_ID);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.DUPLICATE_OPTION_TEXT);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.UNEXPECTED_TRAILING_CONTENT);
  });

  it('blocks import on unclosed frontmatter or > 1,000 questions', () => {
    const unclosedFm = '---\ntitle: Oops\n### Q1: A\n- [x] 1\n- [ ] 2';
    const r1 = parseQuizMarkdown(unclosedFm);
    expect(r1.canImport).toBe(false);
    expect(r1.errors[0]?.code).toBe(QUIZ_PARSE_CODES.UNCLOSED_FRONTMATTER);

    const tooMany = Array.from(
      { length: 1001 },
      (_, i) => `### Q${i + 1}: P\n- [x] A\n- [ ] B`,
    ).join('\n\n');
    const r2 = parseQuizMarkdown(tooMany);
    expect(r2.canImport).toBe(false);
    expect(r2.errors[0]?.code).toBe(QUIZ_PARSE_CODES.TOO_MANY_QUESTIONS);
  });

  it('uses "Untitled Quiz Set" fallback when no title source exists', () => {
    const res = parseQuizMarkdown('### Q1: Hello\n- [x] A\n- [ ] B');
    expect(res.valid).toBe(true);
    expect(res.quizSet?.title).toBe('Untitled Quiz Set');
  });

  it('rejects YAML aliases in frontmatter and non-string title/description/tags', () => {
    const mdAlias = [
      '---',
      'title: &t "Quiz Title"',
      'description: *t',
      '---',
      '### Q1: Hello',
      '- [x] A',
      '- [ ] B',
    ].join('\n');
    const r1 = parseQuizMarkdown(mdAlias);
    expect(r1.canImport).toBe(false);
    expect(r1.errors.some((e) => e.code === QUIZ_PARSE_CODES.INVALID_FRONTMATTER)).toBe(true);

    const mdTypes = [
      '---',
      'title: 123',
      'tags:',
      '  - ok',
      '  - 456',
      '---',
      '### Q1: Hello',
      '- [x] A',
      '- [ ] B',
    ].join('\n');
    const r2 = parseQuizMarkdown(mdTypes);
    expect(r2.canImport).toBe(false);
    expect(r2.errors.some((e) => e.field === 'title')).toBe(true);
    expect(r2.errors.some((e) => e.field === 'tags' && e.line === 5)).toBe(true);
  });

  it('closes multi-line $$ math blocks with trailing whitespace and unescapes --\\>', () => {
    const md = [
      '### Q1',
      '<!-- source: A --\\> B; section: S -->',
      '$$',
      'x^2 + 1',
      '$$   ',
      '- [x] Yes',
      '- [ ] No',
    ].join('\n');
    const res = parseQuizMarkdown(md);
    expect(res.valid).toBe(true);
    expect(res.quizSet?.questions[0]?.sourceRef).toEqual({
      documentTitle: 'A --> B',
      section: 'S',
    });
  });

  it('covers frontmatter edge cases (syntax error, non-map root, empty, comma tags, limits, sourceDocumentId)', () => {
    const badYaml = '---\ntitle: [unclosed\n---\n### Q1: P\n- [x] A\n- [ ] B';
    expect(parseQuizMarkdown(badYaml).errors[0]?.code).toBe(QUIZ_PARSE_CODES.INVALID_FRONTMATTER);

    const nonMap = '---\n- item1\n- item2\n---\n### Q1: P\n- [x] A\n- [ ] B';
    expect(parseQuizMarkdown(nonMap).errors[0]?.code).toBe(QUIZ_PARSE_CODES.INVALID_FRONTMATTER);

    const emptyFm = '---\n   \n---\n### Q1: P\n- [x] A\n- [ ] B';
    expect(parseQuizMarkdown(emptyFm).valid).toBe(true);

    const longTitleDesc = [
      '---',
      `title: "${'a'.repeat(210)}"`,
      `description: "${'b'.repeat(2010)}"`,
      `sourceDocument: "${'c'.repeat(260)}"`,
      'sourceDocumentId: not-a-uuid',
      '---',
      '### Q1: P',
      '- [x] A',
      '- [ ] B',
    ].join('\n');
    const rLong = parseQuizMarkdown(longTitleDesc);
    expect(rLong.canImport).toBe(false);
    expect(rLong.errors.filter((e) => e.code === QUIZ_PARSE_CODES.FIELD_TOO_LONG)).toHaveLength(3);
    expect(rLong.warnings.some((w) => w.code === QUIZ_PARSE_CODES.INVALID_SOURCE_ID)).toBe(true);

    const commaTags = [
      '---',
      'title: Comma Tags',
      `tags: "one, two, , ${'z'.repeat(55)}"`,
      'sourceDocumentId: 550e8400-e293-41d4-a716-446655440000',
      '---',
      '### Q1: P',
      '- [x] A',
      '- [ ] B',
    ].join('\n');
    const rComma = parseQuizMarkdown(commaTags);
    expect(rComma.valid).toBe(true);
    expect(rComma.quizSet?.tags).toEqual(['one', 'two']);
    expect(rComma.warnings.some((w) => w.code === QUIZ_PARSE_CODES.TAG_TOO_LONG_IGNORED)).toBe(
      true,
    );
    expect(rComma.warnings.some((w) => w.code === QUIZ_PARSE_CODES.MISSING_SOURCE_TITLE)).toBe(
      true,
    );

    const listTagWarnings = [
      '---',
      'title: List Warnings',
      'tags:',
      '  - ""',
      `  - "${'y'.repeat(55)}"`,
      ...Array.from({ length: 21 }, (_, i) => `  - tag-${i}`),
      '---',
      '### Q1: P',
      '- [x] A',
      '- [ ] B',
    ].join('\n');
    const rList = parseQuizMarkdown(listTagWarnings);
    expect(rList.valid).toBe(true);
    expect(rList.quizSet?.tags).toHaveLength(20);
    expect(rList.warnings.some((w) => w.code === QUIZ_PARSE_CODES.EMPTY_TAG_IGNORED)).toBe(true);
    expect(rList.warnings.some((w) => w.code === QUIZ_PARSE_CODES.TOO_MANY_TAGS_IGNORED)).toBe(
      true,
    );

    const badTagsScalar = '---\ntags: 123\n---\n### Q1: P\n- [x] A\n- [ ] B';
    expect(parseQuizMarkdown(badTagsScalar).canImport).toBe(false);
  });

  it('covers block error paths (empty prompt, empty/too-many options, type conflicts, invalid metadata, unclosed explanation fence)', () => {
    const md = [
      '### Q1',
      '<!-- bare-entry; page: 0; sourceId: 550e8400-e293-41d4-a716-446655440000 -->',
      '- [x] A',
      '- [ ] B',
      '',
      '### Q2: Only one option',
      '- [x] A',
      '',
      '### Q3: Empty option',
      '- [x] ',
      '- [ ] B',
      '',
      '### Q4: Too many options',
      ...Array.from({ length: 11 }, (_, i) => `- [${i === 0 ? 'x' : ' '}] opt ${i}`),
      '',
      '### Q5: single_choice conflict',
      '<!-- type: single_choice -->',
      '- [x] A',
      '- [x] B',
      '',
      '### Q6: true_false option count conflict',
      '<!-- type: true_false -->',
      '- [x] A',
      '- [ ] B',
      '- [ ] C',
      '',
      '### Q7: true_false multi-correct conflict',
      '<!-- type: true_false -->',
      '- [x] True',
      '- [x] False',
      '',
      '### Q8: Long prompt and option',
      'x'.repeat(10_005),
      `- [x] ${'o'.repeat(2005)}`,
      '- [ ] B',
      '',
      '### Q9: Unclosed fence in explanation',
      '- [x] A',
      '- [ ] B',
      '> ```js',
      '> const a = 1;',
    ].join('\n');

    const res = parseQuizMarkdown(md);
    expect(res.canImport).toBe(false);
    const eCodes = res.errors.map((e) => e.code);
    const wCodes = res.warnings.map((w) => w.code);
    expect(eCodes).toContain(QUIZ_PARSE_CODES.EMPTY_PROMPT);
    expect(eCodes).toContain(QUIZ_PARSE_CODES.INVALID_OPTIONS_COUNT);
    expect(eCodes).toContain(QUIZ_PARSE_CODES.EMPTY_OPTION_TEXT);
    expect(eCodes).toContain(QUIZ_PARSE_CODES.TYPE_OVERRIDE_CONFLICT);
    expect(eCodes).toContain(QUIZ_PARSE_CODES.FIELD_TOO_LONG);
    expect(eCodes).toContain(QUIZ_PARSE_CODES.UNCLOSED_FENCE);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.UNKNOWN_METADATA_KEY);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.INVALID_PAGE_METADATA);
    expect(wCodes).toContain(QUIZ_PARSE_CODES.MISSING_SOURCE_TITLE);
  });
});
