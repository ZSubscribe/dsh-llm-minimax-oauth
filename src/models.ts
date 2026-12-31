/**
 * Dynamic model discovery for the MiniMax OAuth route.
 *
 * MiniMax exposes an Anthropic-compatible `GET {inference_base_url}/v1/models`
 * endpoint alongside `/v1/messages`. The OAuth access token that authorizes a
 * chat request also authorizes this list, so the plugin can ask the provider
 * which models the account can actually use at startup instead of trusting a
 * catalog baked into the bundle. The built-in catalog remains the fallback
 * whenever the probe cannot run (not signed in, offline, HTTP error, malformed
 * body). Metadata that the list endpoint does not describe (context window,
 * output cap, input modalities) still comes from the built-in catalog for
 * known ids; unknown ids get conservative defaults.
 *
 * @module dsh-llm-minimax-oauth/models
 */

import {
  MINIMAX_ANTHROPIC_VERSION,
  MINIMAX_DEFAULT_CONTEXT_WINDOW,
  MINIMAX_DEFAULT_MAX_TOKENS,
  MINIMAX_DEFAULT_MODEL_CATALOG,
  type MiniMaxCatalogModel,
} from './const.ts'

/** Upper bound on one model-list request (or one pagination round trip). */
export const MINIMAX_MODELS_PROBE_TIMEOUT_MS = 8_000

/** Maximum number of pages followed when the provider paginates the list. */
const MINIMAX_MODELS_PROBE_MAX_PAGES = 10

/** One model entry as reported by `GET /v1/models`. */
export interface MiniMaxDiscoveredModel {
  id: string
  /** Provider-supplied display name (`display_name`), when present. */
  displayName?: string
}

export interface ProbeMiniMaxModelsOptions {
  /** Anthropic-compatible base URL, e.g. `https://api.minimaxi.com/anthropic`. */
  baseUrl: string
  /** OAuth access token (bare token, without the `Bearer` prefix). */
  accessToken: string
  /** Optional caller cancellation, combined with the probe timeout. */
  signal?: AbortSignal
  /** Override for tests; defaults to the host's global `fetch`. */
  fetchImpl?: typeof fetch
}

interface ModelListResponse {
  data?: unknown
  has_more?: unknown
  last_id?: unknown
}

/**
 * Parse one Anthropic model-list page into id/display-name pairs.
 *
 * Exported separately so the payload shape can be tested without a network.
 */
export function parseMiniMaxModelPage(payload: unknown): {
  models: MiniMaxDiscoveredModel[]
  hasMore: boolean
  lastId: string | undefined
} {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('MiniMax model list response is not a JSON object')
  }
  const body = payload as ModelListResponse
  if (!Array.isArray(body.data)) {
    throw new Error('MiniMax model list response is missing data[]')
  }
  const models: MiniMaxDiscoveredModel[] = []
  for (const entry of body.data) {
    if (typeof entry !== 'object' || entry === null) continue
    const id = (entry as { id?: unknown }).id
    if (typeof id !== 'string' || id.length === 0) continue
    const display = (entry as { display_name?: unknown }).display_name
    if (typeof display === 'string' && display.length > 0) {
      models.push({ id, displayName: display })
    } else {
      models.push({ id })
    }
  }
  return {
    models,
    hasMore: body.has_more === true,
    lastId: typeof body.last_id === 'string' && body.last_id.length > 0 ? body.last_id : undefined,
  }
}

/**
 * Ask MiniMax which models the current OAuth session can use.
 *
 * Follows `has_more` / `last_id` pagination up to a small page cap. Throws on
 * HTTP failure, a malformed body, or an empty final list; callers treat any
 * throw as "keep the fallback catalog".
 */
export async function probeMiniMaxModels(options: ProbeMiniMaxModelsOptions): Promise<MiniMaxDiscoveredModel[]> {
  const base = options.baseUrl.replace(/\/+$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  const seen = new Set<string>()
  const discovered: MiniMaxDiscoveredModel[] = []
  let afterId: string | undefined

  for (let page = 0; page < MINIMAX_MODELS_PROBE_MAX_PAGES; page++) {
    const url = new URL(`${base}/v1/models`)
    if (afterId !== undefined) url.searchParams.set('after_id', afterId)
    const timeout = AbortSignal.timeout(MINIMAX_MODELS_PROBE_TIMEOUT_MS)
    const signal = options.signal === undefined
      ? timeout
      : AbortSignal.any([options.signal, timeout])
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'accept': 'application/json',
        'authorization': `Bearer ${options.accessToken}`,
        'anthropic-version': MINIMAX_ANTHROPIC_VERSION,
      },
      signal,
    })
    if (!response.ok) {
      // Do not read or log the body: error payloads may echo request details.
      throw new Error(`MiniMax model list failed (HTTP ${response.status})`)
    }
    const pageResult = parseMiniMaxModelPage(await response.json())
    for (const model of pageResult.models) {
      if (seen.has(model.id)) continue
      seen.add(model.id)
      discovered.push(model)
    }
    if (!pageResult.hasMore || pageResult.lastId === undefined || pageResult.lastId === afterId) break
    afterId = pageResult.lastId
  }

  if (discovered.length === 0) {
    throw new Error('MiniMax model list is empty')
  }
  return discovered
}

/**
 * Build the adapter catalog from a discovered model list.
 *
 * - Only ids reported by the provider are advertised, so a retired model or a
 *   model outside the current plan disappears from the picker.
 * - Built-in entries keep their curated names, descriptions and metadata, and
 *   are ordered first in their curated order (recommended model first).
 * - Models not in the built-in catalog are appended in provider order with a
 *   conservative metadata default: unknown modality support falls back to
 *   text-only so an image is never sent to a model that might reject it.
 */
export function catalogFromDiscoveredModels(
  discovered: readonly MiniMaxDiscoveredModel[],
  known: readonly MiniMaxCatalogModel[] = MINIMAX_DEFAULT_MODEL_CATALOG,
): MiniMaxCatalogModel[] {
  const discoveredIds = new Set(discovered.map((model) => model.id))
  const knownIds = new Set(known.map((model) => model.id))
  const catalog: MiniMaxCatalogModel[] = []

  for (const entry of known) {
    if (discoveredIds.has(entry.id)) catalog.push(entry)
  }
  const seen = new Set<string>()
  for (const model of discovered) {
    if (knownIds.has(model.id) || seen.has(model.id)) continue
    seen.add(model.id)
    catalog.push({
      id: model.id,
      name: model.displayName ?? model.id,
      contextWindow: MINIMAX_DEFAULT_CONTEXT_WINDOW,
      maxTokens: MINIMAX_DEFAULT_MAX_TOKENS,
      inputModalities: ['text'],
    })
  }
  return catalog
}
