/**
 * The alternate timeline.
 *
 * The timeline is the part of the interface that is easy to get wrong: the
 * mainline must come first, the branches must keep a stable order between
 * renders, and a branch must be named after the move that created it —
 * because that is the move the player recognises.
 */

import { describe, expect, it } from 'vitest';

import { buildTimeline, MAINLINE_LABEL, type BranchFacts } from './timeline.js';

/** The facts of the mainline. */
const MAINLINE: BranchFacts = {
  branchId: 'main',
  parentBranchId: null,
  ply: 0,
  san: null,
};

/** The facts of a branch. */
function branch(branchId: string, ply: number, san: string | null): BranchFacts {
  return { branchId, parentBranchId: 'main', ply, san };
}

describe('buildTimeline', () => {
  it('puts the mainline first', () => {
    const timeline = buildTimeline([branch('branch-1', 4, 'e5'), MAINLINE], 'main');

    expect(timeline[0]?.branchId).toBe('main');
    expect(timeline[0]?.isMainline).toBe(true);
    expect(timeline[0]?.label).toBe(MAINLINE_LABEL);
  });

  it('orders the branches by the ply they forked at', () => {
    const timeline = buildTimeline(
      [branch('branch-late', 8, 'Nf3'), branch('branch-early', 4, 'e5'), MAINLINE],
      'main',
    );

    expect(timeline.map((entry) => entry.branchId)).toEqual([
      'main',
      'branch-early',
      'branch-late',
    ]);
  });

  it('keeps a stable order between two branches of the same ply', () => {
    const timeline = buildTimeline(
      [branch('branch-b', 4, 'e5'), branch('branch-a', 4, 'e5'), MAINLINE],
      'main',
    );

    expect(timeline.map((entry) => entry.branchId)).toEqual(['main', 'branch-a', 'branch-b']);
  });

  it('names a branch after the move that created it', () => {
    const timeline = buildTimeline([MAINLINE, branch('branch-1', 4, 'e5')], 'main');

    expect(timeline[1]?.label).toBe('e5');
  });

  it('names a branch with no move after the move number', () => {
    const timeline = buildTimeline([MAINLINE, branch('branch-1', 4, null)], 'main');

    expect(timeline[1]?.label).toBe('Move 5');
  });

  it('names a branch with an empty move after the move number', () => {
    const timeline = buildTimeline([MAINLINE, branch('branch-1', 4, '')], 'main');

    expect(timeline[1]?.label).toBe('Move 5');
  });

  it('marks the branch the player is looking at', () => {
    const timeline = buildTimeline([MAINLINE, branch('branch-1', 4, 'e5')], 'branch-1');

    expect(timeline[0]?.active).toBe(false);
    expect(timeline[1]?.active).toBe(true);
  });

  it('carries the facts of every branch', () => {
    const timeline = buildTimeline([MAINLINE, branch('branch-1', 4, 'e5')], 'main');

    expect(timeline[1]).toEqual({
      branchId: 'branch-1',
      parentBranchId: 'main',
      label: 'e5',
      ply: 4,
      san: 'e5',
      isMainline: false,
      active: false,
    });
  });

  it('does not change the list it was given', () => {
    const branches = [branch('branch-1', 4, 'e5'), MAINLINE];

    buildTimeline(branches, 'main');

    expect(branches.map((entry) => entry.branchId)).toEqual(['branch-1', 'main']);
  });

  it('is empty when there are no branches', () => {
    expect(buildTimeline([], 'main')).toEqual([]);
  });

  it('keeps a branch of a branch after its parent', () => {
    const nested: BranchFacts = {
      branchId: 'branch-2',
      parentBranchId: 'branch-1',
      ply: 6,
      san: 'Nc6',
    };

    const timeline = buildTimeline([nested, MAINLINE, branch('branch-1', 4, 'e5')], 'main');

    expect(timeline.map((entry) => entry.branchId)).toEqual(['main', 'branch-1', 'branch-2']);
    expect(timeline[2]?.isMainline).toBe(false);
  });
});
