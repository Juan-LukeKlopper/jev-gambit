# Phase 2B - Frozen shared contract

**Frozen by:** orchestrator · **Date:** 2026-10-22 · **Applies to:** Agents D, E, F

Phase 2A is a hard gate. This contract is frozen **now** so that the UI
agents can work in parallel without negotiating interfaces mid-flight. Any
change to anything in this file requires the orchestrator's approval and a
replan of the affected slices.

---

## 1. What the backend already provides (do not re-implement)

Verified against the working tree on 2026-10-22:

| Capability               | Where                                                             | Note                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider discovery       | `GET /api/providers` → `providersResponseSchema`                  | each provider has `supportsProbabilities`, `supportsByok`, `requiresAccountId`, `models`, `billable`, `configured`; the response has `demoMode` |
| Game creation            | `POST /api/game`                                                  | body: `{ provider, humanColor?, credential? }`                                                                                                  |
| Game-state read          | `GET /api/game?gameId&branchId` + `Authorization: Bearer <token>` | ADR-012: **never** a token in the URL                                                                                                           |
| Playing a move           | `POST /api/move`                                                  | body carries `sessionToken`, `idempotencyKey`, optional `credential`                                                                            |
| Branching                | `POST /api/branch`                                                | body: `{ gameId, branchId, sessionToken, moveId, idempotencyKey }`; **calls no provider** - the alternatives are already on disk                |
| Branch tokens            | `worker/src/game/handler.ts:1074-1088`                            | the branch token names the **same session**; the token the client already holds still opens the mainline. Both timelines stay reachable.        |
| Branch scope enforcement | `worker/src/routes/context.ts:247-251`                            | a token is scoped to one game **and** one branch                                                                                                |
| Server-side alternatives | `moveResponseSchema.alternatives` / `.decision`                   | `probability` is the model's **preference**, never a chance of winning                                                                          |
| BYOK credential shape    | `visitorCredentialSchema`                                         | `{ provider, apiKey (8-512 chars), accountId? }`; `provider` excludes `mock`                                                                    |

**Draw claiming is NOT implemented** (ADR-014). The UI must never render a
claim control. `status.claimable` is advisory text only.

---

## 2. File ownership for Phase 2B (no overlaps)

| Agent                       | Owns (exclusive)                                                                                                                                                                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D - Game UI**             | `apps/web/src/game/**`                                                                                                                                                                                                                                   |
| **E - Product UX**          | `apps/web/src/app.ts`, `apps/web/src/main.ts`, `apps/web/src/state/**`, `apps/web/src/api/**`, `apps/web/src/ui/**` **except** `apps/web/src/ui/timeline/**`, `apps/web/src/styles/**`, `apps/web/index.html`                                            |
| **F - Timeline Experience** | `apps/web/src/ui/timeline/**` (new)                                                                                                                                                                                                                      |
| **G - Testing**             | `tests/**`, `playwright.config.ts` (orchestrator merges)                                                                                                                                                                                                 |
| **Orchestrator**            | `package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`, `eslint.config.js`, `vitest*.config.ts`, `worker/wrangler.jsonc`, `worker/src/index.ts`, `worker/src/app.ts`, `.agent/**`, `docs/**`, `README.md`, `PLAN.md`, `.github/**`, integration commits |

**Rule:** an agent that needs a file it does not own asks the orchestrator.
No two agents edit the same file.

**Dependency note.** `TimelineEntry` has ONE canonical definition, in
`apps/web/src/state/timeline.ts`, owned by **E**. F's panel declares its own
_structurally compatible_ view type in `apps/web/src/ui/timeline/` so that F
never imports a file E has not written yet. TypeScript's structural typing
makes the two interchangeable; do not add a nominal brand or a class.

**D and F do not depend on each other.** E is the only agent that touches
`apps/web/src/app.ts`, `apps/web/src/main.ts`, `apps/web/src/api/**` and
`apps/web/src/state/store.ts`, so E is dispatched after D and F have landed
their modules.

---

## 3. The shared interfaces

These signatures are frozen. An agent may add to them but not change them.

### 3.1 `apps/web/src/state/timeline.ts` - owned by E

