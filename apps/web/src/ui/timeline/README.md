# The alternate timeline

The panel that makes Jev's Gambit's premise visible: the move the model
played, the moves it considered instead, and the branches that came out of
them.

This slice is presentational. The panel renders DOM from a model object and
calls back. It performs no network calls, holds no game state, and knows
nothing about the API.

## The files

| File                  | What it is                                                            |
| --------------------- | --------------------------------------------------------------------- |
| `model.ts`            | The view types, the move-identifier parser, the arrow specifications. |
| `timeline-panel.ts`   | The panel: `TimelinePanel`, its model and its callbacks.              |
| `timeline.css`        | The panel's own styles, scoped under `.jev-timeline`.                 |
| `index.ts`            | Everything above, re-exported.                                        |
| `testing/fake-dom.ts` | A small DOM double, used by the tests only.                           |

## Wiring it up

```ts
import { TimelinePanel, decisionView } from './ui/timeline/index.js';

const panel = new TimelinePanel(rootElement, {
  onSelectBranch: (branchId) => {
    /* show that branch */
  },
  onReturnToMainline: () => {
    /* go back to the mainline */
  },
  onPreviewAlternative: (moveId) => {
    /* preview it, or clear the preview */
  },
  onBranch: (moveId) => {
    /* create a branch on that alternative */
  },
});

panel.render({
  entries: state.branches, // the application's TimelineEntry[]
  alternatives: state.alternatives, // the server's Alternative[]
  hasProbabilities: state.decision?.hasProbabilities ?? false,
  busy: state.pending,
  error: state.error,
  decision: decisionView(state.decision, lastModelMove?.san ?? null),
});
```

`entries` is the application's `TimelineEntry[]` handed over unchanged: the
panel's `TimelineEntryView` is a structural copy of it, so the two are
interchangeable in both directions and neither side needs a cast.

`decision` and `previewedMoveId` are **optional additions** to the shared
contract. Without `decision` the panel still works, but it cannot say which
move the model played, because the server's alternatives list deliberately
excludes the played move. `decisionView` builds it from the decision summary
the application already holds, plus the SAN of the model's last move from the
game history.

## The wording

| Situation                         | What it says                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A number to show                  | `55% preference`                                                                                        |
| What the number is                | `Jev's preference between the moves it was offered, not a chance of winning.`                           |
| No distribution from the provider | `This provider did not rank the alternatives, so they are shown in the order the server returned them.` |
| No alternatives at all            | `Jev considered no other move at this decision.`                                                        |
| The mainline                      | `Mainline` — `the original line of play`                                                                |
| The model's own move              | `Jev played e4` — `Model: mock-jev-1 (provider: mock)`                                                  |

The numbers are the model's ranking of the moves it was offered. They are
never a chance of winning, never a confidence, and never a clock. The panel
has no confidence field and no clock at all, and it never offers a draw
claim: claiming is not implemented in the API (ADR-014).

## Accessibility

- Every control is a real `<button>`, so it is reachable and operable with
  the keyboard, and it is visibly focused (`:focus-visible`).
- The branch list is a `<ul>`; the active branch's button carries
  `aria-current="true"`, and the mainline is marked as such in the text and
  in the markup.
- The alternatives are an `<ol>` when the provider ranked them, with
  `aria-posinset`/`aria-setsize` on each item, and a plain `<ul>` when it did
  not — an unordered list must not claim an order that was never given.
- A `role="status"` region announces the active branch and how many
  alternatives there are.
- Hovering **or focusing** an alternative previews it; leaving clears it.
- The stylesheet keeps every transition inside
  `@media (prefers-reduced-motion: no-preference)`, and the panel marks its
  root with `data-reduced-motion` so the rest of the interface can sit still
  too.
