/**
 * The Worker environment contract.
 *
 * Every binding the worker reads is declared here, so that the set of
 * configuration the application understands is discoverable in one place and
 * testable without a real Workers runtime.
 *
 * Application-owned provider credentials are *secrets*: in production they are
 * set with `wrangler secret put` and are never present in `vars`, in the
 * repository, or in any build artifact.
 */

export interface WorkerEnv {
  // ── Session signing ─────────────────────────────────────────────────────
  /** HMAC key for session tokens. Required in production. */
  STATE_SIGNING_KEY?: string;
  /** Identifier of the current signing key, for rotation. */
  STATE_SIGNING_KEY_ID?: string;
  /** Previous signing key, accepted for verification only, during rotation. */
  STATE_SIGNING_KEY_PREVIOUS?: string;
  STATE_SIGNING_KEY_PREVIOUS_ID?: string;

  // ── Application-owned provider credentials (secrets) ─────────────────────
  TYPESAFE_API_KEY?: string;
  TYPESAFE_MODEL?: string;
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;

  // ── Abuse controls ──────────────────────────────────────────────────────
  /** Maximum billable provider requests per session per hour. */
  SESSION_PAID_REQUEST_BUDGET?: string;
  /** Maximum concurrent outbound provider calls across the deployment. */
  GLOBAL_MAX_INFLIGHT_PROVIDER_CALLS?: string;
  /** Maximum concurrent BYOK (visitor-funded) provider calls across the deployment. */
  GLOBAL_MAX_BYOK_INFLIGHT_PROVIDER_CALLS?: string;
  /**
   * Whether the deployment's own paid provider credentials may be spent on a
   * visitor's behalf. Off by default: a public visitor must not be able to
   * spend the owner's money without limit.
   */
  SPONSORED_INFERENCE_ENABLED?: string;
  /** Maximum billable provider calls per hour across the whole deployment. */
  INFERENCE_HOURLY_BUDGET?: string;

  // ── Provider request tuning ─────────────────────────────────────────────
  /** Hard timeout applied to each outbound provider request, in milliseconds. */
  PROVIDER_TIMEOUT_MS?: string;

  // ── Arena (model vs model) budgets ──────────────────────────────────────
  ARENA_MAX_PLY?: string;
  ARENA_MAX_PROVIDER_CALLS?: string;

  // ── Durable Object binding ──────────────────────────────────────────────
  /** Bound by `wrangler.jsonc`; the authoritative store for game state. */
  GAME_STATE?: DurableObjectNamespace;
  /**
   * Bound by `wrangler.jsonc`; the deployment-wide inference guard, which
   * bounds billable provider calls across every game at once.
   */
  INFERENCE_GUARD?: DurableObjectNamespace;
  /**
   * Bound by `wrangler.jsonc`; the admission counter that bounds anonymous
   * game creation (SEC-P2-005).
   */
  CREATE_GAME_LIMITER?: DurableObjectNamespace;
  /**
   * Optional platform-supported rate limit binding (defence-in-depth). Keyed
   * on the visitor id, never on a client-supplied IP header.
   */
  CREATE_GAME_RATE_LIMIT?: RateLimit;

  // ── Create-game bounding (SEC-P2-005) ──────────────────────────────────
  CREATE_GAME_RATE_LIMIT_PER_VISITOR?: string;

  // ── Turn recovery (CON-P2-003) ─────────────────────────────────────────
  /** When true, allow exactly one recovery dispatch on an ambiguous turn. */
  RECOVERY_DISPATCH_ENABLED?: string;
  CREATE_GAME_RATE_LIMIT_GLOBAL?: string;
  CREATE_GAME_RATE_WINDOW_SECONDS?: string;
  CREATE_GAME_ACTIVE_CAP_PER_VISITOR?: string;
  CREATE_GAME_ACTIVE_CAP_GLOBAL?: string;
  CREATE_GAME_ACTIVE_TTL_HOURS?: string;
}

/**
 * Reads a numeric environment variable, falling back to `fallback` when the
 * variable is absent, unparsable, or out of range.
 */
export function readNumber(
  raw: string | undefined,
  fallback: number,
  options: { min?: number; max?: number } = {},
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  const min = options.min ?? Number.NEGATIVE_INFINITY;
  const max = options.max ?? Number.POSITIVE_INFINITY;
  if (parsed < min || parsed > max) {
    return fallback;
  }
  return Math.floor(parsed);
}

/** Reads a non-empty string environment variable. */
export function readString(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}
