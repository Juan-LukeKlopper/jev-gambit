# Player vs Jev: A Weekend Build Plan for a Legal-Move-Only Chess Bot

> **Document status:** authoritative build plan for this project.
> **Created:** 2026-10-21 (written from the research/design session that produced it).
> **Target sprint:** Friday 23 October - Sunday 25 October 2026 (~21 focused hours).
>
> *Note on citations:* markers such as `cite turn20view5` are references into the
> originating research session's source list (TypeSafe/TypeSafe docs, Cloudflare
> Workers AI docs, OpenAI Decisions docs, chess.js and Phaser documentation).
> They are preserved verbatim for traceability but do not resolve from inside this
> repository. Any price, limit or endpoint quoted below should be re-checked
> against the provider's live documentation before shipping.

## Executive summary

**Recommended build:** a responsive browser chess game built with **TypeScript + Vite + Phaser + chess.js**, with a very small server-side `/api/move` endpoint and a provider-neutral **decision-model adapter**. The server, not Jev, owns the rules of chess. On every bot turn it uses `chess.js` to enumerate the complete set of legal moves, gives those moves to Jev as a fixed-choice decision, accepts only the identifier of one of those moves, re-validates it, and then returns the resulting position to the browser. `chess.js` is explicitly designed for move generation, move validation and game-state detection rather than AI, which is exactly the separation this project needs. citeturn20view5

The strongest version of the project is **not "AI chess in the browser"**. There are innumerable examples of that. The hook is:

> **Jev has no authority over the rules. It sees the board and every move it is legally allowed to make. Then it has to choose. Can you beat its judgement?**

That maps unusually well onto Jev's actual API. TypeSafe's `Choice` primitive selects one option from a fixed candidate set and returns both the selected option and a probability distribution over the candidates. Its documented maximum is 255 options; that comfortably accommodates an orthodox-chess legal-move set, including very high-mobility positions. citeturn20view1turn13search1

The killer feature should be **"What else would you have played?"**. Do **not** make another API request when the user presses it. Because Jev already returns probabilities for every legal candidate, save the pre-move position and its entire decision distribution. Pressing the button can rewind the board and reveal Jev's second-, third- and fourth-ranked moves as alternate timelines. That gives the project its own identity while making branching almost free. TypeSafe documents the per-option probability distribution as part of every `Choice` answer. citeturn20view1

For this particular weekend, I would choose **Phaser over Godot**. Phaser keeps the board, animations, `chess.js`, UI types and server adapter in the JavaScript/TypeScript ecosystem. Its input system unifies mouse and touch, its Scale Manager is designed to resize a game canvas around its containing page, and its built-in tween system is sufficient for polished chess-piece animation. citeturn16search0turn16search4turn17search3 Godot remains perfectly viable, but its web build runs through WebAssembly/WebGL 2, and threaded exports add cross-origin-isolation requirements; Godot's own documentation says single-threaded web export is now the preferred/default option and notes additional mobile-web caveats. For an API-heavy, mostly two-dimensional chess game, that is machinery you do not need this weekend. citeturn20view4

The server should expose one internal model interface and initially implement only Jev. Once the game works, the same interface can support **Cloudflare Clef/Clef-flash** and the **OpenAI Decisions API**. All three now expose essentially the right abstraction: state/input + a finite choice + probabilities, although their wire formats differ. TypeSafe currently charges **$0.042 per million Jev input tokens**, Cloudflare lists **$0.038/M for Clef-flash**, and OpenAI's Decisions endpoint charges **$0.10/M input tokens with no output charge**. citeturn21view0turn21view3turn20view2

At an illustrative **600 input tokens per bot move**, those prices work out to roughly:

| Provider | Input price | Approx. cost / bot move at 600 tokens | Approx. cost / 40 bot-move game | Approx. 1,000 such games |
|---|---:|---:|---:|---:|
| **Jev** | $0.042 / 1M | $0.0000252 | **$0.001008** | ~$1.01 |
| **Clef-flash** | $0.038 / 1M | $0.0000228 | **$0.000912** | ~$0.91 |
| **OpenAI Decisions** | $0.10 / 1M | $0.0000600 | **$0.002400** | ~$2.40 |

The 600-token figure is an engineering assumption, not a provider benchmark; the real amount varies with board representation and number of legal moves. TypeSafe includes input-token usage in its response, so production telemetry can replace the estimate immediately. Provider prices above are current as of **20 October 2026**. citeturn15search5turn21view0turn21view3turn20view2

A realistic three-day scope is about **21 focused hours from Friday 23 October to Sunday 25 October 2026**. The non-negotiable finish line is: responsive board, complete chess rules, Jev opponent, zero possible illegal model moves, polished animations, move history, retry/error handling, and the alternate-timeline button. Stockfish, model-vs-model and leaderboards come **after** that.

## Product definition and player experience

The project should feel like a small, polished game first and a model demo second.

The first screen needs almost no explanation:

> **PLAYER VS JEV**
> *It sees the board. It sees every legal move. It has to choose.*
> **[ PLAY WHITE ]**

After the game begins, there should be no chat box and no model-generated prose. The player moves a real chess piece. Jev moves a real chess piece. The entire experiment is visible through behaviour.

That matters because Jev is a structured-decision model rather than a text generator: TypeSafe describes System One models as taking state and returning typed decisions and probabilities. That is much closer to "pick your next chess move" than to conventional chat prompting. citeturn15search16turn20view1

**The project goals should be explicit:**

| Goal | Concrete success criterion |
|---|---|
| **Immediately understandable** | Someone can start a match from the landing page without knowing what Jev is. |
| **Jev genuinely chooses** | No Stockfish score, minimax search, opening book or handcrafted evaluator influences the MVP move choice. |
| **Impossible to cheat the rules** | Jev cannot submit an arbitrary move; it may select only a server-generated legal candidate. |
| **Feels instantaneous** | Target bot reply p50 ≤ 400 ms and p95 ≤ 900 ms at the application adapter boundary; show graceful "thinking" feedback beyond ~150 ms. |
| **Interesting even when Jev plays badly** | Alternate futures expose what else it preferred rather than hiding mistakes. |
| **Actually weekend-sized** | No accounts, ratings, matchmaking, persistent leaderboards or Stockfish analysis in the core MVP. |
| **Works in your hand** | Fully playable at narrow mobile widths as well as desktop. |

