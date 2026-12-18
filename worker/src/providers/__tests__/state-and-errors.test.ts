/**
 * The provider-facing description of a position, and the typed failures.
 *
 * These modules are the seam between the server's own view of a position and
 * what a provider is told. Two properties matter and are pinned here:
 *
 *  - the description of a move must be readable by a model that has never
 *    seen a move identifier, so every kind of move (promotion, capture, en
 *    passant, castling) is described in words;
 *  - an error message must never become a channel: untrusted text is
 *    reduced to a safe token or dropped entirely.
 */

import { ProviderError, type LegalMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  CHOICE_QUESTION_ID,
  filterProbabilities,
  parseChoiceModelOutput,
  selectCandidate,
} from '../choice.js';
import { resolveCredential } from '../credentials.js';
import {
  describeIssues,
  invalidModelError,
  invalidSelectionError,
  isProviderError,
  malformedResponseError,
  notConfiguredError,
  providerError,
  safeToken,
  unusableCandidateSetError,
} from '../errors.js';
import { logProviderEvent } from '../log.js';
import { CLEF_MODELS, resolveConfiguredModel, resolveModel } from '../models.js';
import {
  buildChoices,
  buildCriteria,
  buildInstructions,
  buildJevCriteria,
  buildStatePayload,
  countMaterial,
  describeMove,
  moveCriteria,
  renderStateText,
} from '../state.js';
import { CANDIDATE_IDS, TEST_CANDIDATES, TEST_POSITION } from '../fixtures/common.js';

/** A promotion move. */
const PROMOTION: LegalMove = {
  id: 'a7a8q',
  san: 'a8=Q',
  from: 'a7',
  to: 'a8',
  piece: 'p',
  promotion: 'q',
  flags: ['p'],
};

/** A capture move. */
const CAPTURE: LegalMove = {
  id: 'd8h4',
  san: 'Qxh4',
  from: 'd8',
  to: 'h4',
  piece: 'q',
  capture: 'p',
};

/** An en passant capture. */
const EN_PASSANT: LegalMove = {
  id: 'e5d6',
  san: 'exd6',
  from: 'e5',
  to: 'd6',
  piece: 'p',
  flags: ['e'],
};

/** A kingside castling move. */
const CASTLING: LegalMove = {
  id: 'e1g1',
  san: 'O-O',
  from: 'e1',
  to: 'g1',
  piece: 'k',
  flags: ['K'],
};

/** A queenside castling move. */
const QUEENSIDE_CASTLING: LegalMove = {
  id: 'e1c1',
  san: 'O-O-O',
  from: 'e1',
  to: 'c1',
  piece: 'k',
  flags: ['Q'],
};

/** A checking capture. */
const CHECK: LegalMove = {
  id: 'c4f7',
  san: 'Bxf7+',
  from: 'c4',
  to: 'f7',
  piece: 'b',
  capture: 'p',
};

/** A mating capture. */
const CHECKMATE: LegalMove = {
  id: 'h5f7',
  san: 'Qxf7#',
  from: 'h5',
  to: 'f7',
  piece: 'q',
  capture: 'p',
};

describe('the structured state payload', () => {
  it('carries the named position facts without a duplicate FEN encoding', () => {
    const payload = buildStatePayload(TEST_POSITION);

    expect(payload).toEqual({
      sideToMove: 'black',
      inCheck: false,
      board: TEST_POSITION.board,
      boardLegend: 'rank 8 first, files a to h; uppercase = White, lowercase = Black, . = empty',
      castlingRights: {
        white: { kingside: true, queenside: true },
        black: { kingside: true, queenside: true },
      },
      enPassantTarget: 'e3',
      moveNumber: 1,
      halfmoveClock: 0,
      recentMoves: ['e4'],
      material: {
        white: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
        black: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
      },
    });
    expect('fen' in payload).toBe(false);
  });

  it('maps missing castling and en passant to explicit empty values', () => {
    const payload = buildStatePayload({
      ...TEST_POSITION,
      castling: 'Kq',
      enPassant: '-',
      inCheck: true,
    });

    expect(payload.castlingRights).toEqual({
      white: { kingside: true, queenside: false },
      black: { kingside: false, queenside: true },
    });
    expect(payload.enPassantTarget).toBeNull();
    expect(payload.inCheck).toBe(true);
  });

  it('defaults check status to false when the state does not carry it', () => {
    const { inCheck: _inCheck, ...withoutCheck } = TEST_POSITION;

    expect(buildStatePayload(withoutCheck).inCheck).toBe(false);
  });

  it('counts both sides’ material from the board without counting kings', () => {
    expect(countMaterial(TEST_POSITION.board)).toEqual({
      white: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
      black: { pawns: 8, knights: 2, bishops: 2, rooks: 2, queens: 1 },
    });

    expect(countMaterial(Array.from({ length: 8 }, () => '........'))).toEqual({
      white: { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 },
      black: { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 },
    });
  });
});

