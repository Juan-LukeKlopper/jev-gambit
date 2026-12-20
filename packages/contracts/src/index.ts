/**
 * `@jevs-gambit/contracts` - the shared, runtime-validated seam.
 *
 * Everything the browser, the worker and the provider adapters agree on lives
 * here. Importing this package must stay cheap: it has no runtime
 * dependencies beyond Zod and no knowledge of chess rules, rendering or
 * provider wire formats.
 */

export * from './style.js';
export * from './chess.js';
export * from './decision.js';
export * from './api.js';
