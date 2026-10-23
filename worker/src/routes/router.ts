/**
 * The request router.
 *
 * A route is a path and a set of methods. The table is closed: a path that
 * is not in it does not exist, and a method that is not allowed on a path
 * that does exist is refused with `405` rather than being silently treated
 * as a missing route.
 *
 * The matcher is a pure function, so the routing rules can be tested without
 * a runtime.
 */

/** The routes the API exposes. */
export type RouteName =
  'health' | 'providers' | 'createGame' | 'gameState' | 'move' | 'branch' | 'resign';

const ROUTES: Readonly<Record<string, Readonly<Partial<Record<string, RouteName>>>>> = {
  '/api/health': { GET: 'health' },
  '/api/providers': { GET: 'providers' },
  '/api/game': { POST: 'createGame', GET: 'gameState' },
  '/api/move': { POST: 'move' },
  '/api/branch': { POST: 'branch' },
  '/api/resign': { POST: 'resign' },
};

/** What the router decided about a request. */
export type RouteMatch =
  | { readonly kind: 'matched'; readonly route: RouteName }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'method-not-allowed'; readonly allowed: readonly string[] };

/** Normalises a path: a single trailing slash is not a different route. */
export function normalisePath(path: string): string {
  if (path.length > 1 && path.endsWith('/')) {
    return path.slice(0, -1);
  }
  return path;
}

/** Matches a method and a path against the route table. */
export function matchRoute(method: string, path: string): RouteMatch {
  const methods = ROUTES[normalisePath(path)];
  if (methods === undefined) {
    return { kind: 'not-found' };
  }
  const route = methods[method];
  if (route === undefined) {
    return { kind: 'method-not-allowed', allowed: Object.keys(methods) };
  }
  return { kind: 'matched', route };
}
