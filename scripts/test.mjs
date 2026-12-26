// Runs the unit tests: `pnpm test`.
//
// Without arguments it runs the `dom` and `node` projects side by side, each
// in its own Vitest process. In a single process they share one queue, and a
// worker that finishes a file of one project is thrown away when the next file
// belongs to another, so its loaded React, jsdom or Better Auth is lost. Few
// workers that live long also beat one per core, as each starts cold.
//
// With arguments (a file, `--coverage`, `--project`) it is a plain
// `vitest run`, so there is one report.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const HALF_THE_CORES = Math.ceil(availableParallelism() / 2)

const env = {
  // Workers load the same dependencies; compile them once per install.
  NODE_COMPILE_CACHE: join(ROOT, 'node_modules/.cache/node-compile'),
  ...process.env,
}

function vitest(args, options) {
  return spawn(
    process.execPath,
    [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', ...args],
    { cwd: ROOT, env, stdio: 'inherit', ...options },
  )
}

async function exitCode(child) {
  const [code] = await once(child, 'close')
  return code ?? 1
}

async function runAll() {
  const dom = vitest([
    '--project=dom',
    `--maxWorkers=${Math.min(8, HALF_THE_CORES)}`,
  ])
  // Printed after the other report, so the two do not mix.
  const node = vitest(
    ['--project=node', `--maxWorkers=${Math.min(6, HALF_THE_CORES)}`],
    {
      env: process.stdout.isTTY ? { FORCE_COLOR: '1', ...env } : env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const [domCode, nodeCode, stdout, stderr] = await Promise.all([
    exitCode(dom),
    exitCode(node),
    text(node.stdout),
    text(node.stderr),
  ])
  process.stdout.write(stdout)
  process.stderr.write(stderr)
  return domCode || nodeCode
}

const cliArgs = process.argv.slice(2)
process.exitCode = await (cliArgs.length > 0
  ? exitCode(vitest(cliArgs))
  : runAll())
