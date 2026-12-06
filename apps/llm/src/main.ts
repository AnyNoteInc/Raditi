import '@repo/app-bootstrap/load-env'
import 'reflect-metadata'

import { runAppMain } from '@repo/app-bootstrap'
import { errorMessage } from '@repo/observability'

import { loadLlmConfig } from './config/config.ts'
import { startLlm } from './start.ts'

await runAppMain('llm', () => startLlm(loadLlmConfig(process.env)), errorMessage)
