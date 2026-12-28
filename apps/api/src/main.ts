import { createService, parseEnv } from '@dsignos/server-kit';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module.js';
import { configureRoutes } from './routes.js';
import { apiEnvSchema } from './env.js';

const env = parseEnv(apiEnvSchema, process.env);
const app = await createService(AppModule.forRoot(env), env);
configureRoutes(app, env);
await app.listen(env.API_PORT);
new Logger('Api').log(`Listening on port ${env.API_PORT}`);
