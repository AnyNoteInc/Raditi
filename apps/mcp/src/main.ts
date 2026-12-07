import '@repo/app-bootstrap/load-env'
import 'reflect-metadata'

import { runAppMain } from '@repo/app-bootstrap'
import { errorMessage } from '@repo/observability'

import { loadMcpConfig } from './config/config.ts'
import { startMcp } from './start.ts'

await runAppMain('mcp', () => startMcp(loadMcpConfig(process.env)), errorMessage)