The most important product discipline is **not turning chess strength into the success criterion**. Jev may be brilliant, mediocre or bizarre at chess. That uncertainty is the point of the game. The engineering criterion is that its move is always legal and its decision is authentically its own.

It would also be inaccurate to market it as "an AI that has never been taught chess" unless TypeSafe explicitly confirms that about Jev's training. The defensible pitch is: **Jev is not being given a chess search engine or evaluation function by this application.**

**Minimal MVP**

The genuinely minimal feature set is:

1. Standard chess, human as White and Jev as Black.
2. Tap-to-move and drag-to-move, legal-square highlights and promotion selector.
3. `chess.js` enforcement of castling, en passant, check, mate, stalemate and draws.
4. One Jev `Choice` request per Jev turn, containing *only* legal candidate moves.
5. Piece movement/capture/check animations, simple clocks and SAN move history.
6. Game-over screen, restart and provider-error retry.
7. **"What else would you have played?"**, showing alternate Jev candidates and branching the position.

`chess.js` already provides move generation/validation and game-over detection, so there is no reason to spend the weekend rebuilding chess law. Its own project describes the library as handling "basically everything but the AI". citeturn20view5

**Desktop layout**

Use Phaser only for the square board, pieces, highlights, arrows and visual effects. Use normal HTML/CSS for the header, clocks, history, model status and branch controls. That preserves normal responsive layout and makes buttons/text easier to make accessible.

```text
┌─────────────────────────────────────────────────────────────────────┐
│  PLAYER vs JEV                      Jev • live       Sound  ⚙       │
├──────────────────────────────────────────────┬──────────────────────┤
│                                              │  JEV            09:42 │
│       ┌──────────────────────────────┐       │                       │
│     8 │ ♜  ♞  ♝  ♛  ♚  ♝  ♞  ♜ │       │  1. e4     c5        │
│     7 │ ♟  ♟  ♟  ♟  ·  ♟  ♟  ♟ │       │  2. Nf3    d6        │
│     6 │ ·  ·  ·  ·  ·  ·  ·  · │       │  3. d4     ...       │
│     5 │ ·  ·  ♟  ·  ·  ·  ·  · │       │                       │
│     4 │ ·  ·  ·  ♙  ♙  ·  ·  · │       │  Jev is choosing...     │
│     3 │ ·  ·  ·  ·  ·  ♘  ·  · │       │  ● ● ●                │
│     2 │ ♙  ♙  ♙  ·  ·  ♙  ♙  ♙ │       │                       │
│     1 │ ♖  ♘  ♗  ♕  ♔  ♗  ·  ♖ │       │  [ What else would     │
│       └──────────────────────────────┘       │   you have played? ] │
│          a  b  c  d  e  f  g  h             │                       │
│                                              │  YOU            09:51 │
├──────────────────────────────────────────────┴──────────────────────┤
│               Main timeline  ›  branch c5  ›                       │
└─────────────────────────────────────────────────────────────────────┘
```

**Mobile layout**

At phone width, the board should consume essentially the whole available width. Clocks sit immediately above and below it; history and alternate futures become bottom sheets. Never make drag the only input mechanism: selecting a piece and tapping a destination is much more forgiving on small touch screens. Phaser exposes mouse and touch through its pointer system, while its Scale Manager can resize the canvas within its CSS parent, which makes this layout straightforward. citeturn16search0turn16search16

```text
┌──────────────────────────┐
│ PLAYER vs JEV       ⚙    │
│ Jev            09:42     │
├──────────────────────────┤
│                          │
│       CHESS BOARD        │
│       full width         │
│                          │
├──────────────────────────┤
│ You            09:51     │
│                          │
│  Jev played ...Nf6       │
│ [ What else would you   ]│
│ [ have played?          ]│
│                          │
│ e4 c5  Nf3 d6  d4 Nf6   │
└──────────────────────────┘
```

A good **mock-up image brief** for a designer or image-generation pass would be: *"High-fidelity responsive browser-game mock-up for Player vs Jev; premium minimal chessboard, slightly playful experimental-AI aesthetic, large central board, black/ivory pieces, compact model-status panel, glowing alternate-move arrows, one prominent 'What else would you have played?' button; desktop and mobile frames side by side; no chatbot UI."* The key visual idea is **branching translucent move arrows**, not "AI neon everywhere".

When Jev's answer comes back, animate the move in roughly 160-220 ms, briefly flash the origin/destination, and use a restrained check effect rather than stopping interaction with modals. Phaser has a native Tween Manager specifically for time-based property animation, so these effects require little bespoke animation infrastructure. citeturn17search1turn17search3

For the alternate-future UI, do **not** display `0.34` as "34% chance this move wins". The probability returned by `Choice` is the decision model's probability over its supplied alternatives; it is not a chess-engine evaluation or win probability. A label such as **"Jev preference"** or simply a small ranked bar is much harder to misinterpret. citeturn20view1

## Technology choice and architecture

### Phaser versus Godot Web

For a larger game, this could be close. For **this particular three-day project**, Phaser is the better engineering decision.

