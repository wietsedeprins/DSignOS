import type { ApiResponseSchemaHost } from '@nestjs/swagger';
import { z } from 'zod';

/** Derives the OpenAPI schema from the shared contract, so the two cannot drift apart. */
export function toOpenApiSchema(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
): ApiResponseSchemaHost['schema'] {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io }) as ApiResponseSchemaHost['schema'];
}
