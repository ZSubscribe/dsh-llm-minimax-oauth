/**
 * Multi-version compatibility contract.
 *
 * The plugin supports a *range* of harness builds, so this suite pins the two
 * things a harness upgrade can break:
 *
 *   1. the declared `engines.dsh` range — the harness refuses to load a
 *      plugin whose range does not satisfy the running runtime, so the range
 *      must cover every build between the floor and the newest verified one
 *      (including the prereleases the user skipped over), and must not cover
 *      an unverified major line;
 *   2. the webserver routes — from `0.2.3-alpha.1` a route carries an `auth`
 *      rule and defaults to `required`, which would refuse the Web UI's own
 *      unauthenticated fetch, so every route must declare `anonymous`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import semver from 'semver'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(here, '..')
const pkg = JSON.parse(readFileSync(resolve(pluginRoot, 'package.json'), 'utf8')) as {
  version: string
  engines: { node: string; dsh: string }
  peerDependencies: Record<string, string>
}

/** The harness evaluates `engines.dsh` with `includePrerelease: true`. */
const satisfies = (version: string): boolean =>
  semver.satisfies(version, pkg.engines.dsh, { includePrerelease: true })

test('the declared DSH range covers every build between the floor and the newest verified one', () => {
  const covered = [
    '0.2.2-rc.3',
    '0.2.2-rc.4',
    '0.2.2-rc.5',
    '0.2.3-alpha.1',
    '0.2.3-alpha.2',
    '0.2.3-alpha.3',
    '0.2.3-alpha.4',
    '0.2.3',
    '0.3.0-alpha.1',
    '0.3.0-rc.1',
    '0.3.0-rc.2',
    '0.3.0-rc.3',
    '0.3.0-rc.4',
    '0.3.0-rc.5',
    '0.3.0',
    '0.4.0-alpha.1',
    '0.4.0-alpha.2',
    '0.4.0-alpha.3',
    '0.4.0-rc.1',
    '0.4.0-rc.2',
  ]
  for (const version of covered) {
    assert.ok(satisfies(version), `DSH ${version} must be supported by ${pkg.engines.dsh}`)
  }
})

test('the declared DSH range refuses builds it was not verified against', () => {
  for (const version of ['0.2.2-rc.1', '0.2.1-rc.5', '0.5.0', '0.5.0-rc.1', '1.0.0']) {
    assert.ok(!satisfies(version), `DSH ${version} must not be claimed by ${pkg.engines.dsh}`)
  }
})

test('the peer ranges state the same window as engines.dsh', () => {
  for (const name of [
    '@deepseek-ai/dsh-host-webserver',
    '@deepseek-ai/dsh-launch-environment',
    '@deepseek-ai/dsh-llm',
    '@deepseek-ai/dsh-llm-pi-ai',
  ]) {
    assert.equal(pkg.peerDependencies[name], pkg.engines.dsh, `${name} must state the same range`)
  }
})

test('the cordis peer range covers every 4.x line the plugin was written against', () => {
  const range = pkg.peerDependencies['@deepseek-ai/cordis']
  assert.ok(range !== undefined)
  for (const version of ['4.1.0', '4.2.0', '4.3.1']) {
    assert.ok(
      semver.satisfies(version, range, { includePrerelease: true }),
      `cordis ${version} must satisfy ${range}`,
    )
  }
  assert.ok(!semver.satisfies('5.0.0', range), `cordis 5.0.0 must not satisfy ${range}`)
})

test('the plugin has its own version line, independent of the harness version', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  // The plugin version must not be a harness build: the harness identifies a
  // plugin by `name@version`, and one release serves a whole range of builds.
  assert.ok(!pkg.version.includes('-'))
})

test('every webserver route declares the anonymous auth rule', () => {
  const source = readFileSync(resolve(pluginRoot, 'src/apply.ts'), 'utf8')
  const routes = [
    '/minimax-oauth/status',
    '/minimax-oauth/start',
    '/minimax-oauth/login',
    '/minimax-oauth/logout',
  ]
  for (const path of routes) {
    const index = source.indexOf(`path: '${path}'`)
    assert.ok(index > 0, `route ${path} must be declared`)
    // The auth rule sits in the same object literal as the path.
    const block = source.slice(Math.max(0, index - 200), index + 200)
    assert.match(block, /auth: 'anonymous'/, `route ${path} must declare auth: 'anonymous'`)
  }
})
