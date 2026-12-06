import { Module, type DynamicModule } from '@nestjs/common'
import { globalValuesModule } from '@repo/app-bootstrap'

import type { PreviewConfig } from './config.ts'
import { PREVIEW_CLOCK, PREVIEW_CONFIG, type PreviewClock } from './config.tokens.ts'

/**
 * The configuration main.ts parsed before Nest existed, and the clock, for every module of the
 * app: global, so no module imports it. Called once per app (AppModule.forRoot, or a test's
 * module): Nest tells dynamic modules apart by reference.
 */
@Module({})
export class PreviewConfigModule {
  static forRoot(config: PreviewConfig): DynamicModule {
    const clock: PreviewClock = Date.now
    return globalValuesModule(PreviewConfigModule, [
      [PREVIEW_CONFIG, config],
      [PREVIEW_CLOCK, clock],
    ])
  }
}
