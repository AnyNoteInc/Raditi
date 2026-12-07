import type { IncomingHttpHeaders } from 'node:http'

import {
  Controller,
  Get,
  Header,
  Inject,
  Injectable,
  UnauthorizedException,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
  type InjectionToken,
  type Provider,
  type Type,
} from '@nestjs/common'
import { bearerTokenMatches, METRICS_CONTENT_TYPE } from '@repo/observability'

/**
 * A guard of `Authorization: Bearer <token>`, the token provided under `token`: compared in
 * constant time, a refusal says 401 and nothing about why.
 */
export function createBearerTokenGuard(token: InjectionToken): Type<CanActivate> {
  @Injectable()
  class BearerTokenGuard implements CanActivate {
    constructor(@Inject(token) private readonly expected: string) {}

    canActivate(context: ExecutionContext): boolean {
      const { headers } = context.switchToHttp().getRequest<{ headers: IncomingHttpHeaders }>()
      if (!bearerTokenMatches(headers.authorization, this.expected))
        throw new UnauthorizedException()
      return true
    }
  }
  return BearerTokenGuard
}

/**
 * GET /metrics over the registry of the process provided under `registry`, behind the bearer
 * token provided under `token` — METRICS_TOKEN, never another token of the app. The module that
 * mounts it provides both and takes the controller and the guard returned here.
 */
export function metricsEndpoint(
  registry: InjectionToken,
  token: InjectionToken,
): { controllers: Type[]; providers: Provider[] } {
  const MetricsTokenGuard = createBearerTokenGuard(token)

  @Controller('metrics')
  @UseGuards(MetricsTokenGuard)
  class MetricsController {
    constructor(@Inject(registry) private readonly metrics: { metrics(): Promise<string> }) {}

    @Get()
    @Header('Content-Type', METRICS_CONTENT_TYPE)
    @Header('Cache-Control', 'no-store')
    read(): Promise<string> {
      return this.metrics.metrics()
    }
  }

  return { controllers: [MetricsController], providers: [MetricsTokenGuard] }
}
