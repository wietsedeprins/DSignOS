import { createService, parseEnv } from '@dsignos/server-kit';
import { Logger } from '@nestjs/common';
import { workerEnvSchema } from './env.js';
import { missingVideoTools } from './media/video.js';
import { WorkerModule } from './worker.module.js';

const env = parseEnv(workerEnvSchema, process.env);
const app = await createService(WorkerModule.forRoot(env), env);
await app.listen(env.WORKER_PORT);
const logger = new Logger('Worker');
logger.log(`Processing media, with health endpoints on port ${env.WORKER_PORT}`);
if (!env.CLAMD_URL) logger.warn('No virus scanner: CLAMD_URL is not set');
const missing = await missingVideoTools();
if (missing.length > 0) logger.error(`Videos will fail: ${missing.join(' and ')} not installed`);
