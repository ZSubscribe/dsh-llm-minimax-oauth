/**
 * Unit coverage for `scripts/sync-dsh-versions.mjs`.
 *
 * The script itself is exercised end-to-end manually with `--dry-run`; these
 * tests pin the pure string/version helpers so a future refactor cannot
 * silently stop rewriting the README badge, the prerequisite bullet, the
 * release ledger, or the DSH-prefixed version references in source and test
 * comments.
 *
 * The plugin supports a *range* of harness builds, so the helpers work with
 * ranges: a floor (the oldest supported build) and a ceiling (the next minor
 * line above the newest verified build).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  badgeVersion,
  compareVersions,
  derivePluginVersion,
  dshRange,
  nextMinorBoundary,
  rangeFloor,
  rewriteDocVersions,
  rewriteReadme,
  rewriteReadmeMatrix,
  rewriteVersionsMatrix,
  rowVersion,
  versionMatrixRow,
} from '../scripts/sync-dsh-versions.mjs'

const BT = String.fromCharCode(96)
const NL = String.fromCharCode(10)

const README_FIXTURE = [
  '[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.2--rc.3-blueviolet)](https://github.com/deepseek-ai/deepseek-harness)',
  '',
  '- **DeepSeek Harness** `0.2.2-rc.3` (this build targets exactly this',
  '  harness version — the harness refuses a plugin whose declared DSH',
  '  requirement does not match the running runtime; see',
  '  [Versions](#versions) for the build that matches yours)',
  '',
  'This plugin targets **DeepSeek Harness `0.2.2-rc.3`**. The `0.2.x` line',
].join(NL)

test('derivePluginVersion drops the prerelease: the plugin has its own version line', () => {
  assert.equal(derivePluginVersion('0.2.2-rc.1'), '0.2.2')
  assert.equal(derivePluginVersion('0.3.0-rc.2'), '0.3.0')
  assert.equal(derivePluginVersion('0.3.0'), '0.3.0')
  assert.throws(() => derivePluginVersion('v0.2.2'), /not a DSH version/)
})

test('nextMinorBoundary closes the range at the next minor line', () => {
  assert.equal(nextMinorBoundary('0.3.0-rc.2'), '0.4.0')
  assert.equal(nextMinorBoundary('0.2.3-alpha.4'), '0.3.0')
  assert.equal(nextMinorBoundary('0.2.2-rc.3'), '0.3.0')
  assert.throws(() => nextMinorBoundary('0.3'), /not a DSH version/)
})

test('dshRange writes the range the harness evaluates', () => {
  assert.equal(dshRange('0.2.2-rc.3', '0.4.0'), '>=0.2.2-rc.3 <0.4.0')
})

test('rangeFloor reads the oldest supported build back out of a range', () => {
  assert.equal(rangeFloor('>=0.2.2-rc.3 <0.4.0'), '0.2.2-rc.3')
  assert.equal(rangeFloor(undefined), undefined)
})

test('badgeVersion encodes the prerelease separator for shields.io', () => {
  assert.equal(badgeVersion('0.2.2-rc.1'), '0.2.2--rc.1')
  assert.equal(badgeVersion('0.3.0'), '0.3.0')
})

test('rewriteReadme updates badge, prerequisite, target and install tag', () => {
  const out = rewriteReadme(README_FIXTURE, {
    dshRange: '>=0.2.2-rc.3 <0.4.0',
    pluginVersion: '0.3.0',
    newestVersion: '0.3.0-rc.2',
  })

  // The badge names the newest verified build; the range belongs in the text.
  assert.match(out, /DeepSeek%20Harness-0\.3\.0--rc\.2-blueviolet/)
  // The prerequisite states the whole supported range.
  assert.match(out, /- \*\*DeepSeek Harness\*\* `>=0\.2\.2-rc\.3 <0\.4\.0`/)
  assert.match(out, /targets \*\*DeepSeek Harness `>=0\.2\.2-rc\.3 <0\.4\.0`\*\*/)
  // The old exact-build wording is gone.
  assert.doesNotMatch(out, /this build targets exactly this/)
})

