import { serializeQuizSetToJson, serializeQuizSetToMarkdown } from './serializers';
import type { ParsedQuizSet } from './types';

export const SAMPLE_QUIZ_SET: ParsedQuizSet = {
  schemaVersion: 1,
  title: 'Mẫu câu hỏi oh-my-kno',
  description:
    'Bộ đề mẫu tiếng Việt minh họa đầy đủ 3 dạng câu hỏi, khối code Markdown, công thức KaTeX và tham chiếu nguồn.',
  tags: ['mau', 'huong-dan'],
  questions: [
    {
      type: 'single_choice',
      prompt: 'Thuật toán thay thế trang nào có thể gặp hiện tượng bất thường Belady?',
      options: [
        { id: 'a', text: 'FIFO' },
        { id: 'b', text: 'LRU' },
        { id: 'c', text: 'Optimal' },
        { id: 'd', text: 'Working Set' },
      ],
      correctOptionIds: ['a'],
      explanation:
        'FIFO không thỏa tính chất ngăn xếp (stack algorithm), nên khi tăng số khung trang vẫn có thể làm tăng số lỗi trang.',
      difficulty: 'easy',
      sourceRef: {
        documentTitle: 'Hệ điều hành',
        section: 'Phân trang và bộ nhớ ảo',
      },
    },
    {
      type: 'multiple_choice',
      prompt:
        'Chọn tất cả các giá trị falsy trong JavaScript từ đoạn mã sau:\n\n```js\nBoolean(value)\n```',
      options: [
        { id: 'a', text: '`0`' },
        { id: 'b', text: '`""` (chuỗi rỗng)' },
        { id: 'c', text: '`[]` (mảng rỗng)' },
        { id: 'd', text: '`null`' },
      ],
      correctOptionIds: ['a', 'b', 'd'],
      explanation:
        'Trong JavaScript, `0`, `""`, `null`, `undefined`, `NaN`, và `false` là falsy; mảng rỗng `[]` là truthy.',
      difficulty: 'medium',
    },
    {
      type: 'true_false',
      prompt: 'Với mọi số thực $x$, bất đẳng thức $x^2 \\ge 0$ luôn đúng.',
      options: [
        { id: 'a', text: 'Đúng' },
        { id: 'b', text: 'Sai' },
      ],
      correctOptionIds: ['a'],
      explanation:
        'Bình phương của mọi số thực không âm ($x^2 \\ge 0$ với mọi $x \\in \\mathbb{R}$).',
      difficulty: 'hard',
      sourceRef: {
        documentTitle: 'Giải tích 1',
        page: 12,
      },
    },
  ],
};

export const SAMPLE_QUIZ_JSON = serializeQuizSetToJson(SAMPLE_QUIZ_SET);
export const SAMPLE_QUIZ_MARKDOWN = serializeQuizSetToMarkdown(SAMPLE_QUIZ_SET);
