import { Injectable } from '@nestjs/common';
import { parseQuizJson } from './json-parser';
import { parseQuizMarkdown } from './markdown-parser';
import { SAMPLE_QUIZ_JSON, SAMPLE_QUIZ_MARKDOWN, SAMPLE_QUIZ_SET } from './sample-templates';
import { serializeQuizSetToJson, serializeQuizSetToMarkdown } from './serializers';
import { buildQuizExportFilename, normalizeTag, normalizeTagKey } from './shared';
import type { MarkdownParseOptions, ParsedQuizSet, QuizParseResult } from './types';

@Injectable()
export class QuizParserService {
  parse(format: 'json' | 'md', content: string, options?: MarkdownParseOptions): QuizParseResult {
    return format === 'json' ? parseQuizJson(content) : parseQuizMarkdown(content, options);
  }

  parseJson(content: string): QuizParseResult {
    return parseQuizJson(content);
  }

  parseMarkdown(content: string, options?: MarkdownParseOptions): QuizParseResult {
    return parseQuizMarkdown(content, options);
  }

  serialize(format: 'json' | 'md', quizSet: ParsedQuizSet): string {
    return format === 'json'
      ? serializeQuizSetToJson(quizSet)
      : serializeQuizSetToMarkdown(quizSet);
  }

  buildExportFilename(title: string, format: 'json' | 'md'): string {
    return buildQuizExportFilename(title, format);
  }

  normalizeTag(name: string): string {
    return normalizeTag(name);
  }

  normalizeTagKey(name: string): string {
    return normalizeTagKey(name);
  }

  getSampleTemplate(format: 'json' | 'md'): {
    filename: string;
    content: string;
    quizSet: ParsedQuizSet;
  } {
    return {
      filename: format === 'json' ? 'oh-my-kno-sample.quiz.json' : 'oh-my-kno-sample.quiz.md',
      content: format === 'json' ? SAMPLE_QUIZ_JSON : SAMPLE_QUIZ_MARKDOWN,
      quizSet: SAMPLE_QUIZ_SET,
    };
  }
}
