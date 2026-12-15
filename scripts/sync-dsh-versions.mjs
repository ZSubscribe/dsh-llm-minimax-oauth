#!/usr/bin/env node
/**
 * One-command DeepSeek Harness compatibility bump for this plugin.
 *
 *   npm run sync-dsh -- 0.3.0-rc.2
 *
 * The plugin supports a *range* of harness builds, not one build per plugin
 * release, so this script maintains that range instead of pinning a single
 * version. It updates, in one pass:
 *   - package.json version (the plugin's own version line, decoupled from DSH)
 *   - the four @deepseek-ai/dsh-* peerDependencies (the same DSH range)
 *   - `engines.dsh` (the DSH range this plugin supports)
 *   - @deepseek-ai/cordis peer range
 *   - @earendil-works/pi-ai dependency range
 *   - README badge / prerequisites / compatibility version strings
 *   - the release ledger in docs/VERSIONS.md
 *   - `DSH `<version>`` references in source and test comments
 *   - package-lock.json, node_modules, lib/ (clean install + rebuild + tests)
 *
 * The DSH range is derived from two versions:
 *   - the floor: the oldest harness build the plugin still supports
 *     (`--min`, default: the current `engines.dsh` floor)
 *   - the ceiling: the next minor line above the newest verified harness
 *     build, so the range stays open for the patch and prerelease builds of
 *     that line (`0.3.0-rc.2` -> `>=<floor> <0.4.0`)
 *
 * The harness compares `engines.dsh` with `semver.satisfies(version, range,
 * { includePrerelease: true })`, so a range written this way admits every
 * prerelease build between the floor and the ceiling.
 *
 * Options:
 *   --min <version>              oldest supported DSH version (default: current floor)
 *   --cordis <range|version>     override the cordis peer range (bare version -> >=x.y.0 <x+1.0.0)
 *   --pi-ai <range>              override the @earendil-works/pi-ai dependency range
 *   --plugin-version <version>   override the derived plugin version
 *   --branch <name>              branch recorded in the release ledger (default: main)
 *   --no-install                 skip the clean npm install
 *   --no-build                   skip `npm run build`
 *   --no-test                    skip the test suites
 *   --dry-run                    print the planned changes, write nothing
 *   -h, --help                   show this help
 *
 * Notes:
 *   - `npm test` cannot be used on this machine (node:test child spawn -> EPERM),
 *     so the test step runs every tests/*.test.mts in-process plus smoke.mjs.
 *   - Upstream releases occasionally remove client packages (DSH 0.2.2 removed
 *     @deepseek-ai/dsh-client-runtime). Those are structural changes; if
 *     `npm run sync-dsh` reports one, update `dsh.client.inject` /
 *     `dsh.client.external` / tsdown.config.ts CLIENT_EXTERNALS by hand.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const DSH_PEER_PACKAGES = [
  '@deepseek-ai/dsh-host-webserver',
  '@deepseek-ai/dsh-launch-environment',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-llm-pi-ai',
]
export const CORDIS_PACKAGE = '@deepseek-ai/cordis'
export const PI_AI_PACKAGE = '@earendil-works/pi-ai'

/** Default cordis peer range: every 4.x line the plugin was written against. */
export const DEFAULT_CORDIS_RANGE = '>=4.1.0 <5.0.0'
/** Default pi-ai range: the plugin does not import pi-ai at runtime. */
export const DEFAULT_PI_AI_RANGE = '^1.3.0'

const DSH_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/

/**
 * `0.2.2-rc.3` -> `0.2.2`; throws on anything that is not a DSH version.
 *
 * The plugin version is its own line, decoupled from the harness build: one
 * plugin release serves a whole range of harness builds, so the version can
 * no longer be the DSH version itself. The harness keys plugin identity (and
 * its version exemptions) by `name@version`; it never requires the plugin
 * version to equal the harness version.
 *
 * @param {string} dshVersion - the newest harness version this build supports.
 * @returns {string} the plugin version for that harness line.
 */
export function derivePluginVersion(dshVersion) {
  if (!DSH_VERSION_RE.test(dshVersion)) {
    throw new Error(`not a DSH version: "${dshVersion}" (expected e.g. 0.3.0-rc.2)`)
  }
  return dshVersion.split('-')[0]
}

