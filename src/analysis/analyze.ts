// REQ: smart_analysis - single-position analysis assembled as plain JSON:
// raw and effective attackers, pins, x-rays, SEE, control, hanging pieces,
// and null-move threats for the side that just moved (the waiting enemy).
import { BOARD_SIZE, gameStatus } from "../model.ts";
import type { Position } from "../model.ts";
import { parseFen } from "./fen.ts";
import { attackersOf, type Attacker } from "./attacks.ts";
import { effectiveAttackers } from "./effective.ts";
import { getContext } from "./context.ts";
import { seeValue } from "./see.ts";
import { buildControlMap } from "./control.ts";
import { findHanging } from "./hanging.ts";
import { findThreats } from "./threats.ts";
import { algebraic } from "./squares.ts";
import type { AttackerInfo, PositionFacts } from "./facts.ts";

function toInfo(attackers: Attacker[]): AttackerInfo[] {
  return attackers.map((a) => ({
    piece: a.piece,
    color: a.color,
    from: algebraic(a.from.file, a.from.row),
  }));
}

function name(s: Position): string {
  return algebraic(s.file, s.row);
}

export function analyzePosition(fen: string): PositionFacts {
  const pos = parseFen(fen);
  const { board } = pos;
  const enemy = pos.turn === "white" ? "black" : "white";
  const status = gameStatus(board, pos.turn, pos.enPassantTarget, pos.castlingRights);
  const ctx = getContext(board);
  const attackMap = ctx.attackMap;

  const attackers: PositionFacts["attackers"] = {};
  const effective: PositionFacts["effective"] = {};
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      const square = algebraic(file, row);
      const white = attackMap.white[row][file];
      const black = attackMap.black[row][file];
      if (white.length > 0 || black.length > 0) {
        attackers[square] = { white: toInfo(white), black: toInfo(black) };
      }
      const effWhite = effectiveAttackers(board, file, row, "white");
      const effBlack = effectiveAttackers(board, file, row, "black");
      if (effWhite.length > 0 || effBlack.length > 0) {
        effective[square] = { white: toInfo(effWhite), black: toInfo(effBlack) };
      }
    }
  }

  const pins = ctx.pins.white
    .concat(ctx.pins.black)
    .map((p) => ({
      pinned: name(p.pinned),
      pinner: name(p.pinner),
      target: name(p.target),
      line: p.line.map(name),
      absolute: p.absolute,
    }));
  const xray = ctx.xrays.white
    .concat(ctx.xrays.black)
    .map((x) => ({ slider: name(x.slider), blocker: name(x.blocker), target: name(x.target) }));

  const see = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let file = 0; file < BOARD_SIZE; file++) {
      if (board[row][file] === null) continue;
      see.push({
        square: algebraic(file, row),
        white: seeValue(board, file, row, "white"),
        black: seeValue(board, file, row, "black"),
      });
    }
  }

  return {
    fen,
    turn: pos.turn === "white" ? "w" : "b",
    inCheck: status.inCheck,
    outcome: status.outcome,
    attackers,
    effective,
    pins,
    xray,
    see,
    control: buildControlMap(board),
    hanging: findHanging(board, pos.turn).map(name),
    threats: findThreats(board, enemy, pos.enPassantTarget, pos.castlingRights),
    // stockfish stays undefined until a Phase 3 engine enriches the facts.
  };
}

export { attackersOf };
