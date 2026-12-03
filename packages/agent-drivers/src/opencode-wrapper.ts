import { envVarLimits } from '@repo/domain'

/** Everything the launch wrapper of the OpenCode driver needs to know about one turn. */
export interface OpencodeWrapperSettings {
  /** The CLI binary of the image architecture. */
  cli: string
  workdir: string
  /** JSON array of the CLI's arguments and the prompt, staged by command(). */
  args: string
  prompt: string
  /** The turn key and the MCP token: read and removed at once, then named pipes for the CLI. */
  secrets: readonly [llm: string, mcp: string]
  /**
   * More pipes of the MCP token, one for each skill the relay of the role mcp serves
   * (docs/plan/81-mcp-server-credentials.md): a pipe gives its value to one reader once, and the
   * CLI reads each \`{file:…}\` of its configuration by itself. Nothing is staged at these paths.
   */
  mcpCopies: readonly string[]
  /** The whole environment of every CLI process. Nothing is inherited. */
  env: Readonly<Record<string, string>>
  /** Configuration directories the CLI must not write into. */
  readOnly: readonly string[]
  /**
   * What the CLI takes from the directory it runs in whatever its switches say: its plugin files
   * are imported into the CLI process. The wrapper keeps these names out of the working copy
   * while a CLI process is alive.
   */
  projectFiles: readonly string[]
  /**
   * Every directory above the working copy. The CLI looks for the same names on its way up to
   * the root of the Git repository; nothing puts them above it, and the wrapper starts no CLI
   * process if one is there.
   */
  above: readonly string[]
  /**
   * `.opencode` of the CLI's home: at start the CLI imports `{tool,tools}/*.{js,ts}` of it.
   * Nothing puts it there, and the wrapper starts no CLI process if it is there.
   */
  absent: readonly string[]
  /**
   * The CLI's configuration directories and the files the driver wrote into each. At start the
   * CLI imports `{plugin,plugins,tool,tools}/*.{js,ts}` of its configuration directory and the
   * files a `plugin` list of any document there names, and takes agents, commands and settings
   * from it. The wrapper starts no CLI process over anything else in these directories.
   */
  only: Readonly<Record<string, readonly string[]>>
  /** The session to carry over from the restored database, or null for a fresh one. */
  session: string | null
  /** XDG_CONFIG_HOME of export and import: no provider, no MCP server, no secret reference. */
  ioConfigHome: string
  /**
   * What `/compact` asks of the server of the CLI, staged by command() for that action alone:
   * the wrapper finds no file here on any other turn.
   */
  compaction: string
  /** XDG_CONFIG_HOME of the server of a compaction: nothing that holds a reference to a secret. */
  compactionConfigHome: string
  /**
   * OPENCODE_CONFIG of that server: the provider and the agent of the session, and no MCP server
   * and no skill, so that its process starts nothing and needs no MCP token. A file of its own:
   * \`serve\` reads its global configuration once at its start and once more for the working copy,
   * and a named pipe gives its value once; this file is read only the second time.
   */
  compactionSettings: string
  exportPath: string
  /** What is removed between export and import: the restored database and every CLI cache. */
  wipe: readonly string[]
  /** The fields of the exported session row that survive, by name and JSON type. */
  sessionInfoKeys: Readonly<Record<string, 'string' | 'number' | 'object'>>
  /** The fields of the session row the platform sets anew. */
  sessionInfo: Readonly<Record<string, unknown>>
  mcpUrl: string
  /** The name of the MCP server in the CLI's configuration, as the CLI's log prints it. */
  mcpServer: string
  /**
   * The client's variables of the turn (docs/plan/53-chat-preview-release.md, Р13): files in the
   * tmpfs of `NAME\0value\0` pairs (cli-run.ts `envFiles`) that hold exactly these names, read
   * and removed at once like the credentials; null — the turn has none.
   */
  variables: { paths: readonly string[]; names: readonly string[] } | null
  /**
   * The script the commands of the CLI's shell tool read through BASH_ENV: the variables, the
   * egress proxy and the places of their tools, in the tmpfs, written for every turn just before
   * the CLI starts and removed when it exits. Only the CLI of the turn gets BASH_ENV — never a
   * value — and only its shell reads the file.
   */
  shellEnv: string
  /**
   * The places of the tools of those commands (spec §20, «Инструменты песочницы — решения
   * 19.11.2026», ИП4): TMPDIR, the caches and the global packages of npm, pnpm, yarn and composer.
   * Constants of the platform, no value of the client — nothing to mask — exported after the
   * client's variables, so a client's variable of the same name never moves them; the CLI itself
   * never gets them.
   */
  toolEnv: Readonly<Record<string, string>>
  /** Put in front of the PATH of those commands: where the global packages put their bins. */
  toolPath: readonly string[]
  /**
   * Made before the CLI starts, for the first command: TMPDIR has to be there. The script makes
   * each again for every command that finds it gone: one that freed space with `rm -rf` of the
   * tools' home would leave every command after it without its TMPDIR.
   */
  toolDirs: readonly string[]
  /** The client egress proxy of the sandbox for those commands; null — they have no way out. */
  egressProxy: string | null
  /**
   * The open internet of the turn (owner's decision of 26.10.2026): the commands get HTTP_PROXY
   * as well, and the CLI itself — its fetch tool, the remote skills, the browser skill it starts
   * — the same proxy variables, never a value of the client.
   */
  internet: boolean
  /** The hosts those commands reach without the proxy: the platform's gateway and loopback. */
  noProxy: readonly string[]
  /** The session database the turn leaves: every value in it is masked when the CLI ends. */
  sessionDatabase: string
  /** The files of the session the snapshot takes: none may hold a value, byte for byte. */
  sessionFiles: readonly string[]
  /** What a value becomes there (ENV_VALUE_MASK). */
  mask: string
  /**
   * The relay of the model's stream (DRAFT_RELAY): the CLI's provider address is loopback at
   * `port`, the wrapper passes every byte to `upstream` and back, and prints what the model has
   * written so far as `raditi_draft` rows. null — the CLI talks to the gateway itself.
   */
  llmRelay: {
    port: number
    upstream: string
    draftChars: number
    mcpToolPrefix: string
    /** How long a first request without the platform's tools is answered «busy» (ОК15). */
    mcpWaitMs: number
  } | null
}

