import { type Liveness, livenessSchema, type Readiness, readinessSchema } from '@dsignos/contracts';
import { Controller, type DynamicModule, Get, HttpStatus, Module, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HealthService, SERVICE_NAME } from './health.service.js';
import { MetricsController } from './metrics.js';
import { toOpenApiSchema } from './openapi.js';
import { Public } from './public.js';

@Public()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @ApiOkResponse({
    description: 'The process is running.',
    schema: toOpenApiSchema(livenessSchema),
  })
  live(): Liveness {
    return { status: 'ok', service: this.health.serviceName };
  }

  @Get('ready')
  @ApiOkResponse({
    description: 'Every required dependency answers.',
    schema: toOpenApiSchema(readinessSchema),
  })
  @ApiServiceUnavailableResponse({
    description: 'At least one required dependency is down.',
    schema: toOpenApiSchema(readinessSchema),
  })
  async ready(@Res({ passthrough: true }) response: Response): Promise<Readiness> {
    const report = await this.health.readiness();
    if (report.status !== 'ready') response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }
}

/** Adds `/health`, `/health/ready` and `/metrics`. Needs InfrastructureModule. */
@Module({})
export class HealthModule {
  static forService(name: string): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController, MetricsController],
      providers: [{ provide: SERVICE_NAME, useValue: name }, HealthService],
    };
  }
}