describe('the text rendering of the position', () => {
  it('names the game, the side to move, the board and the computed facts', () => {
    const text = renderStateText(TEST_POSITION);

    expect(text).toContain('Game: standard chess.');
    expect(text).toContain('Side to move: black.');
    expect(text).toContain('Side to move in check: no.');
    expect(text).toContain(
      'Board (rank 8 first, uppercase = White, lowercase = Black, . = empty):',
    );
    expect(text).toContain('rnbqkbnr');
    expect(text).not.toContain('FEN');
    expect(text).toContain(
      'Castling rights: White kingside, White queenside, Black kingside, Black queenside',
    );
    expect(text).toContain('En passant target: e3');
    expect(text).toContain('Move number: 1');
    expect(text).toContain('Halfmove clock: 0');
    expect(text).toContain('White 8 pawns, 2 knights, 2 bishops, 2 rooks, 1 queen');
    expect(text).toContain('Black 8 pawns, 2 knights, 2 bishops, 2 rooks, 1 queen');
  });

  it('says that there are no castling rights, en passant or check when there are none', () => {
    const text = renderStateText({ ...TEST_POSITION, castling: '', enPassant: '-' });

    expect(text).toContain('Castling rights: none');
    expect(text).toContain('En passant target: none');
    expect(text).toContain('Side to move in check: no.');
  });

  it('reports check when the side to move is in check', () => {
    expect(renderStateText({ ...TEST_POSITION, inCheck: true })).toContain(
      'Side to move in check: yes.',
    );
  });

  it('lists the recent moves when there are any', () => {
    expect(renderStateText(TEST_POSITION)).toContain('Recent moves (SAN): e4');
  });

  it('lists no recent moves when there are none', () => {
    const text = renderStateText({ ...TEST_POSITION, recentSan: [] });

    expect(text).not.toContain('Recent moves');
  });
});

describe('the instructions', () => {
  it('asks White for its move', () => {
    expect(buildInstructions({ ...TEST_POSITION, turn: 'white' })).toBe(
      'Which legal chess move is strongest for White?',
    );
  });

  it('asks Black for its move', () => {
    expect(buildInstructions({ ...TEST_POSITION, turn: 'black' })).toBe(
      'Which legal chess move is strongest for Black?',
    );
  });

  it('changes the single judgment for each style', () => {
    expect(buildInstructions(TEST_POSITION, 'balanced')).toBe(
      'Which legal chess move is strongest for Black?',
    );
    expect(buildInstructions(TEST_POSITION, 'defensive')).toBe(
      'Which legal chess move is the safest and most defensive for Black?',
    );
    expect(buildInstructions(TEST_POSITION, 'aggressive')).toBe(
      'Which legal chess move is the strongest attacking move for Black?',
    );
    expect(
      new Set(
        (['balanced', 'defensive', 'aggressive'] as const).map((style) =>
          buildInstructions(TEST_POSITION, style),
        ),
      ).size,
    ).toBe(3);
  });

  it('stays a direct question without prompt preamble or output-format instructions', () => {
    for (const style of ['balanced', 'defensive', 'aggressive'] as const) {
      const instructions = buildInstructions(TEST_POSITION, style);
      expect(instructions.endsWith('?')).toBe(true);
      expect(instructions).not.toContain('Choose exactly one');
      expect(instructions).not.toContain('Consider');
      expect(instructions).not.toContain('options are');
    }
  });
});

