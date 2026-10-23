/**
 * The alternate timeline, as the application understands it.
 *
 * A **branch** is a line of play. The mainline is the line the game was
 * played on; a branch is a line that forked from it at a decision the model
 * made, and continues from the alternative the player chose instead.
 *
 * This module is pure: it turns a list of branches into the list the
 * interface shows, and it does so without touching the DOM, the store or
 * the network. That keeps the timeline's ordering rules — which are the
 * part that is easy to get wrong — testable on their own.
 *
 * The view type the timeline panel renders from is declared by the panel
 * itself and is structurally identical to {@link TimelineEntry}, so the two
 * are interchangeable without a cast and without a shared import.
 */

/** The label of the root of the timeline. */
export const MAINLINE_LABEL = 'Mainline';

/** One line of the alternate timeline. */
export interface TimelineEntry {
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

/** The facts about a branch that the timeline needs. */
export interface BranchFacts {
  /** The branch's identifier. */
  readonly branchId: string;
  /** The branch it forked from, or `null` for the root. */
  readonly parentBranchId: string | null;
  /** How many plies had been played when the branch was created. */
  readonly ply: number;
  /** The move (SAN) that led into the branch, if any. */
  readonly san: string | null;
}

/**
 * Builds the timeline.
 *
 * The mainline comes first, because it is the line the game was played on
 * and the one the player is most likely to want. The branches follow, in
 * the order they were created — the ply they forked at, then their
 * identifier, so that two branches forked at the same point keep a stable
 * order between renders.
 */
export function buildTimeline(
  branches: readonly BranchFacts[],
  activeBranchId: string,
): readonly TimelineEntry[] {
  const ordered = [...branches].sort((left, right) => {
    const leftMain = left.parentBranchId === null ? 0 : 1;
    const rightMain = right.parentBranchId === null ? 0 : 1;
    if (leftMain !== rightMain) {
      return leftMain - rightMain;
    }
    if (left.ply !== right.ply) {
      return left.ply - right.ply;
    }
    return left.branchId.localeCompare(right.branchId);
  });

  return ordered.map((branch) => ({
    branchId: branch.branchId,
    parentBranchId: branch.parentBranchId,
    label: labelFor(branch),
    ply: branch.ply,
    san: branch.san,
    isMainline: branch.parentBranchId === null,
    active: branch.branchId === activeBranchId,
  }));
}

/**
 * The label of a branch.
 *
 * The root is "Mainline". Every other branch is named after the move that
 * created it — "e5" — because that is what the player recognises: they
 * chose that move instead of the one the model played.
 */
function labelFor(branch: BranchFacts): string {
  if (branch.parentBranchId === null) {
    return MAINLINE_LABEL;
  }
  if (branch.san !== null && branch.san !== '') {
    return branch.san;
  }
  return `Move ${branch.ply + 1}`;
}
