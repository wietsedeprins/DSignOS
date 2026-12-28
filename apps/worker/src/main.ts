import { createService, parseEnv } from '@dsignos/server-kit';
import { Logger } from '@nestjs/common';
import { workerEnvSchema } from './env.js';
import { WorkerModule } from './worker.module.js';

const env = parseEnv(workerEnvSchema, process.env);
const app = await createService(WorkerModule.forRoot(env), env);
await app.listen(env.WORKER_PORT);
new Logger('Worker').log(
  `Health endpoints on port ${env.WORKER_PORT}; no job queues registered yet`,
);