describe('describeMove', () => {
  it('names the piece and the squares', () => {
    const first = TEST_CANDIDATES[0];
    expect(first).toBeDefined();

    expect(describeMove(first ?? PROMOTION)).toBe('c5 — pawn from c7 to c5');
  });

  it('names the piece it promotes to', () => {
    expect(describeMove(PROMOTION)).toBe('a8=Q — pawn from a7 to a8, promoting to queen');
  });

  it('names the piece it captures', () => {
    expect(describeMove(CAPTURE)).toBe('Qxh4 — queen from d8 to h4, capturing pawn');
  });

  it('calls an en passant capture by its name and captured piece', () => {
    expect(describeMove(EN_PASSANT)).toBe('exd6 — pawn from e5 to d6, capturing pawn en passant');
  });

  it('names the side when castling', () => {
    expect(describeMove(CASTLING)).toBe('O-O — king from e1 to g1, castling kingside');
    expect(describeMove(QUEENSIDE_CASTLING)).toBe('O-O-O — king from e1 to c1, castling queenside');
  });

  it('names a check and a checkmate', () => {
    expect(describeMove(CHECK)).toBe('Bxf7+ — bishop from c4 to f7, capturing pawn, check');
    expect(describeMove(CHECKMATE)).toBe('Qxf7# — queen from h5 to f7, capturing pawn, checkmate');
  });

  it('says nothing extra for a quiet move', () => {
    const second = TEST_CANDIDATES[1];
    expect(second).toBeDefined();

    expect(describeMove(second ?? PROMOTION)).toBe('e5 — pawn from e7 to e5');
  });
});

describe('the structured move criteria', () => {
  it('describes every fact of a quiet move', () => {
    expect(moveCriteria(TEST_CANDIDATES[0] ?? PROMOTION)).toEqual({
      san: 'c5',
      piece: 'pawn',
      from: 'c7',
      to: 'c5',
    });
  });

  it('describes promotion, capture, en passant, castling, check and checkmate', () => {
    expect(moveCriteria(PROMOTION)).toEqual({
      san: 'a8=Q',
      piece: 'pawn',
      from: 'a7',
      to: 'a8',
      promotion: 'queen',
    });
    expect(moveCriteria(CAPTURE)).toEqual({
      san: 'Qxh4',
      piece: 'queen',
      from: 'd8',
      to: 'h4',
      capture: true,
      capturedPiece: 'pawn',
    });
    expect(moveCriteria(EN_PASSANT)).toEqual({
      san: 'exd6',
      piece: 'pawn',
      from: 'e5',
      to: 'd6',
      capture: true,
      capturedPiece: 'pawn',
      enPassant: true,
    });
    expect(moveCriteria(CASTLING)).toEqual({
      san: 'O-O',
      piece: 'king',
      from: 'e1',
      to: 'g1',
      castling: 'kingside',
    });
    expect(moveCriteria(QUEENSIDE_CASTLING)).toEqual({
      san: 'O-O-O',
      piece: 'king',
      from: 'e1',
      to: 'c1',
      castling: 'queenside',
    });
    expect(moveCriteria(CHECK)).toEqual({
      san: 'Bxf7+',
      piece: 'bishop',
      from: 'c4',
      to: 'f7',
      capture: true,
      capturedPiece: 'pawn',
      check: true,
    });
    expect(moveCriteria(CHECKMATE)).toEqual({
      san: 'Qxf7#',
      piece: 'queen',
      from: 'h5',
      to: 'f7',
      capture: true,
      capturedPiece: 'pawn',
      check: true,
      checkmate: true,
    });
  });

  it('builds structured criteria keyed by the move identifier', () => {
    const criteria = buildJevCriteria(TEST_POSITION, TEST_CANDIDATES);

    expect(Object.keys(criteria).sort()).toEqual([...CANDIDATE_IDS].sort());
    for (const move of TEST_CANDIDATES) {
      expect(criteria[move.id]).toEqual(moveCriteria(move));
    }
  });

  it('orders options deterministically for the position, independent of input order', () => {
    const forward = Object.keys(buildJevCriteria(TEST_POSITION, TEST_CANDIDATES));
    const backward = Object.keys(buildJevCriteria(TEST_POSITION, [...TEST_CANDIDATES].reverse()));

    expect(backward).toEqual(forward);
    expect(Object.keys(buildJevCriteria(TEST_POSITION, TEST_CANDIDATES))).toEqual(forward);
  });
});

