/**
 * MiniMax OAuth constants and helpers shared between runtime, client, and CLI.
 *
 * Two regions are supported, each with its own OAuth host, inference host and
 * provider route:
 *
 *   - Global: `account.minimax.io` + `api.minimax.io/anthropic`
 *   - CN:     `account.minimaxi.com` + `api.minimaxi.com/anthropic`
 *
 * Endpoint URLs, grant identifiers, and PKCE method are derived from the
 * OpenClaw reference implementation:
 *   https://github.com/openclaw/openclaw/blob/main/extensions/minimax/oauth.ts
 *
 * @module dsh-llm-minimax-oauth/const
 */

/** Public client id registered with the MiniMax portal (matches OpenClaw). */
export const MINIMAX_OAUTH_CLIENT_ID = '78257093-7e40-4613-99e0-527b14b39113'

/** OAuth scope requested during device-code authorization (matches OpenClaw). */
export const MINIMAX_OAUTH_SCOPE = 'group_id profile model.completion'

/** Grant type for the device-code → token exchange (matches OpenClaw). */
export const MINIMAX_OAUTH_USER_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:user_code'

/** Standard refresh-token grant for the silent refresh path. */
export const MINIMAX_OAUTH_REFRESH_GRANT = 'refresh_token'

/** Refresh the access token when it expires within this many seconds. */
export const MINIMAX_OAUTH_REFRESH_SKEW_SECONDS = 60

/** Per-request poll interval (ms) for the device-code authorization step. */
export const MINIMAX_OAUTH_POLL_INTERVAL_MS = 2000

/** Network timeout for OAuth HTTP calls. */
export const MINIMAX_OAUTH_HTTP_TIMEOUT_SECONDS = 15

/**
 * How long MiniMax's rate limiter usually needs before it admits requests
 * again.
 *
 * MiniMax documents the Token/M Plan rate limit (RPM and TPM) as recovering
 * "usually after about one minute", and it is a *rate* limit: the plan quota
 * (the 5-hour and weekly windows shown in the console) stays untouched. A
 * request that trips the limiter therefore succeeds when it is repeated
 * after this pause, which is what the adapter reports as the
 * provider-requested retry delay.
 */
export const MINIMAX_RATE_LIMIT_RECOVERY_MS = 60_000

/**
 * MiniMax's own error code for "the Token Plan rate limit was reached".
 *
 * The provider states it in the error body as `(2062)`. It is a rate limit,
 * not quota exhaustion, so the adapter maps it onto `RATE_LIMIT` and retries
 * after a pause.
 */
export const MINIMAX_ERROR_CODE_RATE_LIMIT = 2062

/**
 * MiniMax's own error code for "the Token Plan usage limit was reached".
 *
 * The provider states it in the error body as `(2067)`. Unlike 2062 this one
 * *is* quota exhaustion — the 5-hour or weekly window is spent — so the
 * adapter maps it onto `QUOTA` and does not retry it.
 */
export const MINIMAX_ERROR_CODE_USAGE_LIMIT = 2067

/**
 * Env var carrying the serialized OAuth access token that the
 * `MiniMaxAdapter` reads at request time.
 *
 * The value is a JSON envelope produced by `serializeToken()` and consumed
 * by `readSerializedToken()`. Authentication leaves the harness through the
 * `Authorization: Bearer <access>` header; this env var is the seam between
 * OAuth login (which writes it) and the request layer (which reads it).
 */
export const MINIMAX_INFERENCE_ENV_VAR = 'DSH_MINIMAX_OAUTH_TOKEN_MINIMAX_PORTAL'

/**
 * Env var carrying the serialized OAuth access token for MiniMax (CN).
 *
 * Each region needs its own env var: the two profiles are independent, and a
 * shared variable would let a CN login silently overwrite a Global session
 * (and vice versa). The Global var above is kept unchanged for compatibility
 * with existing installations.
 */
export const MINIMAX_INFERENCE_ENV_VAR_CN = 'DSH_MINIMAX_OAUTH_TOKEN_MINIMAX_PORTAL_CN'

/**
 * Provider route id registered with `ctx.llm.registerAdapter()`.
 *
 * Distinct from `MINIMAX_REGION_GLOBAL` because the route is what the
 * `LlmRuntime` sees; the region id is the OAuth-profile label we keep for
 * store-level naming.
 */
export const MINIMAX_PROVIDER_ID = 'minimax-portal'

/** Provider route id for MiniMax (CN). */
export const MINIMAX_PROVIDER_ID_CN = 'minimax-portal-cn'

/** Default region id (matches the OAuth profile label). */
export const MINIMAX_REGION_GLOBAL = 'minimax-portal'

/** Region id for MiniMax (CN) (matches the OAuth profile label). */
export const MINIMAX_REGION_CN = 'minimax-portal-cn'

/** Anthropic Messages API version header value. */
export const MINIMAX_ANTHROPIC_VERSION = '2023-06-01'

/** Default `max_tokens` when the caller does not pass one. */
export const MINIMAX_DEFAULT_MAX_TOKENS = 8192

/** Default context window for an unconfigured model. */
export const MINIMAX_DEFAULT_CONTEXT_WINDOW = 1_000_000

/**
 * Request modalities one MiniMax model accepts on this route.
 *
 * The vocabulary is the harness' own (`'text'` and `'image'`), spelled out
 * locally so the catalog does not depend on a harness type that only exists
 * from `0.2.2-rc.3` on.
 */
export type MiniMaxModelModality = 'text' | 'image'

