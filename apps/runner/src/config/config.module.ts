import { Module, type DynamicModule } from '@nestjs/common'
import { globalValuesModule } from '@repo/app-bootstrap'

import type { RunnerConfig, RunnerOptions } from './config.ts'
import { RUNNER_CONFIG, RUNNER_OPTIONS } from './config.tokens.ts'

/**
 * The configuration of the runner for every module of it: global, so the feature modules read
 * it by token. Created once, by AppModule.forRoot: Nest tells dynamic modules apart by
 * reference, and a second call would give a second set of providers.
 */
@Module({})
export class RunnerConfigModule {
  static forRoot(config: RunnerConfig, options: RunnerOptions = {}): DynamicModule {
    return globalValuesModule(RunnerConfigModule, [
      [RUNNER_CONFIG, config],
      [RUNNER_OPTIONS, options],
    ])
  }
}