describe('the criteria map and the choices array', () => {
  it('keys the string criteria by the move identifier', () => {
    const criteria = buildCriteria(TEST_CANDIDATES);

    expect(Object.keys(criteria)).toEqual(TEST_CANDIDATES.map((move) => move.id));
    expect(criteria.c7c5).toBe('c5 — pawn from c7 to c5');
  });

  it('offers the choices with the identifier as the value', () => {
    const choices = buildChoices(TEST_CANDIDATES);

    expect(choices).toHaveLength(TEST_CANDIDATES.length);
    expect(choices[0]).toEqual({ value: 'c7c5', description: 'c5 — pawn from c7 to c5' });
  });
});

describe('parseChoiceModelOutput', () => {
  it('reads a well-formed model output', () => {
    const parsed = parseChoiceModelOutput(
      {
        model: 'jev-1.13.0',
        answers: {
          [CHOICE_QUESTION_ID]: {
            type: 'choice',
            choice: 'c7c5',
            confidence: 0.31,
            probabilities: { c7c5: 0.31 },
          },
        },
        usage: { input_tokens: 612, output_tokens: 20 },
      },
      'jev',
    );

    expect(parsed.choice).toBe('c7c5');
    expect(parsed.confidence).toBe(0.31);
    expect(parsed.probabilities).toEqual({ c7c5: 0.31 });
    expect(parsed.model).toBe('jev-1.13.0');
    expect(parsed.inputTokens).toBe(612);
    expect(parsed.outputTokens).toBe(20);
  });

  it('refuses a body that does not match the documented shape', () => {
    expect(() => parseChoiceModelOutput({ nonsense: true }, 'jev')).toThrow(ProviderError);
  });

  it('refuses a body that is not an object', () => {
    expect(() => parseChoiceModelOutput('a string', 'jev')).toThrow(ProviderError);
  });

  it('refuses a model output with no answer for the question', () => {
    expect(() =>
      parseChoiceModelOutput({ answers: { other: { type: 'choice', choice: 'c7c5' } } }, 'jev'),
    ).toThrow(ProviderError);
  });

  it('refuses an answer that is not a choice', () => {
    expect(() =>
      parseChoiceModelOutput(
        { answers: { [CHOICE_QUESTION_ID]: { type: 'choice', choice: 42 } } },
        'jev',
      ),
    ).toThrow(ProviderError);
  });
});

describe('selectCandidate', () => {
  it('returns a choice that was offered', () => {
    expect(selectCandidate('c7c5', new Set(['c7c5', 'e7e5']), 'jev')).toBe('c7c5');
  });

  it('refuses a choice that was not offered', () => {
    expect(() => selectCandidate('h7h5', new Set(['c7c5']), 'jev')).toThrow(ProviderError);
  });
});

describe('filterProbabilities', () => {
  it('reports no distribution when there is none', () => {
    expect(filterProbabilities(undefined, new Set(['c7c5']))).toBeUndefined();
  });

  it('keeps only the probabilities of the offered moves', () => {
    const filtered = filterProbabilities({ c7c5: 0.3, h7h5: 0.7 }, new Set(['c7c5']));

    expect(filtered).toEqual({ c7c5: 0.3 });
  });

  it('reports no distribution when none of the entries were offered', () => {
    expect(filterProbabilities({ h7h5: 0.7 }, new Set(['c7c5']))).toBeUndefined();
  });
});

