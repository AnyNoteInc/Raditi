import { Module } from '@nestjs/common'

import { EgressModule } from '../egress/egress.module.ts'
import { PoolModule } from '../pool/pool.module.ts'
import { ChannelMonitor } from './channel-monitor.ts'
import { MaintenanceJobs } from './maintenance-jobs.ts'

/** The timers of the role: the named jobs and the probes of the channel. */
@Module({
  imports: [EgressModule, PoolModule],
  providers: [MaintenanceJobs, ChannelMonitor],
  exports: [MaintenanceJobs, ChannelMonitor],
})
export class MaintenanceModule {}
