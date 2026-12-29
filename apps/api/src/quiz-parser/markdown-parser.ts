import { OPTION_IDS, QUIZ_PARSER_LIMITS, QUIZ_PARSE_CODES } from './constants';
import { parseMarkdownFrontmatter } from './markdown-frontmatter';
import {
  DiagnosticCollector,
  inferQuestionType,
  isDifficultyLevel,
  isQuestionType,
  isTrueFalseOptionPair,
  isUuid,
  preflightInput,
  stripMarkdownExtension,
} from './shared';
import type {
  DifficultyLevel,
  MarkdownParseOptions,
  ParsedQuestion,
  ParsedQuizOption,
  ParsedQuizSet,
  ParsedSourceRef,
  QuestionType,
  QuizParseResult,
} from './types';

interface FenceState {
  kind: 'code' | 'math';
  char: '`' | '~' | '$';
  length: number;
  openLine: number; // 1-based
}

interface RawOption {
  line: number; // 1-based
  checked: boolean;
  lines: string[]; // first line text (after checkbox) + continuation lines
}

interface ParsedMetadata {
  difficulty?: DifficultyLevel;
  typeOverride?: QuestionType;
  hasInvalidTypeOverride: boolean;
  sourceRef?: ParsedSourceRef;
}

const QUESTION_HEADING_RE = /^(#{2,3})[ \t]+(.*)$/;
const H1_HEADING_RE = /^#[ \t]+(.+)$/;
const TASK_ITEM_RE = /^( {0,3})[-*+][ \t]+\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;
const HORIZONTAL_RULE_RE = /^ {0,3}(?:---+|[*]{3,})[ \t]*$/;
const HTML_COMMENT_SINGLE_RE = /^[ \t]*<!--([\s\S]*?)-->[ \t]*$/;
const BLOCKQUOTE_PREFIX_RE = /^ {0,3}> ?(.*)$/;
const EXPLANATION_LABEL_RE = /^\*\*(?:Explanation|Giải thích):\*\*[ \t]*/i;

function stripQuestionHeadingPrefix(text: string): string {
  const trimmed = text.trim();
  // Strip Q<n> with optional [:.)] or standing alone, case-insensitive
  const qMatch = /^q\d+(?:[ \t]*[:.)][ \t]*|[ \t]+|$)(.*)$/i.exec(trimmed);
  if (qMatch) {
    return (qMatch[1] ?? '').trim();
  }
  // Strip bare <n> ONLY when followed by delimiter [:.)] so "2024 Olympics" / "3NF" stay intact
  const numMatch = /^\d+[:.)][ \t]*(.*)$/.exec(trimmed);
  if (numMatch) {
    return (numMatch[1] ?? '').trim();
  }
  return trimmed;
}

function updateFenceState(
  current: FenceState | null,
  line: string,
  lineNumber: number,
): FenceState | null {
  const trimmed = line.replace(/^ {0,3}/, '');

  if (current === null) {
    // Check CommonMark code fence (backtick or tilde, length >= 3)
    const codeMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (codeMatch) {
      const marker = codeMatch[1]!;
      const info = codeMatch[2] ?? '';
      const char = marker[0] as '`' | '~';
      // Per CommonMark §4.5, backtick fence info strings cannot contain backticks
      if (char === '`' && info.includes('`')) {
        return null;
      }
      return { kind: 'code', char, length: marker.length, openLine: lineNumber };
    }

    // Check display math fence ($$)
    if (trimmed.startsWith('$$')) {
      const after = trimmed.slice(2);
      // Single-line $$ ... $$ closes immediately on the same line
      if (after.includes('$$')) {
        return null;
      }
      return { kind: 'math', char: '$', length: 2, openLine: lineNumber };
    }

    return null;
  }

  if (current.kind === 'code') {
    const closeRe = new RegExp(`^\\${current.char}{${current.length},}[ \\t]*$`);
    if (closeRe.test(trimmed)) {
      return null;
    }
    return current;
  }

  // math fence closes on line ending with $$ or containing $$
  if (/^\$\$[ \t]*$/.test(trimmed) || trimmed.endsWith('$$')) {
    return null;
  }
  return current;
}

