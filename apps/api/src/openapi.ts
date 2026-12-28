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
  configureRoutes(app);
  const config = new DocumentBuilder().setTitle('DSignOS API').setVersion('1').build();
  return SwaggerModule.createDocument(app, config);
}
