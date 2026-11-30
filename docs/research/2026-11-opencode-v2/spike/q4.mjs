// Point 4 of the OpenCode 2 spike — a session across sandboxes, and a compaction:
//   1. a turn in container A; what is left running and on disk when it ends; the session files as a tar
//   2. container B gets the tar: `session export --standalone` with a configuration that names no provider
//      and no secret, the shape of the export, a rebuilt session row (our agent, model, directory and rules,
//      a hostile `allow *` of the previous turn dropped), a wiped home, `session import --standalone
//      --directory`, then `run --session`: does the model see the history, which rules hold
//   3. control: `run --session` straight on the restored database, without export and import
//   4. a compaction through the new API of `serve`: compact, wait, the `compaction` message
import { readFileSync } from 'node:fs'
import {
  ENV2,
  HOME,
  MODEL,
  MOUNT2,
  newTokens,
  requests,
  resultStep,
  rows,
  runCommand,
  save,
  scenario,
  staged2,
  textStep,
  toolStep,
} from './lib2.mjs'

const DATA = `${HOME}/.local/share/opencode`
const IO_HOME = `${HOME}/io-config`
const QUIET = { update: 'disable', share: 'disabled', automations: false, snapshots: false, plugins: [] }
const ioEnv = Object.entries({ ...ENV2, PATH: '/usr/local/bin:/usr/bin:/bin', HOME, XDG_CONFIG_HOME: IO_HOME, OPENCODE_LOG_LEVEL: 'warn' })
  .filter(([, value]) => value !== undefined)
  .map(([name, value]) => `${name}=${value}`)

const processes = (cli) =>
  cli.exec([
    'sh',
    '-c',
    'for p in /proc/[0-9]*; do printf "%s " "${p#/proc/}"; tr "\\0" " " < $p/cmdline 2>/dev/null | cut -c1-120; echo; done',
  ])
const tree = (cli) =>
  cli.exec(['sh', '-c', `cd ${HOME} && find . -xdev -type f | sort; ls -la ${HOME}/.config/opencode`])

async function stageIo(cli) {
  await cli.exec(['sh', '-c', `mkdir -p ${IO_HOME}/opencode && cat > ${IO_HOME}/opencode/opencode.json`], {
    input: JSON.stringify(QUIET),
  })
}
const io = (cli, args, options) =>
  cli.exec(['env', '-i', ...ioEnv, 'opencode', ...args, '--standalone'], {
    execFlags: ['-w', '/workspace/repo'],
    ...options,
  })