/**
 * The next minor line above a harness version.
 *
 * `0.3.0-rc.2` -> `0.4.0`; `0.2.3-alpha.4` -> `0.3.0`. The upper bound of the
 * supported range is this value, so the range admits every prerelease and
 * patch build of the newest verified line while refusing the next major line
 * that has not been verified yet.
 *
 * @param {string} dshVersion - the newest verified harness version.
 * @returns {string} the exclusive upper bound of the supported range.
 */
export function nextMinorBoundary(dshVersion) {
  if (!DSH_VERSION_RE.test(dshVersion)) {
    throw new Error(`not a DSH version: "${dshVersion}" (expected e.g. 0.3.0-rc.2)`)
  }
  const [major, minor] = dshVersion.split('-')[0].split('.').map((part) => Number.parseInt(part, 10))
  return `${major}.${minor + 1}.0`
}

/**
 * The exclusive upper bound of the supported range.
 *
 * `0.3.0-rc.2` -> `0.4.0-0`; `0.2.3-alpha.4` -> `0.3.0-0`. The `-0` suffix is
 * the semver idiom for "everything before the next minor line": without it a
 * range ending in `<0.4.0` would also admit `0.4.0-rc.1` and friends, because
 * the harness evaluates the range with `includePrerelease: true`.
 *
 * @param {string} dshVersion - the newest verified harness version.
 * @returns {string} the exclusive upper bound of the supported range.
 */
export function rangeCeiling(dshVersion) {
  return `${nextMinorBoundary(dshVersion)}-0`
}

/**
 * The `engines.dsh` range for a floor and a ceiling.
 *
 * @param {string} floor - the oldest supported harness version.
 * @param {string} ceiling - the exclusive upper bound.
 * @returns {string} the semantic version range.
 */
export function dshRange(floor, ceiling) {
  return `>=${floor} <${ceiling}`
}

/**
 * The floor of an existing `engines.dsh` range.
 *
 * @param {string|undefined} range - the current range, if any.
 * @returns {string|undefined} the floor version, if the range states one.
 */
export function rangeFloor(range) {
  if (typeof range !== 'string') return undefined
  const match = />=\s*(\S+)/.exec(range)
  return match?.[1]
}

/** `0.2.2-rc.3` -> `0.2.2--rc.3` (shields.io badge encoding). */
export function badgeVersion(dshVersion) {
  return dshVersion.replace(/-/g, '--')
}

/**
 * Rewrite the version strings that the README keeps in sync.
 *
 * @param {string} text - the current README content.
 * @param {{ dshRange: string, pluginVersion: string, newestVersion: string }} target -
 *   the supported range, this release's plugin version, and the newest verified
 *   harness build (the badge shows the build, the range belongs in the text).
 * @returns {string} the updated README content.
 */
export function rewriteReadme(text, { dshRange, pluginVersion, newestVersion }) {
  let out = text
  // shields.io badge: keep the trailing colour suffix (`-blueviolet`).
  out = out.replace(
    /DeepSeek%20Harness-\d+\.\d+\.\d+(?:--[0-9A-Za-z.]+)?/,
    `DeepSeek%20Harness-${badgeVersion(newestVersion)}`,
  )
  // Prerequisites bullet: "- **DeepSeek Harness** `x` ..." plus its indented
  // continuation lines.
  out = out.replace(
    /- \*\*DeepSeek Harness\*\* `[^`]+`[^\n]*(?:\n[ \t]+[^\n]*)*/,
    [
      `- **DeepSeek Harness** \`${dshRange}\` (the harness accepts a version`,
      '  range here — the harness refuses a plugin whose declared DSH',
      '  requirement does not match the running runtime; see',
      '  [Versions](#versions) for the releases and the range they cover)',
    ].join('\n'),
  )
  // Harness compatibility: "This plugin targets **DeepSeek Harness `x`**."
  out = out.replace(
    /targets \*\*DeepSeek Harness `[^`]+`\*\*/,
    `targets **DeepSeek Harness \`${dshRange}\`**`,
  )
  // The install command pins the tag of the plugin release this README belongs to.
  out = out.replace(
    /(dsh plugin --profile \S+ add "https:\/\/github\.com\/[^"]+?#)v[^"]+(")/g,
    `$1v${pluginVersion}$2`,
  )
  return out
}

