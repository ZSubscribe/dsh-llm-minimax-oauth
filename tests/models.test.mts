/**
 * Tests for dynamic model discovery.
 *
 * The network is always stubbed: these tests assert the shape of the model
 * list request, pagination handling, payload validation, catalog merging, and
 * the adapter's fallback behaviour when the probe cannot produce a list.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MiniMaxAdapter,
  MINIMAX_DEFAULT_CONTEXT_WINDOW,
  MINIMAX_DEFAULT_MAX_TOKENS,
  MINIMAX_DEFAULT_MODEL_CATALOG,
  MINIMAX_INFERENCE_ENV_VAR,
  MINIMAX_PROVIDER_ID,
  catalogFromDiscoveredModels,
  parseMiniMaxModelPage,
  probeMiniMaxModels,
} from '../lib/index.mjs'

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function serializedToken(overrides = {}) {
  return JSON.stringify({
    access: 'probe-access-token',
    refresh: 'probe-refresh-token',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    inference_base_url: 'https://api.minimaxi.com/anthropic',
    oauth_base_url: 'https://account.minimaxi.com',
    ...overrides,
  })
}

test('parseMiniMaxModelPage: extracts ids and display names, skips malformed entries', () => {
  const parsed = parseMiniMaxModelPage({
    data: [
      { id: 'MiniMax-M4', display_name: 'MiniMax-M4' },
      null,
      { id: '' },
      { id: 42 },
      { id: 'MiniMax-M9' },
    ],
    has_more: true,
    last_id: 'MiniMax-M9',
  })
  assert.deepEqual(parsed.models, [
    { id: 'MiniMax-M4', displayName: 'MiniMax-M4' },
    { id: 'MiniMax-M9' },
  ])
  assert.equal(parsed.hasMore, true)
  assert.equal(parsed.lastId, 'MiniMax-M9')
})

test('parseMiniMaxModelPage: rejects a response without data[]', () => {
  assert.throws(() => parseMiniMaxModelPage({ data: 'nope' }), /data\[\]/)
  assert.throws(() => parseMiniMaxModelPage({}), /data\[\]/)
  assert.throws(() => parseMiniMaxModelPage(null), /JSON object/)
})

test('probeMiniMaxModels: sends the OAuth bearer to the Anthropic model list and follows pages', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    if (calls.length === 1) {
      return jsonResponse(200, {
        data: [{ id: 'DeepSeek-Flash', display_name: 'DeepSeek-Flash' }],
        has_more: true,
        last_id: 'DeepSeek-Flash',
      })
    }
    return jsonResponse(200, {
      data: [
        { id: 'MiniMax-M4', display_name: 'MiniMax-M4' },
        { id: 'DeepSeek-Flash' },
      ],
      has_more: false,
      last_id: 'MiniMax-M4',
    })
  }

  const models = await probeMiniMaxModels({
    baseUrl: 'https://api.minimaxi.com/anthropic/',
    accessToken: 'test-token',
    fetchImpl,
  })

  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'https://api.minimaxi.com/anthropic/v1/models')
  assert.equal(calls[1].url, 'https://api.minimaxi.com/anthropic/v1/models?after_id=DeepSeek-Flash')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-token')
  assert.equal(calls[0].init.headers['anthropic-version'], '2023-06-01')
  assert.equal(calls[0].init.headers.accept, 'application/json')
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  assert.deepEqual(models, [
    { id: 'DeepSeek-Flash', displayName: 'DeepSeek-Flash' },
    { id: 'MiniMax-M4', displayName: 'MiniMax-M4' },
  ])
})

test('probeMiniMaxModels: throws on HTTP failure, malformed body, and empty list', async () => {
  await assert.rejects(
    probeMiniMaxModels({
      baseUrl: 'https://api.minimaxi.com/anthropic',
      accessToken: 'x',
      fetchImpl: async () => new Response('denied', { status: 401 }),
    }),
    /HTTP 401/,
  )
  await assert.rejects(
    probeMiniMaxModels({
      baseUrl: 'https://api.minimaxi.com/anthropic',
      accessToken: 'x',
      fetchImpl: async () => jsonResponse(200, { unexpected: true }),
    }),
    /data\[\]/,
  )
  await assert.rejects(
    probeMiniMaxModels({
      baseUrl: 'https://api.minimaxi.com/anthropic',
      accessToken: 'x',
      fetchImpl: async () => jsonResponse(200, { data: [], has_more: false }),
    }),
    /empty/,
  )
})

test('catalogFromDiscoveredModels: keeps curated metadata, honours the provider list, defaults unknowns', () => {
  const catalog = catalogFromDiscoveredModels([
    { id: 'DeepSeek-Flash', displayName: 'DeepSeek-Flash' },
    { id: 'MiniMax-M4', displayName: 'MiniMax-M4' },
    { id: 'MiniMax-M9', displayName: 'MiniMax M9' },
  ])

  // Curated entries keep their curated order (M4 first) and metadata.
  assert.deepEqual(catalog.map((entry) => entry.id), ['MiniMax-M4', 'DeepSeek-Flash', 'MiniMax-M9'])
  const m4 = catalog[0]
  assert.equal(m4.name, 'MiniMax M4')
  assert.equal(m4.contextWindow, 1_000_000)
  assert.deepEqual([...m4.inputModalities], ['text', 'image'])

  // An unknown model is advertised using its display name and text-only defaults.
  const unknown = catalog[2]
  assert.equal(unknown.name, 'MiniMax M9')
  assert.equal(unknown.contextWindow, MINIMAX_DEFAULT_CONTEXT_WINDOW)
  assert.equal(unknown.maxTokens, MINIMAX_DEFAULT_MAX_TOKENS)
  assert.deepEqual([...unknown.inputModalities], ['text'])
  assert.equal(unknown.description, undefined)

  // A model the provider did not list is not advertised.
  const subset = catalogFromDiscoveredModels([{ id: 'MiniMax-M2.7' }])
  assert.deepEqual(subset.map((entry) => entry.id), ['MiniMax-M2.7'])

  // Unknown ids without a display name fall back to the id.
  const unnamed = catalogFromDiscoveredModels([{ id: 'some-future-model' }])
  assert.equal(unnamed[0].name, 'some-future-model')
})

test('adapter: listModels offers nothing without a credential and the built-in catalog once signed in', async () => {
  delete process.env[MINIMAX_INFERENCE_ENV_VAR]
  const adapter = new MiniMaxAdapter({ envVar: MINIMAX_INFERENCE_ENV_VAR, store: undefined })
  assert.deepEqual(await adapter.listModels(MINIMAX_PROVIDER_ID), [])

  process.env[MINIMAX_INFERENCE_ENV_VAR] = serializedToken()
  const models = await adapter.listModels(MINIMAX_PROVIDER_ID)
  assert.deepEqual(
    models.map((entry) => entry.id),
    MINIMAX_DEFAULT_MODEL_CATALOG.map((entry) => entry.id),
  )
  delete process.env[MINIMAX_INFERENCE_ENV_VAR]
})

test('adapter: refreshModelCatalog swaps in the provider list and resolveModel sees it', async () => {
  const originalFetch = globalThis.fetch
  process.env[MINIMAX_INFERENCE_ENV_VAR] = serializedToken()
  let requestedUrl
  const updates = []
  globalThis.fetch = async (url) => {
    requestedUrl = String(url)
    return jsonResponse(200, {
      data: [
        { id: 'DeepSeek-Flash', display_name: 'DeepSeek-Flash' },
        { id: 'MiniMax-M9', display_name: 'MiniMax M9' },
      ],
      has_more: false,
      last_id: 'MiniMax-M9',
    })
  }
  try {
    const adapter = new MiniMaxAdapter({
      envVar: MINIMAX_INFERENCE_ENV_VAR,
      store: undefined,
      onModelsUpdated: (provider) => updates.push(provider),
    })
    assert.equal(await adapter.refreshModelCatalog(), true)
    assert.equal(requestedUrl, 'https://api.minimaxi.com/anthropic/v1/models')
    assert.deepEqual(updates, [MINIMAX_PROVIDER_ID])

    const models = await adapter.listModels(MINIMAX_PROVIDER_ID)
    assert.deepEqual(models.map((entry) => entry.id), ['DeepSeek-Flash', 'MiniMax-M9'])

    const resolved = await adapter.resolveModel(MINIMAX_PROVIDER_ID, 'MiniMax-M9')
    assert.equal(resolved.name, 'MiniMax M9')
    assert.equal(resolved.context.contextWindow, MINIMAX_DEFAULT_CONTEXT_WINDOW)
    assert.equal(resolved.defaultMaxTokens, MINIMAX_DEFAULT_MAX_TOKENS)
    assert.deepEqual([...resolved.inputModalities], ['text'])
  } finally {
    globalThis.fetch = originalFetch
    delete process.env[MINIMAX_INFERENCE_ENV_VAR]
  }
})

test('adapter: a failed refresh keeps the previous catalog and never throws', async () => {
  const originalFetch = globalThis.fetch
  process.env[MINIMAX_INFERENCE_ENV_VAR] = serializedToken()
  const updates = []
  try {
    const adapter = new MiniMaxAdapter({
      envVar: MINIMAX_INFERENCE_ENV_VAR,
      store: undefined,
      onModelsUpdated: (provider) => updates.push(provider),
    })
    globalThis.fetch = async () =>
      jsonResponse(200, { data: [{ id: 'MiniMax-M9' }], has_more: false })
    assert.equal(await adapter.refreshModelCatalog(), true)
    assert.deepEqual(updates, [MINIMAX_PROVIDER_ID])

    globalThis.fetch = async () => new Response('boom', { status: 500 })
    assert.equal(await adapter.refreshModelCatalog(), false)
    const models = await adapter.listModels(MINIMAX_PROVIDER_ID)
    assert.deepEqual(models.map((entry) => entry.id), ['MiniMax-M9'])

    // Missing credentials keep the cached list internally but advertise
    // nothing, and a failed refresh does not announce a catalog change.
    delete process.env[MINIMAX_INFERENCE_ENV_VAR]
    assert.equal(await adapter.refreshModelCatalog(), false)
    assert.deepEqual(await adapter.listModels(MINIMAX_PROVIDER_ID), [])
    assert.deepEqual(updates, [MINIMAX_PROVIDER_ID])

    // Restoring the credential revives the last successful catalog.
    process.env[MINIMAX_INFERENCE_ENV_VAR] = serializedToken()
    assert.deepEqual((await adapter.listModels(MINIMAX_PROVIDER_ID)).map((entry) => entry.id), ['MiniMax-M9'])
  } finally {
    globalThis.fetch = originalFetch
    delete process.env[MINIMAX_INFERENCE_ENV_VAR]
  }
})
