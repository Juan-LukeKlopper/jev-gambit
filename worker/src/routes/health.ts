/**
 * `GET /api/health` — is the service alive?
 *
 * The health check must never fail because a provider is misconfigured, so
 * it reports the deployment's mode rather than its dependencies' health.
 */

import { CONTRACT_VERSION } from '@jevs-gambit/contracts';

import { jsonResponse } from '../services/errors.js';
import type { AppServices } from './context.js';

/** `GET /api/health` */
export function healthRoute(appServices: AppServices): Response {
  return jsonResponse({
    ok: true,
    contractVersion: CONTRACT_VERSION,
    demoMode: appServices.registry.demoMode(),
  });
}
