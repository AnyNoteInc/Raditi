import {
  Counter,
  Histogram,
  type CounterConfiguration,
  type HistogramConfiguration,
  type Registry,
} from '@prometheus-io/client'

// A metric that several modules of core count into (a notice sent by the cabinet's worker and by
// the bot's, a NotificationDelivery built by three modules): the first one registers it, the
// others take the same one — a second registration of a name throws.

export function counterOnce<T extends string>(
  registry: Registry,
  config: Omit<CounterConfiguration<T>, 'registers'>,
): Counter<T> {
  const existing = registry.getSingleMetric(config.name)
  if (existing instanceof Counter) return existing as Counter<T>
  if (existing) throw new Error(`Metric ${config.name} is not a counter`)
  return new Counter({ ...config, registers: [registry] })
}

export function histogramOnce<T extends string>(
  registry: Registry,
  config: Omit<HistogramConfiguration<T>, 'registers'>,
): Histogram<T> {
  const existing = registry.getSingleMetric(config.name)
  if (existing instanceof Histogram) return existing as Histogram<T>
  if (existing) throw new Error(`Metric ${config.name} is not a histogram`)
  return new Histogram({ ...config, registers: [registry] })
}
