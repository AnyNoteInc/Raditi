import { Module, type DynamicModule } from '@nestjs/common'
import { globalValuesModule } from '@repo/app-bootstrap'

import type { BrowserWorkerConfig } from './config.ts'

/** The configuration of the worker (loadBrowserConfig, or one a test builds by hand). */
export const BROWSER_CONFIG = Symbol('BROWSER_CONFIG')

/**
 * The configuration for every module of the worker: parsed before Nest exists, so a refusal is
 * printed before the app is built. Called once, by AppModule.forRoot.
 */
@Module({})
export class BrowserConfigModule {
  static forRoot(config: BrowserWorkerConfig): DynamicModule {
    return globalValuesModule(BrowserConfigModule, [[BROWSER_CONFIG, config]])
  }
}
