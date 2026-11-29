// REQ: server_analysis - render-ready analysis for one position. The
// server computes everything the client needs to draw (effective control,
// pins, hanging pieces, threat arrows, overloads, captured pieces) plus a
// hover preview for EVERY legal move, so hovering stays instant with no
// further network calls. Only JSON with algebraic squares and SAN leaves
// this module; no chess rules change, the analysis module is only read.
import { allLegalMoves, capturedSummary, controlCounts, toFen } from "./model.ts";
import type { CapturedSummary, Color } from "./model.ts";
import type { GameState } from "./controller.ts";
import { findHanging } from "./analysis/hanging.ts";
import { findOverloaded } from "./analysis/overload.ts";
import type { OverloadedDefender, PinInfo } from "./analysis/facts.ts";
import { findPins } from "./analysis/pins.ts";
import { toSan } from "./analysis/san.ts";
import { algebraic } from "./analysis/squares.ts";
import { hoverCandidate, smartControlCounts, threatArrows } from "./controller.ts";
import type { HoverDiff, ThreatArrow } from "./controller.ts";

export interface LegalMoveInfo {
  readonly from: string;
  readonly to: string;
  readonly san: string;
}

export interface ControlPerspective {
  readonly own: number[][];
  readonly enemy: number[][];
}

export interface PositionPayload {
  readonly fen: string;
  readonly turn: "w" | "b";
  readonly moves: LegalMoveInfo[];
  readonly counts: Record<Color, ControlPerspective>;
  readonly rawCounts: Record<Color, ControlPerspective>;
  readonly pins: PinInfo[];
  readonly hanging: Record<Color, string[]>;
  readonly threatArrows: Record<Color, ThreatArrow[]>;
  readonly overload: Record<Color, OverloadedDefender[]>;
  readonly captured: CapturedSummary;
  readonly hover: Record<string, HoverDiff>;
}

function squareName(file: number, row: number): string {
  return algebraic(file, row);
}

// REQ: server_analysis - one hover preview per legal move, derived with
// the same hoverCandidate the client used locally, so the preview is
// identical before and after the move to the server.
function hoverPreviews(state: GameState): Record<string, HoverDiff> {
  const hover: Record<string, HoverDiff> = {};
  for (const move of allLegalMoves(
    state.board,
    state.turn,
    state.enPassantTarget,
    state.castlingRights,
  )) {
    const from = squareName(move.fromFile, move.fromRow);
    const to = squareName(move.toFile, move.toRow);
    const preview = hoverCandidate(
      {
        ...state,
        selected: { file: move.fromFile, row: move.fromRow },
        legalTargets: [{ file: move.toFile, row: move.toRow }],
      },
      move.toFile,
      move.toRow,
    ).hoverDiff;
    if (preview !== null) hover[`${from}${to}`] = preview;
  }
  return hover;
}

// REQ: server_analysis - assemble the payload. Pure function of the
// position: identical positions share one cached payload on the server.
export function buildPositionPayload(state: GameState): PositionPayload {
  const fen = toFen(state.board, state.turn, state.castlingRights, state.enPassantTarget);
  const moves = allLegalMoves(state.board, state.turn, state.enPassantTarget, state.castlingRights).map(
    (move) => ({
      from: squareName(move.fromFile, move.fromRow),
      to: squareName(move.toFile, move.toRow),
      san: toSan(state.board, move, state.enPassantTarget, state.castlingRights),
    }),
  );
  const pins: PinInfo[] = [];
  for (const color of ["white", "black"] as const) {
    for (const pin of findPins(state.board, color)) {
      pins.push({
        pinned: squareName(pin.pinned.file, pin.pinned.row),
        pinner: squareName(pin.pinner.file, pin.pinner.row),
        target: squareName(pin.target.file, pin.target.row),
        line: pin.line.map((square) => squareName(square.file, square.row)),
        absolute: pin.absolute,
      });
    }
  }
  const raw = controlCounts(state.board);
  return {
    fen,
    turn: state.turn === "white" ? "w" : "b",
    rawCounts: {
      white: { own: raw.white, enemy: raw.black },
      black: { own: raw.black, enemy: raw.white },
    },
    moves,
    counts: {
      white: smartControlCounts(state.board, "white"),
      black: smartControlCounts(state.board, "black"),
    },
    pins,
    hanging: {
      white: findHanging(state.board, "white").map((s) => squareName(s.file, s.row)),
      black: findHanging(state.board, "black").map((s) => squareName(s.file, s.row)),
    },
    threatArrows: {
      white: threatArrows(state.board, "white", state.enPassantTarget, state.castlingRights),
      black: threatArrows(state.board, "black", state.enPassantTarget, state.castlingRights),
    },
    overload: {
      white: findOverloaded(state.board, "white"),
      black: findOverloaded(state.board, "black"),
    },
    captured: capturedSummary(state.board),
    hover: hoverPreviews(state),
  };
}