function splitEscapedSemicolons(raw: string): string[] {
  const parts: string[] = [];
  let buf = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === '\\' && i + 1 < raw.length && raw[i + 1] === ';') {
      buf += ';';
      i++;
      continue;
    }
    if (ch === ';') {
      parts.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  parts.push(buf);
  return parts;
}

function splitSourceShorthand(rawSource: string): {
  title: string;
  section?: string;
  page?: number;
} {
  // Search for the LAST `#` NOT immediately followed by whitespace (so "C# Basics" is never split)
  for (let i = rawSource.length - 1; i >= 0; i--) {
    if (rawSource[i] === '#') {
      const next = rawSource[i + 1];
      if (next !== undefined && next !== ' ' && next !== '\t') {
        const title = rawSource.slice(0, i).trim();
        const anchor = rawSource.slice(i + 1).trim();
        if (title.length > 0 && anchor.length > 0) {
          const pageMatch = /^page=(\d+)$/i.exec(anchor);
          if (pageMatch) {
            const pageNum = Number(pageMatch[1]);
            if (Number.isSafeInteger(pageNum) && pageNum >= 1) {
              return { title, page: pageNum };
            }
          }
          return { title, section: anchor };
        }
      }
    }
  }
  return { title: rawSource.trim() };
}

function parseMetadataComments(
  comments: readonly { line: number; body: string }[],
  collector: DiagnosticCollector,
): ParsedMetadata {
  let difficulty: DifficultyLevel | undefined;
  let typeOverride: QuestionType | undefined;
  let hasInvalidTypeOverride = false;
  let sourceRaw: string | undefined;
  let explicitSection: string | undefined;
  let explicitPage: number | undefined;
  let sourceId: string | undefined;
  let sourceIdLine = 1;

  for (const comment of comments) {
    const entries = splitEscapedSemicolons(comment.body);
    for (const entry of entries) {
      const trimmedEntry = entry.trim();
      if (trimmedEntry.length === 0) {
        continue;
      }
      const colonIdx = trimmedEntry.indexOf(':');
      if (colonIdx === -1) {
        collector.addWarning({
          line: comment.line,
          column: 1,
          code: QUIZ_PARSE_CODES.UNKNOWN_METADATA_KEY,
          message: `Unrecognized metadata entry "${trimmedEntry}" ignored.`,
          meta: { entry: trimmedEntry },
        });
        continue;
      }

      const rawKey = trimmedEntry.slice(0, colonIdx).trim().toLowerCase();
      const value = trimmedEntry.slice(colonIdx + 1).trim();

      switch (rawKey) {
        case 'difficulty':
          if (isDifficultyLevel(value.toLowerCase())) {
            difficulty = value.toLowerCase() as DifficultyLevel;
          } else {
            collector.addWarning({
              line: comment.line,
              column: 1,
              code: QUIZ_PARSE_CODES.INVALID_DIFFICULTY,
              field: 'difficulty',
              message: `Invalid difficulty "${value}" ignored. Expected easy, medium, or hard.`,
              meta: { value },
            });
          }
          break;

        case 'type':
          if (isQuestionType(value.toLowerCase())) {
            typeOverride = value.toLowerCase() as QuestionType;
          } else {
            hasInvalidTypeOverride = true;
            collector.addError({
              line: comment.line,
              column: 1,
              code: QUIZ_PARSE_CODES.INVALID_TYPE_OVERRIDE,
              field: 'type',
              message: `Invalid explicit type "${value}". Expected single_choice, multiple_choice, or true_false.`,
              meta: { value },
            });
          }
          break;

        case 'source':
          if (value.length > 0) {
            sourceRaw = value;
          }
          break;

        case 'section':
          if (value.length > 0) {
            explicitSection = value.slice(0, QUIZ_PARSER_LIMITS.MAX_SECTION_LENGTH);
          }
          break;

        case 'page': {
          const parsed = Number(value);
          if (/^\d+$/.test(value) && Number.isSafeInteger(parsed) && parsed >= 1) {
            explicitPage = parsed;
          } else {
            collector.addWarning({
              line: comment.line,
              column: 1,
              code: QUIZ_PARSE_CODES.INVALID_PAGE_METADATA,
              field: 'page',
              message: `Invalid page number "${value}" ignored. Expected integer >= 1.`,
              meta: { value },
            });
          }
          break;
        }

        case 'sourceid':
          sourceIdLine = comment.line;
          if (value.length > 0) {
            if (isUuid(value)) {
              sourceId = value;
            } else {
              collector.addWarning({
                line: comment.line,
                column: 1,
                code: QUIZ_PARSE_CODES.INVALID_SOURCE_ID,
                field: 'sourceId',
                message: `Invalid UUID for sourceId "${value}" ignored; reference will stay detached.`,
                meta: { value },
              });
            }
          }
          break;

        default:
          collector.addWarning({
            line: comment.line,
            column: 1,
            code: QUIZ_PARSE_CODES.UNKNOWN_METADATA_KEY,
            message: `Unknown metadata key "${rawKey}" ignored.`,
            meta: { key: rawKey },
          });
      }
    }
  }

  let sourceRef: ParsedSourceRef | undefined;
  if (sourceRaw) {
    if (explicitSection !== undefined || explicitPage !== undefined) {
      sourceRef = {
        documentTitle: sourceRaw.slice(0, QUIZ_PARSER_LIMITS.MAX_DOCUMENT_TITLE_LENGTH),
        ...(sourceId ? { documentId: sourceId } : {}),
        ...(explicitSection ? { section: explicitSection } : {}),
        ...(explicitPage !== undefined ? { page: explicitPage } : {}),
      };
    } else {
      const split = splitSourceShorthand(sourceRaw);
      if (split.title.length > 0) {
        sourceRef = {
          documentTitle: split.title.slice(0, QUIZ_PARSER_LIMITS.MAX_DOCUMENT_TITLE_LENGTH),
          ...(sourceId ? { documentId: sourceId } : {}),
          ...(split.section
            ? { section: split.section.slice(0, QUIZ_PARSER_LIMITS.MAX_SECTION_LENGTH) }
            : {}),
          ...(split.page !== undefined ? { page: split.page } : {}),
        };
      }
    }
  } else if (sourceId) {
    collector.addWarning({
      line: sourceIdLine,
      column: 1,
      code: QUIZ_PARSE_CODES.MISSING_SOURCE_TITLE,
      field: 'sourceId',
      message: 'sourceId provided without source title; ignored.',
    });
  }

  return {
    ...(difficulty ? { difficulty } : {}),
    ...(typeOverride ? { typeOverride } : {}),
    hasInvalidTypeOverride,
    ...(sourceRef ? { sourceRef } : {}),
  };
}