| Criterion | Phaser | Godot HTML/Web export | Weekend verdict |
|---|---|---|---|
| **Language boundary** | Browser-native JS/TS; same types and utility code as `chess.js` and API client. | Typical project logic lives in Godot and exports into a browser runtime; web output relies on WebAssembly/WebGL 2. citeturn20view4 | **Phaser** |
| **Chess integration** | `chess.js` imports directly into the same TS project. | You either implement/port chess logic inside Godot or bridge into JS. | **Phaser** |
| **Mouse + touch** | Unified Phaser pointer/input facilities. citeturn16search4turn16search16 | Godot supports browser/mobile input, with documented web-platform caveats. citeturn20view4 | Slight Phaser edge |
| **Responsive canvas** | Scale Manager explicitly handles game-canvas scaling/resizing against its parent. citeturn16search0 | Browser window sizing is supported; custom shell/resize policies are available. citeturn20view4 | Both |
| **Piece/board animation** | Native tween system is more than sufficient for chess. citeturn17search3 | Strong game-engine animation workflow, especially attractive if already fluent in Godot. | Tie |
| **Web deployment** | Ordinary JS/CSS/assets; ideal for Vite/static hosting. | Export produces HTML/WASM/WebGL assets. Godot 4 Web requires WebAssembly and WebGL 2. citeturn20view4 | **Phaser** |
| **Thread/config complexity** | Nothing unusual required for this game. | Godot threaded Web exports require cross-origin isolation; single-threaded export avoids that and is now preferred/default. citeturn20view4 | **Phaser** |
| **DOM side panels** | Natural: canvas beside regular HTML. | Possible through a custom HTML shell, but introduces another integration boundary. citeturn20view4 | **Phaser** |
| **When I would choose it** | This project. | You are already substantially faster in Godot than TypeScript or intend to turn the experiment into a richer game with substantial scene/editor work. | **Phaser** |

The recommended repository is deliberately boring:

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

The central design is that **there are two rule checks**. The browser's `chess.js` instance gives instant feedback to the player. The server's completely separate `chess.js` instance is authoritative for anything sent to the model. Never trust `legal_moves` supplied by the browser.

```mermaid
flowchart LR
    U[Player] --> UI[HTML UI + Phaser canvas]

    subgraph Browser
        UI --> CChess[chess.js\noptimistic rules + UX]
        CChess --> Board[Board / animations / clocks]
        Board --> Branch[Branch viewer]
    end

    CChess -->|human move + signed state| API[/POST /api/move/]

    subgraph Server
        API --> Guard[Schema + rate limit\nstate-token verification]
        Guard --> SChess[chess.js\nauthoritative position]
        SChess --> Legal[Generate complete\nlegal_moves set]
        Legal --> Adapter[DecisionAdapter]
        Adapter --> Check[Validate returned ID\nagainst legal set]
        Check --> SChess
    end

    Adapter -->|provider=jev| Jev[TypeSafe Jev]
    Adapter -->|provider=clef| Clef[Cloudflare Clef]
    Adapter -->|provider=openai| OA[OpenAI Decisions]
    Adapter -. future .-> Other[Other fixed-choice model]

    Check -->|move + alternatives\nnew signed state| UI
```

This architecture also cleanly separates **"what may happen"** from **"what should happen"**:

- `chess.js`: *What moves may legally happen?*
- Jev/Clef/Decisions: *Which of those moves should I choose?*
- Phaser: *How should that choice feel when it happens?*

That separation is the reason I would reject a custom chess engine for the weekend.

| Rules implementation | Advantages | Disadvantages | Recommendation |
|---|---|---|---|
| **chess.js** | TypeScript; legal move generation/validation; check/checkmate/stalemate/draw support; browser + Node use. citeturn20view5 | Some duplicate computation client/server; not intended as a strong chess AI. | **Use this.** Its lack of AI is a feature here. |
| **Custom "fast" engine** | Complete control over representation and micro-optimisation. | You now own pins, castling rights, en passant, promotions, check legality, repetitions, fifty-move state and a huge correctness surface. | **Do not build this in one weekend.** |
| **Stockfish as rules engine** | Extremely capable chess engine. citeturn15search2 | Tempting to accidentally leak engine evaluation into Jev's choice; unnecessarily heavy for rule validation. | Stretch comparison only. |

The official Stockfish project describes itself as a strong UCI chess engine that analyses positions and computes moves; that makes it useful later as an opponent or evaluator, but conceptually wrong as the MVP's hidden decision-maker. citeturn15search2 Browser-oriented Stockfish WASM distributions do exist, including current web builds maintained for that purpose. citeturn15search23turn15search26

### Provider-neutral adapter layer

Write this interface before touching any specific API:

```ts
export type LegalMove = {
  id: string;       // e.g. "g8f6", "e7e8q"
  san: string;      // e.g. "Nf6"
  from: string;
  to: string;
  piece: string;
  promotion?: string;
  capture?: string;
};

export type DecisionInput = {
  position: DecisionState;
  legalMoves: LegalMove[];
};

export type DecisionResult = {
  selectedId: string;
  probabilities?: Record<string, number>;
  confidence?: number;
  provider: "jev" | "clef" | "openai" | string;
  model: string;
  latencyMs: number;
  inputTokens?: number;
};

export interface DecisionAdapter {
  decideMove(
    input: DecisionInput,
    signal?: AbortSignal
  ): Promise<DecisionResult>;
}
```

Then provider code is merely translation.

| Adapter | Current public interface | Fixed-choice shape | Current pricing relevant here | MVP role |
|---|---|---|---:|---|
| **TypeSafe Jev** | `POST /v1/systemone`; `state` + `questions`; `Choice` uses a criteria map. citeturn21view0turn20view1 | Excellent fit; selected option + per-option probabilities + confidence. citeturn20view1 | **$0.042/M input tokens**, outputs free. citeturn21view0 | **Default** |
| **Cloudflare Clef-flash** | Workers AI binding or REST; Cloudflare's schema is deliberately Jev-like. citeturn21view3 | Typed choice with per-option probabilities. citeturn21view3 | **$0.038/M input**, output free; hosted context 24,576. citeturn21view3 | First comparison adapter |
| **OpenAI Decisions** | `POST /v1/decisions`; `input` + `questions[]`; current model `gpt-6-luna`. citeturn21view1 | `choice` question takes explicit `choices[]` and returns a distribution. citeturn20view2 | **$0.10/M Decisions input**, no output charge. citeturn20view2 | Second comparison adapter |
| **Generic structured model** | Provider-specific | Convert each legal move to an enum/schema value. | Varies | Escape hatch, not MVP |