export async function q4(stand) {
  const out = {}
  // 1. the first turn
  const first = newTokens()
  await stand.scenario(
    'q4-a',
    scenario(first, [
      toolStep([{ name: 'shell', arguments: { command: 'echo FIRST-TURN-MARK', description: 'mark' } }]),
      resultStep({ summary: 'FIRST-RESULT-MARK' }),
    ]),
  )
  const a = await stand.cli('q4-a', { extra: MOUNT2 })
  await a.stage(staged2('q4-a', first))
  const turnA = await a.turn({ label: 'turn', prompt: 'Client request: FIRST-PROMPT-MARK', env: ENV2, command: runCommand(), needles: first })
  const stdoutA = readFileSync(`${stand.out}/q4-a/turn.stdout.txt`, 'utf8')
  const session = rows(stdoutA).find((row) => row.sessionID)?.sessionID
  out.first = { exit: turnA.exit, session }
  out.afterTurn = { processes: (await processes(a)).stdout, files: (await tree(a)).stdout }
  const tar = await a.saveSession(['opencode.db', 'opencode.db-wal'])
  out.tarBytes = tar.length
  await a.remove()

  // 2. the second turn in a new container, through export and import
  const second = newTokens()
  await stand.scenario(
    'q4-b',
    scenario(second, [
      { ...textStep('SUMMARY-MARK: the client asked FIRST-PROMPT-MARK.'), label: 'summary' },
      resultStep({ summary: 'SECOND-RESULT-MARK' }),
    ]),
  )
  const b = await stand.cli('q4-b', { extra: MOUNT2 })
  await b.stage(staged2('q4-b', second))
  await b.restoreSession(tar)
  await stageIo(b)
  const exported = await io(b, ['session', 'export', session])
  out.export = {
    exit: exported.code,
    stderr: exported.stderr.slice(-1500),
    bytes: exported.stdout.length,
  }
  let source
  try {
    source = JSON.parse(exported.stdout)
  } catch {
    out.export.notJson = exported.stdout.slice(0, 600)
  }
  if (source) {
    out.export.topKeys = Object.keys(source)
    out.export.info = source.info
    out.export.messageKeys = source.messages?.[0] ? Object.keys(source.messages[0]) : []
    out.export.messageCount = source.messages?.length
    out.export.firstMessage = JSON.stringify(source.messages?.[0]).slice(0, 1200)
  }
  out.afterExport = { processes: (await processes(b)).stdout, files: (await tree(b)).stdout }
  // the rebuilt row: listed fields of the old one, the rest set anew
  const kept = Object.fromEntries(
    Object.entries(source?.info ?? {}).filter(([key]) =>
      ['id', 'projectID', 'title', 'cost', 'tokens', 'time'].includes(key),
    ),
  )
  const rebuilt = {
    ...source,
    info: {
      ...kept,
      agent: 'raditi',
      model: { id: MODEL, providerID: 'raditi', variant: 'default' },
      location: { directory: '/workspace/repo' },
      permissions: [{ action: 'question', resource: '*', effect: 'deny' }],
    },
  }
  await b.exec(['sh', '-c', `rm -rf ${HOME}/.local ${HOME}/.cache && cat > /tmp/import.json`], {
    input: JSON.stringify(rebuilt),
  })
  const imported = await io(b, ['session', 'import', '/tmp/import.json', '--directory', '/workspace/repo'])
  out.import = { exit: imported.code, stdout: imported.stdout.slice(0, 800), stderr: imported.stderr.slice(-1500) }
  out.afterImport = { processes: (await processes(b)).stdout, files: (await tree(b)).stdout }
  const turnB = await b.turn({
    label: 'turn',
    prompt: 'Client request: SECOND-PROMPT-MARK',
    env: ENV2,
    command: runCommand(['--session', session]),
    needles: second,
  })
  const recordsB = await stand.records('q4-b')
  save(stand, 'q4-b', 'records.json', recordsB)
  out.second = {
    exit: turnB.exit,
    rows: rows(readFileSync(`${stand.out}/q4-b/turn.stdout.txt`, 'utf8')).map((row) => `${row.type}:${row.sessionID ?? ''}`),
    stderr: turnB.stderrHead.slice(0, 1200),
    requests: requests(recordsB).map((request) => ({ messages: request.messages, lastUser: undefined })),
    lastUser: recordsB.records.filter((record) => record.kind === 'llm').map((record) => String(record.request.summary?.lastUser ?? '').slice(0, 200)),
  }
  const exportedAfter = await io(b, ['session', 'export', session])
  try {
    out.second.infoAfter = JSON.parse(exportedAfter.stdout).info
  } catch {
    out.second.infoAfter = exportedAfter.stderr.slice(-600)
  }

  // 4. compaction on the same container: `serve` with a password, compact, wait, read the message
  const compactScript = String.raw`
const { spawn } = await import('node:child_process');
const [session, password] = process.argv.slice(2);
const env = Object.fromEntries(process.env.IO_ENV.split('\n').map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));
delete env.XDG_CONFIG_HOME;
env.OPENCODE_PASSWORD = password;
const child = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', '0', '--print-logs', '--log-level', 'warn'], { cwd: '/workspace/repo', env, stdio: ['pipe', 'pipe', 'pipe'] });
let printed = '', log = '';
child.stderr.on('data', (c) => { log += c; });
const port = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no listening line: ' + printed.slice(-300) + log.slice(-600))), 60000);
  child.stdout.on('data', (c) => { printed += c; const m = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(printed); if (m) { clearTimeout(timer); resolve(Number(m[1])); } });
});
const auth = 'Basic ' + Buffer.from('opencode:' + password).toString('base64');
const call = async (method, path, body) => { const r = await fetch('http://127.0.0.1:' + port + path, { method, headers: { authorization: auth, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, text: (await r.text()).slice(0, 3000) }; };
const result = { printed: printed.slice(0, 300) };
result.get = await call('GET', '/api/session/' + session);
result.compact = await call('POST', '/api/session/' + session + '/compact', {});
result.wait = await call('POST', '/api/experimental/session/' + session + '/wait', {});
result.message = await call('GET', '/api/session/' + session + '/message?type=compaction&limit=1');
result.last = await call('GET', '/api/session/' + session + '/message?limit=2');
child.kill('SIGTERM');
await new Promise((resolve) => child.on('close', resolve));
result.log = log.split('\n').filter((line) => /WARN|ERROR/.test(line)).slice(0, 8);
console.log(JSON.stringify(result));
`
  await b.exec(['sh', '-c', 'cat > /tmp/compact.mjs'], { input: compactScript })
  // the server reads the turn's configuration: the credential files must be there again, as plain files
  await b.exec(['sh', '-c', 'cat > /run/raditi/secrets/llm'], { input: second.llm })
  await b.exec(['sh', '-c', 'cat > /run/raditi/secrets/mcp'], { input: second.mcp })
  const compactEnv = Object.entries({ ...ENV2, PATH: '/usr/local/bin:/usr/bin:/bin', HOME, OPENCODE_LOG_LEVEL: 'warn' })
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${value}`)
  const compacted = await b.exec(
    ['env', `IO_ENV=${compactEnv.join('\n')}`, 'PATH=/usr/local/bin:/usr/bin:/bin', 'node', '/tmp/compact.mjs', session, 'stand-password-0123456789'],
    { execFlags: ['-w', '/workspace/repo'], timeoutMs: 120_000 },
  )
  try {
    out.compaction = JSON.parse(compacted.stdout)
  } catch {
    out.compaction = { stdout: compacted.stdout.slice(0, 1500), stderr: compacted.stderr.slice(-1500) }
  }
  const recordsC = await stand.records('q4-b')
  out.compactionRequests = requests(recordsC).slice(out.second.requests.length).map((request) => ({ tools: request.tools, messages: request.messages, systemHead: request.systemHead }))
  out.afterCompaction = { processes: (await processes(b)).stdout }

  // 3. control: the restored database as it is, no export and no import
  const third = newTokens()
  await stand.scenario('q4-c', scenario(third, [resultStep({ summary: 'THIRD' })]))
  const c = await stand.cli('q4-c', { extra: MOUNT2 })
  await c.stage(staged2('q4-c', third))
  await c.restoreSession(tar)
  const turnC = await c.turn({ label: 'turn', prompt: 'Client request: THIRD', env: ENV2, command: runCommand(['--session', session]), needles: third })
  const recordsT = await stand.records('q4-c')
  out.direct = { exit: turnC.exit, stderr: turnC.stderrHead.slice(0, 800), messages: requests(recordsT).map((request) => request.messages) }
  await b.remove()
  await c.remove()
  return out
}
