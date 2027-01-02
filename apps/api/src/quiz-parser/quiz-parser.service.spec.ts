import { describe, expect, it } from 'vitest';
import { QuizParserService } from './quiz-parser.service';
import { SAMPLE_QUIZ_SET } from './sample-templates';

describe('QuizParserService', () => {
  const service = new QuizParserService();

  it('delegates parse, serialize, filename, tag normalization, and sample templates', () => {
    const jsonSample = service.getSampleTemplate('json');
    expect(jsonSample.filename).toBe('oh-my-kno-sample.quiz.json');
    expect(service.parse('json', jsonSample.content).valid).toBe(true);
    expect(service.parseJson(jsonSample.content).valid).toBe(true);

    const mdSample = service.getSampleTemplate('md');
    expect(mdSample.filename).toBe('oh-my-kno-sample.quiz.md');
    expect(service.parse('md', mdSample.content).valid).toBe(true);
    expect(service.parseMarkdown(mdSample.content).valid).toBe(true);

    expect(service.serialize('json', SAMPLE_QUIZ_SET)).toBe(jsonSample.content);
    expect(service.serialize('md', SAMPLE_QUIZ_SET)).toBe(mdSample.content);
    expect(service.buildExportFilename('Hệ Điều Hành', 'json')).toBe('he-dieu-hanh.quiz.json');
    expect(service.normalizeTag('  Hệ   Điều Hành  ')).toBe('Hệ Điều Hành');
    expect(service.normalizeTagKey('  Hệ   Điều Hành  ')).toBe('hệ điều hành');
  });
});