A current-version wrinkle is worth logging rather than hiding: TypeSafe's model page, as of 20 October 2026, lists **Jev 1.14 (`jev-1.14.0`) as the newest release from 14 October**, while its alias table currently says `jev-latest` points to stable 1.13 and `jev-preview` to 1.14. For reproducible matches, log the exact version returned by the API; for a public demo I would initially use the stable alias and add an environment switch for 1.14. citeturn21view0turn20view0

## Decision format, API contracts and guaranteed legality

The most important implementation choice is **never asking Jev to invent chess notation**.

Bad:

```text
Here is the board. What move do you want to play?
```

Good:

```text
Here is the board.
Here are all and only the legal moves.
Choose exactly one.
```

That is exactly what the TypeSafe `Choice` primitive is designed to do: the caller supplies a fixed option set; the model selects from it. citeturn20view1

### Compact model state

FEN should be the machine-canonical representation, but I would **not make Jev decode FEN alone**. The few extra tokens required for an eight-row board are negligible at current prices and remove unnecessary representational indirection.

For example:

```json
{
  "v": 1,
  "variant": "standard",
  "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
  "board": [
    "rnbqkbnr",
    "pppppppp",
    "........",
    "........",
    "....P...",
    "........",
    "PPPP.PPP",
    "RNBQKBNR"
  ],
  "turn": "black",
  "castling": "KQkq",
  "en_passant": "-",
  "halfmove_clock": 0,
  "fullmove_number": 1,
  "recent_san": ["e4"]
}
```

Lower-case pieces are Black and upper-case pieces White. FEN remains available for logs/replay and server reconstruction; the row array is there for the decision model.

I would feed only the most recent four to eight SAN plies rather than the entire game. The current position determines legal moves; recent history is useful as lightweight chess context. For exact repetition adjudication, however, the **rules layer** should keep the complete move history rather than depending on that truncated model context.

The legal candidates should use simple coordinate IDs:

```json
{
  "legal_moves": [
    {
      "id": "g8f6",
      "san": "Nf6",
      "from": "g8",
      "to": "f6",
      "piece": "n"
    },
    {
      "id": "b8c6",
      "san": "Nc6",
      "from": "b8",
      "to": "c6",
      "piece": "n"
    },
    {
      "id": "e7e5",
      "san": "e5",
      "from": "e7",
      "to": "e5",
      "piece": "p"
    }
  ]
}
```

Promotions naturally become distinct candidates such as `e7e8q`, `e7e8r`, `e7e8b` and `e7e8n`.

A compact JSON Schema for the internal representation can be:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["fen", "turn", "board", "legal_moves"],
  "properties": {
    "fen": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "turn": {
      "enum": ["white", "black"]
    },
    "board": {
      "type": "array",
      "minItems": 8,
      "maxItems": 8,
      "items": {
        "type": "string",
        "pattern": "^[prnbqkPRNBQK.]{8}$"
      }
    },
    "legal_moves": {
      "type": "array",
      "minItems": 1,
      "maxItems": 255,
      "uniqueItems": true,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "san", "from", "to", "piece"],
        "properties": {
          "id": {
            "type": "string",
            "pattern": "^[a-h][1-8][a-h][1-8][qrbn]?$"
          },
          "san": {
            "type": "string",
            "maxLength": 16
          },
          "from": {
            "type": "string",
            "pattern": "^[a-h][1-8]$"
          },
          "to": {
            "type": "string",
            "pattern": "^[a-h][1-8]$"
          },
          "piece": {
            "enum": ["p", "n", "b", "r", "q", "k"]
          },
          "promotion": {
            "enum": ["q", "r", "b", "n"]
          },
          "capture": {
            "enum": ["p", "n", "b", "r", "q"]
          }
        }
      }
    }
  }
}
```

The `255` cap reflects TypeSafe's current Choice option limit. citeturn20view1

### Jev decision call

TypeSafe documents the production System One endpoint as `POST https://api.typesafe.ai/v1/systemone`; authentication is server-side Bearer authentication, and a request contains `model`, `state` and a question map. citeturn20view1turn15search5

An abbreviated real request would look like this:

```json
{
  "model": "jev-latest",
  "state": {
    "game": "standard chess",
    "objective": "Play Black and maximise your chance of winning. Choose using only the supplied legal moves.",
    "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    "board": [
      "rnbqkbnr",
      "pppppppp",
      "........",
      "........",
      "....P...",
      "........",
      "PPPP.PPP",
      "RNBQKBNR"
    ],
    "turn": "black",
    "recent_san": ["e4"]
  },
  "questions": {
    "move": {
      "type": "choice",
      "instructions": "Which legal chess move should Black play next?",
      "criteria": {
        "a7a6": "a6 - pawn from a7 to a6",
        "a7a5": "a5 - pawn from a7 to a5",
        "b7b6": "b6 - pawn from b7 to b6",
        "b7b5": "b5 - pawn from b7 to b5",
        "c7c6": "c6 - pawn from c7 to c6",
        "c7c5": "c5 - pawn from c7 to c5",
        "d7d6": "d6 - pawn from d7 to d6",
        "d7d5": "d5 - pawn from d7 to d5",
        "e7e6": "e6 - pawn from e7 to e6",
        "e7e5": "e5 - pawn from e7 to e5",
        "f7f6": "f6 - pawn from f7 to f6",
        "f7f5": "f5 - pawn from f7 to f5",
        "g7g6": "g6 - pawn from g7 to g6",
        "g7g5": "g5 - pawn from g7 to g5",
        "h7h6": "h6 - pawn from h7 to h6",
        "h7h5": "h5 - pawn from h7 to h5",
        "b8a6": "Na6 - knight from b8 to a6",
        "b8c6": "Nc6 - knight from b8 to c6",
        "g8f6": "Nf6 - knight from g8 to f6",
        "g8h6": "Nh6 - knight from g8 to h6"
      }
    }
  }
}
```

