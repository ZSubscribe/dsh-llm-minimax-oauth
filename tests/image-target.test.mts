/**
 * Tests for the request-image target of the MiniMax route.
 *
 * The harness owns the attachment vocabulary, and it renamed the byte budget of
 * a request-image target in `0.3.0`: through `0.2.x` a target carried one
 * `maxBytes` field, from `0.3.0` it carries a `maxImageBytes` hard limit plus
 * an `imageTargetBytes` target that must not exceed the limit. A target that
 * names the wrong field is rejected by the attachment service
 * (`INVALID_ATTACHMENT_REF`), so the route states its budget under every name
 * the harness generations use.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildImageRequestTarget } from '../lib/index.mjs'

/** The route's byte budget: one MiB per image. */
const BUDGET = 1024 * 1024

test('image target: the budget is stated under every field name a harness generation uses', () => {
  const target = buildImageRequestTarget({ width: 2048, height: 1024 })
  assert.equal(target.maxBytes, BUDGET)
  assert.equal(target.maxImageBytes, BUDGET)
  assert.equal(target.imageTargetBytes, BUDGET)
})

test('image target: the route dimensions are the requested ones', () => {
  const target = buildImageRequestTarget({ width: 2048, height: 1024 })
  assert.equal(target.width, 2048)
  assert.equal(target.height, 1024)
})

test('image target: the target never exceeds the limit it states', () => {
  const target = buildImageRequestTarget({ width: 100, height: 100 })
  assert.ok(target.imageTargetBytes <= target.maxImageBytes)
})

test('image target: every budget field is a positive integer', () => {
  const target = buildImageRequestTarget({ width: 100, height: 100 })
  for (const field of ['width', 'height', 'maxBytes', 'maxImageBytes', 'imageTargetBytes']) {
    const value = target[field]
    assert.ok(Number.isSafeInteger(value) && value > 0, `${field} must be a positive integer`)
  }
})
