/**
 * Jev play styles.
 *
 * A style is a single stylistic goal for the model's move judgment. It is a
 * closed set, chosen when a game is created and persisted with the game, so
 * the browser never sends a free-text instruction to the provider.
 */

import { z } from 'zod';

export const JEV_STYLES = ['balanced', 'defensive', 'aggressive'] as const;

export const jevStyleSchema = z.enum(JEV_STYLES);

export type JevStyle = z.infer<typeof jevStyleSchema>;