```ts
export interface TimelineEntry {
  readonly branchId: string;
  readonly parentBranchId: string | null;
  /** "Mainline" for the root, otherwise the move that created the branch. */
  readonly label: string;
  readonly ply: number;
  /** The move (SAN) that led into this branch, if any. */
  readonly san: string | null;
  readonly isMainline: boolean;
  readonly active: boolean;
}

export function buildTimeline(
  branches: readonly {
    branchId: string;
    parentBranchId: string | null;
    ply: number;
    san: string | null;
  }[],
  activeBranchId: string,
): readonly TimelineEntry[];
```

Pure functions only. No DOM, no store, no network.

### 3.1a `apps/web/src/ui/timeline/` - owned by F

F declares its own structurally compatible view type:

```ts
// apps/web/src/ui/timeline/model.ts
export interface TimelineEntryView {
  readonly branchId: string;
  readonly parentBranchId: string | null;
  readonly label: string;
  readonly ply: number;
  readonly san: string | null;
  readonly isMainline: boolean;
  readonly active: boolean;
}
```

It is assignable both ways with E's `TimelineEntry`, so E can hand its
entries straight to F's panel with no cast and no shared import.

### 3.2 `apps/web/src/game/arrows.ts` - owned by D

```ts
export type ArrowKind = 'selected' | 'alternative' | 'preview';

export interface ArrowSpec {
  readonly from: Square;
  readonly to: Square;
  readonly kind: ArrowKind;
  /** 0 = the model's own pick; 1..n = alternatives, best first. */
  readonly rank: number;
}

export function setArrows(scene: BoardScene, arrows: readonly ArrowSpec[]): void;
export function clearArrows(scene: BoardScene): void;
```

`BoardScene` gains a `setArrows(arrows: readonly ArrowSpec[]): void` method.
Arrow colour is by `kind`; the `rank` only orders them.

### 3.3 `apps/web/src/ui/timeline/timeline-panel.ts` - owned by F

```ts
export interface TimelinePanelModel {
  readonly entries: readonly TimelineEntryView[];
  readonly alternatives: readonly Alternative[];
  readonly hasProbabilities: boolean;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface TimelinePanelCallbacks {
  readonly onSelectBranch: (branchId: string) => void;
  readonly onReturnToMainline: () => void;
  readonly onPreviewAlternative: (moveId: string | null) => void;
  readonly onBranch: (moveId: string) => void;
}

export class TimelinePanel {
  constructor(root: HTMLElement, callbacks: TimelinePanelCallbacks): void;
  render(model: TimelinePanelModel): void;
}
```

Presentational: it renders DOM and calls back. It performs no network calls
and holds no game state.

### 3.4 `apps/web/src/state/credentials.ts` - owned by E

```ts
/** Holds a visitor's BYOK credential in volatile memory only. */
export class CredentialVault {
  set(credential: VisitorCredential | null): void;
  get(): VisitorCredential | null;
  clear(): void;
  readonly has: boolean;
}
```

