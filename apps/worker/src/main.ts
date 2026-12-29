import { createService, parseEnv } from '@dsignos/server-kit';
import { Logger } from '@nestjs/common';
import { workerEnvSchema } from './env.js';
import { missingTools } from './media/tools.js';
import { WorkerModule } from './worker.module.js';

const env = parseEnv(workerEnvSchema, process.env);
const app = await createService(WorkerModule.forRoot(env), env);
await app.listen(env.WORKER_PORT);
const logger = new Logger('Worker');
logger.log(`Processing media, with health endpoints on port ${env.WORKER_PORT}`);
if (!env.CLAMD_URL) logger.warn('No virus scanner: CLAMD_URL is not set');
if (!env.DOCUMENT_CONVERTER_URL) logger.warn('No Office files: DOCUMENT_CONVERTER_URL is not set');
const missing = await missingTools();
if (missing.length > 0)
  logger.error(`Videos or documents will fail: ${missing.join(' and ')} not installed`);
