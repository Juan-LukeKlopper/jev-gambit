/**
 * `GET /api/providers` — the providers this deployment offers.
 *
 * The list is public and static; the `configured` flag on each descriptor
 * says whether this deployment can actually reach the provider.
 */

import { CONTRACT_VERSION } from '@jevs-gambit/contracts';

import { jsonResponse } from '../services/errors.js';
import type { AppServices } from './context.js';

/** `GET /api/providers` */
export function providersRoute(appServices: AppServices): Response {
  return jsonResponse({
    contractVersion: CONTRACT_VERSION,
    providers: appServices.registry.list(),
    demoMode: appServices.registry.demoMode(),
  });
}
