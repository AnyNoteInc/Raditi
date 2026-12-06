import '@repo/app-bootstrap/load-env'
import 'reflect-metadata'

import { runAppMain } from '@repo/app-bootstrap'
import { errorMessage } from '@repo/observability'

import { loadPreviewConfig } from './config/config.ts'
import { startPreview } from './start.ts'

await runAppMain('preview', () => startPreview(loadPreviewConfig(process.env)), errorMessage)
