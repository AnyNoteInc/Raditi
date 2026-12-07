import { Module, type DynamicModule } from '@nestjs/common'
import { globalValuesModule } from '@repo/app-bootstrap'

import type { McpConfig } from './config.ts'

/** The configuration of the role (loadMcpConfig, or one a stand builds by hand). */
export const MCP_CONFIG = Symbol('MCP_CONFIG')

/**
 * The configuration for every module of the role: parsed before Nest exists, so a refusal is
 * printed before the app is built. Called once, by AppModule.forRoot.
 */
@Module({})
export class McpConfigModule {
  static forRoot(config: McpConfig): DynamicModule {
    return globalValuesModule(McpConfigModule, [[MCP_CONFIG, config]])
  }
}