function dedentContinuationLines(lines: readonly string[]): string {
  if (lines.length === 0) {
    return '';
  }
  if (lines.length === 1) {
    return lines[0]!.trim();
  }

  const first = lines[0]!;
  const rest = lines.slice(1);

  // Measure minimum leading indentation across non-empty continuation lines
  let minIndent = Infinity;
  for (const raw of rest) {
    if (raw.trim().length === 0) {
      continue;
    }
    if (raw.startsWith('\t')) {
      minIndent = Math.min(minIndent, 1);
      continue;
    }
    let spaces = 0;
    while (spaces < raw.length && raw[spaces] === ' ') {
      spaces++;
    }
    minIndent = Math.min(minIndent, spaces);
  }

  const dedentedRest = rest.map((raw) => {
    if (raw.trim().length === 0) {
      return '';
    }
    if (raw.startsWith('\t')) {
      return raw.slice(1);
    }
    return minIndent === Infinity ? raw : raw.slice(minIndent);
  });

  const combined = first.length > 0 ? [first, ...dedentedRest] : dedentedRest;
  return combined.join('\n').trim();
}

function parseQuestionBlock(
  headingLineNumber: number,
  headingRest: string,
  bodyLines: readonly { line: number; text: string }[],
  collector: DiagnosticCollector,
): ParsedQuestion | null {
  let blockHasError = false;

  // 1. Extract leading metadata comments (immediately under heading, blank lines allowed)
  const metadataComments: { line: number; body: string }[] = [];
  let cursor = 0;
  while (cursor < bodyLines.length) {
    const entry = bodyLines[cursor]!;
    if (entry.text.trim().length === 0) {
      cursor++;
      continue;
    }
    const commentMatch = HTML_COMMENT_SINGLE_RE.exec(entry.text);
    if (commentMatch) {
      metadataComments.push({ line: entry.line, body: commentMatch[1] ?? '' });
      cursor++;
      continue;
    }
    break;
  }

  const metadata = parseMetadataComments(metadataComments, collector);
  if (metadata.hasInvalidTypeOverride) {
    blockHasError = true;
  }

  // 2. Scan remaining lines with fence-awareness to separate prompt, options, and trailing
  const promptBodyLines: string[] = [];
  const rawOptions: RawOption[] = [];
  const afterOptionsLines: { line: number; text: string }[] = [];

  let phase: 'prompt' | 'options' | 'after' = 'prompt';
  let fence: FenceState | null = null;
  let pendingBlankLines: { line: number; text: string }[] = [];

  for (let i = cursor; i < bodyLines.length; i++) {
    const entry = bodyLines[i]!;
    const { line: lineNo, text } = entry;

    if (phase === 'prompt') {
      if (fence === null) {
        const taskMatch = TASK_ITEM_RE.exec(text);
        if (taskMatch) {
          phase = 'options';
          rawOptions.push({
            line: lineNo,
            checked: (taskMatch[2] ?? ' ').toLowerCase() === 'x',
            lines: [taskMatch[3] ?? ''],
          });
          continue;
        }
        if (HORIZONTAL_RULE_RE.test(text)) {
          // Trailing separator before next question
          continue;
        }
      }
      promptBodyLines.push(text);
      fence = updateFenceState(fence, text, lineNo);
      continue;
    }

    if (phase === 'options') {
      const currentOption = rawOptions[rawOptions.length - 1]!;

      if (text.trim().length === 0) {
        pendingBlankLines.push(entry);
        continue;
      }

      if (fence !== null) {
        // Inside an open fence within an option: append blanks + line unconditionally
        for (const b of pendingBlankLines) {
          currentOption.lines.push('');
          void b;
        }
        pendingBlankLines = [];
        currentOption.lines.push(text);
        fence = updateFenceState(fence, text, lineNo);
        continue;
      }

      const taskMatch = TASK_ITEM_RE.exec(text);
      if (taskMatch) {
        pendingBlankLines = [];
        rawOptions.push({
          line: lineNo,
          checked: (taskMatch[2] ?? ' ').toLowerCase() === 'x',
          lines: [taskMatch[3] ?? ''],
        });
        continue;
      }

      // Check CommonMark continuation indent (>= 2 spaces or 1 tab)
      if (text.startsWith('  ') || text.startsWith('\t')) {
        for (const b of pendingBlankLines) {
          currentOption.lines.push('');
          void b;
        }
        pendingBlankLines = [];
        currentOption.lines.push(text);
        fence = updateFenceState(fence, text, lineNo);
        continue;
      }

      // Otherwise transition to trailing/explanation phase
      phase = 'after';
      pendingBlankLines = [];
      afterOptionsLines.push(entry);
      continue;
    }

    // phase === 'after'
    afterOptionsLines.push(entry);
  }

  // Check unclosed fence in prompt/options
  if (fence !== null) {
    collector.addError({
      line: fence.openLine,
      column: 1,
      code: QUIZ_PARSE_CODES.UNCLOSED_FENCE,
      message: `Unclosed ${fence.kind === 'code' ? 'fenced code block' : 'display math block'} opened at line ${fence.openLine}.`,
      meta: { openLine: fence.openLine, kind: fence.kind },
    });
    blockHasError = true;
  }

  // 3. Parse explanation blockquote & check unexpected trailing content
  let explanation: string | undefined;
  let bqFence: FenceState | null = null;
  let explanationStarted = false;
  let explanationFinished = false;
  const explanationLines: string[] = [];

  for (const entry of afterOptionsLines) {
    const { line: lineNo, text } = entry;
    if (text.trim().length === 0) {
      if (explanationStarted && !explanationFinished) {
        if (bqFence !== null) {
          explanationLines.push('');
        } else {
          explanationFinished = true;
        }
      }
      continue;
    }

    if (HORIZONTAL_RULE_RE.test(text) || HTML_COMMENT_SINGLE_RE.test(text)) {
      if (explanationStarted && !explanationFinished && bqFence === null) {
        explanationFinished = true;
      }
      continue;
    }

    const bqMatch = BLOCKQUOTE_PREFIX_RE.exec(text);
    if (bqMatch && !explanationFinished) {
      explanationStarted = true;
      const inner = bqMatch[1] ?? '';
      explanationLines.push(inner);
      bqFence = updateFenceState(bqFence, inner, lineNo);
      continue;
    }

    if (explanationStarted && !explanationFinished && bqFence === null) {
      explanationFinished = true;
    }

    collector.addWarning({
      line: lineNo,
      column: 1,
      code: QUIZ_PARSE_CODES.UNEXPECTED_TRAILING_CONTENT,
      message: 'Unexpected trailing content after options ignored.',
    });
  }

  if (bqFence !== null) {
    collector.addError({
      line: bqFence.openLine,
      column: 1,
      code: QUIZ_PARSE_CODES.UNCLOSED_FENCE,
      message: `Unclosed ${bqFence.kind === 'code' ? 'fenced code block' : 'display math block'} in explanation opened at line ${bqFence.openLine}.`,
      meta: { openLine: bqFence.openLine, kind: bqFence.kind },
    });
    blockHasError = true;
  }

  if (explanationLines.length > 0) {
    const joined = explanationLines.join('\n').trim();
    const stripped = joined.replace(EXPLANATION_LABEL_RE, '').trim();
    if (stripped.length > QUIZ_PARSER_LIMITS.MAX_EXPLANATION_LENGTH) {
      collector.addError({
        line: afterOptionsLines[0]?.line ?? headingLineNumber,
        column: 1,
        code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
        field: 'explanation',
        message: `Explanation exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_EXPLANATION_LENGTH} characters.`,
        meta: {
          maxLength: QUIZ_PARSER_LIMITS.MAX_EXPLANATION_LENGTH,
          actualLength: stripped.length,
        },
      });
      blockHasError = true;
    } else if (stripped.length > 0) {
      explanation = stripped;
    }
  }

  // 4. Assemble and validate prompt
  const promptParts: string[] = [];
  if (headingRest.length > 0) {
    promptParts.push(headingRest);
  }
  const promptBody = promptBodyLines.join('\n').trim();
  if (promptBody.length > 0) {
    promptParts.push(promptBody);
  }
  const prompt = promptParts.join('\n\n').trim();

  if (prompt.length === 0) {
    collector.addError({
      line: headingLineNumber,
      column: 1,
      code: QUIZ_PARSE_CODES.EMPTY_PROMPT,
      field: 'prompt',
      message: 'Question prompt cannot be empty.',
    });
    blockHasError = true;
  } else if (prompt.length > QUIZ_PARSER_LIMITS.MAX_PROMPT_LENGTH) {
    collector.addError({
      line: headingLineNumber,
      column: 1,
      code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
      field: 'prompt',
      message: `Question prompt exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_PROMPT_LENGTH} characters.`,
      meta: { maxLength: QUIZ_PARSER_LIMITS.MAX_PROMPT_LENGTH, actualLength: prompt.length },
    });
    blockHasError = true;
  }

  // 5. Validate options
  if (rawOptions.length < QUIZ_PARSER_LIMITS.MIN_OPTIONS) {
    collector.addError({
      line: headingLineNumber,
      column: 1,
      code: QUIZ_PARSE_CODES.INVALID_OPTIONS_COUNT,
      field: 'options',
      message: `Question must have at least ${QUIZ_PARSER_LIMITS.MIN_OPTIONS} options (found ${rawOptions.length}).`,
      meta: { min: QUIZ_PARSER_LIMITS.MIN_OPTIONS, actual: rawOptions.length },
    });
    blockHasError = true;
  } else if (rawOptions.length > QUIZ_PARSER_LIMITS.MAX_OPTIONS) {
    collector.addError({
      line: rawOptions[QUIZ_PARSER_LIMITS.MAX_OPTIONS]?.line ?? headingLineNumber,
      column: 1,
      code: QUIZ_PARSE_CODES.INVALID_OPTIONS_COUNT,
      field: 'options',
      message: `Question cannot have more than ${QUIZ_PARSER_LIMITS.MAX_OPTIONS} options (found ${rawOptions.length}).`,
      meta: { max: QUIZ_PARSER_LIMITS.MAX_OPTIONS, actual: rawOptions.length },
    });
    blockHasError = true;
  }

  const options: ParsedQuizOption[] = [];
  const correctOptionIds: string[] = [];
  const seenOptionTexts = new Set<string>();

  for (let i = 0; i < rawOptions.length; i++) {
    const rawOpt = rawOptions[i]!;
    const text = dedentContinuationLines(rawOpt.lines);
    if (text.length === 0) {
      collector.addError({
        line: rawOpt.line,
        column: 1,
        code: QUIZ_PARSE_CODES.EMPTY_OPTION_TEXT,
        field: `options[${i}]`,
        message: 'Option text cannot be empty.',
      });
      blockHasError = true;
      continue;
    }
    if (text.length > QUIZ_PARSER_LIMITS.MAX_OPTION_TEXT_LENGTH) {
      collector.addError({
        line: rawOpt.line,
        column: 1,
        code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
        field: `options[${i}]`,
        message: `Option text exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_OPTION_TEXT_LENGTH} characters.`,
        meta: {
          maxLength: QUIZ_PARSER_LIMITS.MAX_OPTION_TEXT_LENGTH,
          actualLength: text.length,
        },
      });
      blockHasError = true;
      continue;
    }

    if (seenOptionTexts.has(text)) {
      collector.addWarning({
        line: rawOpt.line,
        column: 1,
        code: QUIZ_PARSE_CODES.DUPLICATE_OPTION_TEXT,
        field: `options[${i}]`,
        message: `Duplicate option text "${text}" within the question.`,
        meta: { text },
      });
    } else {
      seenOptionTexts.add(text);
    }

    const optId = OPTION_IDS[i] ?? `opt_${i + 1}`;
    options.push({ id: optId, text });
    if (rawOpt.checked) {
      correctOptionIds.push(optId);
    }
  }

  if (rawOptions.length > 0 && correctOptionIds.length === 0) {
    collector.addError({
      line: headingLineNumber,
      column: 1,
      code: QUIZ_PARSE_CODES.NO_CORRECT_OPTION,
      field: 'correctOptionIds',
      message: 'Question must have at least 1 checked ([x]) option.',
    });
    blockHasError = true;
  }

  // 6. Resolve & validate question type
  let resolvedType: QuestionType;
  if (metadata.typeOverride) {
    resolvedType = metadata.typeOverride;
    if (resolvedType === 'single_choice' && correctOptionIds.length > 1) {
      collector.addError({
        line: headingLineNumber,
        column: 1,
        code: QUIZ_PARSE_CODES.TYPE_OVERRIDE_CONFLICT,
        field: 'type',
        message: 'Explicit type "single_choice" conflicts with multiple checked options.',
      });
      blockHasError = true;
    } else if (resolvedType === 'true_false') {
      if (rawOptions.length !== QUIZ_PARSER_LIMITS.TRUE_FALSE_OPTIONS) {
        collector.addError({
          line: headingLineNumber,
          column: 1,
          code: QUIZ_PARSE_CODES.TYPE_OVERRIDE_CONFLICT,
          field: 'type',
          message: 'Explicit type "true_false" requires exactly 2 options.',
        });
        blockHasError = true;
      } else if (correctOptionIds.length > 1) {
        collector.addError({
          line: headingLineNumber,
          column: 1,
          code: QUIZ_PARSE_CODES.TYPE_OVERRIDE_CONFLICT,
          field: 'type',
          message: 'Explicit type "true_false" allows only 1 checked option.',
        });
        blockHasError = true;
      }
    }
  } else {
    resolvedType = inferQuestionType(options, correctOptionIds.length);
    if (resolvedType === 'true_false' && !isTrueFalseOptionPair(options)) {
      resolvedType = 'single_choice';
    }
  }

  if (blockHasError) {
    return null;
  }

  return {
    type: resolvedType,
    prompt,
    options,
    correctOptionIds,
    ...(explanation ? { explanation } : {}),
    ...(metadata.difficulty ? { difficulty: metadata.difficulty } : {}),
    ...(metadata.sourceRef ? { sourceRef: metadata.sourceRef } : {}),
  };
}

