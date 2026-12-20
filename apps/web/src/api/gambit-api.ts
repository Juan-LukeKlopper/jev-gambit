/**
 * The application-facing API surface.
 *
 * The app is written against this small interface, not against a particular
 * transport. Two implementations exist:
 *
 *  - `ApiClient` - the same-origin Worker API used by the hosted server build
 *    and the full test suite;
 *  - `StaticGambitApi` - the browser-only BYOK build: rules, game state and
 *    the deterministic mock live in the page, and a single keyless relay
 *    forwards Jev requests to TypeSafe.
 */

import type {
  BranchRequest,
  BranchResponse,
  Color,
  CreateGameResponse,
  GameStateResponse,
  JevStyle,
  MoveRequest,
  MoveResponse,
  ProviderId,
  ProvidersResponse,
  VisitorCredential,
} from '@jevs-gambit/contracts';

/** The body of a `createGame` request. */
export interface CreateGameInput {
  readonly provider: ProviderId;
  readonly humanColor?: Color;
  /** How Jev should play; the server defaults to `balanced`. */
  readonly style?: JevStyle;
  readonly credential?: VisitorCredential;
}

/** A resignation request. */
export interface ResignRequest {
  readonly gameId: string;
  readonly branchId: string;
  readonly sessionToken: string;
}

/** A game-state read. */
export interface GameStateQuery {
  readonly gameId: string;
  readonly branchId: string;
  readonly sessionToken: string;
}

/** How a client implements the game API. */
export interface GambitApi {
  /** 'server' for the Worker API; 'static' for the browser-only BYOK build. */
  readonly mode: 'server' | 'static';

  /** List the providers this deployment offers. */
  providers(): Promise<ProvidersResponse>;

  /** Start a game. */
  createGame(request: CreateGameInput): Promise<CreateGameResponse>;

  /** Play a human move and receive the model's reply. */
  submitMove(request: MoveRequest): Promise<MoveResponse>;

  /** Fork a branch from an alternative the model considered. */
  branch(request: BranchRequest): Promise<BranchResponse>;

  /** Resign a game. */
  resign(request: ResignRequest): Promise<GameStateResponse>;

  /** Read the current state of a branch. */
  gameState(query: GameStateQuery): Promise<GameStateResponse>;
}
