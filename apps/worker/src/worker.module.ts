import { HealthModule, InfrastructureModule } from '@dsignos/server-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import type { WorkerEnv } from './env.js';

/** Hosts background jobs. No queue exists yet: each one arrives with the feature that needs it. */
@Module({})
export class WorkerModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: WorkerModule,
      imports: [InfrastructureModule.forRoot(env), HealthModule.forService('worker')],
    };
  }
}
