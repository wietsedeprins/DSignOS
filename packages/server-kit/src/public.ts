import { type CustomDecorator, SetMetadata } from '@nestjs/common';

export const PUBLIC_ROUTE = 'dsignos:public';

/** Marks a route that needs no login. The API refuses routes that do not declare their access. */
export const Public = (): CustomDecorator => SetMetadata(PUBLIC_ROUTE, true);
