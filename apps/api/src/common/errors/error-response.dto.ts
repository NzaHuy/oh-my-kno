import { createZodDto } from 'nestjs-zod';
import { errorEnvelopeSchema } from './error-codes';

export class ErrorResponseDto extends createZodDto(errorEnvelopeSchema) {}
