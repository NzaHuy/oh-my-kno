import { QUIZ_PARSER_LIMITS, QUIZ_PARSE_CODES, type QuizParseCode } from './constants';

export interface JsonSpan {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export type JsonAstNode =
  JsonObjectNode | JsonArrayNode | JsonStringNode | JsonNumberNode | JsonBooleanNode | JsonNullNode;

export interface JsonPropertyNode {
  key: string;
  keySpan: JsonSpan;
  value: JsonAstNode;
}

export interface JsonObjectNode {
  kind: 'object';
  span: JsonSpan;
  properties: JsonPropertyNode[];
  propertyMap: Map<string, JsonPropertyNode>;
}

export interface JsonArrayNode {
  kind: 'array';
  span: JsonSpan;
  items: JsonAstNode[];
}

export interface JsonStringNode {
  kind: 'string';
  span: JsonSpan;
  value: string;
}

export interface JsonNumberNode {
  kind: 'number';
  span: JsonSpan;
  value: number;
  isInteger: boolean;
}

export interface JsonBooleanNode {
  kind: 'boolean';
  span: JsonSpan;
  value: boolean;
}

export interface JsonNullNode {
  kind: 'null';
  span: JsonSpan;
}

export interface JsonAstError {
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  code: QuizParseCode;
  message: string;
  meta?: Record<string, string | number | boolean>;
}

export interface JsonAstParseResult {
  root: JsonAstNode | null;
  errors: JsonAstError[];
}

class JsonSyntaxAbort extends Error {
  constructor(public readonly diagnostic: JsonAstError) {
    super(diagnostic.message);
  }
}

export function parseStrictJsonAst(
  input: string,
  maxDepth: number = QUIZ_PARSER_LIMITS.MAX_JSON_DEPTH,
): JsonAstParseResult {
  const parser = new StrictJsonParser(input, maxDepth);
  return parser.parse();
}

function isJsonWhitespace(ch: number): boolean {
  // RFC 8259 §2: Space, Horizontal tab, Line feed, Carriage return
  return ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d;
}

function isDigit(ch: number): boolean {
  return ch >= 0x30 && ch <= 0x39;
}

function isHexDigit(ch: number): boolean {
  return (ch >= 0x30 && ch <= 0x39) || (ch >= 0x41 && ch <= 0x46) || (ch >= 0x61 && ch <= 0x66);
}

class StrictJsonParser {
  private pos = 0;
  private line = 1;
  private column = 1;
  private readonly len: number;
  private readonly duplicateErrors: JsonAstError[] = [];

  constructor(
    private readonly input: string,
    private readonly maxDepth: number,
  ) {
    this.len = input.length;
  }

  parse(): JsonAstParseResult {
    try {
      this.skipWhitespace();
      if (this.pos >= this.len) {
        return {
          root: null,
          errors: [
            {
              line: this.line,
              column: this.column,
              code: QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
              message: 'Unexpected end of JSON input.',
            },
          ],
        };
      }

      const root = this.parseValue(0);
      this.skipWhitespace();

      if (this.pos < this.len) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          `Unexpected trailing character '${this.describeChar(this.input.charCodeAt(this.pos))}' after JSON value.`,
        );
      }

