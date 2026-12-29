import { QUIZ_PARSER_LIMITS, QUIZ_PARSE_CODES } from './constants';
import {
  parseStrictJsonAst,
  type JsonArrayNode,
  type JsonObjectNode,
  type JsonPropertyNode,
} from './json-ast';
import {
  DiagnosticCollector,
  deduplicateTags,
  isDifficultyLevel,
  isQuestionType,
  isUuid,
  preflightInput,
} from './shared';
import type {
  DifficultyLevel,
  ParsedQuestion,
  ParsedQuizOption,
  ParsedQuizSet,
  ParsedSourceDocument,
  ParsedSourceRef,
  QuestionType,
  QuizParseResult,
} from './types';

const QUIZ_SET_ALLOWED_KEYS = new Set([
  'schemaVersion',
  'id',
  'title',
  'description',
  'tags',
  'sourceDocument',
  'questions',
]);

const SOURCE_DOCUMENT_ALLOWED_KEYS = new Set(['documentId', 'documentTitle']);

const QUESTION_ALLOWED_KEYS = new Set([
  'id',
  'type',
  'prompt',
  'options',
  'correctOptionIds',
  'explanation',
  'difficulty',
  'sourceRef',
]);

const OPTION_ALLOWED_KEYS = new Set(['id', 'text']);

const SOURCE_REF_ALLOWED_KEYS = new Set(['documentId', 'documentTitle', 'section', 'page']);

function reportUnknownKeys(
  obj: JsonObjectNode,
  allowedKeys: ReadonlySet<string>,
  pathPrefix: string,
  collector: DiagnosticCollector,
): void {
  for (const prop of obj.properties) {
    if (!allowedKeys.has(prop.key)) {
      const field = pathPrefix ? `${pathPrefix}.${prop.key}` : prop.key;
      collector.addError({
        line: prop.keySpan.line,
        column: prop.keySpan.column,
        endLine: prop.keySpan.endLine,
        endColumn: prop.keySpan.endColumn,
        code: QUIZ_PARSE_CODES.UNKNOWN_FIELD,
        field,
        message: `Unknown field "${prop.key}".`,
        meta: { field: prop.key },
      });
    }
  }
}

function reportMissingRequired(
  parentObj: JsonObjectNode,
  key: string,
  pathPrefix: string,
  collector: DiagnosticCollector,
): void {
  const field = pathPrefix ? `${pathPrefix}.${key}` : key;
  collector.addError({
    line: parentObj.span.line,
    column: parentObj.span.column,
    code: QUIZ_PARSE_CODES.MISSING_REQUIRED_FIELD,
    field,
    message: `Missing required field "${key}".`,
    meta: { field: key },
  });
}

function parseOptionalString(
  prop: JsonPropertyNode | undefined,
  field: string,
  maxLength: number,
  collector: DiagnosticCollector,
  allowWhitespaceAsOmitted: boolean,
): string | undefined {
  if (!prop || prop.value.kind === 'null') {
    return undefined;
  }
  if (prop.value.kind !== 'string') {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      endLine: prop.value.span.endLine,
      endColumn: prop.value.span.endColumn,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field,
      message: `Field "${field}" must be a string.`,
      meta: { expected: 'string', actual: prop.value.kind },
    });
    return undefined;
  }
  const trimmed = prop.value.value.trim();
  if (trimmed.length === 0) {
    if (allowWhitespaceAsOmitted) {
      return undefined;
    }
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      endLine: prop.value.span.endLine,
      endColumn: prop.value.span.endColumn,
      code: QUIZ_PARSE_CODES.EMPTY_STRING,
      field,
      message: `Field "${field}" cannot be empty.`,
    });
    return undefined;
  }
  if (trimmed.length > maxLength) {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      endLine: prop.value.span.endLine,
      endColumn: prop.value.span.endColumn,
      code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
      field,
      message: `Field "${field}" exceeds maximum length of ${maxLength} characters.`,
      meta: { maxLength, actualLength: trimmed.length },
    });
    return undefined;
  }
  return trimmed;
}

