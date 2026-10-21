/**
 * Ambient declarations for the Workers-runtime modules this suite uses.
 *
 * `@cloudflare/workers-types` is not a dependency of this package, and the
 * declarations shipped with `@cloudflare/vitest-plugin` refer to types
 * (`Fetcher`, `ExecutionContext`) that cannot be resolved from here. That
 * turns every value they describe into an *error type*, which makes the
 * strict lint rules (`no-unsafe-call`, `no-unsafe-member-access`) fire on
 * perfectly correct code.
 *
 * These declarations describe exactly the surface this suite uses, in terms
 * of the standard `Request`/`Response` types that the base configuration
 * already provides.
 */
declare module 'cloudflare:test' {
  /**
   * The service binding to the Worker's own default export.
   *
   * `SELF.fetch` invokes the Worker's `fetch` handler exactly as a real
   * request would, so it does not depend on the handler's argument order or
   * on how the Worker chooses to read its bindings.
   */
  export interface WorkerSelf {
    fetch(input: Request | string, init?: RequestInit): Promise<Response>;
  }

  export const SELF: WorkerSelf;
}

declare module 'cloudflare:workers' {
  /**
   * The Worker's bindings and configuration.
   *
   * Only the values a test needs to look at are read from here; the suite
   * never writes to the environment.
   */
  export const env: Record<string, unknown>;
}