**Hard rules** (the master prompt's rule 1.1 and PROD-P2-102):

- never written to `localStorage` or `sessionStorage`;
- never placed in a URL;
- never included in telemetry, a log line or an error message;
- cleared on reload (it is memory-only, so a reload clears it by
  construction);
- the vault is **not** part of `AppState`, so a serialised state snapshot can
  never contain it.

### 3.5 `apps/web/src/api/client.ts` - owned by E

Adds one method; the token-channel code from Agent C must not change:

```ts
branch(request: BranchRequest): Promise<BranchResponse>;
```

### 3.6 `AppState` additions - owned by E

```ts
readonly providers: readonly ProviderDescriptor[];
readonly demoMode: boolean;
readonly branches: readonly TimelineEntry[];
readonly activeBranchId: string | null;
readonly previewedMoveId: string | null;
```

`credential` is deliberately **not** in `AppState`.

### 3.7 Resignation - owned by the backend (Agent B3), consumed by E

The Phase 2 acceptance gate requires "Restart and resign work", and the
master prompt says "Every visible control must work" and forbids a fake
resign button. The contract already declares a `'resignation'` termination
kind (`packages/contracts/src/chess.ts:124`), but **no endpoint produces it**.

**The frozen shape:**

```
POST /api/resign
body: { gameId, branchId, sessionToken }
200:  the gameStateResponseSchema shape, with
        status.over      = true
        status.result    = the opponent's colour
        status.termination = { kind: 'resignation', automatic: false, winner: <opponent> }
```

- A resignation is a **state change**, so the session token **rotates** in the
  response, exactly as a move does.
- The human's own colour is the one that resigns; the winner is the other.
- Resigning an already-terminal game is refused (`game-over`).
- Resigning with a token scoped to another game or branch is refused
  (`unauthorized`) - the same scope check the move path uses.
- The resignation is recorded in the authoritative history so the PGN export
  and the move list stay correct.

E's client method:

```ts
resign(request: { gameId: string; branchId: string; sessionToken: string }): Promise<GameStateResponse>;
```

### 3.8 Explicit model attribution - owned by E

The panel currently says **"Jev played ... using ..."** for every provider
(`apps/web/src/ui/panels.ts:171`). That is a false attribution when the
provider is the mock: the mock's model is `mock-deterministic` and its label
is `Mock (deterministic)` (`worker/src/providers/mock.ts:42, 35`).

The interface must name the provider that actually played:

- use the provider **label** from `GET /api/providers` (`jev` → "Jev (TypeSafe)",
  `mock` → "Mock (deterministic)");
- in demo/mock mode the interface must say the model is a **deterministic
  mock**, never "Jev";
- the master prompt is explicit: "Never silently substitute the mock model and
  display it as Jev."

---

## 4. The session-token / branch-token model (owned by E)

A branch token is scoped to one branch; the token the client already holds
still opens the mainline (`worker/src/game/handler.ts:1074-1088`). Therefore
the client keeps a **per-branch token map**:

```ts
// in AppState or a dedicated module owned by E
readonly branchTokens: Readonly<Record<string, string>>;
```

- `createGame` stores the mainline token under the mainline `branchId`.
- `branch()` returns a token for the new branch; store it under that branch
  and keep the previous one.
- Every request uses the token **for the branch it addresses**.
- Returning to the mainline uses the mainline's token and `branchId: 'main'`.

A branch costs no provider call, so re-entering a branch must never trigger
inference.

---

## 5. Persistence and reconnection (owned by E) - the documented tradeoff

| Item                     | Where                      | Why                                                                                                              |
| ------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `gameId`, `branchId`     | `localStorage`             | non-sensitive ids; lets the app say "resume your game"                                                           |
| session token            | **memory only** by default | it is a bearer credential; a token in `localStorage` survives a browser close                                    |
| session token (optional) | `sessionStorage`           | **only** behind an explicit, labelled user opt-in ("keep me signed in on this tab"); cleared when the tab closes |

**Hard rules:**

- A BYOK credential is **never** persisted, in any storage.
- A page reload must **never** trigger another paid inference. On boot the
  app restores state with `GET /api/game`; it never auto-creates a game.
- If restoration fails (expired or invalid token), say so explicitly. **Never
  silently create a fresh game.**
- A completed game stays viewable for as long as its token is valid.

The tradeoff - resumability versus the exposure window of a stored bearer
token - must be written into `docs/` and into the Phase 2 review packet.

---

## 6. Language rules that apply to every visible string

- Model probabilities are **"Jev preference"** between the moves it was
  offered. Never a percentage chance of winning.
- A provider that returned no distribution (`hasProbabilities: false`) is
  shown as "this provider did not rank the alternatives" - not as zeros.
- The model must be **named** in the interface (`decision.model`), including
  in the demo mode, where it is the mock provider, never "Jev".
- Claimable draws are advisory text only. **No claim button.**
- No chess clock. No fabricated confidence.

---

## 7. Phase 2B acceptance

1. The app is usable from a **clean checkout with no provider keys** - the
   mock/demo mode works end to end.
2. A Playwright test plays a full game **without rewriting** the browser's
   `/api/game` request.
3. The BYOK key never appears in a URL, in storage, in the bundle, in the
   console, or in an error message.
4. The timeline works: branch, preview, return to mainline, reload while on
   a branch, branch isolation.
5. Every visible control works. No dead buttons.
6. Keyboard operable; screen-reader announcements; `prefers-reduced-motion`
   respected.
7. `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` and
   `pnpm test:unit` pass at integration.
