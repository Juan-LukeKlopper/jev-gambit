/**
 * The alternate timeline's view model.
 *
 * Two things live here: the types the panel renders from, and the translation
 * of a move identifier into the two squares an arrow runs between.
 *
 * This module deliberately does **not** import the application's timeline
 * state (`apps/web/src/state/timeline.ts`). That module belongs to another
 * part of the application, and the two must be able to meet without either of
 * them depending on the other. The view type below is therefore a structural
 * copy of the application's entry type: TypeScript's structural typing makes
 * the two interchangeable in both directions, with no cast and no nominal
 * marker, and nothing here needs to know who built the entries it was handed.
 */

import type { Alternative, DecisionSummary, PromotionPiece, Square } from '@jevs-gambit/contracts';

/**
 * One line of the alternate timeline, as the panel sees it.
 *
 * Structurally identical to the application's `TimelineEntry`: an entry
 * produced by the application's timeline builder can be handed to the panel
 * directly, and an entry produced here can be handed back.
 */
export interface TimelineEntryView {
  /** The branch this entry describes. */
  readonly branchId: string;
  /** The branch this one forked from, or `null` for the root. */
  readonly parentBranchId: string | null;
  /** "Mainline" for the root, otherwise the move that created the branch. */
  readonly label: string;
  /** How many plies had been played when the branch was created. */
  readonly ply: number;
  /** The move (SAN) that led into this branch, if any. */
  readonly san: string | null;
  /** True for the root of the timeline. */
  readonly isMainline: boolean;
  /** True for the branch the player is currently looking at. */
  readonly active: boolean;
}

/**
 * What the model played, when the application knows it.
 *
 * The panel never invents this: the move, the model and the provider all come
 * from the server's decision record. When the application has no decision to
 * show, it leaves this out and the panel says so rather than guessing.
 *
 * There is deliberately **no** confidence field here. The server may report a
 * confidence, but it is the provider's own number about its answer, and the
 * panel shows preference - the model's ranking of the moves it was offered -
 * and nothing else.
 */
export interface TimelineDecisionView {
  /** The provider that answered, e.g. `mock`. */
  readonly provider: string;
  /** The exact model that answered, e.g. `mock-jev-1`. */
  readonly model: string;
  /** The move the model played, in SAN. */
  readonly san: string | null;
  /** The identifier of the move the model played, e.g. `e2e4`. */
  readonly moveId: string | null;
  /** How long the decision took, in milliseconds. */
  readonly latencyMs?: number;
}

/**
 * The panel's view of the model's last decision.
 *
 * The decision summary the server sends does not carry the SAN of the move
 * that was played - the played move is in the game's history - so the SAN is
 * passed in beside it. Without it the panel still knows which model played,
 * and says that much.
 */
export function decisionView(
  decision: DecisionSummary | null,
  playedSan: string | null = null,
): TimelineDecisionView | null {
  if (decision === null) {
    return null;
  }
  return {
    provider: decision.provider,
    model: decision.model,
    san: playedSan,
    moveId: decision.selectedId,
  };
}

/**
 * What an arrow on the board means.
 *
 * Structurally identical to the board's own arrow type, so a list of these
 * can be handed to the board without a cast.
 */
export type ArrowKind = 'selected' | 'alternative' | 'preview';

/** One arrow to draw on the board. */
export interface ArrowSpec {
  /** The square the arrow starts at. */
  readonly from: Square;
  /** The square the arrow points at. */
  readonly to: Square;
  /** What the arrow means; the colour follows from it. */
  readonly kind: ArrowKind;
  /** 0 is the model's own pick; 1..n are the alternatives, best first. */
  readonly rank: number;
}

/** A move identifier, taken apart. */
export interface ParsedMoveId {
  /** The square the move starts at. */
  readonly from: Square;
  /** The square the move ends at. */
  readonly to: Square;
  /** The piece a pawn promotes to, when the move is a promotion. */
  readonly promotion: PromotionPiece | null;
}

/**
 * The shape of a move identifier.
 *
 * Two algebraic squares and, optionally, the piece a pawn promotes to:
 * `e2e4`, `e7e8q`. The letter case is fixed and lower, because that is what
 * the server issues.
 */
const MOVE_ID_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

/** Whether a string is one of the four promotion pieces. */
function isPromotionPiece(value: string): value is PromotionPiece {
  return value === 'q' || value === 'r' || value === 'b' || value === 'n';
}

/**
 * Takes a move identifier apart.
 *
 * The identifier is the only thing the panel has to work from: the
 * alternatives the server sends carry an identifier and a SAN, and an arrow
 * needs squares. Anything that is not a well-formed identifier yields `null`
 * rather than a guess - a half-parsed move would draw an arrow the model
 * never asked for.
 */
export function parseMoveId(moveId: string): ParsedMoveId | null {
  if (typeof moveId !== 'string') {
    return null;
  }
  const match = MOVE_ID_PATTERN.exec(moveId);
  if (match === null) {
    return null;
  }
  const [, from, to, promotion] = match;
  if (from === undefined || to === undefined) {
    return null;
  }
  return {
    from,
    to,
    promotion: promotion !== undefined && isPromotionPiece(promotion) ? promotion : null,
  };
}

/**
 * The arrows to draw for a set of alternatives.
 *
 * The alternatives arrive already ranked - the server sorts them by the
 * model's own preference, most preferred first - so the rank of an arrow is
 * its position in that list, counting from 1. The model's own pick would be
 * rank 0; it is not one of the alternatives, so it is not here.
 *
 * A previewed move is drawn as a preview arrow rather than an ordinary
 * alternative arrow, so the board can colour it differently while the player
 * holds it in view.
 *
 * Two rules the panel depends on:
 *
 *  - only a move the server listed gets an arrow. A preview of a move that
 *    is not among the alternatives draws nothing, because the model was
 *    never offered it.
 *  - an identifier that cannot be parsed draws no arrow at all, but keeps
 *    its place in the ranking, so the numbers on the board still match the
 *    numbers in the list.
 */
export function arrowSpecsFor(
  alternatives: readonly Alternative[],
  previewedMoveId: string | null,
): readonly ArrowSpec[] {
  const specs: ArrowSpec[] = [];
  for (const [index, alternative] of alternatives.entries()) {
    const parsed = parseMoveId(alternative.id);
    if (parsed === null) {
      continue;
    }
    const previewed = previewedMoveId !== null && previewedMoveId === alternative.id;
    specs.push({
      from: parsed.from,
      to: parsed.to,
      kind: previewed ? 'preview' : 'alternative',
      rank: index + 1,
    });
  }
  return specs;
}

/**
 * The arrows to draw for a whole decision: the model's pick, then the
 * alternatives.
 *
 * The model's own move is rank 0 and is drawn as the "selected" arrow; the
 * alternatives follow, ranked by the model's preference. A decision the
 * application does not have simply contributes no selected arrow.
 */
export function arrowSpecsForDecision(
  decision: TimelineDecisionView | null,
  alternatives: readonly Alternative[],
  previewedMoveId: string | null,
): readonly ArrowSpec[] {
  const specs: ArrowSpec[] = [];
  const selectedId = decision?.moveId ?? null;
  if (selectedId !== null) {
    const parsed = parseMoveId(selectedId);
    if (parsed !== null) {
      specs.push({ from: parsed.from, to: parsed.to, kind: 'selected', rank: 0 });
    }
  }
  specs.push(...arrowSpecsFor(alternatives, previewedMoveId));
  return specs;
}
