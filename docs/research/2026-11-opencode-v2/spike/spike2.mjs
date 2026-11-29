// Entry of the OpenCode 2 spike (docs/plan/104-opencode-v2.md, О0б):
//   node spike2.mjs <runc|runsc> <point>...      points: the q*.mjs files of this directory
//   node spike2.mjs <runc|runsc> down            remove everything the spike made
// Each point starts from a fresh stand and writes $SPIKE_OUT/<runtime>/<point>.json plus the raw files of
// every run under $SPIKE_OUT/<runtime>/<run>/.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Stand } from './lib2.mjs'

const [runtime, ...points] = process.argv.slice(2)
const stand = new Stand(runtime)
if (points[0] === 'down') {
  await stand.down()
  process.exit(0)
}
let failed = false
for (const point of points) {
  const started = Date.now()
  await stand.up()
  try {
    const module = await import(`./${point}.mjs`)
    const result = await module[point](stand)
    writeFileSync(join(stand.out, `${point}.json`), `${JSON.stringify(result, null, 1)}\n`)
    console.log(`### ${point} under ${runtime}: ${Math.round((Date.now() - started) / 1000)} s`)
  } catch (error) {
    failed = true
    console.log(`### ${point} under ${runtime} FAILED: ${error?.stack ?? error}`)
  } finally {
    const sink = await stand.sink().catch((error) => `unavailable: ${error?.message}`)
    writeFileSync(join(stand.out, `${point}.sink.json`), `${JSON.stringify(sink, null, 1)}\n`)
    await stand.down()
  }
}
process.exit(failed ? 1 : 0)
