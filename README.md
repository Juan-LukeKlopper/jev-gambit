# Player vs Jev

A browser chess game where the opponent is **TypeSafe Jev** — a decision model that
sees the board and every legal move it is allowed to play, and has to pick one.

> **Jev has no authority over the rules. It sees the board and every move it is
> legally allowed to make. Then it has to choose. Can you beat its judgement?**

The model never generates chess notation. The server enumerates the complete legal
move set with `chess.js`, offers it to Jev as a fixed-choice decision, and accepts
only the identifier of one of those moves — re-validating it against the
authoritative position before it is applied. An illegal move from the model is
structurally impossible.

## Stack

- **Frontend:** TypeScript, Vite, Phaser (board, pieces, animation), HTML/CSS (panels, clocks, history)
- **Rules:** `chess.js` — authoritative on the server, optimistic on the client
- **Backend:** one small `/api/move` endpoint behind a provider-neutral `DecisionAdapter`
- **Providers:** TypeSafe Jev (default) → Cloudflare Clef-flash → OpenAI Decisions

## The hook feature

**"What else would you have played?"** — Jev returns a probability for every legal
candidate, so the full decision distribution is saved with each position. Pressing
the button rewinds the board and reveals Jev's 2nd/3rd/4th choices as alternate
timelines. No extra API call, no extra latency.

## Layout

```text
player-vs-jev/
├── src/
│   ├── game/               # Phaser scenes, board, pieces, effects
│   ├── chess/              # chess.js wrapper + serialisation
│   ├── ui/                 # DOM panels / clocks / branches
│   └── shared/             # API types
├── api/
│   ├── move.ts
│   ├── adapters/
│   │   ├── typesafe-jev.ts
│   │   ├── cloudflare-clef.ts
│   │   └── openai-decisions.ts
│   └── security/
│       └── state-token.ts
├── tests/
└── vite.config.ts
```

## Plan

The full weekend build plan — architecture, API contracts, latency/cost targets,
security model, test plan and the Friday-to-Sunday sprint schedule — is in
[`PLAN.md`](./PLAN.md).

**Non-negotiable finish line:** responsive board, complete chess rules, Jev opponent,
zero possible illegal model moves, polished animations, move history, retry/error
handling, and the alternate-timeline button.