/**
 * The model's words as they come (owner's request of 09.11.2026): `opencode run --format json`
 * prints a text or a thought only once it is finished, and the session database keeps it only
 * then. The stream the CLI reads from the gateway has every piece, so the wrapper stands between
 * the two on loopback: it passes the bytes as they are — the turn key in the request included,
 * which this process holds anyway — and reads the deltas of a stream of chat completions. What a
 * part has gained since its last draft is printed as a `raditi_draft` row with `from`, where the
 * piece begins in the part's text (plan 101, Б8: the text from the start each time made 98% of a
 * turn's journal), at most every DRAFT_EVERY_MS and before the bytes that end the part reach the
 * CLI: a draft never comes after its finished row. The tail of a draft that could be the start of
 * any spelling of a value of the client's variables (valueForms) waits until the value is whole
 * or ruled out: core masks values only whole, so a value never spans two pieces. A part whose
 * text holds a whole value is printed whole from then on, without `from`: the mask changes the
 * length of the text, and the offsets of later pieces would no longer fit. The CLI's own rows pass through
 * the wrapper line by line, so that a draft never splits one of them. A command of the turn that
 * reaches the relay gets what it would get from the gateway, which it reaches anyway.
 */
const DRAFT_RELAY = String.raw`
const DRAFT_EVERY_MS = 400;
const STREAM_REST_MAX = 1024 * 1024;
let cliRest = Buffer.alloc(0);
const queuedRows = [];
const emitRow = (row) => {
  const line = JSON.stringify(row) + '\n';
  if (cliRest.length === 0) process.stdout.write(line);
  else queuedRows.push(line);
};
const forwardCli = (chunk) => {
  const joined = Buffer.concat([cliRest, chunk]);
  const cut = joined.lastIndexOf(10) + 1;
  if (cut > 0) process.stdout.write(joined.subarray(0, cut));
  cliRest = Buffer.from(joined.subarray(cut));
  if (cliRest.length === 0) for (const line of queuedRows.splice(0)) process.stdout.write(line);
};
const endCli = () => {
  if (cliRest.length > 0) process.stdout.write(Buffer.concat([cliRest, Buffer.from('\n')]));
  cliRest = Buffer.alloc(0);
  for (const line of queuedRows.splice(0)) process.stdout.write(line);
};
/**
 * Where the text may be cut for a draft: before any end that could begin a spelling of a value
 * that is masked, never inside a whole spelling (the tail held for one value may begin inside
 * another, or inside the same value when it repeats itself), and never after half of a pair of
 * UTF-16 units: a lone one is no text the journal can keep. Each piece is masked alone, so a
 * value cut between two pieces would reach a reader whole.
 */
const draftCut = (text, forms) => {
  let keep = 0;
  for (const form of forms)
    for (let length = Math.min(form.length - 1, text.length); length > keep; length -= 1)
      if (text.endsWith(form.slice(0, length))) { keep = length; break; }
  let cut = text.length - keep;
  for (let moved = true; moved; ) {
    moved = false;
    for (const form of forms) {
      const at = text.indexOf(form, Math.max(0, cut - form.length + 1));
      if (at !== -1 && at < cut) { cut = at; moved = true; }
    }
  }
  const last = text.charCodeAt(cut - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut - 1 : cut;
};
const draftSink = (limit) => {
  let kind = null;
  let text = '';
  let shown = '';
  /** The part holds a whole value: it is printed whole from then on. */
  let whole = false;
  let timer;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (kind === null || text.length > limit) return;
    const forms = valueForms();
    const visible = text.slice(0, draftCut(text, forms));
    if (visible.length <= shown.length || visible.trim() === '') return;
    const piece = visible.slice(shown.length);
    whole ||= forms.some((form) => piece.includes(form));
    shown = visible;
    emitRow(whole ? { type: 'raditi_draft', kind, text: visible } : { type: 'raditi_draft', kind, from: visible.length - piece.length, text: piece });
  };
  const close = () => {
    flush();
    kind = null;
    text = '';
    shown = '';
    whole = false;
  };
  const add = (next, piece) => {
    if (kind !== next) {
      close();
      kind = next;
    }
    text += piece;
    timer ??= setTimeout(flush, DRAFT_EVERY_MS);
  };
  return { add, close };
};
/** The deltas of a stream of chat completions, line by line, into a sink. */
const streamReader = (sink) => {
  const decoder = new TextDecoder();
  let rest = '';
  return (chunk, last) => {
    rest += decoder.decode(chunk, { stream: !last });
    const lines = rest.split('\n');
    rest = last ? '' : lines.pop();
    if (rest.length > STREAM_REST_MAX) rest = '';
    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line.startsWith('data:')) continue;
      let parsed;
      try { parsed = JSON.parse(line.slice(5)); } catch { continue; }
      const delta = parsed?.choices?.[0]?.delta;
      if (delta === null || typeof delta !== 'object') continue;
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content !== '') sink.add('reasoning', delta.reasoning_content);
      if (typeof delta.content === 'string' && delta.content !== '') sink.add('text', delta.content);
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) sink.close();
    }
  };
};
/**
 * OpenCode 2 sends its first request to the model without waiting for its MCP connection, and a
 * hung server leaves no line in its log (docs/plan/105-opencode-v2-spike.md, points 4 and 8).
 * While the first request names none of the platform's tools, the relay answers it as the gateway
 * answers when it is busy — 503 with retry-after — and the CLI asks again with the request built
 * anew, the tools of a server that connected meanwhile in it. Past \`mcpWaitMs\` it is refused for
 * good: the CLI ends the turn on it, and the wrapper fails the turn.
 */
let relayFailure;
const MCP_BUSY = JSON.stringify({ error: { type: 'api_error', code: 'raditi_busy', message: 'The platform tools of this turn are connecting.' } });
const MCP_REFUSAL = JSON.stringify({ error: { type: 'invalid_request_error', code: 'raditi_mcp_unavailable', message: 'The platform tools of this turn are not connected.' } });
const namesPlatformTool = (body, prefix) => {
  try {
    const tools = JSON.parse(body.toString()).tools;
    return Array.isArray(tools) && tools.some((tool) => typeof tool?.function?.name === 'string' && tool.function.name.startsWith(prefix));
  } catch {
    return false;
  }
};
/**
 * The most the relay holds of one request: the limit of the body \`sandbox-gw\` takes. The relay
 * reads a request whole before it passes it on — the first one is checked — and a command of the
 * turn reaches it as well: what is larger is refused as the gateway refuses it, word for word
 * (\`tooLarge\` of infra/sandbox/gateway.mjs).
 */
const REQUEST_MAX = 16 * 1024 * 1024;
const BODY_REFUSAL = JSON.stringify({ error: { type: 'invalid_request_error', code: 'raditi_body', message: 'Request body is too large' } });
const startRelay = (relay) => new Promise((resolve, reject) => {
  const upstream = new URL(relay.upstream);
  let first = true;
  let waitingSince;
  const server = createServer((incoming, reply) => {
    const chunks = [];
    let bytes = 0;
    let refused = false;
    incoming.on('data', (chunk) => {
      if (refused) return;
      bytes += chunk.length;
      if (bytes <= REQUEST_MAX) return void chunks.push(chunk);
      refused = true;
      chunks.length = 0;
      reply.writeHead(400, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(BODY_REFUSAL), connection: 'close' }).end(BODY_REFUSAL);
    });
    incoming.on('error', () => reply.destroy());
    incoming.on('end', () => { if (!refused) forward(incoming, reply, Buffer.concat(chunks)); });
  });
  const forward = (incoming, reply, body) => {
    if (first && incoming.method === 'POST') {
      if (!namesPlatformTool(body, relay.mcpToolPrefix)) {
        waitingSince ??= performance.now();
        if (performance.now() - waitingSince < relay.mcpWaitMs) {
          reply.writeHead(503, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(MCP_BUSY), 'retry-after': '2' }).end(MCP_BUSY);
          return;
        }
        first = false;
        relayFailure ??= 'The CLI could not connect to the MCP server';
        reply.writeHead(400, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(MCP_REFUSAL) }).end(MCP_REFUSAL);
        return;
      }
      first = false;
    }
    const headers = { ...incoming.headers, host: upstream.host };
    delete headers.connection;
    const sent = request({
      host: upstream.hostname,
      port: Number(upstream.port || 80),
      method: incoming.method,
      path: incoming.url,
      headers,
      agent: false,
    }, (answer) => {
      const streamed = String(answer.headers['content-type'] ?? '').includes('text/event-stream');
      const sink = streamed ? draftSink(relay.draftChars) : null;
      const read = sink === null ? null : streamReader(sink);
      const back = { ...answer.headers };
      delete back.connection;
      reply.writeHead(answer.statusCode ?? 502, back);
      answer.on('data', (chunk) => {
        // Read first: a part the chunk ends is printed before the CLI can print it as finished.
        read?.(chunk, false);
        reply.write(chunk);
      });
      answer.on('end', () => {
        read?.(new Uint8Array(0), true);
        sink?.close();
        reply.end();
      });
      answer.on('error', () => {
        sink?.close();
        reply.destroy();
      });
    });
    sent.on('error', () => {
      if (reply.headersSent) reply.destroy();
      else reply.writeHead(502).end();
    });
    reply.on('close', () => sent.destroy());
    sent.end(body);
  };
  // A stream of the model lasts as long as the model does; the runtime ends the turn at its limit.
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.timeout = 0;
  server.on('error', reject);
  server.listen(relay.port, '127.0.0.1', () => resolve(server));
});
`

