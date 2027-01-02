import { LineCounter, isAlias, isMap, isPair, isScalar, isSeq, parseDocument } from 'yaml';
import { QUIZ_PARSER_LIMITS, QUIZ_PARSE_CODES } from './constants';
import { DiagnosticCollector, deduplicateTags, isUuid } from './shared';
import type { ParsedSourceDocument } from './types';

export interface ParsedFrontmatter {
  title?: string;
  description?: string;
  tags: string[];
  sourceDocument?: ParsedSourceDocument;
  bodyStartLineIndex: number; // 0-based index into lines[]
  hasBlockingError: boolean;
}

const KNOWN_FRONTMATTER_KEYS = new Set([
  'title',
  'description',
  'tags',
  'sourceDocument',
  'sourceDocumentId',
]);

export function parseMarkdownFrontmatter(
  lines: readonly string[],
  collector: DiagnosticCollector,
): ParsedFrontmatter {
  const firstLine = lines[0];
  if (firstLine === undefined || !/^---[ \t]*$/.test(firstLine)) {
    return { tags: [], bodyStartLineIndex: 0, hasBlockingError: false };
  }

  // Find closing `---` delimiter
  let closingIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^---[ \t]*$/.test(lines[i]!)) {
      closingIndex = i;
      break;
    }
  }

  if (closingIndex === -1) {
    collector.addError({
      line: 1,
      column: 1,
      code: QUIZ_PARSE_CODES.UNCLOSED_FRONTMATTER,
      message: 'YAML frontmatter opened with "---" at line 1 is never closed.',
    });
    return { tags: [], bodyStartLineIndex: lines.length, hasBlockingError: true };
  }

  const yamlText = lines.slice(1, closingIndex).join('\n');
  if (yamlText.trim().length === 0) {
    return { tags: [], bodyStartLineIndex: closingIndex + 1, hasBlockingError: false };
  }

  const lineCounter = new LineCounter();
  const doc = parseDocument(yamlText, {
    schema: 'core',
    uniqueKeys: true,
    lineCounter,
  });

  if (doc.errors.length > 0) {
    for (const err of doc.errors) {
      const startPos = err.linePos?.[0];
      collector.addError({
        line: (startPos?.line ?? 1) + 1,
        column: startPos?.col ?? 1,
        code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
        message: `Invalid YAML frontmatter: ${err.message}`,
      });
    }
    return { tags: [], bodyStartLineIndex: closingIndex + 1, hasBlockingError: true };
  }

  if (!doc.contents) {
    return { tags: [], bodyStartLineIndex: closingIndex + 1, hasBlockingError: false };
  }

  if (!isMap(doc.contents)) {
    collector.addError({
      line: 2,
      column: 1,
      code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
      message: 'YAML frontmatter root must be a key-value mapping object.',
    });
    return { tags: [], bodyStartLineIndex: closingIndex + 1, hasBlockingError: true };
  }

  const getLineOfOffset = (offset: number | undefined): number => {
    if (offset === undefined) {
      return 2;
    }
    return lineCounter.linePos(offset).line + 1;
  };

  let hasBlockingError = false;
  let title: string | undefined;
  let description: string | undefined;
  let sourceDocumentTitle: string | undefined;
  let sourceDocumentId: string | undefined;
  let sourceDocumentIdLine = 2;
  let tagsLine = 2;
  const rawTags: string[] = [];

  for (const item of doc.contents.items) {
    if (!isPair(item) || !isScalar(item.key)) {
      continue;
    }
    const key = String(item.key.value ?? '');
    const keyLine = getLineOfOffset(item.key.range?.[0]);

    if (isAlias(item.value)) {
      collector.addError({
        line: keyLine,
        column: 1,
        code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
        field: key,
        message: 'YAML aliases are not allowed in frontmatter.',
      });
      hasBlockingError = true;
      continue;
    }

    if (!KNOWN_FRONTMATTER_KEYS.has(key)) {
      collector.addWarning({
        line: keyLine,
        column: 1,
        code: QUIZ_PARSE_CODES.UNKNOWN_FRONTMATTER_KEY,
        field: key,
        message: `Unknown frontmatter key "${key}" ignored.`,
        meta: { key },
      });
      continue;
    }

    if (key === 'title') {
      if (!isScalar(item.value) || typeof item.value.value !== 'string') {
        if (item.value && !(isScalar(item.value) && item.value.value === null)) {
          collector.addError({
            line: keyLine,
            column: 1,
            code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
            field: 'title',
            message: 'Frontmatter "title" must be a string.',
          });
          hasBlockingError = true;
        }
        continue;
      }
      const trimmed = item.value.value.trim();
      if (trimmed.length > QUIZ_PARSER_LIMITS.MAX_TITLE_LENGTH) {
        collector.addError({
          line: keyLine,
          column: 1,
          code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
          field: 'title',
          message: `Frontmatter "title" exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_TITLE_LENGTH} characters.`,
          meta: { maxLength: QUIZ_PARSER_LIMITS.MAX_TITLE_LENGTH, actualLength: trimmed.length },
        });
        hasBlockingError = true;
      } else if (trimmed.length > 0) {
        title = trimmed;
      }
      continue;
    }

    if (key === 'description') {
      if (!isScalar(item.value) || typeof item.value.value !== 'string') {
        if (item.value && !(isScalar(item.value) && item.value.value === null)) {
          collector.addError({
            line: keyLine,
            column: 1,
            code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
            field: 'description',
            message: 'Frontmatter "description" must be a string.',
          });
          hasBlockingError = true;
        }
        continue;
      }
      const trimmed = item.value.value.trim();
      if (trimmed.length > QUIZ_PARSER_LIMITS.MAX_DESCRIPTION_LENGTH) {
        collector.addError({
          line: keyLine,
          column: 1,
          code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
          field: 'description',
          message: `Frontmatter "description" exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_DESCRIPTION_LENGTH} characters.`,
          meta: {
            maxLength: QUIZ_PARSER_LIMITS.MAX_DESCRIPTION_LENGTH,
            actualLength: trimmed.length,
          },
        });
        hasBlockingError = true;
      } else if (trimmed.length > 0) {
        description = trimmed;
      }
      continue;
    }

    if (key === 'tags') {
      tagsLine = keyLine;
      if (!item.value || (isScalar(item.value) && item.value.value === null)) {
        continue;
      }
      if (isSeq(item.value)) {
        for (const seqItem of item.value.items) {
          if (isAlias(seqItem)) {
            collector.addError({
              line: getLineOfOffset(seqItem.range?.[0]),
              column: 1,
              code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
              field: 'tags',
              message: 'YAML aliases are not allowed in frontmatter.',
            });
            hasBlockingError = true;
            continue;
          }
          if (!isScalar(seqItem) || typeof seqItem.value !== 'string') {
            collector.addError({
              line: getLineOfOffset(seqItem.range?.[0]),
              column: 1,
              code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
              field: 'tags',
              message: 'Frontmatter "tags" list items must be strings.',
            });
            hasBlockingError = true;
            continue;
          }
          const t = seqItem.value.trim();
          if (t.length === 0) {
            collector.addWarning({
              line: getLineOfOffset(seqItem.range?.[0]),
              column: 1,
              code: QUIZ_PARSE_CODES.EMPTY_TAG_IGNORED,
              field: 'tags',
              message: 'Empty tag in frontmatter ignored.',
            });
            continue;
          }
          if (t.length > QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH) {
            collector.addWarning({
              line: getLineOfOffset(seqItem.range?.[0]),
              column: 1,
              code: QUIZ_PARSE_CODES.TAG_TOO_LONG_IGNORED,
              field: 'tags',
              message: `Tag exceeding ${QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH} characters ignored.`,
              meta: { maxLength: QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH, actualLength: t.length },
            });
            continue;
          }
          rawTags.push(t);
        }
      } else if (isScalar(item.value) && typeof item.value.value === 'string') {
        for (const part of item.value.value.split(',')) {
          const t = part.trim();
          if (t.length === 0) {
            continue;
          }
          if (t.length > QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH) {
            collector.addWarning({
              line: keyLine,
              column: 1,
              code: QUIZ_PARSE_CODES.TAG_TOO_LONG_IGNORED,
              field: 'tags',
              message: `Tag exceeding ${QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH} characters ignored.`,
              meta: { maxLength: QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH, actualLength: t.length },
            });
            continue;
          }
          rawTags.push(t);
        }
      } else {
        collector.addError({
          line: keyLine,
          column: 1,
          code: QUIZ_PARSE_CODES.INVALID_FRONTMATTER,
          field: 'tags',
          message: 'Frontmatter "tags" must be an array of strings or a comma-separated string.',
        });
        hasBlockingError = true;
      }
      continue;
    }

    if (key === 'sourceDocument') {
      if (isScalar(item.value) && item.value.value !== null && item.value.value !== undefined) {
        const trimmed = String(item.value.value).trim();
        if (trimmed.length > QUIZ_PARSER_LIMITS.MAX_DOCUMENT_TITLE_LENGTH) {
          collector.addError({
            line: keyLine,
            column: 1,
            code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
            field: 'sourceDocument',
            message: `Frontmatter "sourceDocument" exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_DOCUMENT_TITLE_LENGTH} characters.`,
          });
          hasBlockingError = true;
        } else if (trimmed.length > 0) {
          sourceDocumentTitle = trimmed;
        }
      }
      continue;
    }

    if (key === 'sourceDocumentId') {
      sourceDocumentIdLine = keyLine;
      if (isScalar(item.value) && item.value.value !== null && item.value.value !== undefined) {
        const trimmed = String(item.value.value).trim();
        if (trimmed.length > 0) {
          if (isUuid(trimmed)) {
            sourceDocumentId = trimmed;
          } else {
            collector.addWarning({
              line: keyLine,
              column: 1,
              code: QUIZ_PARSE_CODES.INVALID_SOURCE_ID,
              field: 'sourceDocumentId',
              message: `Invalid UUID for sourceDocumentId "${trimmed}" ignored.`,
              meta: { value: trimmed },
            });
          }
        }
      }
    }
  }

  const dedupedTags = deduplicateTags(rawTags);
  let tags = dedupedTags;
  if (dedupedTags.length > QUIZ_PARSER_LIMITS.MAX_TAGS) {
    collector.addWarning({
      line: tagsLine,
      column: 1,
      code: QUIZ_PARSE_CODES.TOO_MANY_TAGS_IGNORED,
      field: 'tags',
      message: `More than ${QUIZ_PARSER_LIMITS.MAX_TAGS} unique tags found; extra tags were ignored.`,
      meta: { max: QUIZ_PARSER_LIMITS.MAX_TAGS, actual: dedupedTags.length },
    });
    tags = dedupedTags.slice(0, QUIZ_PARSER_LIMITS.MAX_TAGS);
  }

  let sourceDocument: ParsedSourceDocument | undefined;
  if (sourceDocumentTitle) {
    sourceDocument = {
      documentTitle: sourceDocumentTitle,
      ...(sourceDocumentId ? { documentId: sourceDocumentId } : {}),
    };
  } else if (sourceDocumentId) {
    collector.addWarning({
      line: sourceDocumentIdLine,
      column: 1,
      code: QUIZ_PARSE_CODES.MISSING_SOURCE_TITLE,
      field: 'sourceDocumentId',
      message: 'sourceDocumentId provided without sourceDocument title; ignored.',
    });
  }

  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    tags,
    ...(sourceDocument ? { sourceDocument } : {}),
    bodyStartLineIndex: closingIndex + 1,
    hasBlockingError,
  };
}