function parseRequiredString(
  parentObj: JsonObjectNode,
  key: string,
  pathPrefix: string,
  maxLength: number,
  collector: DiagnosticCollector,
): string | null {
  const prop = parentObj.propertyMap.get(key);
  const field = pathPrefix ? `${pathPrefix}.${key}` : key;
  if (!prop) {
    reportMissingRequired(parentObj, key, pathPrefix, collector);
    return null;
  }
  if (prop.value.kind !== 'string') {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      endLine: prop.value.span.endLine,
      endColumn: prop.value.span.endColumn,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field,
      message: `Field "${field}" must be a string.`,
      meta: { expected: 'string', actual: prop.value.kind },
    });
    return null;
  }
  const trimmed = prop.value.value.trim();
  if (trimmed.length === 0) {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      endLine: prop.value.span.endLine,
      endColumn: prop.value.span.endColumn,
      code: QUIZ_PARSE_CODES.EMPTY_STRING,
      field,
      message: `Field "${field}" cannot be empty.`,
    });
    return null;
  }
  if (trimmed.length > maxLength) {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      endLine: prop.value.span.endLine,
      endColumn: prop.value.span.endColumn,
      code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
      field,
      message: `Field "${field}" exceeds maximum length of ${maxLength} characters.`,
      meta: { maxLength, actualLength: trimmed.length },
    });
    return null;
  }
  return trimmed;
}

function parseOptionalUuid(
  prop: JsonPropertyNode | undefined,
  field: string,
  collector: DiagnosticCollector,
): string | undefined {
  const value = parseOptionalString(prop, field, 64, collector, true);
  if (!value) {
    return undefined;
  }
  if (!isUuid(value)) {
    const span = prop?.value.span ?? { line: 1, column: 1 };
    collector.addError({
      line: span.line,
      column: span.column,
      code: QUIZ_PARSE_CODES.INVALID_UUID,
      field,
      message: `Field "${field}" must be a valid UUID.`,
      meta: { value },
    });
    return undefined;
  }
  return value;
}

function parseSourceDocument(
  prop: JsonPropertyNode | undefined,
  collector: DiagnosticCollector,
): ParsedSourceDocument | undefined {
  if (!prop || prop.value.kind === 'null') {
    return undefined;
  }
  if (prop.value.kind !== 'object') {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: 'sourceDocument',
      message: 'Field "sourceDocument" must be an object.',
      meta: { expected: 'object', actual: prop.value.kind },
    });
    return undefined;
  }
  const obj = prop.value;
  reportUnknownKeys(obj, SOURCE_DOCUMENT_ALLOWED_KEYS, 'sourceDocument', collector);

  const documentTitle = parseRequiredString(
    obj,
    'documentTitle',
    'sourceDocument',
    QUIZ_PARSER_LIMITS.MAX_DOCUMENT_TITLE_LENGTH,
    collector,
  );
  const documentId = parseOptionalUuid(
    obj.propertyMap.get('documentId'),
    'sourceDocument.documentId',
    collector,
  );

  if (!documentTitle) {
    return undefined;
  }
  return {
    documentTitle,
    ...(documentId ? { documentId } : {}),
  };
}