The server then receives a response in the documented `Choice` form. The numbers below are **illustrative**, not measured Jev output:

```json
{
  "model": "jev-1.13.0",
  "answers": {
    "move": {
      "type": "choice",
      "choice": "c7c5",
      "probabilities": {
        "c7c5": 0.31,
        "e7e5": 0.25,
        "g8f6": 0.13,
        "e7e6": 0.09,
        "b8c6": 0.07
      },
      "confidence": 0.31
    }
  },
  "usage": {
    "input_tokens": 612,
    "output_tokens": 0
  }
}
```

TypeSafe's documented response includes the chosen option, per-option probabilities and confidence, as well as usage information. citeturn20view1turn15search5

The server should **not trust even this constrained response blindly**:

```ts
const selected = legalMoveById.get(result.selectedId);

if (!selected) {
  throw new InvalidProviderDecisionError(
    `Provider returned non-candidate move: ${result.selectedId}`
  );
}

const applied = chess.move({
  from: selected.from,
  to: selected.to,
  ...(selected.promotion
    ? { promotion: selected.promotion as "q" | "r" | "b" | "n" }
    : {}),
});

if (!applied) {
  throw new IllegalMoveInvariantError(result.selectedId);
}
```

The legal-move invariant is therefore:

```text
model output
    ∈
server-generated candidate IDs
    ∈
chess.js legal moves for authoritative position
```

There is no route by which the model can move a rook diagonally, castle through check or conjure a piece.

### Browser-to-server contract

For a casual MVP, sending the current FEN is enough. For a public build, I would spend an extra hour on a **signed stateless game state** so the server does not need a database and the browser cannot simply submit arbitrary positions.

Start game:

```http
POST /api/game
```

```json
{
  "provider": "jev",
  "human_colour": "white"
}
```

Response:

```json
{
  "game_id": "g_8d32f",
  "branch_id": "main",
  "fen": "start",
  "state_token": "signed-base64-state",
  "human_colour": "white"
}
```

Human move:

```http
POST /api/move
```

```json
{
  "game_id": "g_8d32f",
  "branch_id": "main",
  "state_token": "signed-base64-state",
  "move": {
    "from": "e2",
    "to": "e4"
  }
}
```

Response:

```json
{
  "human_move": {
    "id": "e2e4",
    "san": "e4"
  },
  "model_move": {
    "id": "c7c5",
    "san": "c5"
  },
  "fen": "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2",
  "state_token": "new-signed-base64-state",
  "decision": {
    "provider": "jev",
    "model": "jev-1.13.0",
    "selected_id": "c7c5",
    "confidence": 0.31,
    "alternatives": [
      { "id": "e7e5", "san": "e5", "probability": 0.25 },
      { "id": "g8f6", "san": "Nf6", "probability": 0.13 },
      { "id": "e7e6", "san": "e6", "probability": 0.09 }
    ]
  },
  "timing": {
    "decision_ms": 286,
    "total_ms": 302
  },
  "game": {
    "over": false
  }
}
```

The signed state can contain starting FEN + compact coordinate move history + game ID + branch ID + ply. Keeping the history, rather than just a FEN, means the server can reconstruct repetition-sensitive game state correctly. No database is needed until you add leaderboards.

### Exact move sequence

```mermaid
sequenceDiagram
    participant P as Player
    participant B as Browser / Phaser
    participant C as Client chess.js
    participant A as /api/move
    participant S as Server chess.js
    participant D as Decision adapter
    participant J as Jev

    P->>B: Move e2 → e4
    B->>C: Validate move
    C-->>B: Legal; animate e4

    B->>A: signed state + e2e4
    A->>A: Validate schema / token
    A->>S: Restore authoritative game
    S->>S: Validate + apply e2e4
    S->>S: Generate every legal Black move

    S->>D: board state + legal_moves[]
    D->>J: Choice(legal candidates)
    J-->>D: selected ID + probabilities

    D->>S: c7c5
    S->>S: Assert c7c5 ∈ legal_moves
    S->>S: Apply c7c5
    S-->>A: new position

    A-->>B: c5 + alternatives + new signed state
    B->>B: Animate c7 → c5
    B-->>P: Your turn

    opt What else would you have played?
        P->>B: Tap branch button
        B->>B: Restore pre-Jev position
        B->>B: Show ranked alternate arrows
        P->>B: Select e7e5
        B->>B: Create local branch from saved distribution
    end
```

Notice that the branch interaction requires **zero extra model latency** until play continues down the new branch.

### Mapping other decision providers

Cloudflare Clef-flash can consume essentially the same `state`/typed-question shape; the current Workers AI documentation describes it as a decision model returning a probability for every allowed option and exposes both a Workers binding and REST call. citeturn21view3

OpenAI's Decisions adapter instead maps the same internal candidates into an array:

```json
{
  "model": "gpt-6-luna",
  "input": "{\"game\":\"standard chess\",\"turn\":\"black\",\"board\":[\"rnbqkbnr\",\"pppppppp\",\"........\",\"........\",\"....P...\",\"........\",\"PPPP.PPP\",\"RNBQKBNR\"]}",
  "questions": [
    {
      "type": "choice",
      "name": "move",
      "instructions": "Which legal chess move should Black play next?",
      "choices": [
        {
          "value": "c7c5",
          "description": "c5 - pawn from c7 to c5"
        },
        {
          "value": "e7e5",
          "description": "e5 - pawn from e7 to e5"
        },
        {
          "value": "g8f6",
          "description": "Nf6 - knight from g8 to f6"
        }
      ]
    }
  ]
}
```

That follows the current official `choice` form: the Decisions API accepts a fixed list of values/descriptions and returns a typed answer with choice probabilities. It is currently in public beta, with `gpt-6-luna` the documented Decisions model. citeturn21view1turn20view2

