import { HealthModule, InfrastructureModule } from '@dsignos/server-kit';
import { type DynamicModule, Module } from '@nestjs/common';
import type { ApiEnv } from './env.js';

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [InfrastructureModule.forRoot(env), HealthModule.forService('api')],
    };
  }
}