function parseSourceRef(
  prop: JsonPropertyNode | undefined,
  pathPrefix: string,
  collector: DiagnosticCollector,
): ParsedSourceRef | undefined {
  if (!prop || prop.value.kind === 'null') {
    return undefined;
  }
  const field = `${pathPrefix}.sourceRef`;
  if (prop.value.kind !== 'object') {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field,
      message: `Field "${field}" must be an object.`,
      meta: { expected: 'object', actual: prop.value.kind },
    });
    return undefined;
  }

  const obj = prop.value;
  reportUnknownKeys(obj, SOURCE_REF_ALLOWED_KEYS, field, collector);

  const documentTitle = parseRequiredString(
    obj,
    'documentTitle',
    field,
    QUIZ_PARSER_LIMITS.MAX_DOCUMENT_TITLE_LENGTH,
    collector,
  );
  const documentId = parseOptionalUuid(
    obj.propertyMap.get('documentId'),
    `${field}.documentId`,
    collector,
  );
  const section = parseOptionalString(
    obj.propertyMap.get('section'),
    `${field}.section`,
    QUIZ_PARSER_LIMITS.MAX_SECTION_LENGTH,
    collector,
    true,
  );

  let page: number | undefined;
  const pageProp = obj.propertyMap.get('page');
  if (pageProp && pageProp.value.kind !== 'null') {
    if (pageProp.value.kind !== 'number' || !pageProp.value.isInteger || pageProp.value.value < 1) {
      collector.addError({
        line: pageProp.value.span.line,
        column: pageProp.value.span.column,
        code: QUIZ_PARSE_CODES.INVALID_PAGE_NUMBER,
        field: `${field}.page`,
        message: 'Field "page" must be an integer >= 1.',
      });
    } else {
      page = pageProp.value.value;
    }
  }

  if (!documentTitle) {
    return undefined;
  }

  return {
    documentTitle,
    ...(documentId ? { documentId } : {}),
    ...(section ? { section } : {}),
    ...(page !== undefined ? { page } : {}),
  };
}

function parseTags(prop: JsonPropertyNode | undefined, collector: DiagnosticCollector): string[] {
  if (!prop || prop.value.kind === 'null') {
    return [];
  }
  if (prop.value.kind !== 'array') {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: 'tags',
      message: 'Field "tags" must be an array of strings.',
      meta: { expected: 'array', actual: prop.value.kind },
    });
    return [];
  }

  const rawTags: string[] = [];
  for (let i = 0; i < prop.value.items.length; i++) {
    const item = prop.value.items[i]!;
    const itemField = `tags[${i}]`;
    if (item.kind !== 'string') {
      collector.addError({
        line: item.span.line,
        column: item.span.column,
        code: QUIZ_PARSE_CODES.INVALID_TYPE,
        field: itemField,
        message: `Tag at index ${i} must be a string.`,
        meta: { expected: 'string', actual: item.kind },
      });
      continue;
    }
    const trimmed = item.value.trim();
    if (trimmed.length === 0) {
      collector.addError({
        line: item.span.line,
        column: item.span.column,
        code: QUIZ_PARSE_CODES.EMPTY_STRING,
        field: itemField,
        message: `Tag at index ${i} cannot be empty.`,
      });
      continue;
    }
    if (trimmed.length > QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH) {
      collector.addError({
        line: item.span.line,
        column: item.span.column,
        code: QUIZ_PARSE_CODES.FIELD_TOO_LONG,
        field: itemField,
        message: `Tag exceeds maximum length of ${QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH} characters.`,
        meta: { maxLength: QUIZ_PARSER_LIMITS.MAX_TAG_LENGTH, actualLength: trimmed.length },
      });
      continue;
    }
    rawTags.push(trimmed);
  }

  const deduped = deduplicateTags(rawTags);
  if (deduped.length > QUIZ_PARSER_LIMITS.MAX_TAGS) {
    collector.addError({
      line: prop.value.span.line,
      column: prop.value.span.column,
      code: QUIZ_PARSE_CODES.TOO_MANY_ITEMS,
      field: 'tags',
      message: `A Quiz Set can have at most ${QUIZ_PARSER_LIMITS.MAX_TAGS} unique tags.`,
      meta: { max: QUIZ_PARSER_LIMITS.MAX_TAGS, actual: deduped.length },
    });
    return deduped.slice(0, QUIZ_PARSER_LIMITS.MAX_TAGS);
  }

  return deduped;
}

