import { IDEMPOTENCY_HEADER, type PageQuery, pageQuerySchema } from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import {
  applyDecorators,
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  type PipeTransform,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiQuery } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';

/** Validates input against a shared contract. The error names fields and never repeats values. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const problems = result.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new BadRequestException(`Invalid input. ${problems.join('; ')}`);
  }
}

/** For requests that add something: the id of what is added, so that a repeat adds nothing. */
export const ApiIdempotencyKey = (): MethodDecorator =>
  ApiHeader({
    name: IDEMPOTENCY_HEADER,
    required: true,
    description: 'A new UUID for every new thing. Use the same one to repeat a request safely.',
    schema: { type: 'string', format: 'uuid' },
  });

export const IdempotencyKey = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const key = z
    .uuid()
    .safeParse(context.switchToHttp().getRequest<Request>().header(IDEMPOTENCY_HEADER));
  if (key.success) return key.data;
  throw new BadRequestException(`The ${IDEMPOTENCY_HEADER} header must hold a UUID.`);
});

export const idPipe = new ZodPipe(z.uuid());
export const pagePipe: ZodPipe<z.ZodType<PageQuery>> = new ZodPipe(pageQuerySchema);

export const ApiZodBody = (schema: z.ZodType): MethodDecorator =>
  ApiBody({ schema: toOpenApiSchema(schema, 'input') as object });

export const ApiPageQuery = (): MethodDecorator =>
  applyDecorators(
    ApiQuery({ name: 'cursor', required: false, schema: { type: 'string' } }),
    ApiQuery({
      name: 'limit',
      required: false,
      schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    }),
  );

/** Turns `limit + 1` fetched rows into a page: the extra row only tells that there is more. */
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  idOf: (row: Row) => string,
  toItem: (row: Row) => Item,
): { items: Item[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toItem),
    nextCursor: rows.length > limit && last !== undefined ? idOf(last) : null,
  };
}
