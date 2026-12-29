import { Module } from '@nestjs/common';
import { QuizParserService } from './quiz-parser.service';

@Module({
  providers: [QuizParserService],
  exports: [QuizParserService],
})
export class QuizParserModule {}