describe('resolveCredential', () => {
  const context = {
    requestId: 'req-1',
    signal: new AbortController().signal,
    timeoutMs: 1_000,
    model: 'jev-latest',
  };

  it('uses the application credential when the visitor has none', () => {
    const resolved = resolveCredential('jev', context, {
      applicationApiKey: 'app-key',
      apiKeyEnvVar: 'TYPESAFE_API_KEY',
    });

    expect(resolved).toEqual({ apiKey: 'app-key', accountId: undefined });
  });

  it('prefers the visitor’s own credential', () => {
    const resolved = resolveCredential(
      'jev',
      { ...context, credential: { provider: 'jev', apiKey: ' visitor-key ' } },
      { applicationApiKey: 'app-key', apiKeyEnvVar: 'TYPESAFE_API_KEY' },
    );

    expect(resolved.apiKey).toBe('visitor-key');
  });

  it('carries the visitor’s account identifier', () => {
    const resolved = resolveCredential(
      'clef',
      { ...context, credential: { provider: 'clef', apiKey: 'visitor-key', accountId: 'acct-1' } },
      { applicationApiKey: undefined, apiKeyEnvVar: 'CLOUDFLARE_API_TOKEN' },
    );

    expect(resolved).toEqual({ apiKey: 'visitor-key', accountId: 'acct-1' });
  });

  it('refuses a visitor’s credential that was issued for another provider', () => {
    expect(() =>
      resolveCredential(
        'jev',
        { ...context, credential: { provider: 'openai', apiKey: 'visitor-key' } },
        { applicationApiKey: 'app-key', apiKeyEnvVar: 'TYPESAFE_API_KEY' },
      ),
    ).toThrow(ProviderError);
  });

  it('refuses when neither source has a credential', () => {
    expect(() =>
      resolveCredential('jev', context, {
        applicationApiKey: undefined,
        apiKeyEnvVar: 'TYPESAFE_API_KEY',
      }),
    ).toThrow(ProviderError);
  });

  it('refuses when the deployment has no account identifier', () => {
    expect(() =>
      resolveCredential('clef', context, {
        applicationApiKey: 'app-token',
        apiKeyEnvVar: 'CLOUDFLARE_API_TOKEN',
        accountIdEnvVar: 'CLOUDFLARE_ACCOUNT_ID',
      }),
    ).toThrow(ProviderError);
  });
});

describe('the error helpers', () => {
  it('builds a typed provider error', () => {
    const error = providerError('timeout', 'jev', 'it took too long');

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('timeout');
    expect(error.provider).toBe('jev');
    expect(error.retryable).toBe(false);
  });

  it('marks a retryable error as retryable', () => {
    expect(providerError('unavailable', 'jev', 'down', { retryable: true }).retryable).toBe(true);
  });

  it('recognises a provider error', () => {
    expect(isProviderError(providerError('timeout', 'jev', 'x'))).toBe(true);
    expect(isProviderError(new Error('x'))).toBe(false);
    expect(isProviderError(null)).toBe(false);
  });

  it('keeps a structural token as it is', () => {
    expect(safeToken('c7c5')).toBe('c7c5');
    expect(safeToken('move-id_1.2')).toBe('move-id_1.2');
  });

  it('replaces anything that is not a structural token', () => {
    expect(safeToken('a choice with spaces')).toBe('<redacted>');
    expect(safeToken('')).toBe('<redacted>');
    expect(safeToken('x'.repeat(49))).toBe('<redacted>');
    expect(safeToken('<script>alert(1)</script>')).toBe('<redacted>');
  });

  it('describes schema issues as bounded, sanitised text', () => {
    const described = describeIssues([
      { path: ['answers', 'move', 'choice'], code: 'invalid_type' },
      { path: [], code: 'invalid_type' },
    ]);

    expect(described).toBe('answers.move.choice:invalid_type; <root>:invalid_type');
  });

  it('redacts an unsafe path segment', () => {
    const described = describeIssues([{ path: ['a path with spaces'], code: 'invalid_type' }]);

    expect(described).toBe('<redacted>:invalid_type');
  });

  it('describes a symbol path segment without naming it', () => {
    const described = describeIssues([{ path: [Symbol('secret')], code: 'invalid_type' }]);

    expect(described).toBe('symbol:invalid_type');
  });

  it('truncates a long list of issues', () => {
    const issues = Array.from({ length: 20 }, (_unused, index) => ({
      path: ['field', String(index)],
      code: 'invalid_type',
    }));

    const described = describeIssues(issues);

    expect(described.split('; ')).toHaveLength(5);
  });

  it('names the missing environment variable when nothing is configured', () => {
    const error = notConfiguredError('jev', 'TYPESAFE_API_KEY');

    expect(error.kind).toBe('not-configured');
    expect(error.message).toContain('TYPESAFE_API_KEY');
  });

  it('names the model that was refused and the ones that are allowed', () => {
    const error = invalidModelError('jev', 'gpt-9', ['jev-latest', 'jev-preview']);

    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('gpt-9');
    expect(error.message).toContain('jev-latest');
  });

  it('redacts a model name that is not a structural token', () => {
    const error = invalidModelError('jev', 'not a model', ['jev-latest']);

    expect(error.message).toContain('<redacted>');
    expect(error.message).not.toContain('not a model');
  });

  it('names the choice that was not offered', () => {
    const error = invalidSelectionError('jev', 'h7h5', 6);

    expect(error.kind).toBe('invalid-selection');
    expect(error.message).toContain('h7h5');
    expect(error.message).toContain('6 candidate moves');
  });

  it('describes an unusable response', () => {
    const error = malformedResponseError('jev', 'unexpected response');

    expect(error.kind).toBe('malformed-response');
    expect(error.message).toContain('unexpected response');
  });

  it('describes a candidate set that cannot be offered', () => {
    const error = unusableCandidateSetError('jev', 0, 255);

    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('0 moves');
    expect(error.message).toContain('limit 255');
  });
});