This is why the **internal adapter contract is worth the thirty minutes it costs**. Nothing above the adapter needs to know whether options are called `criteria`, `choices`, or something else.

## Performance, latency, cost and branching concurrency

This game is unusually forgiving computationally. Chess rules and animation are local; the one potentially visible pause is the decision API.

TypeSafe has advertised Jev as a low-latency decision model, with published launch material reporting end-to-end responses on the order of roughly **70-500 ms** for its intended decision workloads. That should be treated as a provider-reported range, not as a Johannesburg application SLA. TypeSafe has also noted that its service location/network path can influence observed latency, so the actual app should measure from its deployed server rather than tuning animation around a marketing figure. citeturn12search0

Cloudflare's own launch benchmarking similarly reported very low latencies for its Clef family-particularly Clef-flash-and materially higher Jev numbers in the same benchmark. Those figures are useful evidence that an adapter comparison could be interesting, but they are **Cloudflare's benchmark under Cloudflare's test conditions**, not neutral guarantees. citeturn14view1

I would set these **engineering targets**, then instrument them rather than assuming they are met:

| Metric | Weekend target | Why |
|---|---:|---|
| Local piece selection/highlight | **< 50 ms** perceived | Must feel native. |
| `chess.js` move validation/generation | **< 5 ms p95** target | It should disappear into the frame budget; benchmark locally. |
| Board rendering | **60 fps target** | Simple 2D board gives plenty of headroom. |
| Player move animation | **160-220 ms** | Fast enough to feel responsive, slow enough to read. |
| Jev adapter request | **≤ 400 ms p50** | Desired "snappy" response. |
| Jev adapter request | **≤ 900 ms p95** | Still feels like a deliberate opponent rather than a chat bot. |
| Hard provider timeout | **2 seconds** | Do not let a dead request hold the board indefinitely. |
| Normal Jev throughput | **≥ 2 completed decisions/s serial** under good conditions | More than enough for human play. |
| Branch creation from saved probabilities | **< 50 ms** | No API call required. |
| Typical model request | **< 1,000 input tokens** target | Keeps cost trivial and context simple. |

The local figures are **targets, not claims about measured library performance**. They belong in your acceptance test.

The cost envelope is extremely comfortable. At the current Jev price of $0.042/M input tokens, even a deliberately conservative 1,000-token request is **$0.000042** per move. Forty Jev turns would therefore cost about **$0.00168** in model input. TypeSafe currently charges input tokens and makes outputs free. citeturn21view0

For the earlier 600-token assumption:

```text
Jev:
600 / 1,000,000 × $0.042
= $0.0000252 per Jev move

40 Jev moves:
40 × $0.0000252
= $0.001008 per full-length game
```

Cloudflare's current Clef-flash rate is $0.038/M input tokens with no Clef output-token charge, while OpenAI's Decisions endpoint with `gpt-6-luna` is $0.10/M input with no Decisions output charge. citeturn21view3turn20view2 Even the most expensive of those three examples is a fraction of a cent for an ordinary game under this payload assumption.

**The actual thing to worry about is not dollar cost; it is uncontrolled request count.**

TypeSafe states that limits are organisation-specific and measured both in requests per second and tokens per second; your current allowances live in its developer console, and excess requests receive `429` responses. Its SDKs may retry rate-limited requests automatically. citeturn20view0turn15search9 For a real-time game I would prefer a controlled HTTP adapter with a strict timeout and **at most one short retry**, rather than allowing exponential retry behaviour to make Jev appear to stare at the board for many seconds.

The expected request rate for ordinary human play is tiny. Suppose twenty people are simultaneously playing and each completes a human move every ten seconds:

```text
20 active games ÷ 10 seconds ≈ 2 decision requests/second
```

A hundred such active games would be approximately 10 requests/s. Whether that fits Jev is account-dependent because TypeSafe does not publish one universal RPS limit; use the value shown for your organisation. citeturn20view0

**Multiverse branching should be lazy, not fan-out.**

When Jev responds:

```text
pre_move_position = P
selected = c5
distribution = {
    c5: 0.31,
    e5: 0.25,
    Nf6: 0.13,
    ...
}
```

Store:

```text
P
├── c5    ← canonical branch
├── e5    ← alternate already known
├── Nf6   ← alternate already known
└── e6    ← alternate already known
```

No extra decision calls are necessary. Only when the player enters one of those timelines and makes their *next human move* do you need a new Jev call.

That gives you a visually impressive multiverse without multiplying the current turn's API spend or latency.

One nuance: repeatedly sending **the exact same state and candidates** to Jev is not necessarily a meaningful way to create alternate universes. The provider already returned its distribution. A much more honest UI is to expose its ranked alternatives directly. If later you specifically want stochastic worlds, sample from the returned distribution in your own branch policy and clearly label that as sampling, rather than pretending repeated identical calls reveal independent reasoning.

For bot-vs-bot mode later, add a simple semaphore:

```text
MAX_MODEL_CALLS_IN_FLIGHT = account-specific safe limit
```

and queue excess games. Do not let 100 spectator matches suddenly create hundreds of parallel requests.

## Security, correctness, testing and deployment

### Security model

**The model API key must never be present in browser JavaScript.** The browser calls your `/api/move`; only that endpoint calls TypeSafe, Cloudflare or OpenAI. Vercel supports encrypted environment values and write-only Secret values intended for API keys/tokens, while Cloudflare Workers exposes encrypted secret bindings for exactly this kind of credential. citeturn16search2turn16search6turn16search11

For a public demo, apply these controls before posting it:

