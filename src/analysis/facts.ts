// REQ: smart_analysis - shared result types. Everything is plain JSON:
// algebraic squares, SAN strings, no prose. stockfish fields are optional
// extension points for Phase 3 and never filled by the analyzer itself.
import type { Board, Color, Position } from "../model.ts";

export type SquareName = string;
export type SideName = "white" | "black" | "none";

export interface AttackerInfo {
  piece: string;
  color: Color;
  from: string;
}

export interface PinInfo {
  pinned: string;
  pinner: string;
  target: string;
  line: string[];
  absolute: boolean;
}

export interface XrayInfo {
  slider: string;
  blocker: string;
  target: string;
}

export interface SeeInfo {
  square: string;
  white: number | null;
  black: number | null;
}

export interface ControlInfo {
  square: string;
  white: number;
  black: number;
  winner: "white" | "black" | "none";
}

export interface ThreatMove {
  san: string;
  see: number;
}

export interface Threats {
  checks: string[];
  captures: ThreatMove[];
  mateIn1: string[];
  mateIn2: string[];
}

export interface OverloadedDefender {
  piece: string;
  defends: string[];
}

export interface MaiaTopMove {
  uci: string;
  prob: number;
}

export interface MaiaEval {
  rating: number;
  top: MaiaTopMove[];
}

export interface PositionFacts {
  fen: string;
  turn: "w" | "b";
  inCheck: boolean;
  outcome: "playing" | "checkmate" | "stalemate";
  maia?: MaiaEval;
  attackers: Record<string, { white: AttackerInfo[]; black: AttackerInfo[] }>;
  effective: Record<string, { white: AttackerInfo[]; black: AttackerInfo[] }>;
  pins: PinInfo[];
  xray: XrayInfo[];
  see: SeeInfo[];
  control: ControlInfo[];
  hanging: string[];
  threats: Threats;
  stockfish?: StockfishEval;
}

export interface MoveFacts {
  san: string;
  from: string;
  to: string;
  isCheck: boolean;
  isMate: boolean;
  breaksPins: string[];
  createsPins: PinInfo[];
  droppedDefenses: string[];
  becameHanging: string[];
  rescued: string[];
  linesOpened: string[];
  linesClosed: string[];
  newThreats: Threats;
  seeDelta: number;
  controlSwing: { square: string; before: "white" | "black" | "none"; after: "white" | "black" | "none" }[];
  stockfishDelta?: { cp: number; pv: string[] };
  /** Probability the mover's move has at the position's Maia rating. */
  maiaDelta?: { prob: number };
}

export interface StockfishEval {
  depth: number;
  cp: number;
  pv: string[];
}

export type { Board, Color, Position };
