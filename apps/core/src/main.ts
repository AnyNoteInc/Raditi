import '@repo/app-bootstrap/load-env'
import 'reflect-metadata'

import { runAppMain } from '@repo/app-bootstrap'
import { errorMessage } from '@repo/observability'

import { loadConfig } from './config/config.ts'
import { startCore } from './start.ts'

await runAppMain('core', () => startCore(loadConfig(process.env)), errorMessage)