/**
 * Rewrite `DSH `<version>`` references in source/test doc comments.
 *
 * A reference that already states a range (`>=0.2.2-rc.3 <0.4.0`) is left
 * alone: it describes the whole supported window, not one build.
 *
 * @param {string} text - the file content.
 * @param {string} dshVersion - the newest verified harness version.
 * @returns {string} the updated content.
 */
export function rewriteDocVersions(text, dshVersion) {
  return text.replace(/\bDSH `([^`<>=]+)`/g, (match, version) => {
    if (!DSH_VERSION_RE.test(version.trim())) return match
    return `DSH \`${dshVersion}\``
  })
}

const MATRIX_HEADER = [
  '| Plugin version | Supported DSH range | Git tag | Branch |',
  '| --- | --- | --- | --- |',
]

/**
 * Build one row of the release ledger.
 *
 * @param {{ pluginVersion: string, dshRange: string, branch: string, tag?: string }} entry
 * @returns {string} the markdown table row.
 */
export function versionMatrixRow({ pluginVersion, dshRange, branch, tag = `v${pluginVersion}` }) {
  return `| \`${pluginVersion}\` | \`${dshRange}\` | \`${tag}\` | \`${branch}\` |`
}

/**
 * Insert or update this release's row in the release ledger.
 *
 * The ledger is the release list: one row per plugin release, naming the
 * harness range that release covers. Rows are kept in descending
 * plugin-version order.
 *
 * @param {string} text - the current docs/VERSIONS.md content.
 * @param {{ pluginVersion: string, dshRange: string, branch: string, tag?: string }} entry
 * @returns {string} the updated markdown.
 */
export function rewriteVersionsMatrix(text, entry) {
  const row = versionMatrixRow(entry)
  const lines = text.split('\n')
  const headerIndex = lines.findIndex(
    (line) => line.startsWith('| Plugin version |') || line.startsWith('| DSH version |'),
  )
  if (headerIndex === -1) {
    const table = [...MATRIX_HEADER, row].join('\n')
    return `${text.replace(/\s*$/, '')}\n\n${table}\n`
  }
  const legacy = lines[headerIndex].startsWith('| DSH version |')
  const endIndex = (() => {
    let index = headerIndex + 2
    while (index < lines.length && lines[index].startsWith('|')) index += 1
    return index
  })()
  // A legacy row read `| DSH version | Plugin version | Git tag | Branch |`;
  // it becomes `| Plugin version | Supported DSH range | Git tag | Branch |`,
  // where the range of an old release is the single build it declared.
  const migrated = lines.slice(headerIndex + 2, endIndex).map((line) => {
    if (!legacy) return line
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replace(/^`|`$/g, ''))
    if (cells.length < 4) return line
    const [dshVersion, pluginVersion, tag, branch] = cells
    return versionMatrixRow({
      pluginVersion,
      dshRange: dshVersion,
      tag,
      branch,
    })
  })
  const kept = migrated.filter((line) => !line.includes(`\`${entry.pluginVersion}\``))
  const all = [...kept, row].sort((a, b) => compareVersions(rowVersion(b), rowVersion(a)))
  return [
    ...lines.slice(0, headerIndex),
    ...MATRIX_HEADER,
    ...all,
    ...lines.slice(endIndex),
  ].join('\n')
}

/**
 * The plugin version a ledger row names.
 *
 * @param {string} row - a markdown table row.
 * @returns {string} the plugin version, or an empty string.
 */