| Control | Implementation |
|---|---|
| **Secret isolation** | `TYPESAFE_API_KEY`, etc. exist only in server-side environment/secrets. |
| **Same-origin API** | Browser talks only to `/api/*`; no public provider credential or proxy URL parameter. |
| **Strict body validation** | Reject unknown fields, invalid squares, oversized payloads and malformed state tokens. |
| **Server-side legal reconstruction** | Never trust client `legal_moves`. |
| **Move whitelist** | Provider result must exactly match one server-generated candidate ID. |
| **Signed state** | HMAC-sign game ID, branch, history and turn; reject tampered tokens. |
| **Rate limiting** | Per IP/session limits around `/api/move`; Cloudflare has a native Workers Rate Limiting API if deployed there. citeturn16search3 |
| **Request timeout** | Abort provider after ~2 s; no uncontrolled retry loop. |
| **Small request size** | An 8-16 KB maximum is ample for this protocol. |
| **No user prompt injection surface** | MVP model state is generated by application code, not arbitrary user chat text. |
| **Safe logging** | Log request ID, exact model version, latency, input-token count and selected move; never log credentials. |

The signed-state mechanism is optional for a private prototype but highly worthwhile if there will ever be a leaderboard. Without it, a player can simply manufacture a FEN in which they have nine queens and claim victory. With it, the server has a chain of legal state transitions without needing a database.

### Test plan

The most important acceptance assertion is brutally simple:

> **Across every test and live request, there exists no code path by which a Jev-selected move that is absent from the authoritative legal set reaches the board.**

`chess.js` has already done the heavy rules work and is extensively used/tested as a move generation and validation library, but this application still needs to test its own boundary code. citeturn20view5

**Unit tests** should cover:

- coordinate-ID generation and promotions;
- FEN/board-row serialisation;
- candidate-ID uniqueness;
- castling, including attacked transit squares;
- en passant;
- underpromotion to rook/bishop/knight;
- pins and moves that expose one's king;
- checkmate/stalemate with zero model request;
- fifty-move/draw-state handling;
- model response not in candidate set;
- provider timeout, `429`, malformed JSON and missing answer;
- exact adapter mapping for Jev, Clef and OpenAI fixtures.

**Integration tests** should exercise the complete flow:

```text
human legal move
→ server reconstruction
→ legal move generation
→ mocked provider chooses candidate
→ server revalidation
→ move execution
→ response FEN
→ browser reconstruction
```

Use fixtures where the mocked provider deliberately returns:

```json
{ "selectedId": "e2e8" }
```

or a valid-looking move belonging to the **previous** position. Both must fail closed.

**Property/fuzz testing** is especially valuable here. You do not need exotic AI fuzzing; fuzz the chess/model boundary.

A simple test can create thousands of reachable positions:

```ts
for (let game = 0; game < 10_000; game++) {
  const chess = new Chess();

  for (let ply = 0; ply < 300 && !chess.isGameOver(); ply++) {
    const legal = chess.moves({ verbose: true });

    // Convert exactly as production code does.
    const candidates = toDecisionCandidates(legal);

    // Pretend the model selected any one of them.
    const chosen =
      candidates[Math.floor(Math.random() * candidates.length)];

    // Production validator must always accept it.
    assert(candidateIds.has(chosen.id));

    // And chess.js must be able to apply the mapped move.
    chess.move({
      from: chosen.from,
      to: chosen.to,
      ...(chosen.promotion
        ? { promotion: chosen.promotion }
        : {}),
    });
  }
}
```

Then mutate inputs:

- delete candidate IDs;
- duplicate IDs;
- alter promotion suffixes;
- swap `from`/`to`;
- feed invalid FEN;
- corrupt the state signature;
- return a legal move from a different position;
- return empty provider answers.

Your invariant is not "Jev usually obeys". It is **"Jev is structurally incapable of causing an illegal move."**

On Sunday, manually test at minimum a narrow phone viewport, a typical Android/iOS browser, a laptop-sized viewport, resizing/orientation changes, backgrounding the tab and recovering from lost connectivity. Godot's documentation in particular notes that browser tabs may pause game processing while inactive; Phaser/browser code also needs to make clock handling robust to visibility changes rather than relying on a continuously running frame loop. citeturn20view4 Use wall-clock/monotonic elapsed timestamps to derive displayed clocks rather than decrementing them blindly once per animation frame.

### Deployment choices

| Platform | Best fit | Why here | Caveat |
|---|---|---|---|
| **Vercel** | Simplest TypeScript/Vite deployment | Static front-end plus a tiny request-driven server function; encrypted/write-only secret support. citeturn16search2turn16search6 | Clef requires external REST rather than a native Workers binding. |
| **Cloudflare Workers + static assets / Pages** | Best multi-provider experiment, especially Clef | Static assets + Worker API can live together; native Workers AI binding, secrets and route-level rate limiting are available. citeturn16search3turn16search11turn16search19 | Different runtime assumptions from ordinary Node packages should be tested early. |
| **Render** | Straightforward ordinary Node service | Good if you want a conventional always-running server and later persistent components. | More infrastructure than the stateless MVP needs. |
| **Fly.io** | Persistent server/WebSockets later | Attractive if future spectator modes, live tournaments or persistent connections justify a long-running app. | Again, unnecessary for the initial stateless move API. |

For **Jev-only MVP**, I would probably use **Vercel** if it is already familiar: Vite build plus one serverless endpoint is hard to beat for speed.

For **Jev-vs-Clef-vs-OpenAI experimentation**, I would lean **Cloudflare Workers** because Clef-flash is a first-class Workers AI model, while TypeSafe/OpenAI can still be called over HTTP. Cloudflare also exposes a native rate-limiting binding that is unusually convenient for putting a public model-powered toy on the internet. citeturn21view3turn16search3

Do **not** add a database for the MVP. Branches can live in browser memory/local storage. Signed state makes gameplay stateless on the server. Add durable storage only when a feature-leaderboards, shared replay URLs, persistent accounts-actually requires it.

## Weekend sprint and stretch roadmap

The coming weekend is **Friday 23 October through Sunday 25 October 2026**. The schedule below intentionally puts a playable game ahead of aesthetics and secondary providers.

