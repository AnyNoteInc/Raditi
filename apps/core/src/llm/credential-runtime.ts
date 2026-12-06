import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { PeriodicPass } from '@repo/app-bootstrap'

import type { CredentialSweeper } from './credential-sweeper.ts'

export const TURN_CREDENTIAL_SWEEP_INTERVAL_MS = 60_000

/** The core timer only starts in running applications; durable rows make every pass repeatable. */
export class CoreCredentialRuntime implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #periodic = new PeriodicPass(
    () =>
      Promise.resolve()
        .then(() => this.sweeper.tick())
        .catch(() => {
          if (!this.#periodic.stopped) this.logger.warn('llm_credentials_sweep_failed kind=runtime')
        }),
    { everyMs: TURN_CREDENTIAL_SWEEP_INTERVAL_MS },
  )

  constructor(
    private readonly sweeper: Pick<CredentialSweeper, 'tick' | 'close'>,
    private readonly background: boolean,
    private readonly logger: { warn(message: string): void } = new Logger('CoreCredentials'),
  ) {}

  onApplicationBootstrap(): void {
    if (this.background) this.#periodic.start()
  }

  tick(): Promise<void> {
    return this.#periodic.run()
  }

  /** close() of the sweeper ends the pass going within a second; it is not waited for here. */
  async onModuleDestroy(): Promise<void> {
    if (this.#periodic.stopped) return
    void this.#periodic.stop()
    await this.sweeper.close()
  }
}
