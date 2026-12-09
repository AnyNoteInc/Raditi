// What a new database holds after the seeds: one shell and the catalogue of its two backends,
// and how a run of the seed reports what it wrote.
/**
 * Only the shell is enabled. Each backend gets the profiles of its chat models at three classes
 * each and one low profile, the API also the profile of quick edits (plan 98), listed in the order
 * `catalogue` reads them: by slug.
 * The driver `quick` of quick edits is the seed's, switched off; the migration makes only the shell.
 */
const newBackends = ['zai-api', 'zai-coding']
const shellDriver = { id: 'opencode', enabled: true }
export const newDatabaseCatalogue = {
  drivers: [shellDriver, { id: 'quick', enabled: false }],
  providers: newBackends.map((slug) => ({ slug, enabled: false })),
  models: newBackends.flatMap((provider) =>
    // By slug, byte by byte: the models of a chat at three classes each (docs/plan/108), the
    // profile that sees images of plan 88 (Ар32) among those of GLM-5.3-Flash.
    [
      'glm-4.7-flash-heavy',
      'glm-4.7-flash-light',
      'glm-4.7-flash-standard',
      'glm-5.3-flash-heavy',
      'glm-5.3-flash-light',
      'glm-5.3-flash-low',
      'glm-5.3-flash-standard',
      'glm-5.3-flashx-heavy',
      'glm-5.3-flashx-light',
      'glm-5.3-flashx-standard',
      'glm-5.4-heavy',
      'glm-5.4-light',
      ...(provider === 'zai-api' ? ['glm-5.4-quick'] : []),
      'glm-5.4-standard',
    ].map((slug) => ({
      provider,
      slug,
      enabled: false,
    })),
  ),
}

/** Every driver, provider and profile of the database with its switch. */
export async function catalogue(client) {
  return {
    drivers: (await client.query('SELECT id, enabled FROM agent_drivers ORDER BY id')).rows,
    providers: (await client.query('SELECT slug, enabled FROM llm_providers ORDER BY slug')).rows,
    models: (
      await client.query(
        `SELECT p.slug AS provider, m.slug, m.enabled FROM llm_models m
           JOIN llm_providers p ON p.id = m.provider_id ORDER BY p.slug, m.slug COLLATE "C"`,
      )
    ).rows,
  }
}

/** The tables a seed run reported, as `{ table: [created, updated] }`. */
export function seedReport(output) {
  return Object.fromEntries(
    [...output.matchAll(/^\[seed\] (\w+): \+(\d+) created, (\d+) updated$/gm)].map(
      ([, table, created, updated]) => [table, [Number(created), Number(updated)]],
    ),
  )
}
