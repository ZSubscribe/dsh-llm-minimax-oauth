/**
 * Unit tests for the tool-argument reader.
 *
 * The reader decides what the harness hands to the tool dispatcher when the
 * provider ends a turn in the middle of a tool call. The contract is: a
 * complete argument object is passed through unchanged, a fragment that was
 * cut short is closed up (the finished members survive, the cut member is
 * dropped), and text that is not JSON is refused.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeToolArguments, parsePartialJson } from '../lib/index.mjs'

test('reader: a complete argument object is passed through unchanged', () => {
  const read = normalizeToolArguments('{"path":"a.txt","limit":10}')
  assert.equal(read.text, '{"path":"a.txt","limit":10}')
  assert.equal(read.repaired, false)
  assert.equal(read.members, 2)
})

test('reader: an empty argument text is a call without arguments', () => {
  const read = normalizeToolArguments('   ')
  assert.equal(read.text, '')
  assert.equal(read.repaired, false)
  assert.equal(read.members, 0)
})

test('reader: a fragment cut before the value keeps the finished members', () => {
  const read = normalizeToolArguments('{"path":"a.txt","limit":')
  assert.deepEqual(JSON.parse(read.text), { path: 'a.txt' })
  assert.equal(read.repaired, true)
  assert.equal(read.members, 1)
})

test('reader: a fragment cut inside a string closes the string', () => {
  const read = normalizeToolArguments('{"path":"a.tx')
  assert.deepEqual(JSON.parse(read.text), { path: 'a.tx' })
  assert.equal(read.repaired, true)
})

test('reader: a fragment cut inside a nested object keeps the outer member', () => {
  const read = normalizeToolArguments('{"options":{"deep":true},"path"')
  assert.deepEqual(JSON.parse(read.text), { options: { deep: true } })
  assert.equal(read.repaired, true)
})

test('reader: a fragment cut inside an array keeps the finished elements', () => {
  const read = normalizeToolArguments('{"paths":["a.txt","b.txt"')
  assert.deepEqual(JSON.parse(read.text), { paths: ['a.txt', 'b.txt'] })
  assert.equal(read.repaired, true)
})

test('reader: text that is not JSON is refused', () => {
  assert.equal(normalizeToolArguments('not json at all'), undefined)
  assert.equal(parsePartialJson('not json at all'), undefined)
})

test('reader: a fragment that holds no member at all is delivered empty', () => {
  const read = normalizeToolArguments('{"')
  assert.equal(read.text, '{}')
  assert.equal(read.repaired, true)
  assert.equal(read.members, 0)
})