/**
 * The MCP server must accept the turn's token before a provider request is worth making. Runs in
 * a process of its own: the token, once it is a string, stays in the memory of whatever built
 * the request, and the wrapper lives for the whole turn. Token on stdin, address in argv.
 */
const MCP_CHECK = `const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
let accepted = false;
try {
  const response = await fetch(process.argv[1], {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      authorization: 'Bearer ' + Buffer.concat(chunks).toString(),
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'raditi-turn', version: '1' },
      },
    }),
  });
  const text = (await response.text()).slice(0, 262_144);
  const rows = (response.headers.get('content-type') ?? '').includes('text/event-stream')
    ? text.split(/\\r?\\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5))
    : [text];
  accepted = response.status === 200 && rows.some((row) => {
    try {
      const answer = JSON.parse(row);
      return answer?.jsonrpc === '2.0' && answer.id === 0 && answer.result !== null && typeof answer.result === 'object';
    } catch {
      return false;
    }
  });
} catch {}
process.exit(accepted ? 0 : 1);
`

/**
 * The launch wrapper (`node run.mjs`, in the working copy, as the agent's uid). In this order:
 *
 * 1. Both credential files are read and removed. No command of the agent, and no CLI process
 *    that reads the restored database, finds them on disk.
 * 2. The site's own OpenCode files leave the working copy until the CLI has ended. OpenCode 2.4.2
 *    honours OPENCODE_DISABLE_PROJECT_CONFIG and OPENCODE_DISABLE_CLAUDE_CODE*: it walks no
 *    directory of the repository for plugins, settings, skills or instructions. The wrapper keeps
 *    the names out all the same — \`.opencode\`, \`opencode.json\`, \`opencode.jsonc\`, \`.agents\`,
 *    \`.claude\` — so that no version of the CLI imports code of the repository into the process
 *    that holds both credentials. They are moved as they are, a symbolic link as a link; a file of
 *    these names that a command of the turn writes stays, as any other change, and the next turn
 *    hides it again. Where the site has its own, the turn fails — unless the turn's copy is the
 *    same as the site's: \`git status\` lists the hidden files as deleted, and an agent restores
 *    them. No CLI process starts while one of the names is in the working copy or in a
 *    directory above it, nor over places OpenCode 2 loads from with no switch against them —
 *    \`/etc/opencode\`, \`~/.agents\`, \`~/.claude\`, \`~/.opencode\` — nor over anything in its
 *    configuration directories but what the driver wrote. Those directories are read-only.
 * 3. A resumed turn carries its session over. The session database is everything the CLI
 *    knows — the rules, agent, model and directory of the session row outrank the driver's
 *    configuration — and a command of the previous turn could write into it. So the restored
 *    database is only read, by \`session export\`; the wrapper builds the import file anew from
 *    the listed fields of the session row and the messages, removes the database, and
 *    \`session import\` creates the one the turn runs on. Both run with \`--standalone\` — a server
 *    of their own, never a background service that stays — and a configuration that names no
 *    provider and no secret. \`run --session\` would create a session it does not find, empty and
 *    without a word: the turn goes on only when the import printed the line of this session.
 * 4. The MCP server accepts the turn's token (a short process of its own).
 * 5. The CLI starts with an environment built from scratch — a crash report of its runtime is
 *    uploaded only when the environment asks for it — and takes each credential once, from a
 *    named pipe the configuration names as `{file:…}`. The value exists in no file, no
 *    environment and no argv. The wrapper holds the write end of each pipe from before the CLI
 *    starts, writes the value once a reader holds the pipe, takes the pipe off its path at once
 *    and closes it a few milliseconds later. Two kernels shaped this
 *    (docs/plan/49-credential-pipe.md). Under gVisor an open for writing that is refused
 *    because nobody reads yet still counts as a writer for a moment; the open of a reader that
 *    falls into that moment returns without a writer, and the CLI reads an empty credential.
 *    So no open is ever tried and refused. On macOS a reader that enters its next read just as
 *    the writer closes can miss the end of the value and wait for good. So the close comes
 *    when that read has long been waiting. Under gVisor a reader whose open stalls for longer
 *    than that hold, between counting itself and looking for the writer, can still miss the
 *    writer and wait in open() for good; the report names this window. What the CLI has not
 *    taken is forgotten as soon as it exits.
 * 6. The CLI's own MCP connection may still fail, and then the run goes on without the site's
 *    tools. A hung server leaves no line in its log (docs/plan/105-opencode-v2-spike.md, point 4),
 *    so the relay of the model's stream reads the first request of the turn: one that names none
 *    of the platform's tools is refused as the gateway refuses a request, the CLI ends on it, and
 *    the turn fails. The WARN line \`mcp connect failed\` of \`--print-logs\` stops the CLI as well.
 * 7. The client's variables (plan 53, Р13) are read and removed with the credentials. The CLI
 *    gets only BASH_ENV, the path of a script in the tmpfs; its shell tool runs commands in
 *    bash, which sources that script first, so only the agent's commands hold the values and
 *    HTTPS_PROXY of the egress proxy — the CLI, the MCP check, export and import hold neither;
 *    in the open internet of the turn the CLI alone gets the proxy variables, no value. The same
 *    script, on every turn, gives the commands the places of their tools: TMPDIR, the caches and
 *    the global packages of npm, pnpm, yarn and composer under /workspace/.cache, their bins in
 *    front of PATH; the CLI keeps its own TMPDIR and caches. TMPDIR is made before the CLI starts,
 *    and again by the script for a command that finds it gone.
 *    The script goes with the CLI. When the CLI has ended, every value — as it is and as a JSON
 *    string holds it — is masked in each text column of the session database the snapshot
 *    takes; with secure_delete on and a VACUUM after it, no page keeps what a change freed, and
 *    the WAL is merged into the file. Then the files the snapshot takes are read byte for byte:
 *    a value still there — a trigger the agent's commands added, a process the CLI left that
 *    holds the database — fails the turn, as does any step of this that does not succeed.
 *
 * 8. A compaction (docs/plan/61-chats-first.md, §5.14) takes steps 1 to 5 up to the pipes, with a
 *    configuration of its own: \`opencode serve\` reads the LLM key at its first request, the
 *    wrapper asks it over loopback, under a password only that process holds, to compact the
 *    session and waits until it is idle, reads the outcome from the \`compaction\` message it
 *    wrote, prints the two rows of a finished step and stops it. No tool runs: every rule of
 *    that configuration denies.
 *
 * A failure of the wrapper is printed as the CLI's own `error` row, so the parser reports it.
 * The CLI stays in the process group of the sandbox runtime: a timeout or a cancellation of the
 * turn ends the wrapper, the CLI and its commands together.
 */
