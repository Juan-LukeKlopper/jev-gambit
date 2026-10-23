/**
 * The oracle client (CHESS-P2-008).
 *
 * Spawns ONE `python3` process running `oracle.py` and speaks the
 * line-delimited JSON protocol with it. python-chess is the independent
 * ground truth; this client only translates. The process is started once per
 * test run and shut down afterwards.
 *
 * When python3 + python-chess are unavailable the suite reports every test as
 * explicitly skipped with the marker `skipped-oracle-missing`; setting
 * `REQUIRE_ORACLE=1` turns a missing oracle into a hard failure instead.
 */

import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

/** Directory of the running module, used to locate the python script. */
export const ORACLE_DIR = new URL('.', import.meta.url).pathname;

export interface PredictionRepetition {
  readonly occurrences: number;
  readonly threefold: boolean;
  readonly fivefold: boolean;
  readonly claimableFifty: boolean;
  readonly outcome: {
    readonly termination: string;
    readonly winner: string | null;
    readonly dualInsufficientStalemate?: boolean;
  } | null;
}

interface PendingRequest {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (reason: Error) => void;
}

export interface Oracle {
  /** The fully legal move set of a FEN, as UCI identifiers, sorted. */
  legal(fen: string): Promise<string[]>;
  /** The FEN after applying a UCI move list (FIDE-legal en-passant field). */
  fen(fen: string, uciMoves: readonly string[]): Promise<string>;
  /** Leaf nodes at `depth` for a FEN. `depth` is capped by the python oracle. */
  perft(fen: string, depth: number): Promise<number>;
  /** Occurrences, claim facts and outcome of a line replayed from a FEN. */
  repetition(fen: string, uciMoves: readonly string[]): Promise<PredictionRepetition>;
  /** A malformed request, to check the oracle's own error path. */
  brokenRequest(fen: string, op: string): Promise<string>;
  /**
   * Send a raw protocol request and return the raw answer.
   *
   * The escape hatch for protocol-level checks (unknown operations, the
   * perft depth cap) that the typed helpers above do not expose. The
   * response is returned as it came off the wire, so a refusal is data and
   * not an exception.
   */
  raw(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Terminate the python process. */
  stop(): Promise<void>;
}

export interface OracleStart {
  readonly oracle: Oracle;
}

const REQUEST_TIMEOUT_MS = 120_000;

/**
 * The python interpreter the oracle runs under.
 *
 * `ORACLE_PYTHON3` exists so a host without `python3` on the PATH can point
 * at one. It is read on every call, so a test may change it before starting
 * the oracle.
 */
export function oraclePythonBin(): string {
  return process.env.ORACLE_PYTHON3 ?? 'python3';
}

/**
 * Start the oracle. Returns `null` when python3 + python-chess are not
 * available; `requiresOracle` then decides between a visible skip and a
 * thrown hard error.
 */
export function startOracle(options?: { requireOracle?: boolean }): OracleStart | null {
  const requireOracle = options?.requireOracle ?? process.env.REQUIRE_ORACLE === '1';
  const pythonBin = oraclePythonBin();
  const scriptPath = join(ORACLE_DIR, 'oracle.py');

  const probe = spawnSync(pythonBin, ['-c', 'import chess; print(chess.__version__)']);
  if (probe.error !== undefined || probe.status !== 0) {
    const reason =
      probe.error?.message ??
      (probe.stderr === null ? 'unknown' : probe.stderr.toString().trim().split('\n')[0]);
    if (requireOracle) {
      throw new Error(`REQUIRE_ORACLE=1 but the oracle is unavailable (${pythonBin}): ${reason}`);
    }
    return null;
  }

  const child = spawn(pythonBin, [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  const pending: Map<number, PendingRequest> = new Map();
  let buffer = '';
  let nextId = 1;
  let failure: Error | null = null;

  const rejectAll = (reason: Error): void => {
    for (const entry of pending.values()) {
      entry.reject(reason);
    }
    pending.clear();
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (line.length === 0) {
        continue;
      }
      let response: Record<string, unknown>;
      try {
        response = JSON.parse(line) as Record<string, unknown>;
      } catch (error) {
        rejectAll(new Error(`oracle produced non-JSON output: ${String(error)} — ${line}`));
        return;
      }
      const id = typeof response.id === 'number' ? response.id : null;
      if (id === null) {
        rejectAll(new Error(`oracle answered without an id: ${line}`));
        return;
      }
      const waiter = pending.get(id);
      if (waiter === undefined) {
        rejectAll(new Error(`oracle answered for unknown id ${String(id)}: ${line}`));
        return;
      }
      pending.delete(id);
      waiter.resolve(response);
    }
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', () => {
    // stderr accompanies crashes only; collected for the failure message.
  });

  child.on('error', (error: Error) => {
    failure = new Error(`oracle process failed: ${error.message}`);
    rejectAll(failure);
  });

  child.on('exit', (code) => {
    if (failure === null) {
      failure = new Error(`oracle exited unexpectedly with code ${String(code)}`);
    }
    rejectAll(failure);
  });

  const request = (payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const id = nextId;
    nextId += 1;
    const line = JSON.stringify({ id, ...payload }) + '\n';
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`oracle request ${id} timed out: ${line.trim()}`));
      }, REQUEST_TIMEOUT_MS);
      const settle = (value: Record<string, unknown>): void => {
        clearTimeout(timer);
        resolve(value);
      };
      const settleError = (reason: Error): void => {
        clearTimeout(timer);
        reject(reason);
      };
      pending.set(id, { resolve: settle, reject: settleError });
      if (failure !== null) {
        pending.delete(id);
        settleError(failure);
        return;
      }
      child.stdin?.write(line, (error) => {
        if (error !== undefined && error !== null) {
          pending.delete(id);
          settleError(new Error(`could not write to the oracle: ${error.message}`));
        }
      });
    });
  };

  const unwrap = async (payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const response = await request(payload);
    if (response.ok === true) {
      return response;
    }
    throw new Error(`oracle refused ${String(payload.op)}: ${String(response.error)}`);
  };

  const oracle: Oracle = {
    async legal(fen: string): Promise<string[]> {
      const response = await unwrap({ op: 'legal', fen });
      return response.moves as string[];
    },

    async fen(fen: string, uciMoves: readonly string[]): Promise<string> {
      const response = await unwrap({ op: 'fen', fen, uciMoves: [...uciMoves] });
      return response.fen as string;
    },

    async perft(fen: string, depth: number): Promise<number> {
      const response = await unwrap({ op: 'perft', fen, depth });
      return response.nodes as number;
    },

    async repetition(fen: string, uciMoves: readonly string[]): Promise<PredictionRepetition> {
      const response = await unwrap({ op: 'repetition', fen, uciMoves: [...uciMoves] });
      const occurrences = response.occurrences;
      return {
        occurrences: typeof occurrences === 'number' ? occurrences : -1,
        threefold: response.threefold === true,
        fivefold: response.fivefold === true,
        claimableFifty: response.claimableFifty === true,
        outcome: (response.outcome as PredictionRepetition['outcome']) ?? null,
      };
    },

    async brokenRequest(fen: string, op: string): Promise<string> {
      const response = await request({ op, fen });
      return response.ok === true ? 'unexpectedly ok' : String(response.error);
    },

    async raw(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
      return request(payload);
    },

    async stop(): Promise<void> {
      return new Promise((resolve) => {
        if (child.exitCode !== null || child.killed) {
          resolve();
          return;
        }
        child.on('close', () => resolve());
        child.kill();
      });
    },
  };

  return { oracle };
}