test('rewriteReadme pins the install command to the release it documents', () => {
  const readme = [
    'dsh plugin --profile web add "https://github.com/ZSubscribe/dsh-llm-minimax-oauth.git#v0.2.2-rc.3"',
  ].join(NL)

  const after = rewriteReadme(readme, {
    dshRange: '>=0.2.2-rc.3 <0.4.0',
    pluginVersion: '0.3.0',
    newestVersion: '0.3.0-rc.2',
  })

  assert.ok(after.includes('#v0.3.0"'))
  assert.ok(!after.includes('#v0.2.2-rc.3"'))
})

test('rewriteDocVersions only touches bare DSH version references', () => {
  const before = [
    ` * Harness vocabulary (DSH ${BT}0.2.1-rc.3${BT}): text`,
    ` * cordis ${BT}4.0.5${BT} stays untouched`,
    ` * Supported range: DSH ${BT}>=0.2.2-rc.3 <0.4.0${BT} stays untouched`,
  ].join(NL)

  const after = rewriteDocVersions(before, '0.3.0-rc.2')

  assert.ok(after.includes(`DSH ${BT}0.3.0-rc.2${BT}`))
  assert.ok(after.includes(`cordis ${BT}4.0.5${BT}`))
  assert.ok(after.includes(`DSH ${BT}>=0.2.2-rc.3 <0.4.0${BT}`))
  assert.ok(!after.includes('0.2.1-rc.3'))
})

test('versionMatrixRow names the plugin version, the range, the tag and the branch', () => {
  const row = versionMatrixRow({
    pluginVersion: '0.3.0',
    dshRange: '>=0.2.2-rc.3 <0.4.0',
    branch: 'main',
  })

  assert.equal(row, '| `0.3.0` | `>=0.2.2-rc.3 <0.4.0` | `v0.3.0` | `main` |')
})

test('compareVersions orders releases above their prereleases', () => {
  assert.ok(compareVersions('0.2.2', '0.2.2-rc.3') > 0)
  assert.ok(compareVersions('0.2.2-rc.3', '0.2.2-rc.1') > 0)
  assert.ok(compareVersions('0.2.3-alpha.4', '0.2.2-rc.5') > 0)
  assert.equal(compareVersions('0.2.2-rc.3', '0.2.2-rc.3'), 0)
})

test('rowVersion reads the plugin version out of a ledger row', () => {
  assert.equal(rowVersion('| `0.3.0` | `>=0.2.2-rc.3 <0.4.0` | `v0.3.0` | `main` |'), '0.3.0')
  assert.equal(rowVersion('not a row'), '')
})

test('rewriteVersionsMatrix appends a row and keeps the newest first', () => {
  const before = [
    '# Versions',
    '',
    '| Plugin version | Supported DSH range | Git tag | Branch |',
    '| --- | --- | --- | --- |',
    `| ${BT}0.2.2${BT} | ${BT}0.2.2-rc.1${BT} | ${BT}v0.2.2${BT} | ${BT}main${BT} |`,
    '',
  ].join(NL)

  const after = rewriteVersionsMatrix(before, {
    pluginVersion: '0.3.0',
    dshRange: '>=0.2.2-rc.3 <0.4.0',
    branch: 'main',
  })

  assert.match(after, /\| `0\.3\.0` \| `>=0\.2\.2-rc\.3 <0\.4\.0` \| `v0\.3\.0` \| `main` \|/)
  assert.match(after, /\| `0\.2\.2` \| `0\.2\.2-rc\.1` \| `v0\.2\.2` \| `main` \|/)
  // The newest release comes first.
  assert.ok(after.indexOf('`0.3.0`') < after.indexOf('`0.2.2`'))
})

