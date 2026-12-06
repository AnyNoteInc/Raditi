import '@repo/app-bootstrap/load-env'
import 'reflect-metadata'

import { runAppMain } from '@repo/app-bootstrap'
import { errorMessage } from '@repo/observability'

import { loadBrowserConfig } from './config/config.ts'
import { startBrowser } from './start.ts'

await runAppMain('browser', () => startBrowser(loadBrowserConfig(process.env)), errorMessage)
