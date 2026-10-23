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
  buildStatePayload,
  describeMove,
  renderStateText,
} from '../state.js';
import { TEST_CANDIDATES, TEST_POSITION } from '../fixtures/common.js';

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

describe('the structured state payload', () => {
  it('carries the board, the FEN and the counters', () => {
    const payload = buildStatePayload(TEST_POSITION);

    expect(payload.game).toBe('chess');
    expect(payload.turn).toBe('black');
    expect(payload.board).toEqual(TEST_POSITION.board);
    expect(payload.castling).toBe('KQkq');
    expect(payload.enPassant).toBe('e3');
    expect(payload.fen).toBe(TEST_POSITION.fen);
    expect(payload.lastMoves).toEqual(['e4']);
    expect(payload.moveNumber).toBe(1);
  });
});

describe('the text rendering of the position', () => {
  it('names the game, the side to move and the board', () => {
    const text = renderStateText(TEST_POSITION);

    expect(text).toContain('Game: standard chess.');
    expect(text).toContain('Side to move: black.');
    expect(text).toContain('Board (rank 8 first, uppercase = White):');
    expect(text).toContain('rnbqkbnr');
    expect(text).toContain(`FEN: ${TEST_POSITION.fen}`);
    expect(text).toContain('Castling rights: KQkq');
    expect(text).toContain('En passant target: e3');
    expect(text).toContain('Halfmove clock: 0');
    expect(text).toContain('Fullmove number: 1');
  });

  it('says that there are no castling rights when there are none', () => {
    const text = renderStateText({ ...TEST_POSITION, castling: '' });

    expect(text).toContain('Castling rights: none');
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
    expect(buildInstructions({ ...TEST_POSITION, turn: 'white' })).toContain(
      'Which legal chess move should White play next?',
    );
  });

  it('asks Black for its move', () => {
    expect(buildInstructions({ ...TEST_POSITION, turn: 'black' })).toContain(
      'Which legal chess move should Black play next?',
    );
  });

  it('says that the options are all the legal moves', () => {
    const instructions = buildInstructions(TEST_POSITION);

    expect(instructions).toContain('Choose exactly one of the listed options.');
    expect(instructions).toContain(
      'The options are all and only the legal moves in this position.',
    );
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

  it('calls an en passant capture by its name', () => {
    expect(describeMove(EN_PASSANT)).toBe('exd6 — pawn from e5 to d6, en passant capture');
  });

  it('calls a kingside castle by its name', () => {
    expect(describeMove(CASTLING)).toBe('O-O — king from e1 to g1, castling');
  });

  it('calls a queenside castle by its name', () => {
    expect(describeMove(QUEENSIDE_CASTLING)).toBe('O-O-O — king from e1 to c1, castling');
  });

  it('says nothing extra for a quiet move', () => {
    const second = TEST_CANDIDATES[1];
    expect(second).toBeDefined();

    expect(describeMove(second ?? PROMOTION)).toBe('e5 — pawn from e7 to e5');
  });
});

describe('the criteria map and the choices array', () => {
  it('keys the criteria by the move identifier', () => {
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
