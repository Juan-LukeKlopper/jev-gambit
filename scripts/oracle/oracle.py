#!/usr/bin/env python3
"""Independent chess rules oracle for Jev's Gambit (CHESS-P2-008).

The ground truth is python-chess. This process answers line-delimited JSON
requests on stdin and answers with one JSON line per request. It is
deterministic, offline and holds no state between requests.

Request::

    {"id": <int>, "op": <str>, "fen": <str>, "depth"?: <int>, "uciMoves"?: [<str>]}

Operations:

* ``legal``      - ``{"moves": [...uci...]}``, the fully legal move set, sorted.
* ``fen``        - ``{"fen": "..."}``, the FEN after ``uciMoves`` (empty list allowed).
                   En-passant squares are emitted only when the capture is
                   actually legal; python-chess' default ``fen()`` semantics.
* ``perft``      - ``{"nodes": <int>}``, leaf count at ``depth``. Depth is capped
                   at 4; deeper runs are a separately scheduled heavyweight job.
* ``repetition`` - write ``uciMoves`` on the board and report:
                   ``occurrences`` of the final position's transposition key
                   (piece placement + side to move + castling rights + a
                   *playable* en-passant target, per FIDE 9.2.3), plus
                   ``threefold`` / ``fivefold`` booleans, ``claimableFifty``,
                   and ``outcome`` (termination/winner or null). The position
                   the line starts in counts as the first occurrence, so a
                   line that returns to its start after one cycle reports two
                   occurrences.

Malformed lines and rule errors answer as ``{"ok": false, "error": "..."}``
and the process keeps serving. Unknown operations error the same way.
"""

import json
import sys

import chess

MAX_PERFT_DEPTH = 4

# Mapping of python-chess Termination values to stable snake_case labels.
TERMINATION_LABELS = {
    chess.Termination.CHECKMATE: "checkmate",
    chess.Termination.STALEMATE: "stalemate",
    chess.Termination.INSUFFICIENT_MATERIAL: "insufficient-material",
    chess.Termination.SEVENTYFIVE_MOVES: "seventy-five-move-rule",
    chess.Termination.FIVEFOLD_REPETITION: "fivefold-repetition",
    chess.Termination.FIFTY_MOVES: "fifty-move-rule",
    chess.Termination.THREEFOLD_REPETITION: "threefold-repetition",
    chess.Termination.VARIANT_WIN: "variant-win",
    chess.Termination.VARIANT_LOSS: "variant-loss",
    chess.Termination.VARIANT_DRAW: "variant-draw",
}


def transposition_key(board):
    """The identity of a position under FIDE 9.2.2/9.2.3.

    Mirrors chess.Board._transposition_key(): the en-passant square only takes
    part in the identity when an en-passant capture is actually legal.
    """
    ep_square = board.ep_square if board.has_legal_en_passant() else None
    return (
        board.pawns,
        board.knights,
        board.bishops,
        board.rooks,
        board.queens,
        board.kings,
        board.occupied_co[chess.WHITE],
        board.occupied_co[chess.BLACK],
        board.turn,
        board.clean_castling_rights(),
        ep_square,
    )


def apply_uci_moves(board, uci_moves):
    """Push each UCI move, refusing anything not fully legal."""
    for uci in uci_moves:
        move = board.parse_uci(uci)
        board.push(move)
    return board


def perft(board, depth):
    if depth == 0:
        return 1
    nodes = 0
    for move in board.legal_moves:
        board.push(move)
        nodes += perft(board, depth - 1)
        board.pop()
    return nodes


def outcome_record(board):
    outcome = board.outcome(claim_draw=False)
    if outcome is None:
        return None
    label = TERMINATION_LABELS.get(outcome.termination, str(outcome.termination))
    winner = None
    if outcome.winner is not None:
        winner = "white" if outcome.winner else "black"
    record = {"termination": label, "winner": winner}
    if label == "stalemate" and board.is_insufficient_material():
        # python-chess checks insufficient material before stalemate, so this
        # position is also a draw by material; a consumer may label it either
        # way. Surfaced explicitly so the differential test can accept both.
        record["dualInsufficientStalemate"] = True
    return record


def handle(request):
    op = request.get("op")
    fen = request.get("fen")
    if not isinstance(fen, str):
        return {"ok": False, "error": "missing fen"}

    board = chess.Board(fen)

    if op == "legal":
        return {"ok": True, "moves": sorted(move.uci() for move in board.legal_moves)}

    if op == "fen":
        uci_moves = request.get("uciMoves") or []
        if not isinstance(uci_moves, list):
            return {"ok": False, "error": "uciMoves must be a list of UCI strings"}
        apply_uci_moves(board, uci_moves)
        return {"ok": True, "fen": board.fen()}

    if op == "perft":
        depth = request.get("depth", 0)
        if not isinstance(depth, int) or depth < 0:
            return {"ok": False, "error": "depth must be a non-negative integer"}
        if depth > MAX_PERFT_DEPTH:
            return {
                "ok": False,
                "error": f"depth {depth} exceeds the oracle cap ({MAX_PERFT_DEPTH}); "
                "deep perft is a separately scheduled job",
            }
        return {"ok": True, "nodes": perft(board, depth)}

    if op == "repetition":
        uci_moves = request.get("uciMoves") or []
        if not isinstance(uci_moves, list):
            return {"ok": False, "error": "uciMoves must be a list of UCI strings"}
        # Walk the line first: the loaded position, then one key per applied
        # move. The occurrence count belongs to the position the line ENDS in
        # (FIDE 9.2.2 counts the position that has just been reached), so the
        # final key is the last key of the walk -- not the key of the position
        # the line started from.
        keys = [transposition_key(board)]
        for uci in uci_moves:
            move = board.parse_uci(uci)
            board.push(move)
            key = transposition_key(board)
            keys.append(key)
        final_key = keys[-1]
        occurrences = sum(1 for key in keys if key == final_key)
        return {
            "ok": True,
            "occurrences": occurrences,
            "threefold": occurrences >= 3,
            "fivefold": occurrences >= 5,
            "claimableFifty": board.can_claim_fifty_moves(),
            "outcome": outcome_record(board),
        }

    return {"ok": False, "error": f"unknown op {op!r}"}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        response_id = None
        try:
            request = json.loads(line)
            response_id = request.get("id") if isinstance(request, dict) else None
            response = handle(request)
            if isinstance(response, dict):
                response["id"] = response_id
        except ValueError as error:
            response = {"id": response_id, "ok": False, "error": str(error)}
        except Exception as error:  # noqa: BLE001 - one bad request must not kill the oracle
            response = {"id": response_id, "ok": False, "error": f"{type(error).__name__}: {error}"}
        sys.stdout.write(json.dumps(response, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
