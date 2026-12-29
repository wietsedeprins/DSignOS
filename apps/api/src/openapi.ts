import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import type { ApiEnv } from './env.js';
import { configureRoutes } from './routes.js';

export const OPENAPI_FILE = new URL('../openapi.json', import.meta.url);

/** Describes the API without running services: preview mode skips creating the providers. */
export async function buildOpenApiDocument(): Promise<OpenAPIObject> {
  const app = await NestFactory.create(AppModule.forRoot({} as ApiEnv), {
    preview: true,
    logger: ['error'],
  });
  configureRoutes(app, { TRUSTED_PROXIES: 0 });
  const config = new DocumentBuilder()
    .setTitle('DSignOS API')
    .setVersion('1')
    .addCookieAuth('dsignos_access', {
      type: 'apiKey',
      in: 'cookie',
      description:
        'Set by POST /auth/login. Over https the name starts with `__Secure-`. Requests that change data also need an Origin header with the address of the dashboard.',
    })
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        description: 'The credential from POST /players/pairing-codes.',
      },
      'player',
    )
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', description: 'A key from POST /api-keys.' },
      'api-key',
    )
    .build();
  return SwaggerModule.createDocument(app, config);
}
