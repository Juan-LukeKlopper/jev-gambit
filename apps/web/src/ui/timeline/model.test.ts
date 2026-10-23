/**
 * The timeline's view model: parsing move identifiers and turning the
 * model's alternatives into arrows.
 */

import type { Alternative } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { arrowSpecsFor, arrowSpecsForDecision, parseMoveId } from './model.js';
import type { TimelineDecisionView, TimelineEntryView } from './model.js';

/**
 * The application's timeline entry, restated.
 *
 * The panel must not import the application's own timeline module: the two
 * are meant to meet without either depending on the other. The shape below
 * is the one the shared contract freezes, and it is checked here for
 * assignability in both directions, which is what makes the two
 * interchangeable without a cast.
 */
interface ApplicationTimelineEntry {
  readonly branchId: string;
  readonly parentBranchId: string | null;
  readonly label: string;
  readonly ply: number;
  readonly san: string | null;
  readonly isMainline: boolean;
  readonly active: boolean;
}

/** Whether one type can stand in for the other. */
type Assignable<From, To> = From extends To ? true : false;

const applicationIsAView: Assignable<ApplicationTimelineEntry, TimelineEntryView> = true;
const viewIsAnApplication: Assignable<TimelineEntryView, ApplicationTimelineEntry> = true;

/** One alternative, as the server sends it. */
function alternative(id: string, san: string, probability: number): Alternative {
  return { id, san, probability };
}

describe('the timeline entry', () => {
  it("is interchangeable with the application's own entry type", () => {
    expect(applicationIsAView).toBe(true);
    expect(viewIsAnApplication).toBe(true);
  });
});

describe('parseMoveId', () => {
  it('takes a plain move apart', () => {
    expect(parseMoveId('e2e4')).toEqual({ from: 'e2', to: 'e4', promotion: null });
  });

  it('takes a move on the far side of the board apart', () => {
    expect(parseMoveId('a7a8')).toEqual({ from: 'a7', to: 'a8', promotion: null });
  });

  it('keeps the promotion piece', () => {
    expect(parseMoveId('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(parseMoveId('a7a8n')).toEqual({ from: 'a7', to: 'a8', promotion: 'n' });
    expect(parseMoveId('h2h1r')).toEqual({ from: 'h2', to: 'h1', promotion: 'r' });
    expect(parseMoveId('b7b8b')).toEqual({ from: 'b7', to: 'b8', promotion: 'b' });
  });

  it('refuses anything that is not a move identifier', () => {
    expect(parseMoveId('')).toBeNull();
    expect(parseMoveId('e2')).toBeNull();
    expect(parseMoveId('e2e')).toBeNull();
    expect(parseMoveId('e2e4e5')).toBeNull();
    expect(parseMoveId('E2E4')).toBeNull();
    expect(parseMoveId('e9e4')).toBeNull();
    expect(parseMoveId('i2i4')).toBeNull();
    expect(parseMoveId('e2e4k')).toBeNull();
    expect(parseMoveId('e2e4qq')).toBeNull();
    expect(parseMoveId(' e2e4')).toBeNull();
    expect(parseMoveId('e2e4 ')).toBeNull();
  });

  it('refuses a value that is not a string at all', () => {
    expect(parseMoveId(undefined as unknown as string)).toBeNull();
    expect(parseMoveId(null as unknown as string)).toBeNull();
    expect(parseMoveId(42 as unknown as string)).toBeNull();
  });
});

describe('arrowSpecsFor', () => {
  const alternatives = [
    alternative('d2d4', 'd4', 0.55),
    alternative('c2c4', 'c4', 0.3),
    alternative('g1f3', 'Nf3', 0.15),
  ];

  it('numbers the alternatives in the order they were ranked', () => {
    const specs = arrowSpecsFor(alternatives, null);
    expect(specs).toEqual([
      { from: 'd2', to: 'd4', kind: 'alternative', rank: 1 },
      { from: 'c2', to: 'c4', kind: 'alternative', rank: 2 },
      { from: 'g1', to: 'f3', kind: 'alternative', rank: 3 },
    ]);
  });

  it('draws a previewed alternative as a preview', () => {
    const specs = arrowSpecsFor(alternatives, 'c2c4');
    expect(specs[1]).toEqual({ from: 'c2', to: 'c4', kind: 'preview', rank: 2 });
    expect(specs.filter((spec) => spec.kind === 'preview')).toHaveLength(1);
  });

  it('draws nothing for a move the model was never offered', () => {
    const specs = arrowSpecsFor(alternatives, 'a2a4');
    expect(specs).toHaveLength(3);
    expect(specs.every((spec) => spec.kind === 'alternative')).toBe(true);
  });

  it('draws nothing when there are no alternatives', () => {
    expect(arrowSpecsFor([], null)).toEqual([]);
  });

  it('draws no arrow for an identifier it cannot read, but keeps the ranking', () => {
    const specs = arrowSpecsFor(
      [alternative('d2d4', 'd4', 0.5), alternative('nonsense', '??', 0.4)],
      null,
    );
    expect(specs).toEqual([{ from: 'd2', to: 'd4', kind: 'alternative', rank: 1 }]);
  });

  it('draws a promotion move from its first square to its last', () => {
    const specs = arrowSpecsFor([alternative('e7e8q', 'e8=Q+', 0.2)], null);
    expect(specs).toEqual([{ from: 'e7', to: 'e8', kind: 'alternative', rank: 1 }]);
  });
});

describe('arrowSpecsForDecision', () => {
  const decision: TimelineDecisionView = {
    provider: 'mock',
    model: 'mock-jev-1',
    san: 'e4',
    moveId: 'e2e4',
  };

  it("draws the model's own move first, at rank zero", () => {
    const specs = arrowSpecsForDecision(decision, [alternative('d2d4', 'd4', 0.4)], null);
    expect(specs[0]).toEqual({ from: 'e2', to: 'e4', kind: 'selected', rank: 0 });
    expect(specs[1]).toEqual({ from: 'd2', to: 'd4', kind: 'alternative', rank: 1 });
  });

  it('draws only the alternatives when there is no decision', () => {
    const specs = arrowSpecsForDecision(null, [alternative('d2d4', 'd4', 0.4)], null);
    expect(specs).toEqual([{ from: 'd2', to: 'd4', kind: 'alternative', rank: 1 }]);
  });
});