      return {
        root,
        errors: this.duplicateErrors,
      };
    } catch (err) {
      if (err instanceof JsonSyntaxAbort) {
        return {
          root: null,
          errors: [...this.duplicateErrors, err.diagnostic],
        };
      }
      throw err;
    }
  }

  private abort(
    code: QuizParseCode,
    message: string,
    line: number = this.line,
    column: number = this.column,
    meta?: Record<string, string | number | boolean>,
  ): never {
    throw new JsonSyntaxAbort({ line, column, code, message, meta });
  }

  private describeChar(code: number): string {
    if (code < 0x20) {
      return `\\u${code.toString(16).padStart(4, '0')}`;
    }
    return String.fromCharCode(code);
  }

  private advance(): number {
    const ch = this.input.charCodeAt(this.pos++);
    if (ch === 0x0a) {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
    return ch;
  }

  private skipWhitespace(): void {
    while (this.pos < this.len && isJsonWhitespace(this.input.charCodeAt(this.pos))) {
      this.advance();
    }
  }

  private parseValue(depth: number): JsonAstNode {
    if (depth > this.maxDepth) {
      this.abort(
        QUIZ_PARSE_CODES.JSON_MAX_DEPTH_EXCEEDED,
        `JSON nesting depth exceeds maximum allowed depth (${this.maxDepth}).`,
        this.line,
        this.column,
        { maxDepth: this.maxDepth },
      );
    }

    this.skipWhitespace();
    if (this.pos >= this.len) {
      this.abort(QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR, 'Unexpected end of JSON input.');
    }

    const ch = this.input.charCodeAt(this.pos);
    switch (ch) {
      case 0x7b: // '{'
        return this.parseObject(depth + 1);
      case 0x5b: // '['
        return this.parseArray(depth + 1);
      case 0x22: // '"'
        return this.parseString();
      case 0x74: // 't'
        return this.parseLiteral('true', true);
      case 0x66: // 'f'
        return this.parseLiteral('false', false);
      case 0x6e: // 'n'
        return this.parseNull();
      case 0x2d: // '-'
        return this.parseNumber();
      default:
        if (isDigit(ch)) {
          return this.parseNumber();
        }
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          `Unexpected token '${this.describeChar(ch)}'.`,
        );
    }
  }

  private parseObject(depth: number): JsonObjectNode {
    if (depth > this.maxDepth) {
      this.abort(
        QUIZ_PARSE_CODES.JSON_MAX_DEPTH_EXCEEDED,
        `JSON nesting depth exceeds maximum allowed depth (${this.maxDepth}).`,
        this.line,
        this.column,
        { maxDepth: this.maxDepth },
      );
    }

    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // consume '{'

    const properties: JsonPropertyNode[] = [];
    const propertyMap = new Map<string, JsonPropertyNode>();

    this.skipWhitespace();
    if (this.pos < this.len && this.input.charCodeAt(this.pos) === 0x7d) {
      this.advance(); // consume '}'
      return {
        kind: 'object',
        span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
        properties,
        propertyMap,
      };
    }

    while (true) {
      this.skipWhitespace();
      if (this.pos >= this.len) {
        this.abort(QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR, "Unterminated JSON object (expected '}').");
      }

      if (this.input.charCodeAt(this.pos) !== 0x22) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          `Expected double-quoted property name, got '${this.describeChar(this.input.charCodeAt(this.pos))}'.`,
        );
      }

      const keyNode = this.parseString();
      this.skipWhitespace();

      if (this.pos >= this.len || this.input.charCodeAt(this.pos) !== 0x3a) {
        this.abort(QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR, "Expected ':' after object property name.");
      }
      this.advance(); // consume ':'

      const valueNode = this.parseValue(depth);

      if (propertyMap.has(keyNode.value)) {
        this.duplicateErrors.push({
          line: keyNode.span.line,
          column: keyNode.span.column,
          endLine: keyNode.span.endLine,
          endColumn: keyNode.span.endColumn,
          code: QUIZ_PARSE_CODES.JSON_DUPLICATE_KEY,
          message: `Duplicate JSON object key "${keyNode.value}".`,
          meta: { key: keyNode.value },
        });
      } else {
        const prop: JsonPropertyNode = {
          key: keyNode.value,
          keySpan: keyNode.span,
          value: valueNode,
        };
        properties.push(prop);
        propertyMap.set(keyNode.value, prop);
      }

      this.skipWhitespace();
      if (this.pos >= this.len) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          "Unterminated JSON object (expected ',' or '}').",
        );
      }

      const next = this.input.charCodeAt(this.pos);
      if (next === 0x2c) {
        this.advance(); // consume ','
        this.skipWhitespace();
        if (this.pos < this.len && this.input.charCodeAt(this.pos) === 0x7d) {
          this.abort(
            QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
            'Trailing comma is not allowed in strict JSON.',
          );
        }
        continue;
      }

      if (next === 0x7d) {
        this.advance(); // consume '}'
        return {
          kind: 'object',
          span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
          properties,
          propertyMap,
        };
      }

      this.abort(
        QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
        `Expected ',' or '}' in JSON object, got '${this.describeChar(next)}'.`,
      );
    }
  }

  private parseArray(depth: number): JsonArrayNode {
    if (depth > this.maxDepth) {
      this.abort(
        QUIZ_PARSE_CODES.JSON_MAX_DEPTH_EXCEEDED,
        `JSON nesting depth exceeds maximum allowed depth (${this.maxDepth}).`,
        this.line,
        this.column,
        { maxDepth: this.maxDepth },
      );
    }

    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // consume '['

    const items: JsonAstNode[] = [];
    this.skipWhitespace();
    if (this.pos < this.len && this.input.charCodeAt(this.pos) === 0x5d) {
      this.advance(); // consume ']'
      return {
        kind: 'array',
        span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
        items,
      };
    }

    while (true) {
      const item = this.parseValue(depth);
      items.push(item);

      this.skipWhitespace();
      if (this.pos >= this.len) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          "Unterminated JSON array (expected ',' or ']').",
        );
      }

      const next = this.input.charCodeAt(this.pos);
      if (next === 0x2c) {
        this.advance(); // consume ','
        this.skipWhitespace();
        if (this.pos < this.len && this.input.charCodeAt(this.pos) === 0x5d) {
          this.abort(
            QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
            'Trailing comma is not allowed in strict JSON.',
          );
        }
        continue;
      }

      if (next === 0x5d) {
        this.advance(); // consume ']'
        return {
          kind: 'array',
          span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
          items,
        };
      }

      this.abort(
        QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
        `Expected ',' or ']' in JSON array, got '${this.describeChar(next)}'.`,
      );
    }
  }

  private parseString(): JsonStringNode {
    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // consume opening '"'

    let result = '';
    while (this.pos < this.len) {
      const ch = this.input.charCodeAt(this.pos);

      if (ch === 0x22) {
        this.advance(); // consume closing '"'
        return {
          kind: 'string',
          span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
          value: result,
        };
      }

      if (ch < 0x20) {
        this.abort(
          QUIZ_PARSE_CODES.INVALID_CONTROL_CHAR,
          `Unescaped control character '${this.describeChar(ch)}' in JSON string.`,
        );
      }

      if (ch === 0x5c) {
        const escLine = this.line;
        const escCol = this.column;
        this.advance(); // consume '\'
        if (this.pos >= this.len) {
          this.abort(
            QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
            'Unterminated escape sequence in JSON string.',
            escLine,
            escCol,
          );
        }
        const esc = this.advance();
        switch (esc) {
          case 0x22:
            result += '"';
            break;
          case 0x5c:
            result += '\\';
            break;
          case 0x2f:
            result += '/';
            break;
          case 0x62:
            result += '\b';
            break;
          case 0x66:
            result += '\f';
            break;
          case 0x6e:
            result += '\n';
            break;
          case 0x72:
            result += '\r';
            break;
          case 0x74:
            result += '\t';
            break;
          case 0x75: {
            const codeUnit = this.parseHex4(escLine, escCol);
            if (codeUnit === 0) {
              this.abort(
                QUIZ_PARSE_CODES.INVALID_CONTROL_CHAR,
                'NUL escape (\\u0000) is not allowed.',
                escLine,
                escCol,
              );
            }
            if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
              // High surrogate must be immediately followed by \uDC00..\uDFFF
              if (
                this.pos + 1 < this.len &&
                this.input.charCodeAt(this.pos) === 0x5c &&
                this.input.charCodeAt(this.pos + 1) === 0x75
              ) {
                const lowLine = this.line;
                const lowCol = this.column;
                this.advance(); // '\'
                this.advance(); // 'u'
                const low = this.parseHex4(lowLine, lowCol);
                if (low >= 0xdc00 && low <= 0xdfff) {
                  result += String.fromCharCode(codeUnit, low);
                  break;
                }
                this.abort(
                  QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
                  'Invalid low surrogate in UTF-16 escape sequence.',
                  lowLine,
                  lowCol,
                );
              }
              this.abort(
                QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
                'Lone high surrogate in UTF-16 escape sequence.',
                escLine,
                escCol,
              );
            }
            if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
              this.abort(
                QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
                'Lone low surrogate in UTF-16 escape sequence.',
                escLine,
                escCol,
              );
            }
            result += String.fromCharCode(codeUnit);
            break;
          }
          default:
            this.abort(
              QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
              `Invalid escape sequence '\\${this.describeChar(esc)}'.`,
              escLine,
              escCol,
            );
        }
        continue;
      }

      // Check raw lone surrogates inside string literals
      if (ch >= 0xd800 && ch <= 0xdbff) {
        const next = this.pos + 1 < this.len ? this.input.charCodeAt(this.pos + 1) : 0;
        if (next >= 0xdc00 && next <= 0xdfff) {
          this.advance();
          this.advance();
          result += String.fromCharCode(ch, next);
          continue;
        }
        this.abort(
          QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
          'Lone high surrogate character is not allowed.',
        );
      }
      if (ch >= 0xdc00 && ch <= 0xdfff) {
        this.abort(
          QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
          'Lone low surrogate character is not allowed.',
        );
      }

      this.advance();
      result += String.fromCharCode(ch);
    }

    this.abort(
      QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
      'Unterminated JSON string.',
      startLine,
      startCol,
    );
  }

  private parseHex4(escLine: number, escCol: number): number {
    if (this.pos + 4 > this.len) {
      this.abort(
        QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
        'Incomplete \\uXXXX unicode escape sequence.',
        escLine,
        escCol,
      );
    }
    let hex = '';
    for (let i = 0; i < 4; i++) {
      const ch = this.input.charCodeAt(this.pos);
      if (!isHexDigit(ch)) {
        this.abort(
          QUIZ_PARSE_CODES.INVALID_UNICODE_ESCAPE,
          `Invalid hex digit '${this.describeChar(ch)}' in \\uXXXX escape sequence.`,
        );
      }
      hex += String.fromCharCode(this.advance());
    }
    return parseInt(hex, 16);
  }

  private parseNumber(): JsonNumberNode {
    const startPos = this.pos;
    const startLine = this.line;
    const startCol = this.column;

    if (this.input.charCodeAt(this.pos) === 0x2d) {
      this.advance();
    }

    if (this.pos >= this.len) {
      this.abort(QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR, 'Incomplete number in JSON.');
    }

    const firstDigit = this.input.charCodeAt(this.pos);
    if (firstDigit === 0x30) {
      this.advance();
      if (this.pos < this.len && isDigit(this.input.charCodeAt(this.pos))) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          'Leading zeros are not allowed in strict JSON numbers.',
          startLine,
          startCol,
        );
      }
    } else if (isDigit(firstDigit)) {
      while (this.pos < this.len && isDigit(this.input.charCodeAt(this.pos))) {
        this.advance();
      }
    } else {
      this.abort(
        QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
        `Expected digit in JSON number, got '${this.describeChar(firstDigit)}'.`,
      );
    }

    let hasFraction = false;
    if (this.pos < this.len && this.input.charCodeAt(this.pos) === 0x2e) {
      hasFraction = true;
      this.advance();
      if (this.pos >= this.len || !isDigit(this.input.charCodeAt(this.pos))) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          'Expected at least one digit after decimal point in JSON number.',
        );
      }
      while (this.pos < this.len && isDigit(this.input.charCodeAt(this.pos))) {
        this.advance();
      }
    }

    let hasExponent = false;
    if (
      this.pos < this.len &&
      (this.input.charCodeAt(this.pos) === 0x65 || this.input.charCodeAt(this.pos) === 0x45)
    ) {
      hasExponent = true;
      this.advance();
      if (
        this.pos < this.len &&
        (this.input.charCodeAt(this.pos) === 0x2b || this.input.charCodeAt(this.pos) === 0x2d)
      ) {
        this.advance();
      }
      if (this.pos >= this.len || !isDigit(this.input.charCodeAt(this.pos))) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          'Expected digit in exponent of JSON number.',
        );
      }
      while (this.pos < this.len && isDigit(this.input.charCodeAt(this.pos))) {
        this.advance();
      }
    }

    const raw = this.input.slice(startPos, this.pos);
    const value = Number(raw);
    const isInteger = !hasFraction && !hasExponent && Number.isSafeInteger(value);

    return {
      kind: 'number',
      span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
      value,
      isInteger,
    };
  }

  private parseLiteral(literal: string, boolVal: boolean): JsonBooleanNode {
    const startLine = this.line;
    const startCol = this.column;
    for (let i = 0; i < literal.length; i++) {
      if (this.pos >= this.len || this.input.charCodeAt(this.pos) !== literal.charCodeAt(i)) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          `Invalid literal; expected '${literal}'.`,
          startLine,
          startCol,
        );
      }
      this.advance();
    }
    return {
      kind: 'boolean',
      span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
      value: boolVal,
    };
  }

  private parseNull(): JsonNullNode {
    const startLine = this.line;
    const startCol = this.column;
    const literal = 'null';
    for (let i = 0; i < literal.length; i++) {
      if (this.pos >= this.len || this.input.charCodeAt(this.pos) !== literal.charCodeAt(i)) {
        this.abort(
          QUIZ_PARSE_CODES.JSON_SYNTAX_ERROR,
          "Invalid literal; expected 'null'.",
          startLine,
          startCol,
        );
      }
      this.advance();
    }
    return {
      kind: 'null',
      span: { line: startLine, column: startCol, endLine: this.line, endColumn: this.column },
    };
  }
}