describe('resolveModel', () => {
  it('returns a model that is on the allowlist', () => {
    expect(resolveModel('clef-flash', CLEF_MODELS, 'clef')).toBe('clef-flash');
  });

  it('refuses a model that is not on the allowlist', () => {
    expect(() => resolveModel('gpt-9', CLEF_MODELS, 'clef')).toThrow(ProviderError);
  });
});

describe('resolveConfiguredModel', () => {
  it('uses the fallback when there is no override', () => {
    expect(resolveConfiguredModel(undefined, CLEF_MODELS, 'clef-flash')).toBe('clef-flash');
  });

  it('uses the fallback when the override is blank', () => {
    expect(resolveConfiguredModel('   ', CLEF_MODELS, 'clef-flash')).toBe('clef-flash');
  });

  it('uses the override when it is on the allowlist', () => {
    expect(resolveConfiguredModel('clef', CLEF_MODELS, 'clef-flash')).toBe('clef');
  });

  it('reports that the deployment cannot serve the provider when the override is not allowed', () => {
    expect(resolveConfiguredModel('gpt-9', CLEF_MODELS, 'clef-flash')).toBeUndefined();
  });
});

describe('the provider log line', () => {
  it('carries only the fields it was given', () => {
    const lines: string[] = [];
    const original = console.info;
    console.info = (line: unknown) => {
      lines.push(String(line));
    };

    try {
      logProviderEvent({
        provider: 'jev',
        outcome: 'success',
        model: 'jev-latest',
        requestId: 'req-1',
        latencyMs: 12,
        status: 200,
        inputTokens: 10,
        outputTokens: 3,
        selectedId: 'c7c5',
      });
    } finally {
      console.info = original;
    }

    expect(lines).toHaveLength(1);
    const logged = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(logged).toEqual({
      event: 'provider_call',
      provider: 'jev',
      outcome: 'success',
      model: 'jev-latest',
      requestId: 'req-1',
      latencyMs: 12,
      status: 200,
      inputTokens: 10,
      outputTokens: 3,
      selectedId: 'c7c5',
    });
  });

  it('carries no model when there was none', () => {
    const lines: string[] = [];
    const original = console.info;
    console.info = (line: unknown) => {
      lines.push(String(line));
    };

    try {
      logProviderEvent({ provider: 'jev', outcome: 'error', errorKind: 'timeout' });
    } finally {
      console.info = original;
    }

    const logged = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(logged.model).toBeUndefined();
    expect(logged.requestId).toBeUndefined();
    expect(logged.errorKind).toBe('timeout');
  });
});
