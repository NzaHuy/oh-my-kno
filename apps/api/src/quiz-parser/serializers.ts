import { stringify as stringifyYaml } from 'yaml';
import { deduplicateTags, inferQuestionType } from './shared';
import type { ParsedQuestion, ParsedQuizSet } from './types';

function escapeMetadataValue(value: string): string {
  return value.replace(/;/g, '\\;').replace(/-->/g, '--\\>');
}

function buildMetadataComment(question: ParsedQuestion): string | null {
  const parts: string[] = [];

  if (question.difficulty) {
    parts.push(`difficulty: ${question.difficulty}`);
  }

  const inferred = inferQuestionType(question.options, question.correctOptionIds.length);
  if (question.type !== inferred) {
    parts.push(`type: ${question.type}`);
  }

  if (question.sourceRef) {
    const { documentTitle, documentId, section, page } = question.sourceRef;
    const escapedTitle = escapeMetadataValue(documentTitle);
    if (section && page === undefined && !documentTitle.includes('#')) {
      parts.push(`source: ${escapedTitle}#${escapeMetadataValue(section)}`);
    } else {
      parts.push(`source: ${escapedTitle}`);
      if (section) {
        parts.push(`section: ${escapeMetadataValue(section)}`);
      }
    }
    if (page !== undefined) {
      parts.push(`page: ${page}`);
    }
    if (documentId) {
      parts.push(`sourceId: ${documentId}`);
    }
  }

  if (parts.length === 0) {
    return null;
  }

  return `<!-- ${parts.join('; ')} -->`;
}

function needsSeparatePromptBody(prompt: string): boolean {
  if (prompt.includes('\n')) {
    return true;
  }
  const trimmed = prompt.trimStart();
  return (
    trimmed.startsWith('```') ||
    trimmed.startsWith('~~~') ||
    trimmed.startsWith('$$') ||
    trimmed.startsWith('>') ||
    /^[-*+][ \t]+/.test(trimmed) ||
    /^\d+[.)][ \t]+/.test(trimmed)
  );
}

export function serializeQuizSetToJson(quizSet: ParsedQuizSet): string {
  const tags = deduplicateTags(quizSet.tags);

  const payload: Record<string, unknown> = {
    schemaVersion: 1,
  };

  if (quizSet.id) {
    payload.id = quizSet.id;
  }

  payload.title = quizSet.title.trim();

  if (quizSet.description && quizSet.description.trim().length > 0) {
    payload.description = quizSet.description.trim();
  }

  if (tags.length > 0) {
    payload.tags = tags;
  }

  if (quizSet.sourceDocument) {
    const srcDoc: Record<string, string> = {};
    if (quizSet.sourceDocument.documentId) {
      srcDoc.documentId = quizSet.sourceDocument.documentId;
    }
    srcDoc.documentTitle = quizSet.sourceDocument.documentTitle.trim();
    payload.sourceDocument = srcDoc;
  }

  payload.questions = quizSet.questions.map((q) => {
    const questionObj: Record<string, unknown> = {};
    if (q.id) {
      questionObj.id = q.id;
    }
    questionObj.type = q.type;
    questionObj.prompt = q.prompt.trim();
    questionObj.options = q.options.map((opt) => ({
      id: opt.id.trim(),
      text: opt.text.trim(),
    }));
    questionObj.correctOptionIds = [...q.correctOptionIds];
    if (q.explanation && q.explanation.trim().length > 0) {
      questionObj.explanation = q.explanation.trim();
    }
    if (q.difficulty) {
      questionObj.difficulty = q.difficulty;
    }
    if (q.sourceRef) {
      const ref: Record<string, string | number> = {};
      if (q.sourceRef.documentId) {
        ref.documentId = q.sourceRef.documentId;
      }
      ref.documentTitle = q.sourceRef.documentTitle.trim();
      if (q.sourceRef.section && q.sourceRef.section.trim().length > 0) {
        ref.section = q.sourceRef.section.trim();
      }
      if (q.sourceRef.page !== undefined) {
        ref.page = q.sourceRef.page;
      }
      questionObj.sourceRef = ref;
    }
    return questionObj;
  });

  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function serializeQuizSetToMarkdown(quizSet: ParsedQuizSet): string {
  const tags = deduplicateTags(quizSet.tags);
  const frontmatterObj: Record<string, unknown> = {
    title: quizSet.title.trim(),
  };

  if (quizSet.description && quizSet.description.trim().length > 0) {
    frontmatterObj.description = quizSet.description.trim();
  }

  if (tags.length > 0) {
    frontmatterObj.tags = tags;
  }

  if (quizSet.sourceDocument) {
    frontmatterObj.sourceDocument = quizSet.sourceDocument.documentTitle.trim();
    if (quizSet.sourceDocument.documentId) {
      frontmatterObj.sourceDocumentId = quizSet.sourceDocument.documentId;
    }
  }

  const frontmatterYaml = stringifyYaml(frontmatterObj, { lineWidth: 0 }).trimEnd();
  const sections: string[] = [`---\n${frontmatterYaml}\n---`];

  quizSet.questions.forEach((question, idx) => {
    const num = idx + 1;
    const lines: string[] = [];
    const prompt = question.prompt.trim();
    const metaComment = buildMetadataComment(question);

    if (needsSeparatePromptBody(prompt)) {
      lines.push(`### Q${num}`);
      if (metaComment) {
        lines.push(metaComment);
      }
      lines.push('');
      lines.push(prompt);
    } else {
      lines.push(`### Q${num}: ${prompt}`);
      if (metaComment) {
        lines.push(metaComment);
      }
    }

    lines.push('');

    const correctSet = new Set(question.correctOptionIds);
    for (const opt of question.options) {
      const marker = correctSet.has(opt.id) ? '[x]' : '[ ]';
      const optLines = opt.text.trim().split('\n');
      lines.push(`- ${marker} ${optLines[0] ?? ''}`);
      for (let i = 1; i < optLines.length; i++) {
        const cont = optLines[i]!;
        lines.push(cont.length === 0 ? '' : `  ${cont}`);
      }
    }

    if (question.explanation && question.explanation.trim().length > 0) {
      lines.push('');
      const expLines = question.explanation.trim().split('\n');
      lines.push(`> **Explanation:** ${expLines[0] ?? ''}`);
      for (let i = 1; i < expLines.length; i++) {
        const expLine = expLines[i]!;
        lines.push(expLine.length === 0 ? '>' : `> ${expLine}`);
      }
    }

    sections.push(lines.join('\n'));
  });

  return `${sections.join('\n\n')}\n`;
}