function parseQuestion(
  node: JsonArrayNode['items'][number],
  index: number,
  seenQuestionIds: Set<string>,
  collector: DiagnosticCollector,
): ParsedQuestion | null {
  const path = `questions[${index}]`;
  if (node.kind !== 'object') {
    collector.addError({
      line: node.span.line,
      column: node.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: path,
      message: `Question at index ${index} must be an object.`,
      meta: { expected: 'object', actual: node.kind },
    });
    return null;
  }

  reportUnknownKeys(node, QUESTION_ALLOWED_KEYS, path, collector);

  const idProp = node.propertyMap.get('id');
  const id = parseOptionalString(
    idProp,
    `${path}.id`,
    QUIZ_PARSER_LIMITS.MAX_QUESTION_ID_LENGTH,
    collector,
    false,
  );
  if (id) {
    if (seenQuestionIds.has(id)) {
      const span = idProp?.value.span ?? node.span;
      collector.addError({
        line: span.line,
        column: span.column,
        code: QUIZ_PARSE_CODES.DUPLICATE_QUESTION_ID,
        field: `${path}.id`,
        message: `Duplicate question id "${id}" within the file.`,
        meta: { id },
      });
    } else {
      seenQuestionIds.add(id);
    }
  }

  // type
  let type: QuestionType | null = null;
  const typeProp = node.propertyMap.get('type');
  if (!typeProp) {
    reportMissingRequired(node, 'type', path, collector);
  } else if (typeProp.value.kind !== 'string') {
    collector.addError({
      line: typeProp.value.span.line,
      column: typeProp.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: `${path}.type`,
      message: 'Field "type" must be a string.',
      meta: { expected: 'string', actual: typeProp.value.kind },
    });
  } else if (!isQuestionType(typeProp.value.value)) {
    collector.addError({
      line: typeProp.value.span.line,
      column: typeProp.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_ENUM_VALUE,
      field: `${path}.type`,
      message: `Invalid question type "${typeProp.value.value}". Expected single_choice, multiple_choice, or true_false.`,
      meta: { value: typeProp.value.value },
    });
  } else {
    type = typeProp.value.value;
  }

  const prompt = parseRequiredString(
    node,
    'prompt',
    path,
    QUIZ_PARSER_LIMITS.MAX_PROMPT_LENGTH,
    collector,
  );

  // options
  const optionsProp = node.propertyMap.get('options');
  const options: ParsedQuizOption[] = [];
  const optionIds = new Set<string>();
  const optionTexts = new Set<string>();
  let optionsValid = false;

  if (!optionsProp) {
    reportMissingRequired(node, 'options', path, collector);
  } else if (optionsProp.value.kind !== 'array') {
    collector.addError({
      line: optionsProp.value.span.line,
      column: optionsProp.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: `${path}.options`,
      message: 'Field "options" must be an array.',
      meta: { expected: 'array', actual: optionsProp.value.kind },
    });
  } else {
    optionsValid = true;
    const arr = optionsProp.value;
    if (type === 'true_false') {
      if (arr.items.length !== QUIZ_PARSER_LIMITS.TRUE_FALSE_OPTIONS) {
        collector.addError({
          line: arr.span.line,
          column: arr.span.column,
          code: QUIZ_PARSE_CODES.INVALID_OPTIONS_COUNT,
          field: `${path}.options`,
          message: `true_false questions must have exactly ${QUIZ_PARSER_LIMITS.TRUE_FALSE_OPTIONS} options.`,
          meta: { expected: QUIZ_PARSER_LIMITS.TRUE_FALSE_OPTIONS, actual: arr.items.length },
        });
      }
    } else if (
      arr.items.length < QUIZ_PARSER_LIMITS.MIN_OPTIONS ||
      arr.items.length > QUIZ_PARSER_LIMITS.MAX_OPTIONS
    ) {
      collector.addError({
        line: arr.span.line,
        column: arr.span.column,
        code: QUIZ_PARSE_CODES.INVALID_OPTIONS_COUNT,
        field: `${path}.options`,
        message: `Question must have between ${QUIZ_PARSER_LIMITS.MIN_OPTIONS} and ${QUIZ_PARSER_LIMITS.MAX_OPTIONS} options.`,
        meta: {
          min: QUIZ_PARSER_LIMITS.MIN_OPTIONS,
          max: QUIZ_PARSER_LIMITS.MAX_OPTIONS,
          actual: arr.items.length,
        },
      });
    }

    for (let i = 0; i < arr.items.length; i++) {
      const optNode = arr.items[i]!;
      const optPath = `${path}.options[${i}]`;
      if (optNode.kind !== 'object') {
        collector.addError({
          line: optNode.span.line,
          column: optNode.span.column,
          code: QUIZ_PARSE_CODES.INVALID_TYPE,
          field: optPath,
          message: `Option at index ${i} must be an object.`,
          meta: { expected: 'object', actual: optNode.kind },
        });
        optionsValid = false;
        continue;
      }

      reportUnknownKeys(optNode, OPTION_ALLOWED_KEYS, optPath, collector);

      const optId = parseRequiredString(
        optNode,
        'id',
        optPath,
        QUIZ_PARSER_LIMITS.MAX_OPTION_ID_LENGTH,
        collector,
      );
      const optText = parseRequiredString(
        optNode,
        'text',
        optPath,
        QUIZ_PARSER_LIMITS.MAX_OPTION_TEXT_LENGTH,
        collector,
      );

      if (optId) {
        if (optionIds.has(optId)) {
          const optIdSpan = optNode.propertyMap.get('id')?.value.span ?? optNode.span;
          collector.addError({
            line: optIdSpan.line,
            column: optIdSpan.column,
            code: QUIZ_PARSE_CODES.DUPLICATE_OPTION_ID,
            field: `${optPath}.id`,
            message: `Duplicate option id "${optId}" within the question.`,
            meta: { id: optId },
          });
        } else {
          optionIds.add(optId);
        }
      }

      if (optText) {
        if (optionTexts.has(optText)) {
          const textSpan = optNode.propertyMap.get('text')?.value.span ?? optNode.span;
          collector.addWarning({
            line: textSpan.line,
            column: textSpan.column,
            code: QUIZ_PARSE_CODES.DUPLICATE_OPTION_TEXT,
            field: `${optPath}.text`,
            message: `Duplicate option text "${optText}" within the question.`,
            meta: { text: optText },
          });
        } else {
          optionTexts.add(optText);
        }
      }

      if (optId && optText) {
        options.push({ id: optId, text: optText });
      } else {
        optionsValid = false;
      }
    }
  }

  // correctOptionIds
  const correctProp = node.propertyMap.get('correctOptionIds');
  const correctOptionIds: string[] = [];
  const seenCorrectIds = new Set<string>();

  if (!correctProp) {
    reportMissingRequired(node, 'correctOptionIds', path, collector);
  } else if (correctProp.value.kind !== 'array') {
    collector.addError({
      line: correctProp.value.span.line,
      column: correctProp.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: `${path}.correctOptionIds`,
      message: 'Field "correctOptionIds" must be an array of strings.',
      meta: { expected: 'array', actual: correctProp.value.kind },
    });
  } else {
    const arr = correctProp.value;
    for (let i = 0; i < arr.items.length; i++) {
      const item = arr.items[i]!;
      const itemPath = `${path}.correctOptionIds[${i}]`;
      if (item.kind !== 'string') {
        collector.addError({
          line: item.span.line,
          column: item.span.column,
          code: QUIZ_PARSE_CODES.INVALID_TYPE,
          field: itemPath,
          message: 'Each correctOptionIds entry must be a string.',
          meta: { expected: 'string', actual: item.kind },
        });
        continue;
      }
      const cid = item.value.trim();
      if (cid.length === 0) {
        collector.addError({
          line: item.span.line,
          column: item.span.column,
          code: QUIZ_PARSE_CODES.EMPTY_STRING,
          field: itemPath,
          message: 'correctOptionIds entry cannot be empty.',
        });
        continue;
      }
      if (seenCorrectIds.has(cid)) {
        collector.addError({
          line: item.span.line,
          column: item.span.column,
          code: QUIZ_PARSE_CODES.DUPLICATE_CORRECT_OPTION_ID,
          field: itemPath,
          message: `Duplicate correctOptionId "${cid}".`,
          meta: { id: cid },
        });
        continue;
      }
      seenCorrectIds.add(cid);

      if (optionsValid && !optionIds.has(cid)) {
        collector.addError({
          line: item.span.line,
          column: item.span.column,
          code: QUIZ_PARSE_CODES.UNKNOWN_CORRECT_OPTION_ID,
          field: itemPath,
          message: `correctOptionId "${cid}" does not match any option id.`,
          meta: { id: cid },
        });
      }
      correctOptionIds.push(cid);
    }

    if (type === 'single_choice' || type === 'true_false') {
      if (correctOptionIds.length !== 1) {
        collector.addError({
          line: arr.span.line,
          column: arr.span.column,
          code: QUIZ_PARSE_CODES.INVALID_CORRECT_COUNT,
          field: `${path}.correctOptionIds`,
          message: `${type} questions must have exactly 1 correct option.`,
          meta: { expected: 1, actual: correctOptionIds.length },
        });
      }
    } else if (type === 'multiple_choice') {
      if (
        correctOptionIds.length < 1 ||
        (optionsValid && correctOptionIds.length > options.length)
      ) {
        collector.addError({
          line: arr.span.line,
          column: arr.span.column,
          code: QUIZ_PARSE_CODES.INVALID_CORRECT_COUNT,
          field: `${path}.correctOptionIds`,
          message: 'multiple_choice questions must have at least 1 valid correct option.',
          meta: { min: 1, actual: correctOptionIds.length },
        });
      }
    }
  }

  const explanation = parseOptionalString(
    node.propertyMap.get('explanation'),
    `${path}.explanation`,
    QUIZ_PARSER_LIMITS.MAX_EXPLANATION_LENGTH,
    collector,
    true,
  );

  let difficulty: DifficultyLevel | undefined;
  const diffProp = node.propertyMap.get('difficulty');
  if (diffProp && diffProp.value.kind !== 'null') {
    if (diffProp.value.kind !== 'string') {
      collector.addError({
        line: diffProp.value.span.line,
        column: diffProp.value.span.column,
        code: QUIZ_PARSE_CODES.INVALID_TYPE,
        field: `${path}.difficulty`,
        message: 'Field "difficulty" must be a string.',
        meta: { expected: 'string', actual: diffProp.value.kind },
      });
    } else if (!isDifficultyLevel(diffProp.value.value)) {
      collector.addError({
        line: diffProp.value.span.line,
        column: diffProp.value.span.column,
        code: QUIZ_PARSE_CODES.INVALID_ENUM_VALUE,
        field: `${path}.difficulty`,
        message: `Invalid difficulty "${diffProp.value.value}". Expected easy, medium, or hard.`,
        meta: { value: diffProp.value.value },
      });
    } else {
      difficulty = diffProp.value.value;
    }
  }

  const sourceRef = parseSourceRef(node.propertyMap.get('sourceRef'), path, collector);

  if (!type || !prompt) {
    return null;
  }

  return {
    ...(id ? { id } : {}),
    type,
    prompt,
    options,
    correctOptionIds,
    ...(explanation ? { explanation } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(sourceRef ? { sourceRef } : {}),
  };
}

export function parseQuizJson(raw: string): QuizParseResult {
  const preflight = preflightInput(raw, 'json');
  if ('failure' in preflight) {
    return preflight.failure;
  }

  const collector = new DiagnosticCollector();

  // Pass 1: strict RFC 8259 syntax & duplicate key collection
  const astResult = parseStrictJsonAst(preflight.normalized, QUIZ_PARSER_LIMITS.MAX_JSON_DEPTH);
  if (astResult.errors.length > 0 || !astResult.root) {
    for (const err of astResult.errors) {
      collector.addError({
        line: err.line,
        column: err.column,
        endLine: err.endLine,
        endColumn: err.endColumn,
        code: err.code,
        message: err.message,
        meta: err.meta,
      });
    }
    return collector.buildResult({
      format: 'json',
      canImport: false,
      quizSet: null,
      totalBlocks: 0,
      validQuestions: 0,
      invalidQuestions: 0,
    });
  }

  // Pass 2: AST-direct schema & semantic validation
  const root = astResult.root;
  if (root.kind !== 'object') {
    collector.addError({
      line: root.span.line,
      column: root.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      message: 'Top-level JSON value must be a Quiz Set object.',
      meta: { expected: 'object', actual: root.kind },
    });
    return collector.buildResult({
      format: 'json',
      canImport: false,
      quizSet: null,
      totalBlocks: 0,
      validQuestions: 0,
      invalidQuestions: 0,
    });
  }

  reportUnknownKeys(root, QUIZ_SET_ALLOWED_KEYS, '', collector);

  const schemaVersionProp = root.propertyMap.get('schemaVersion');
  if (schemaVersionProp) {
    if (
      schemaVersionProp.value.kind !== 'number' ||
      !schemaVersionProp.value.isInteger ||
      schemaVersionProp.value.value !== 1
    ) {
      collector.addError({
        line: schemaVersionProp.value.span.line,
        column: schemaVersionProp.value.span.column,
        code: QUIZ_PARSE_CODES.UNSUPPORTED_SCHEMA_VERSION,
        field: 'schemaVersion',
        message: 'Only schemaVersion 1 is supported.',
      });
    }
  }

  const id = parseOptionalString(
    root.propertyMap.get('id'),
    'id',
    QUIZ_PARSER_LIMITS.MAX_QUESTION_ID_LENGTH,
    collector,
    false,
  );
  const title = parseRequiredString(
    root,
    'title',
    '',
    QUIZ_PARSER_LIMITS.MAX_TITLE_LENGTH,
    collector,
  );
  const description = parseOptionalString(
    root.propertyMap.get('description'),
    'description',
    QUIZ_PARSER_LIMITS.MAX_DESCRIPTION_LENGTH,
    collector,
    true,
  );
  const tags = parseTags(root.propertyMap.get('tags'), collector);
  const sourceDocument = parseSourceDocument(root.propertyMap.get('sourceDocument'), collector);

  const questionsProp = root.propertyMap.get('questions');
  const questions: ParsedQuestion[] = [];
  const seenQuestionIds = new Set<string>();
  let totalBlocks = 0;

  if (!questionsProp) {
    reportMissingRequired(root, 'questions', '', collector);
  } else if (questionsProp.value.kind !== 'array') {
    collector.addError({
      line: questionsProp.value.span.line,
      column: questionsProp.value.span.column,
      code: QUIZ_PARSE_CODES.INVALID_TYPE,
      field: 'questions',
      message: 'Field "questions" must be an array.',
      meta: { expected: 'array', actual: questionsProp.value.kind },
    });
  } else {
    const arr = questionsProp.value;
    totalBlocks = arr.items.length;

    if (arr.items.length === 0) {
      collector.addError({
        line: arr.span.line,
        column: arr.span.column,
        code: QUIZ_PARSE_CODES.NO_VALID_QUESTIONS,
        field: 'questions',
        message: 'Quiz Set must contain at least 1 question.',
      });
    } else if (arr.items.length > QUIZ_PARSER_LIMITS.MAX_QUESTIONS) {
      collector.addError({
        line: arr.span.line,
        column: arr.span.column,
        code: QUIZ_PARSE_CODES.TOO_MANY_QUESTIONS,
        field: 'questions',
        message: `Quiz Set exceeds the maximum of ${QUIZ_PARSER_LIMITS.MAX_QUESTIONS} questions.`,
        meta: { max: QUIZ_PARSER_LIMITS.MAX_QUESTIONS, actual: arr.items.length },
      });
    } else {
      for (let i = 0; i < arr.items.length; i++) {
        const parsed = parseQuestion(arr.items[i]!, i, seenQuestionIds, collector);
        if (parsed) {
          questions.push(parsed);
        }
      }
    }
  }

  const valid = !collector.hasErrors;
  const quizSet: ParsedQuizSet | null =
    valid && title
      ? {
          schemaVersion: 1,
          ...(id ? { id } : {}),
          title,
          ...(description ? { description } : {}),
          tags,
          ...(sourceDocument ? { sourceDocument } : {}),
          questions,
        }
      : null;

  return collector.buildResult({
    format: 'json',
    canImport: valid && quizSet !== null,
    quizSet,
    totalBlocks,
    validQuestions: valid ? questions.length : 0,
    invalidQuestions: valid ? 0 : Math.max(0, totalBlocks - questions.length),
  });
}