/** Per-model metadata advertised by `MiniMaxAdapter.listModels`. */
export interface MiniMaxCatalogModel {
  id: string
  name: string
  description?: string
  contextWindow: number
  maxTokens: number
  /**
   * Request modalities the model accepts.
   *
   * `'image'` means the route can inline the stored image bytes as an
   * Anthropic `image` part; a text-only model makes the harness project
   * images to deterministic text before the request reaches the adapter.
   */
  inputModalities: readonly MiniMaxModelModality[]
}

/**
 * Reasoning efforts this route exposes to the harness.
 *
 * MiniMax accepts `low`, `medium`, `high`, `xhigh` and `max` in
 * `output_config.effort`; every other value is rejected with HTTP 400
 * (`invalid reasoning_effort: "..." (allowed: low, medium, high, xhigh, max)`).
 * The provider treats the effort as a hint rather than a guarantee, so the
 * route always requests adaptive thinking and forwards the selected effort
 * only when it is one of these.
 */
export const MINIMAX_REASONING_EFFORTS: readonly string[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

/**
 * Default model catalog for the MiniMax Coding Plan OAuth (Global and CN).
 *
 * The list is sourced from `pi-ai`'s built-in `minimax` provider data file
 * (verified against `@earendil-works/pi-ai@1.1.0/dist/providers/data/minimax.json`),
 * the OpenClaw reference catalog (`extensions/minimax/provider-models.ts`),
 * and the MiniMax open-platform model docs
 * (https://platform.minimax.cn/docs/guides/text-models-matrix). Adding or
 * removing models here is a single-source-of-truth change: `listModels()` and
 * `resolveModel()` both read from this array.
 *
 * The catalog advertises the *provider's* context window and output cap.
 * Input modalities come from the same provider data: the M4 generation, the M3
 * generation, and the hosted DeepSeek-Flash accept images (the route inlines
 * the stored bytes through the attachment service), while the M2.7 generation
 * is text-only, so the harness projects images to deterministic text for those
 * models.
 */
export const MINIMAX_DEFAULT_MODEL_CATALOG: readonly MiniMaxCatalogModel[] = [
  {
    id: 'MiniMax-M4',
    name: 'MiniMax M4',
    description: 'Latest MiniMax flagship native multimodal model, 1M context (recommended).',
    contextWindow: 1_000_000,
    maxTokens: 262_144,
    inputModalities: ['text', 'image'],
  },
  {
    id: 'MiniMax-M3.1-Flash',
    name: 'MiniMax M3.1 Flash',
    description: 'Lower-cost M3.1 variant, 1M context.',
    contextWindow: 1_000_000,
    maxTokens: 524_288,
    inputModalities: ['text', 'image'],
  },
  {
    id: 'MiniMax-M3',
    name: 'MiniMax M3',
    description: 'Previous-generation MiniMax flagship model, 1M context.',
    contextWindow: 1_000_000,
    maxTokens: 524_288,
    inputModalities: ['text', 'image'],
  },
  {
    id: 'DeepSeek-Flash',
    name: 'DeepSeek Flash',
    description: 'DeepSeek V4.1 Flash hosted on MiniMax, 1M context.',
    contextWindow: 1_000_000,
    maxTokens: 393_216,
    inputModalities: ['text', 'image'],
  },
  {
    id: 'MiniMax-M2.7',
    name: 'MiniMax M2.7',
    description: 'Mid-generation MiniMax model with extended thinking.',
    contextWindow: 204_800,
    maxTokens: 131_072,
    inputModalities: ['text'],
  },
  {
    id: 'MiniMax-M2.7-highspeed',
    name: 'MiniMax M2.7 Highspeed',
    description: 'Higher-throughput M2.7 variant.',
    contextWindow: 204_800,
    maxTokens: 131_072,
    inputModalities: ['text'],
  },
]

export interface MiniMaxProviderProfile {
  id: string
  label: string
  /** Base URL for OAuth device-code and token endpoints. */
  oauthBaseUrl: string
  /** Base URL for the Anthropic-compatible inference endpoint. */
  inferenceBaseUrl: string
  /**
   * Process-env variable that carries this profile's serialized token.
   *
   * Each region owns one variable so the two profiles can be logged in at the
   * same time without clobbering each other.
   */
  envVar: string
}

/**
 * MiniMax provider profiles supported by this plugin.
 *
 * - Global: `oauthBaseUrl` matches OpenClaw's
 *   `oauthBaseUrl: "https://account.minimax.io"`; `inferenceBaseUrl` matches
 *   OpenClaw's `baseUrl: "https://api.minimax.io"` plus the Anthropic-compatible
 *   path `/anthropic`.
 * - CN: the mainland-China equivalents, `https://account.minimaxi.com` and
 *   `https://api.minimaxi.com/anthropic` (same public client id, same device
 *   code flow).
 *
 * Both regions use the same public OAuth client id and scope; only the hosts
 * and the provider route differ.
 */
export const DEFAULT_PROVIDER_PROFILES: readonly MiniMaxProviderProfile[] = [
  {
    id: MINIMAX_REGION_GLOBAL,
    label: 'MiniMax (Global)',
    oauthBaseUrl: 'https://account.minimax.io',
    inferenceBaseUrl: 'https://api.minimax.io/anthropic',
    envVar: MINIMAX_INFERENCE_ENV_VAR,
  },
  {
    id: MINIMAX_REGION_CN,
    label: 'MiniMax (CN)',
    oauthBaseUrl: 'https://account.minimaxi.com',
    inferenceBaseUrl: 'https://api.minimaxi.com/anthropic',
    envVar: MINIMAX_INFERENCE_ENV_VAR_CN,
  },
] as const