export function rowVersion(row) {
  const match = /^\|\s*`([^`]+)`/.exec(row)
  return match?.[1] ?? ''
}

/**
 * Copy the release-ledger rows from the ledger into the README table.
 *
 * `docs/VERSIONS.md` is the ledger every release appends to; the README
 * carries the same table so a reader only has to open one file.
 *
 * @param {string} text - the current README content.
 * @param {string} matrixText - the current docs/VERSIONS.md content.
 * @returns {string} the updated README content.
 */
export function rewriteReadmeMatrix(text, matrixText) {
  const rows = matrixText.split('\n').filter((line) => /^\| `\d/.test(line))
  if (rows.length === 0) return text
  const lines = text.split('\n')
  const headerIndex = lines.findIndex(
    (line) => line.startsWith('| Plugin version |') || line.startsWith('| DSH version |'),
  )
  if (headerIndex === -1) return text
  const endIndex = (() => {
    let index = headerIndex + 2
    while (index < lines.length && lines[index].startsWith('|')) index += 1
    return index
  })()
  return [
    ...lines.slice(0, headerIndex),
    ...MATRIX_HEADER,
    ...rows,
    ...lines.slice(endIndex),
  ].join('\n')
}

/** Compare two dotted versions, treating a prerelease as older than its release. */
export function compareVersions(a, b) {
  const parse = (value) => {
    const [core, prerelease = ''] = value.split('-')
    const parts = core.split('.').map((part) => Number.parseInt(part, 10) || 0)
    return { parts, prerelease }
  }
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i += 1) {
    if (left.parts[i] !== right.parts[i]) return left.parts[i] - right.parts[i]
  }
  if (left.prerelease === right.prerelease) return 0
  if (!left.prerelease) return 1
  if (!right.prerelease) return -1
  return left.prerelease.localeCompare(right.prerelease)
}

// ---------------------------------------------------------------------------
// CLI plumbing (kept below the pure helpers so they can be unit-tested)
// ---------------------------------------------------------------------------

function fail(message) {
  throw new Error(message)
}

function parseArgs(argv) {
  const args = {
    positional: [],
    install: true,
    build: true,
    test: true,
    dryRun: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--no-install') args.install = false
    else if (arg === '--no-build') args.build = false
    else if (arg === '--no-test') args.test = false
    else if (arg === '--min') args.min = argv[(i += 1)]
    else if (arg === '--cordis') args.cordis = argv[(i += 1)]
    else if (arg === '--pi-ai') args.piAi = argv[(i += 1)]
    else if (arg === '--plugin-version') args.pluginVersion = argv[(i += 1)]
    else if (arg === '--branch') args.branch = argv[(i += 1)]
    else if (arg === '--help' || arg === '-h') args.help = true
    else if (arg.startsWith('-')) fail(`unknown option: ${arg}`)
    else args.positional.push(arg)
  }
  return args
}

function printHelp() {
  console.log(`Usage: npm run sync-dsh -- <dsh-version> [options]

  <dsh-version>                e.g. 0.3.0-rc.2 (the newest verified harness build)

Options:
  --min <version>              oldest supported harness version (default: current floor)
  --cordis <range|version>     override the cordis peer range
  --pi-ai <range>              override the @earendil-works/pi-ai range
  --plugin-version <version>   override the plugin version (default: the harness line)
  --branch <name>              branch recorded in the release ledger (default: main)
  --no-install                 skip the clean npm install
  --no-build                   skip npm run build
  --no-test                    skip the test suites
  --dry-run                    show planned changes without writing
  -h, --help                   show this help`)
}

function normalizeCordis(value) {
  if (!value) return value
  if (/^\d+\.\d+\.\d+$/.test(value)) {
    const [major, minor] = value.split('.').map((part) => Number.parseInt(part, 10))
    return `>=${major}.${minor}.0 <${major}.${minor + 1}.0`
  }
  return value
}

async function fetchRegistryMeta(pkg, version) {
  const url = `https://registry.npmjs.org/${pkg.replace('/', '%2F')}/${encodeURIComponent(version)}`
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  if (!response.ok) {
    fail(`cannot resolve ${pkg}@${version} on the npm registry (HTTP ${response.status})`)
  }
  return response.json()
}

function collectDocFiles() {
  const files = []
  const skip = new Set(['node_modules', 'lib', '.git', '.acl-recovery', 'dist', 'scripts'])
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) walk(full)
      } else if (/\.(ts|tsx|mts|mjs|yml)$/.test(entry.name)) {
        files.push(full)
      }
    }
  }
  for (const dir of ['src', 'tests', 'bin']) {
    const full = path.join(ROOT, dir)
    if (fs.existsSync(full)) walk(full)
  }
  const patch = path.join(ROOT, 'cordis.patch.yml')
  if (fs.existsSync(patch)) files.push(patch)
  return files
}

