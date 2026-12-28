import { Prisma } from '@dsignos/database';

export const DATABASE = Symbol('DATABASE');

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