| Timebox | Work | Exit condition / deliverable |
|---|---|---|
| **Fri 18:00-19:00** | Vite + TS + Phaser + chess.js scaffold; board coordinates; assets. | Board loads locally and scales correctly. |
| **Fri 19:00-21:00** | Human move interaction, legal-square highlights, drag/tap, promotion, turn state. | You can play both sides manually with legal rules. |
| **Fri 21:00-22:00** | Server `/api/move`; shared schemas; mocked decision adapter. | Browser can submit a player move and receive a mocked legal bot move. |
| **Fri 22:00-23:00** | Real Jev adapter and candidate serialisation. | **Milestone: Human vs Jev works end-to-end.** |
| **Sat 09:00-11:00** | Harden authoritative server validation; game-over conditions; provider errors. | Jev cannot cause an illegal move. |
| **Sat 11:00-13:00** | Piece/capture/check animations; move history; model thinking state. | Game starts to feel like a product. |
| **Sat 14:00-16:00** | Mobile layout, tap controls, resize/orientation, clocks. | Comfortable phone play. |
| **Sat 16:00-18:00** | Save complete Jev distributions; alternate-future branch model. | **"What else would you have played?" works.** |
| **Sat 18:00-19:00** | Telemetry: latency, provider/model version, tokens, errors. | Real performance/cost data visible locally. |
| **Sun 09:00-11:00** | Unit + integration + random-position/fuzz tests. | Zero illegal transitions in test suite. |
| **Sun 11:00-12:30** | Signed state, request limits, origin/secret hardening. | Safe enough for a public demo. |
| **Sun 12:30-14:00** | Deploy staging; phone/laptop cross-browser checks. | Public URL playable. |
| **Sun 14:00-16:00** | Visual polish, sounds, branch arrows, loading/error states. | Shareable rather than merely functional. |
| **Sun 16:00-17:00** | README, architecture graphic, short screen recording/GIF. | Someone understands the project in 20 seconds. |
| **Sun 17:00-18:00** | Bug-only freeze; no new features. | **Production deployment.** |

```mermaid
gantt
    title Player vs Jev - weekend sprint
    dateFormat YYYY-MM-DD HH:mm
    axisFormat %a %H:%M

    section Friday
    Scaffold + board             :a1, 2026-10-23 18:00, 1h
    Chess interaction            :a2, after a1, 2h
    API + mock adapter           :a3, after a2, 1h
    Real Jev integration         :crit, a4, after a3, 1h

    section Saturday
    Authoritative legality       :crit, b1, 2026-10-24 09:00, 2h
    Animations + history         :b2, after b1, 2h
    Mobile + clocks              :b3, 2026-10-24 14:00, 2h
    Multiverse branching         :crit, b4, after b3, 2h
    Telemetry                    :b5, after b4, 1h

    section Sunday
    Unit + fuzz tests            :crit, c1, 2026-10-25 09:00, 2h
    Security hardening           :c2, after c1, 1.5h
    Deploy + device QA           :crit, c3, after c2, 1.5h
    Visual polish                :c4, after c3, 2h
    README + demo capture        :c5, after c4, 1h
    Bug-fix freeze               :crit, c6, after c5, 1h
```

The ordering matters. By **23:00 Friday**, there should already be an ugly but genuine Player-vs-Jev game. If that milestone is missed, cut visual work rather than allowing architecture work to consume Saturday.

The stretch goals should be ruthlessly prioritised:

| Priority | Stretch feature | Why it deserves that priority | Approx. incremental scope |
|---|---|---|---:|
| **First** | **Stockfish post-game comparison** | Creates an immediately understandable experiment: "Jev chose this; Stockfish preferred that." Keep Stockfish out of live Jev decision input. Official Stockfish is a strong UCI analysis engine, and browser/WASM builds exist. citeturn15search2turn15search23 | 2-4 h |
| **Second** | **Jev vs Clef vs OpenAI Decisions** | Adapter layer makes it cheap, and the three systems all expose fixed-choice decision semantics. citeturn20view1turn21view3turn21view1 | 1-3 h/provider |
| **Third** | **Model-vs-model arena** | Visually fun and good for demos: Jev White vs Clef Black, or same model from both sides. | 2-3 h |
| **Fourth** | **Shareable branch/replay URLs** | Makes "look what Jev did here" naturally viral. Store PGN/branch or compact signed state. | 2-4 h |
| **Fifth** | **Stockfish strength score** | Evaluate Jev's moves after the fact: centipawn loss, blunders, tactical misses. | 3-5 h |
| **Sixth** | **Leaderboards** | "Fastest mate against Jev", "fewest moves to win", provider win rates. Requires durable storage and abuse/cheat decisions. | 4-8 h |
| **Later** | **Live tournament wall** | Jev/Clef/Decisions/other models playing simultaneously, with spectators jumping between boards. | Separate project |

The particularly good follow-up is **Stockfish as a commentator, never as Jev's hidden brain**. After a Jev move has irrevocably been chosen, run Stockfish in a Web Worker and reveal an evaluation such as:

```text
Jev played:        ...g5?!
Jev preference:    #1 of 29 legal moves
Stockfish rank:    #23
Evaluation swing:  -1.7
```

That converts the game into a real behavioural experiment without contaminating Jev's decision. Stockfish's official project is explicitly designed to analyse chess positions and compute strong moves, which makes this a natural post-hoc benchmark. citeturn15search2

The model-vs-model version then falls out of the same interface:

```text
                    DecisionAdapter
                         │
          ┌──────────────┼───────────────┐
          │              │               │
        Jev          Clef-flash       Decisions
          │              │               │
          └──────────────┼───────────────┘
                         │
                   legal_moves[]
                         │
                      chess.js
```

And that is ultimately why this project is worth doing rather than building another generic "AI chess bot". The architecture turns chess into a **clean live decision laboratory**: every model receives the same observable state, every model receives exactly the same legal action space, the rules engine prevents hallucinated actions, and the probability distribution lets the player literally walk through decisions the model did not make.

The weekend version only needs one sentence on the landing page:

> **Jev can choose any move it wants. We just don't let it cheat.**
