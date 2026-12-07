import '@repo/app-bootstrap/load-env'
import 'reflect-metadata'

import { runAppMain } from '@repo/app-bootstrap'
import { errorMessage } from '@repo/observability'

import { loadRunnerConfig } from './config/config.ts'
import { startRunner } from './start.ts'

await runAppMain('runner', () => startRunner(loadRunnerConfig(process.env)), errorMessage)
