/**
 * Ambient declarations for the Workers-runtime modules the benchmark uses.
 *
 * `@cloudflare/vitest-plugin` ships declarations for `cloudflare:test`, but
 * they refer to `Fetcher` and `ExecutionContext`, which live in
 * `@cloudflare/workers-types` — a package the root workspace does not depend
 * on directly. Those types therefore resolve to *error types* here, and every
 * value they describe becomes unsafe: the strict lint rules
 * (`no-unsafe-call`, `no-unsafe-member-access`) would fire on perfectly
 * correct code.
 *
 * The integration suite solves the same problem in the same way
 * (`tests/integration/support/workers-runtime.d.ts`). These declarations
 * describe exactly the surface the benchmark uses, in terms of the standard
 * `Request`/`Response` types that the base configuration already provides.
 *
 * The file is a *global script* on purpose: it has no top-level `import` and
 * no top-level `export`, so `declare module` below declares an ambient
 * module rather than augmenting one.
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

  /**
   * The Worker's bindings and configuration.
   *
   * The benchmark only *reads* from the environment; it never writes to it.
   */
  export const env: Record<string, unknown>;
}