export function opencodeWrapper(settings: OpencodeWrapperSettings): string {
  return `import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { createServer, request } from 'node:http';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const settings = ${JSON.stringify(settings)};
// A shorter value is neither masked nor refused (\`envVarLimits.maskMinBytes\` of @repo/domain).
const MASK_MIN_BYTES = ${envVarLimits.maskMinBytes};
const mcpCheck = ${JSON.stringify(MCP_CHECK)};
const MAX_EXPORT_BYTES = 128 * 1024 * 1024;
const IO_TIMEOUT_MS = 120_000;
// From the value to its end: by then the CLI's next read of the pipe waits in the kernel.
const PIPE_HOLD_MS = 5;
// The server's line, and how long a compaction waits for it and for the server to answer.
const LISTENING = /listening on http:\\/\\/127\\.0\\.0\\.1:(\\d+)/;
const SERVER_READY_MS = 60_000;
const SERVER_POLL_MS = 2_000;
const SERVER_STOP_MS = 5_000;
const MCP_DOWN = new RegExp('level=WARN[^\\\\n]*message="mcp connect failed"[^\\\\n]*\\\\bserver=' + settings.mcpServer + '\\\\b');

${DRAFT_RELAY}
class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };
const report = (message) =>
  process.stdout.write('\\n' + JSON.stringify({ type: 'error', error: { name: 'RaditiWrapperError', data: { message } } }) + '\\n');
const remove = (path) => rmSync(path, { recursive: true, force: true });
const secrets = [];
/** The client's variables, by name; their values never leave this process but in the script. */
let variables = [];
const forget = () => {
  for (const secret of secrets) {
    secret.value.fill(0);
    if (secret.pipe !== undefined) try { closeSync(secret.pipe); } catch {}
    secret.pipe = undefined;
    try { remove(secret.path); } catch {}
  }
  for (const path of settings.variables?.paths ?? []) try { remove(path); } catch {}
  try { remove(settings.shellEnv); } catch {}
};
/** Exactly the names the driver staged, each once with a value of text: anything else is refused. */
const readVariables = () => {
  if (settings.variables === null) return [];
  const pairs = [];
  // Every file is read and removed first: none stays behind a refusal.
  const texts = settings.variables.paths.map((path) => {
    const text = readFileSync(path, 'utf8');
    rmSync(path);
    return text;
  });
  for (const text of texts) {
    const parts = text.split('\\0');
    if (parts.length % 2 !== 1 || parts.pop() !== '') refuse('The client variables of the turn are not pairs');
    for (let index = 0; index < parts.length; index += 2) pairs.push([parts[index], parts[index + 1]]);
  }
  const names = pairs.map(([name]) => name);
  if (JSON.stringify(names) !== JSON.stringify([...settings.variables.names].sort()) ||
    pairs.some(([, value]) => value.length === 0))
    refuse('The client variables of the turn differ from what was staged');
  return pairs;
};
// $'…': only the backslash and the quote escaped, so the script takes twice a value at most.
const shellQuote = (value) => "$'" + value.replaceAll('\\\\', '\\\\\\\\').replaceAll("'", "\\\\'") + "'";
/** What bash sources before each command of the shell tool. */
const shellScript = () => {
  const lines = ['# The launch wrapper of the turn: client variables, the egress proxy (Р13), the places of the tools.'];
  for (const [name, value] of variables) lines.push('export ' + name + '=' + shellQuote(value));
  if (settings.egressProxy !== null) {
    const proxy = shellQuote(settings.egressProxy);
    const direct = shellQuote(settings.noProxy.join(','));
    lines.push('export HTTPS_PROXY=' + proxy + ' https_proxy=' + proxy + ' NO_PROXY=' + direct + ' no_proxy=' + direct + ' NODE_USE_ENV_PROXY=1');
    if (settings.internet) lines.push('export HTTP_PROXY=' + proxy + ' http_proxy=' + proxy);
  }
  // After the client's variables: none of them moves a place of the tools.
  for (const [name, value] of Object.entries(settings.toolEnv)) lines.push('export ' + name + '=' + shellQuote(value));
  if (settings.toolPath.length > 0) lines.push('export PATH=' + shellQuote(settings.toolPath.join(':')) + ':"$PATH"');
  // A command that freed space with rm -rf of the tools' home took these along: every command
  // after it makes them again, as the wrapper made them for the first one.
  for (const directory of settings.toolDirs) lines.push('[ -d ' + shellQuote(directory) + ' ] || mkdir -p -m 700 ' + shellQuote(directory));
  return lines.join('\\n') + '\\n';
};
/** What the CLI itself is given in the open internet: the proxy and what stays direct. */
const internetEnv = () => {
  if (!settings.internet || settings.egressProxy === null) return {};
  const direct = settings.noProxy.join(',');
  const proxy = settings.egressProxy;
  return { HTTPS_PROXY: proxy, https_proxy: proxy, HTTP_PROXY: proxy, http_proxy: proxy, NO_PROXY: direct, no_proxy: direct };
};
const shellEnvNeeded = () =>
  variables.length > 0 || settings.egressProxy !== null || Object.keys(settings.toolEnv).length > 0 ||
  settings.toolPath.length > 0 || settings.toolDirs.length > 0;
const inJsonString = (value) => JSON.stringify(value).slice(1, -1);
/**
 * Each value as it is, as a JSON string holds it once and twice and as the script quotes it,
 * longest first: the spellings \`envValueForms\` of @repo/domain masks in core — none of a value
 * shorter than MASK_MIN_BYTES.
 */
const valueForms = () => [...new Set(variables.filter(([, value]) => Buffer.byteLength(value, 'utf8') >= MASK_MIN_BYTES).flatMap(([, value]) => {
  const once = inJsonString(value);
  return [value, once, inJsonString(once), value.replaceAll('\\\\', '\\\\\\\\').replaceAll("'", "\\\\'")];
}))].sort((left, right) => right.length - left.length);
/** The bytes of each spelling: UTF-8, and UTF-16 in either order — a database may keep text so. */
const valueBytes = () => valueForms().flatMap((form) => {
  const little = Buffer.from(form, 'utf16le');
  return [Buffer.from(form, 'utf8'), little, Buffer.from(little).swap16()];
});
/** Whether a file holds one of the patterns, read in chunks with an overlap of the longest. */
const holdsAny = (path, patterns) => {
  if (!present(path)) return false;
  const keep = Math.max(...patterns.map((pattern) => pattern.length)) - 1;
  const chunk = Buffer.alloc(1024 * 1024);
  const fd = openSync(path, 'r');
  try {
    let tail = Buffer.alloc(0);
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) return false;
      const joined = Buffer.concat([tail, chunk.subarray(0, read)]);
      if (patterns.some((pattern) => joined.includes(pattern))) return true;
      tail = joined.subarray(Math.max(0, joined.length - keep));
    }
  } finally {
    closeSync(fd);
  }
};
const quoteName = (name) => '"' + name.replaceAll('"', '""') + '"';
/**
 * Every value masked in every text column of the session database (and of its virtual tables).
 * SQLite keeps what a change frees in the pages until something overwrites it: with
 * secure_delete it overwrites that with zeros, and VACUUM writes a copy of the live rows only.
 * Then the WAL is merged into the database, and the files the snapshot takes are read byte for
 * byte: SQL saw only what a trigger let it change.
 */
const scrub = () => {
  const forms = valueForms();
  if (forms.length === 0) return;
  if (present(settings.sessionDatabase)) mask(forms);
  const patterns = valueBytes();
  if (settings.sessionFiles.some((path) => holdsAny(path, patterns)))
    throw new Error('A value of a client variable is left in the session');
};
const mask = (forms) => {
  const database = new DatabaseSync(settings.sessionDatabase);
  try {
    database.exec('PRAGMA busy_timeout = 5000');
    database.exec('PRAGMA secure_delete = ON');
    const tables = database.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite~_%' ESCAPE '~'").all();
    for (const { name: table } of tables) {
      for (const { name: column } of database.prepare('SELECT name FROM pragma_table_info(?)').all(table)) {
        const field = quoteName(column);
        let text = field;
        let bytes = 'CAST(' + field + ' AS TEXT)';
        for (const _ of forms) {
          text = 'replace(' + text + ', ?, ?)';
          bytes = 'replace(' + bytes + ', ?, ?)';
        }
        const replaced = forms.flatMap((form) => [form, settings.mask]);
        const found = (cast) => forms.map(() => 'instr(' + field + ', ' + (cast ? 'CAST(? AS BLOB)' : '?') + ') > 0').join(' OR ');
        database.prepare('UPDATE ' + quoteName(table) + ' SET ' + field + ' = ' + text + " WHERE typeof(" + field + ") = 'text' AND (" + found(false) + ')').run(...replaced, ...forms);
        database.prepare('UPDATE ' + quoteName(table) + ' SET ' + field + ' = CAST(' + bytes + " AS BLOB) WHERE typeof(" + field + ") = 'blob' AND (" + found(true) + ')').run(...replaced, ...forms);
      }
    }
    database.exec('VACUUM');
    // A reader that still holds the WAL keeps frames of it from the database.
    if (database.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy !== 0)
      throw new Error('The session database is still in use');
  } finally {
    database.close();
  }
};
const writable = (mode) => {
  for (const directory of settings.readOnly) try { chmodSync(directory, mode); } catch {}
};
const jsonType = (value) =>
  value !== null && typeof value === 'object' ? (Array.isArray(value) ? 'array' : 'object') : typeof value;
// Next to the working copy, on its filesystem: a rename, whatever the size and the kind.
const holding = join(dirname(settings.workdir), '.raditi-opencode-held');
const present = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const held = [];
let hidden = false;
const hide = () => {
  // Fails when the directory is there: what a run before this one hid is not this run's to move.
  mkdirSync(holding, { mode: 0o700 });
  hidden = true;
  for (const name of settings.projectFiles) {
    if (!present(join(settings.workdir, name))) continue;
    renameSync(join(settings.workdir, name), join(holding, name));
    held.push(name);
  }
};
/**
 * The same kind and the same bytes, a directory entry for entry. The mode is not compared: a
 * command that restores the file (\`git restore\`) writes it with the mode its umask gives.
 */
const same = (one, other) => {
  const a = lstatSync(one);
  const b = lstatSync(other);
  if (a.isSymbolicLink() || b.isSymbolicLink())
    return a.isSymbolicLink() && b.isSymbolicLink() && readlinkSync(one) === readlinkSync(other);
  if (a.isDirectory() || b.isDirectory()) {
    if (!a.isDirectory() || !b.isDirectory()) return false;
    const names = readdirSync(one).sort();
    const others = readdirSync(other).sort();
    return names.length === others.length &&
      names.every((name, index) => name === others[index] && same(join(one, name), join(other, name)));
  }
  return a.isFile() && b.isFile() && a.size === b.size && readFileSync(one).equals(readFileSync(other));
};
/**
 * Puts the hidden files back and says what kept it from that, if anything. A file the turn wrote
 * where a hidden one belongs is not replaced, and neither of the two is thrown away — unless the
 * two are the same: the turn saw the site's file missing (\`git status\` lists it as deleted) and
 * restored it, which changes nothing. The turn's copy is moved next to the hidden one before it
 * is compared, so that what is compared is what is removed even if a process of the turn is
 * still writing into the working copy; a copy that cannot be read is not the same.
 */
const reveal = () => {
  if (!hidden) return;
  let problem;
  try {
    for (const name of held.splice(0)) {
      const place = join(settings.workdir, name);
      if (present(place)) {
        const turns = join(holding, '.turn-' + name);
        renameSync(place, turns);
        let equal = false;
        try { equal = same(turns, join(holding, name)); } catch {}
        if (!equal) {
          renameSync(turns, place);
          problem = 'The turn wrote an OpenCode file over one the site already has';
          continue;
        }
        rmSync(turns, { recursive: true });
      }
      renameSync(join(holding, name), place);
    }
    if (problem === undefined) rmSync(holding, { recursive: true, force: true });
  } catch {
    // A command of the turn reached the holding place. Without this failure the capture would
    // take a working copy that lacks the site's own files, as if the turn had removed them.
    problem = "Could not put the site's OpenCode files back";
  }
  return problem;
};
/**
 * Before every CLI process: none of the names where the CLI's walk from the working copy finds
 * it, and in the CLI's own home nothing but what the driver wrote where the CLI loads from.
 */
const guard = () => {
  const found =
    [settings.workdir, ...settings.above].some((directory) =>
      settings.projectFiles.some((name) => present(join(directory, name)))) ||
    settings.absent.some(present) ||
    Object.entries(settings.only).some(([directory, names]) =>
      readdirSync(directory).some((name) => !names.includes(name)));
  if (found) refuse('An OpenCode file is where the CLI would load it');
};

try {
  for (const path of settings.secrets) {
    secrets.push({ path, value: readFileSync(path), done: false });
    rmSync(path);
  }
  for (const path of settings.mcpCopies) secrets.push({ path, value: Buffer.from(secrets[1].value), done: false });
  variables = readVariables();
  const args = JSON.parse(readFileSync(settings.args, 'utf8'));
  const compaction = present(settings.compaction) ? JSON.parse(readFileSync(settings.compaction, 'utf8')) : null;
  hide();
  guard();
  // The CLI installs a plugin package into every configuration directory it can write to.
  writable(0o555);

  if (settings.session !== null) {
    const io = { ...settings.env, XDG_CONFIG_HOME: settings.ioConfigHome };
    // \`--standalone\`: a server of its own for the command, never a background service that stays
    // and holds the database.
    const cli = (argv, stdout) => {
      guard();
      const done = spawnSync(settings.cli, [...argv, '--standalone'], {
        cwd: settings.workdir,
        env: io,
        stdio: ['ignore', stdout, 'ignore'],
        timeout: IO_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024,
      });
      return { ok: done.status === 0, printed: done.stdout?.toString() ?? '' };
    };
    let source;
    try {
      const output = openSync(settings.exportPath, 'w', 0o600);
      let exported;
      try { exported = cli(['session', 'export', settings.session], output).ok; } finally { closeSync(output); }
      if (!exported) refuse('Could not export the previous session');
      if (statSync(settings.exportPath).size > MAX_EXPORT_BYTES) refuse('The export of the previous session is too large');
      try { source = JSON.parse(readFileSync(settings.exportPath, 'utf8')); }
      catch { refuse('The export of the previous session is not JSON'); }
    } finally {
      remove(settings.exportPath);
    }
    const info = source?.info;
    if (jsonType(info) !== 'object' || info.id !== settings.session || !Array.isArray(source.messages))
      refuse('The export of the previous session has an unexpected shape');
    const kept = Object.fromEntries(
      Object.entries(settings.sessionInfoKeys)
        .filter(([key, type]) => Object.hasOwn(info, key) && jsonType(info[key]) === type)
        .map(([key]) => [key, info[key]]),
    );
    for (const path of settings.wipe) remove(path);
    try {
      writeFileSync(
        settings.exportPath,
        JSON.stringify({ info: { ...kept, ...settings.sessionInfo }, messages: source.messages }),
        { mode: 0o600 },
      );
      // \`run --session\` creates a session it does not find, empty and without a word: only the
      // line of the import says the session is there (docs/plan/105-opencode-v2-spike.md, point 6).
      const imported = cli(['session', 'import', settings.exportPath, '--directory', settings.workdir], 'pipe');
      if (!imported.ok || !imported.printed.includes('Imported session: ' + settings.session))
        refuse('Could not import the previous session');
    } finally {
      remove(settings.exportPath);
    }
  }

  // What ran so far had no credential. From here on they are used: on a directory checked again.
  guard();
  const checked = spawnSync(process.execPath, ['--input-type=module', '--eval', mcpCheck, settings.mcpUrl], {
    input: secrets[1].value,
    env: { PATH: settings.env.PATH },
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 20_000,
    killSignal: 'SIGKILL',
  });
  if (checked.status !== 0) refuse('The MCP server did not accept the turn');

  // The configuration of a compaction names no MCP server: its token has no reader.
  const piped = compaction === null ? secrets : secrets.slice(0, 1);
  for (const secret of piped) {
    execFileSync('mkfifo', ['-m', '600', secret.path], { stdio: 'ignore' });
    // The write end, held until the value is handed over: the CLI never finds the pipe without
    // a writer. A pipe opens for writing without blocking only while a reader holds it, and for
    // this one open the reader is the wrapper itself.
    const own = openSync(secret.path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      secret.pipe = openSync(secret.path, constants.O_WRONLY | constants.O_NONBLOCK);
    } finally { closeSync(own); }
  }
  // Only the server of this turn holds it, for as long as it answers one request: a compaction
  // runs no tool, no command and no MCP server.
  const password = compaction === null ? null : randomBytes(32).toString('hex');
  const env = compaction === null
    ? { ...settings.env, ...internetEnv() }
    : { ...settings.env, XDG_CONFIG_HOME: settings.compactionConfigHome, OPENCODE_CONFIG: settings.compactionSettings, OPENCODE_PASSWORD: password };
  // Only for the commands of the CLI's shell tool: bash sources it, the CLI itself never reads it.
  if (compaction === null && shellEnvNeeded()) {
    writeFileSync(settings.shellEnv, shellScript(), { mode: 0o400, flag: 'wx' });
    // bash whose stdin is a socket pair — what a runtime's pipe often is — takes itself for a
    // remote shell's, reads ~/.bashrc instead of BASH_ENV and stops there, unless it is nested.
    Object.assign(env, { BASH_ENV: settings.shellEnv, SHELL: '/bin/bash', SHLVL: '1' });
  }
  // The CLI's own scratch folder (\`opencode debug paths\`: tmp): the agent's files in /tmp go
  // there too. A fresh /tmp of every turn has none, and a warm sandbox's reset empties it.
  mkdirSync('/tmp/opencode', { recursive: true, mode: 0o700 });
  // The places of the tools of the agent's commands, with the same lifetime: only a turn runs any.
  if (compaction === null) for (const directory of settings.toolDirs) mkdirSync(directory, { recursive: true, mode: 0o700 });
  // The relay of the model's stream: only for a turn, a compaction prints no words.
  const relay = compaction === null && settings.llmRelay !== null ? await startRelay(settings.llmRelay) : null;
  let child;
  if (compaction !== null) child = spawn(settings.cli, args, { cwd: settings.workdir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  else {
    const input = openSync(settings.prompt, 'r');
    try {
      // Not detached: the CLI and its commands share the process group the sandbox runtime kills.
      child = spawn(settings.cli, args, { cwd: settings.workdir, env, stdio: [input, relay === null ? 'inherit' : 'pipe', 'pipe'] });
    } finally {
      closeSync(input);
    }
  }
  if (relay !== null) {
    child.stdout.on('data', forwardCli);
    child.stdout.on('end', endCli);
  }
  let failure;
  const stop = (message) => {
    failure ??= message;
    child.kill('SIGKILL');
  };
  // A write into a pipe nobody reads fails with EPIPE and changes nothing (Node ignores
  // SIGPIPE): the value leaves this process only when the CLI holds the pipe.
  const feeder = setInterval(() => {
    try {
      for (const secret of piped) {
        if (secret.done) continue;
        if (secret.served !== undefined) {
          // The end of the value, which the reader is waiting for by now.
          if (performance.now() - secret.served < PIPE_HOLD_MS) continue;
          closeSync(secret.pipe);
          secret.pipe = undefined;
          secret.done = true;
          continue;
        }
        let written;
        try {
          written = writeSync(secret.pipe, secret.value);
        } catch (error) {
          if (error.code === 'EPIPE') continue;
          throw error;
        }
        if (written !== secret.value.length) throw new Error('short write');
        secret.value.fill(0);
        // Off its path before the close: once the reader sees the end of the value, a second
        // open of the path finds nothing. With the path still there it would wait for a writer
        // for good.
        rmSync(secret.path, { force: true });
        secret.served = performance.now();
      }
      if (piped.every((secret) => secret.done)) clearInterval(feeder);
    } catch {
      clearInterval(feeder);
      stop('Could not hand the turn credentials to the CLI');
    }
  }, 5);
  let log = '';
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    log = (log + chunk.toString('latin1')).slice(-8192);
    if (MCP_DOWN.test(log)) stop('The CLI could not connect to the MCP server');
  });
  let ended = false;
  let compacted = false;
  let stopping;
  // A CLI that could not start reports \`error\` and then \`close\`: the turn ends once.
  const end = (code, signal) => {
    if (ended) return;
    ended = true;
    if (relay !== null) {
      relay.close();
      relay.closeAllConnections();
    }
    clearInterval(feeder);
    clearTimeout(stopping);
    forget();
    writable(0o700);
    const unrevealed = reveal();
    if (unrevealed !== undefined) failure ??= unrevealed;
    if (relayFailure !== undefined) failure ??= relayFailure;
    try { scrub(); } catch { failure ??= 'Could not mask the client variables in the session'; }
    // The server was told to stop: its exit says nothing, the summary already did.
    if (compaction !== null && !compacted) failure ??= 'The session was not compacted';
    if (failure !== undefined) {
      report(failure);
      process.exitCode = 1;
    } else if (compaction !== null) process.exitCode = 0;
    else process.exitCode = code ?? 128 + (os.constants.signals[signal] ?? 0);
  };
  child.on('error', () => {
    failure ??= 'Could not launch the CLI';
    end(1, null);
  });
  // The credentials go with the CLI. \`close\` waits for every holder of its stderr as well, and
  // a process the CLI left behind may keep it open for the rest of the turn.
  child.on('exit', () => {
    clearInterval(feeder);
    forget();
  });
  child.on('close', end);
  if (compaction !== null) {
    const authorization = 'Basic ' + Buffer.from('opencode:' + password).toString('base64');
    const call = (port, method, path, body, timeout) => new Promise((resolve, reject) => {
      const sent = request({
        host: '127.0.0.1',
        port,
        method,
        path,
        agent: false,
        headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }) },
      }, (response) => {
        const chunks = [];
        let bytes = 0;
        response.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > MAX_EXPORT_BYTES) response.destroy(new Error('The answer of the server is too large'));
          else chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString() }));
      });
      sent.on('error', reject);
      // Only what cannot take long: the summary takes as long as the model does, and the runtime
      // ends the turn at its limit.
      if (timeout !== undefined) sent.setTimeout(timeout, () => sent.destroy(new Error('timeout')));
      sent.end(body);
    });
    // A server that ends first ends the turn by itself: \`end\` finds nothing compacted.
    const listening = new Promise((resolve) => {
      let printed = '';
      child.stdout.on('data', (chunk) => {
        printed = (printed + chunk.toString('latin1')).slice(-8192);
        const port = LISTENING.exec(printed)?.[1];
        if (port !== undefined) resolve(Number(port));
      });
    });
    /**
     * The summary is a message of its own, \`compaction\`: \`compact\` only queues it and \`wait\`
     * returns when the session is idle, whatever became of it. Only its status says, and only a
     * completed one with words is a summary (docs/plan/105-opencode-v2-spike.md, point 7).
     */
    const compact = async () => {
      const port = await listening;
      const session = '/api/session/' + settings.session;
      // The server takes requests a moment after its line, and one that comes too early hangs.
      const until = performance.now() + SERVER_READY_MS;
      for (;;) {
        const answer = await call(port, 'GET', session, undefined, SERVER_POLL_MS).catch(() => null);
        if (answer?.status === 200) break;
        if (answer !== null) throw new Error('The server cannot read the session');
        if (performance.now() > until) throw new Error('The server did not answer');
      }
      const queued = await call(port, 'POST', session + '/compact', '{}');
      if (queued.status !== 200) throw new Error('The server refused the compaction');
      const waited = await call(port, 'POST', '/api/experimental/session/' + settings.session + '/wait', '{}');
      if (waited.status < 200 || waited.status > 299) throw new Error('The server did not finish the compaction');
      const read = await call(port, 'GET', session + '/message?type=compaction&limit=1', undefined, SERVER_READY_MS);
      let last;
      try { last = read.status === 200 ? JSON.parse(read.text).data?.[0] : undefined; } catch {}
      if (last?.type !== 'compaction') throw new Error('The server wrote no summary');
      if (last.status === 'failed') {
        // As the CLI prints a failure on a turn, so that a refusal of the provider is read as one.
        process.stdout.write('\\n' + JSON.stringify({ type: 'error', error: last.error }) + '\\n');
        throw new Error('The model did not summarize the session');
      }
      if (last.status !== 'completed' || typeof last.summary !== 'string' || last.summary.trim() === '')
        throw new Error('The model left no whole summary');
      compacted = true;
      const row = (value) => process.stdout.write(JSON.stringify({ sessionID: settings.session, ...value }) + '\\n');
      row({ type: 'step_start', part: { type: 'step-start' } });
      row({ type: 'step_finish', part: { type: 'step-finish', reason: 'stop', tokens: last.tokens } });
    };
    compact().then(() => {
      child.kill('SIGTERM');
      stopping = setTimeout(() => child.kill('SIGKILL'), SERVER_STOP_MS);
    }, (error) => stop(error.message));
  }
} catch (error) {
  forget();
  writable(0o700);
  reveal();
  report(error instanceof Refusal ? error.message : 'Could not prepare the turn');
  process.exitCode = 1;
}
`
}