test('rewriteVersionsMatrix replaces the row of a release it already lists', () => {
  const before = [
    '| Plugin version | Supported DSH range | Git tag | Branch |',
    '| --- | --- | --- | --- |',
    `| ${BT}0.3.0${BT} | ${BT}>=0.2.2-rc.3 <0.3.0${BT} | ${BT}v0.3.0${BT} | ${BT}main${BT} |`,
    '',
  ].join(NL)

  const after = rewriteVersionsMatrix(before, {
    pluginVersion: '0.3.0',
    dshRange: '>=0.2.2-rc.3 <0.4.0',
    branch: 'main',
  })

  assert.match(after, /\| `0\.3\.0` \| `>=0\.2\.2-rc\.3 <0\.4\.0` \| `v0\.3\.0` \| `main` \|/)
  assert.doesNotMatch(after, /<0\.3\.0/)
})

test('rewriteVersionsMatrix migrates the legacy one-build-per-harness table', () => {
  const before = [
    '| DSH version | Plugin version | Git tag | Branch |',
    '| --- | --- | --- | --- |',
    `| ${BT}0.2.2-rc.3${BT} | ${BT}0.2.2-rc.3${BT} | ${BT}v0.2.2-rc.3${BT} | ${BT}main${BT} |`,
    '',
  ].join(NL)

  const after = rewriteVersionsMatrix(before, {
    pluginVersion: '0.3.0',
    dshRange: '>=0.2.2-rc.3 <0.4.0',
    branch: 'main',
  })

  // The header is the new one ...
  assert.ok(after.includes('| Plugin version | Supported DSH range | Git tag | Branch |'))
  assert.ok(!after.includes('| DSH version |'))
  // ... the old row keeps its build as its (exact) range ...
  assert.match(after, /\| `0\.2\.2-rc\.3` \| `0\.2\.2-rc\.3` \| `v0\.2\.2-rc\.3` \| `main` \|/)
  // ... and the new release is on top.
  assert.ok(after.indexOf('`0.3.0`') < after.indexOf('`0.2.2-rc.3`'))
})

test('rewriteReadmeMatrix copies the ledger rows into the README table', () => {
  const readme = [
    '## Versions',
    '',
    '| Plugin version | Supported DSH range | Git tag | Branch |',
    '| --- | --- | --- | --- |',
    `| ${BT}0.2.2-rc.3${BT} | ${BT}0.2.2-rc.3${BT} | ${BT}v0.2.2-rc.3${BT} | ${BT}main${BT} |`,
    '',
    'Install the matching build by pinning its tag:',
    '',
  ].join(NL)
  const ledger = [
    '| Plugin version | Supported DSH range | Git tag | Branch |',
    '| --- | --- | --- | --- |',
    `| ${BT}0.3.0${BT} | ${BT}>=0.2.2-rc.3 <0.4.0${BT} | ${BT}v0.3.0${BT} | ${BT}main${BT} |`,
    `| ${BT}0.2.2-rc.3${BT} | ${BT}0.2.2-rc.3${BT} | ${BT}v0.2.2-rc.3${BT} | ${BT}main${BT} |`,
    '',
  ].join(NL)

  const after = rewriteReadmeMatrix(readme, ledger)

  assert.match(after, /\| `0\.3\.0` \| `>=0\.2\.2-rc\.3 <0\.4\.0` \| `v0\.3\.0` \| `main` \|/)
  assert.match(after, /\| `0\.2\.2-rc\.3` \| `0\.2\.2-rc\.3` \| `v0\.2\.2-rc\.3` \| `main` \|/)
  // The table keeps exactly the header, the separator and the two rows.
  assert.equal(after.split(NL).filter((line) => line.startsWith('|')).length, 4)
  // Text outside the table is untouched.
  assert.ok(after.includes('Install the matching build by pinning its tag:'))
})

test('rewriteReadmeMatrix leaves the README alone when the ledger has no rows', () => {
  const readme = [
    '| Plugin version | Supported DSH range | Git tag | Branch |',
    '| --- | --- | --- | --- |',
    '',
  ].join(NL)

  assert.equal(rewriteReadmeMatrix(readme, '# Versions\n'), readme)
})
