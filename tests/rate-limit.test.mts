/**
 * Regression tests for how the MiniMax adapter reports the two plan limits.
 *
 * MiniMax answers a throttled request with HTTP 429 and a
 * `rate_limit_error` envelope, but the envelope means two very different
 * things depending on the provider's own code:
 *
 * - 2062 is the *rate* limit (requests and tokens per minute). The plan's
 *   quota is untouched and the limiter usually lets requests through again
 *   about a minute later, so this is a transient failure worth retrying.
 * - 2067 is the *usage* limit. The plan's 5-hour or weekly window is spent,
 *   so retrying cannot help.
 *
 * These tests pin the mapping of both codes onto the harness taxonomy, the
 * provider-requested retry delay attached to the rate limit, and the backoff
 * ladder that has to outlast MiniMax's roughly one-minute recovery window.
 *
 * The adapter speaks the Anthropic Messages wire format, so the tests drive it
 * with a stubbed `fetch` that returns a stubbed error response. They never hit
 * a real MiniMax endpoint and never use a real OAuth token.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MiniMaxAdapter,
  MINIMAX_INFERENCE_ENV_VAR,
  MINIMAX_PROVIDER_ID,
} from '../lib/index.mjs'

/** One valid token envelope for the adapter to resolve. */
function makeValidToken() {
  return {
    access: 'test-access-token-123',
    refresh: 'test-refresh-token-456',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    inference_base_url: 'https://api.minimax.io/anthropic',
    oauth_base_url: 'https://account.minimax.io',
  }
}

/** One adapter over the given provider id. */
function makeAdapter() {
  return new MiniMaxAdapter({ envVar: MINIMAX_INFERENCE_ENV_VAR, store: undefined })
}

/**
 * Install a stubbed provider that answers every request with the given
 * status, body, and headers.
 */
function stubProviderError(status, body, headers = {}) {
  process.env[MINIMAX_INFERENCE_ENV_VAR] = JSON.stringify(makeValidToken())
  globalThis.fetch = async () => new Response(body, { status, headers })
}

/** Remove the stubbed provider and the stubbed token. */
function clearProvider() {
  delete process.env[MINIMAX_INFERENCE_ENV_VAR]
  delete globalThis.fetch
}

/** Run one adapter stream and return the failure it raised. */
async function failureOver(status, body, headers) {
  stubProviderError(status, body, headers)
  try {
    for await (const _chunk of makeAdapter().stream({
      provider: MINIMAX_PROVIDER_ID,
      model: 'MiniMax-M3',
      messages: [],
    })) {
      // The error response never produces a chunk; the loop only proves the
      // stream was consumed.
    }
    assert.fail('the stubbed error response must raise a failure')
  } catch (error) {
    return error
  } finally {
    clearProvider()
  }
}

test('adapter: the provider rate limit (2062) is reported as a retryable rate limit', async () => {
  const body = JSON.stringify({
    type: 'error',
    error: {
      type: 'rate_limit_error',
      message: '已达到 Token Plan 速率限制：请升级 Token Plan 套餐或切换为按量付费 API 使用。 (2062)',
      code: 2062,
    },
    request_id: '077eeb6630d001e3e7fbfa55c8f1b875',
  })
  const error = await failureOver(429, body)
  assert.equal(error.code, 'RATE_LIMIT')
  assert.equal(error.failure.status, 429)
  // The provider's own request id is kept so the failure can be traced.
  assert.equal(error.failure.requestId, '077eeb6630d001e3e7fbfa55c8f1b875')
  // The rate limit clears about a minute later, so the adapter asks the host
  // to wait that long instead of hammering the endpoint.
  assert.equal(error.failure.providerRetryAfterMs, 60_000)
  // The message has to say that the quota is untouched, because that is the
  // difference between "slow down" and "buy a bigger plan".
  assert.match(error.message, /rate limit/i)
  assert.match(error.message, /quota is untouched/i)
})

test('adapter: an exhausted usage limit (2067) is reported as a quota failure', async () => {
  const body = JSON.stringify({
    type: 'error',
    error: {
      type: 'rate_limit_error',
      message: '已达到 Token Plan 用量上限 (2067)',
      code: 2067,
    },
    request_id: 'req-quota-1',
  })
  const error = await failureOver(429, body)
  assert.equal(error.code, 'QUOTA')
  assert.equal(error.failure.status, 429)
  // An exhausted window is not transient, so no retry is requested.
  assert.equal(error.failure.providerRetryAfterMs, undefined)
  assert.match(error.message, /usage limit/i)
})

test('adapter: a provider Retry-After header wins over the documented recovery time', async () => {
  const body = JSON.stringify({
    type: 'error',
    error: { type: 'rate_limit_error', message: 'rate limited (2062)', code: 2062 },
  })
  const error = await failureOver(429, body, { 'retry-after': '17' })
  assert.equal(error.code, 'RATE_LIMIT')
  assert.equal(error.failure.providerRetryAfterMs, 17_000)
})

test('adapter: a rejected credential is still reported as an auth failure', async () => {
  const error = await failureOver(401, JSON.stringify({
    type: 'error',
    error: { type: 'authentication_error', message: 'invalid token' },
  }))
  assert.equal(error.code, 'AUTH')
  assert.equal(error.failure.status, 401)
})

test('adapter: the retry backoff outlasts the provider rate-limit window', () => {
  const policy = makeAdapter().providerRetryPolicy(MINIMAX_PROVIDER_ID)
  assert.ok(policy !== undefined)
  assert.equal(policy.mode, 'normal')
  // The rate limit is retryable; an exhausted quota is not.
  assert.ok(policy.retryableCodes.includes('RATE_LIMIT'))
  assert.ok(!policy.retryableCodes.includes('QUOTA'))
  // The ladder has to span the roughly one-minute window MiniMax documents,
  // otherwise every attempt lands inside the blocked window.
  const total = policy.maxRetries * policy.maxDelayMs
  assert.ok(total >= 60_000, `the retry ladder must span a minute, got ${total}ms`)
  // A provider-requested delay of one minute must be acceptable, not clipped.
  assert.ok(policy.maxDelayMs >= 60_000)
})