function checkResult(result, label) {
  if (result.error) fail(`failed to run ${label}: ${result.error.message}`)
  if (result.status !== 0) {
    fail(`${label} exited with ${result.status ?? 'an unknown status'}`)
  }
}

/** Run an executable directly (no shell); used for node itself. */
function runFile(exe, args) {
  checkResult(
    spawnSync(exe, args, { cwd: ROOT, stdio: 'inherit', env: process.env }),
    `${exe} ${args.join(' ')}`,
  )
}

/** Run through the shell; used for `npm`, which is npm.cmd on Windows. */
function runShell(commandLine) {
  checkResult(
    spawnSync(commandLine, { cwd: ROOT, stdio: 'inherit', env: process.env, shell: true }),
    commandLine,
  )
}

function quoteForCmd(token) {
  return /[\s"]/.test(token) ? `"${token.replace(/"/g, '\\"')}"` : token
}

function npm(args) {
  if (process.platform === 'win32') {
    runShell([npmCommand(), ...args.map(quoteForCmd)].join(' '))
  } else {
    runFile(npmCommand(), args)
  }
}

function npmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm'
}

function runTests() {
  const testsDir = path.join(ROOT, 'tests')
  const suites = fs
    .readdirSync(testsDir)
    .filter((name) => name.endsWith('.test.mts'))
    .sort()
  for (const suite of suites) {
    console.log(`\n▶ tests/${suite}`)
    runFile(process.execPath, ['--experimental-strip-types', path.join('tests', suite)])
  }
  const smoke = path.join(testsDir, 'smoke.mjs')
  if (fs.existsSync(smoke)) {
    console.log('\n▶ tests/smoke.mjs')
    runFile(process.execPath, [path.join('tests', 'smoke.mjs')])
  }
}

function writeIfChanged(file, next) {
  const previous = fs.readFileSync(file, 'utf8')
  if (previous === next) return false
  fs.writeFileSync(file, next)
  return true
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }
  if (args.positional.length !== 1) {
    printHelp()
    process.exitCode = 2
    return
  }

  const dshVersion = args.positional[0]
  if (!DSH_VERSION_RE.test(dshVersion)) fail(`not a DSH version: "${dshVersion}"`)

  const pkgPath = path.join(ROOT, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))

  // The floor is the oldest harness build the plugin still supports: the
  // explicit `--min`, otherwise the floor of the current range, otherwise the
  // version passed on the command line.
  const currentFloor = rangeFloor(pkg.engines?.dsh)
  const floor = args.min ?? currentFloor ?? dshVersion
  if (!DSH_VERSION_RE.test(floor)) fail(`not a DSH version: "${floor}"`)
  if (compareVersions(floor, dshVersion) > 0) {
    fail(`the floor "${floor}" is newer than the verified build "${dshVersion}"`)
  }
  const ceiling = rangeCeiling(dshVersion)
  const range = dshRange(floor, ceiling)
  const pluginVersion = args.pluginVersion ?? derivePluginVersion(dshVersion)

  console.log(`\nResolving DeepSeek Harness ${dshVersion} on the npm registry...`)
  const dshLlm = await fetchRegistryMeta('@deepseek-ai/dsh-llm', dshVersion)
  await fetchRegistryMeta('@deepseek-ai/dsh-host-webserver', dshVersion)
  await fetchRegistryMeta('@deepseek-ai/dsh-launch-environment', dshVersion)

  const cordisRange = normalizeCordis(args.cordis) ?? DEFAULT_CORDIS_RANGE
  const piAiRange = args.piAi ?? DEFAULT_PI_AI_RANGE
  // The registry's own cordis peer range is reported for information only:
  // the plugin supports every cordis 4.x line it was written against.
  const hostCordisRange = dshLlm.peerDependencies?.[CORDIS_PACKAGE] ?? '(none)'

  const changes = []
  const note = (label, before, after) => {
    if (before !== after) changes.push(`  ${label}: ${before ?? '(missing)'} -> ${after}`)
  }

  note('version', pkg.version, pluginVersion)
  pkg.version = pluginVersion
  // The harness checks `engines.dsh` first and ignores the peers when it is
  // present, so this is the single statement of "which harness builds am I".
  note('engines.dsh', pkg.engines?.dsh, range)
  pkg.engines = { ...pkg.engines, dsh: range }
  for (const name of DSH_PEER_PACKAGES) {
    note(`peer ${name}`, pkg.peerDependencies?.[name], range)
    pkg.peerDependencies[name] = range
  }
  note(`peer ${CORDIS_PACKAGE}`, pkg.peerDependencies?.[CORDIS_PACKAGE], cordisRange)
  pkg.peerDependencies[CORDIS_PACKAGE] = cordisRange
  note(`dependency ${PI_AI_PACKAGE}`, pkg.dependencies?.[PI_AI_PACKAGE], piAiRange)
  pkg.dependencies[PI_AI_PACKAGE] = piAiRange

  const fileWrites = []
  const addWrite = (file, next) => {
    const previous = fs.readFileSync(file, 'utf8')
    if (previous !== next) {
      fileWrites.push(file)
      if (!args.dryRun) fs.writeFileSync(file, next)
    }
  }

  addWrite(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)

  const readmePath = path.join(ROOT, 'README.md')
  const matrixPath = path.join(ROOT, 'docs', 'VERSIONS.md')
  const matrixText = fs.existsSync(matrixPath) ? fs.readFileSync(matrixPath, 'utf8') : null
  // The ledger first, so the README table can copy its rows.
  const nextMatrix = matrixText === null
    ? null
    : rewriteVersionsMatrix(matrixText, {
      pluginVersion,
      dshRange: range,
      branch: args.branch ?? 'main',
    })
  if (nextMatrix !== null) addWrite(matrixPath, nextMatrix)
  addWrite(
    readmePath,
    rewriteReadmeMatrix(
      rewriteReadme(fs.readFileSync(readmePath, 'utf8'), {
        dshRange: range,
        pluginVersion,
        newestVersion: dshVersion,
      }),
      nextMatrix ?? '',
    ),
  )

  for (const file of collectDocFiles()) {
    const previous = fs.readFileSync(file, 'utf8')
    addWrite(file, rewriteDocVersions(previous, dshVersion))
  }

  console.log(`\nDeepSeek Harness ${dshVersion} compatibility plan`)
  console.log(`  supported DSH range: ${range}`)
  console.log(`  plugin version:      ${pluginVersion}`)
  console.log(`  host cordis peer:    ${hostCordisRange} (plugin declares ${cordisRange})`)
  if (changes.length === 0 && fileWrites.length === 0) {
    console.log('  (already in sync — nothing to change)')
  } else {
    for (const line of changes) console.log(line)
    for (const file of fileWrites) console.log(`  updated ${path.relative(ROOT, file)}`)
  }

  if (args.dryRun) {
    console.log('\nDry run: no files written, no install/build/test performed.')
    return
  }

  if (args.install) {
    console.log('\nRemoving node_modules and package-lock.json, then reinstalling...')
    fs.rmSync(path.join(ROOT, 'node_modules'), { recursive: true, force: true })
    fs.rmSync(path.join(ROOT, 'package-lock.json'), { force: true })
    npm(['install', '--no-audit', '--no-fund'])
  }

  if (args.build) {
    console.log('\nBuilding lib/...')
    npm(['run', 'build'])
  }

  if (args.test) {
    console.log('\nRunning test suites in-process (npm test is unusable here)...')
    runTests()
  }

  console.log(`
Done: plugin ${pkg.version} now supports DeepSeek Harness ${range}.

Next:
  git add -A
  git commit -m "chore: support DeepSeek Harness ${range}"
  git tag -a v${pkg.version} -m "DeepSeek Harness ${range}"
  git push origin ${args.branch ?? 'main'} --tags

Then fully quit and restart DSH so the new lib/ bundle is loaded.`)
}

const invokedDirectly = (() => {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url
  } catch {
    return false
  }
})()

if (invokedDirectly) {
  main().catch((error) => {
    console.error(`\n✖ ${error.message}`)
    process.exitCode = 1
  })
}