interface RawQuestionBlock {
  headingLine: number; // 1-based
  headingRest: string;
  bodyLines: { line: number; text: string }[];
}

export function parseQuizMarkdown(raw: string, options?: MarkdownParseOptions): QuizParseResult {
  const preflight = preflightInput(raw, 'md');
  if ('failure' in preflight) {
    return preflight.failure;
  }

  const collector = new DiagnosticCollector();
  const lines = preflight.normalized.split('\n');

  // 1. Parse optional YAML frontmatter
  const frontmatter = parseMarkdownFrontmatter(lines, collector);

  // 2. Scan document body with fence-awareness to split into Question blocks
  let h1Title: string | undefined;
  const blocks: RawQuestionBlock[] = [];
  let currentBlock: RawQuestionBlock | null = null;
  let docFence: FenceState | null = null;

  for (let i = frontmatter.bodyStartLineIndex; i < lines.length; i++) {
    const lineNo = i + 1;
    const text = lines[i]!;

    if (docFence === null) {
      const qHeading = QUESTION_HEADING_RE.exec(text);
      if (qHeading) {
        currentBlock = {
          headingLine: lineNo,
          headingRest: stripQuestionHeadingPrefix(qHeading[2] ?? ''),
          bodyLines: [],
        };
        blocks.push(currentBlock);
        continue;
      }

      if (currentBlock === null && h1Title === undefined) {
        const h1Match = H1_HEADING_RE.exec(text);
        if (h1Match) {
          h1Title = (h1Match[1] ?? '').trim().slice(0, QUIZ_PARSER_LIMITS.MAX_TITLE_LENGTH);
          continue;
        }
      }
    }

    if (currentBlock !== null) {
      currentBlock.bodyLines.push({ line: lineNo, text });
    }
    docFence = updateFenceState(docFence, text, lineNo);
  }

  // 3. Enforce 1,000-question file-level cap
  if (blocks.length > QUIZ_PARSER_LIMITS.MAX_QUESTIONS) {
    collector.addError({
      line: blocks[QUIZ_PARSER_LIMITS.MAX_QUESTIONS]?.headingLine ?? 1,
      column: 1,
      code: QUIZ_PARSE_CODES.TOO_MANY_QUESTIONS,
      message: `Quiz Set exceeds the maximum of ${QUIZ_PARSER_LIMITS.MAX_QUESTIONS} questions (found ${blocks.length}).`,
      meta: { max: QUIZ_PARSER_LIMITS.MAX_QUESTIONS, actual: blocks.length },
    });
    return collector.buildResult({
      format: 'md',
      canImport: false,
      quizSet: null,
      totalBlocks: blocks.length,
      validQuestions: 0,
      invalidQuestions: blocks.length,
    });
  }

  // 4. Parse each Question block independently (partial import)
  const validQuestions: ParsedQuestion[] = [];
  for (const block of blocks) {
    const parsed = parseQuestionBlock(
      block.headingLine,
      block.headingRest,
      block.bodyLines,
      collector,
    );
    if (parsed) {
      validQuestions.push(parsed);
    }
  }

  const invalidQuestions = blocks.length - validQuestions.length;

  if (validQuestions.length === 0 && !frontmatter.hasBlockingError) {
    collector.addError({
      line: blocks[0]?.headingLine ?? 1,
      column: 1,
      code: QUIZ_PARSE_CODES.NO_VALID_QUESTIONS,
      message: 'No valid questions found in Markdown input.',
    });
  }

  // 5. Title fallback chain: frontmatter.title -> first # H1 -> filename -> "Untitled Quiz Set"
  const filenameTitle = options?.filename
    ? stripMarkdownExtension(options.filename).trim().slice(0, QUIZ_PARSER_LIMITS.MAX_TITLE_LENGTH)
    : '';
  const title =
    frontmatter.title ||
    (h1Title && h1Title.length > 0 ? h1Title : '') ||
    (filenameTitle.length > 0 ? filenameTitle : '') ||
    'Untitled Quiz Set';

  const canImport = !frontmatter.hasBlockingError && validQuestions.length >= 1;
  const quizSet: ParsedQuizSet | null = canImport
    ? {
        schemaVersion: 1,
        title,
        ...(frontmatter.description ? { description: frontmatter.description } : {}),
        tags: frontmatter.tags,
        ...(frontmatter.sourceDocument ? { sourceDocument: frontmatter.sourceDocument } : {}),
        questions: validQuestions,
      }
    : null;

  return collector.buildResult({
    format: 'md',
    canImport,
    quizSet,
    totalBlocks: blocks.length,
    validQuestions: validQuestions.length,
    invalidQuestions,
  });
}
