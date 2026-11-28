// Lichess puzzle recall measurement (NOT pass/fail, NOT in normal suite).
// Run from the project root, streaming the puzzle database (never committed):
//   curl -L https://database.lichess.org/lichess_db_puzzle.csv.zst \
//     | zstd -dc | node validation/lichess_measure.ts --per-theme 500
// Subjects under test (existing detectors only): mateInOneSans/findThreats,
// findHanging, findPins, findOverloaded + toSan (SAN rendering for comparison).
// Ground truth: Lichess solution line + model.ts oracle via ./lichess_oracle.ts
// (own FEN/UCI parsing, move legality, check/mate status). The oracle file
// never imports src/analysis/*; detector imports below are the subjects.
// FEN is the position BEFORE the opponent's move: play Moves[0] first,
// the solution starts at Moves[1]. Miss samples land in --out-dir
// (default validation/fixtures); the full DB is never saved.
import { findHanging } from "../src/analysis/hanging.ts";
import { findThreats, mateInOneSans } from "../src/analysis/threats.ts";
import { findPins } from "../src/analysis/pins.ts";
import { findOverloaded } from "../src/analysis/overload.ts";
import { toSan } from "../src/analysis/san.ts";
import {
  alg, applyUci, isCapture, matesNow, opposite, parseFenOwn, parseUci,
} from "./lichess_oracle.ts";
import type { FenPos } from "./lichess_oracle.ts";
import * as fs from "node:fs";

// NOTE: "overloading" is NOT a Lichess theme (verified: absent from the
// theme vocabulary in a 150k-puzzle sample). The overload detector is
// measured on the closest real themes instead, labeled proxy below:
// "deflection" + "capturingDefender" (both exploit overloaded defenders).
const THEMES = [
  "mateIn1",
  "mateIn2",
  "hangingPiece",
  "pin",
  "deflection",
  "capturingDefender",
] as const;
type Theme = (typeof THEMES)[number];
const OVERLOAD_PROXY: Record<string, boolean> = { deflection: true, capturingDefender: true };

interface Miss { fen: string; moves: string; themes: string; detail: string; }
interface Stats {
  scanned: number; kept: number;
  hits: number; oracleMates?: number; captures?: number; captureHits?: number;
  startHits?: number; lineHits?: number;
  ms: number; misses: Miss[];
}

function newStats(): Stats {
  return { scanned: 0, kept: 0, hits: 0, ms: 0, misses: [] };
}

const strip = (s: string): string => s.replace(/[+#]+$/, "");

function solutionSan(setup: FenPos, uci: string): string | null {
  try {
    const { from, to } = parseUci(uci);
    return toSan(setup.board,
      { fromFile: from.file, fromRow: from.row, toFile: to.file, toRow: to.row },
      setup.enPassantTarget, setup.castlingRights);
  } catch {
    return null;
  }
}

// Positions along the solution line: setup, then after each solution move.
function linePositions(setup: FenPos, solution: string[]): FenPos[] {
  const out: FenPos[] = [setup];
  let cur = setup;
  for (const u of solution) {
    try {
      cur = applyUci(cur, u);
    } catch {
      break;
    }
    out.push(cur);
  }
  return out;
}

function evalPuzzle(theme: Theme, fen: string, moves: string, st: Stats): void {
  const t0 = Date.now();
  const uci = moves.trim().split(/\s+/);
  if (uci.length < 2) return;
  let setup: FenPos;
  try {
    setup = applyUci(parseFenOwn(fen), uci[0]);
  } catch {
    return;
  }
  const solution = uci.slice(1);
  const first = solution[0];
  const solver = setup.turn;
  const san = solutionSan(setup, first);
  const push = (detail: string): void => {
    if (st.misses.length < 5) st.misses.push({ fen, moves, themes: theme, detail });
  };
  try {
    if (theme === "mateIn1") {
      if (matesNow(setup, first)) st.oracleMates = (st.oracleMates ?? 0) + 1;
      const found = mateInOneSans(setup.board, solver, setup.enPassantTarget, setup.castlingRights);
      const hit = san !== null && (found.includes(san) || found.map(strip).includes(strip(san)));
      if (hit) st.hits += 1;
      else push(`sol=${san} mate1=[${found.slice(0, 8).join(",")}] oracleMate=${matesNow(setup, first)}`);
    } else if (theme === "mateIn2") {
      if (matesNow(setup, first)) st.oracleMates = (st.oracleMates ?? 0) + 1;
      const t = findThreats(setup.board, solver, setup.enPassantTarget, setup.castlingRights);
      const hit = san !== null && (t.mateIn2.includes(san) || t.mateIn2.map(strip).includes(strip(san)));
      if (hit) st.hits += 1;
      else push(`sol=${san} mate2n=${t.mateIn2.length} mate1n=${t.mateIn1.length} checks=${t.checks.length}`);
    } else if (theme === "hangingPiece") {
      const cap = isCapture(setup.board, first, setup.enPassantTarget);
      if (cap) {
        st.captures = (st.captures ?? 0) + 1;
        const { to } = parseUci(first);
        const hanging = findHanging(setup.board, opposite(solver));
        const hit = hanging.some((p) => p.file === to.file && p.row === to.row);
        if (hit) {
          st.hits += 1;
          st.captureHits = (st.captureHits ?? 0) + 1;
        } else {
          push(`victim=${alg(to.file, to.row)} hangingOpp=[${hanging.map((p) => alg(p.file, p.row)).join(",")}] sol=${san}`);
        }
      } else {
        push(`solFirstNotCapture sol=${san}`);
      }
    } else if (theme === "pin") {
      const atStart = findPins(setup.board, "white").length + findPins(setup.board, "black").length;
      if (atStart > 0) st.startHits = (st.startHits ?? 0) + 1;
      const anyLine = linePositions(setup, solution).some(
        (p) => findPins(p.board, "white").length + findPins(p.board, "black").length > 0,
      );
      if (anyLine) st.hits += 1;
      else push(`noPinOnLine len=${solution.length} sol=${san}`);
      if (!anyLine) void 0;
      void atStart;
    } else {
      // overloading (real theme absent; measured via deflection/capturingDefender proxies)
      const atStart = findOverloaded(setup.board, "white").length + findOverloaded(setup.board, "black").length;
      if (atStart > 0) st.startHits = (st.startHits ?? 0) + 1;
      const anyLine = linePositions(setup, solution).some(
        (p) => findOverloaded(p.board, "white").length + findOverloaded(p.board, "black").length > 0,
      );
      if (anyLine) st.hits += 1;
      else push(`noOverloadOnLine len=${solution.length} sol=${san}`);
    }
    st.kept += 1;
  } finally {
    st.ms += Date.now() - t0;
  }
}

function flag(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const perTheme = Number(flag(args, "--per-theme") ?? 200);
  const maxScan = Number(flag(args, "--max-scan") ?? 200000);
  const outDir = flag(args, "--out-dir") ?? "validation/fixtures";
  const stats = new Map<Theme, Stats>(THEMES.map((t) => [t, newStats()]));
  let scanned = 0;
  let header = true;
  let buf = "";
  const quotasFull = (): boolean => THEMES.every((t) => (stats.get(t)!.kept >= perTheme));
  for await (const chunk of process.stdin) {
    buf += chunk;
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (header) {
        if (line.startsWith("PuzzleId")) header = false;
        continue;
      }
      if (!line.trim()) continue;
      scanned += 1;
      if (scanned > maxScan || quotasFull()) break;
      // CSV: PuzzleId,FEN,Moves,Rating,...,Themes (comma-separated list inside field)
      const cells = line.split(",");
      if (cells.length < 8) continue;
      const fen = cells[1];
      const moves = cells[2];
      const tokens = new Set((cells[7] ?? "").split(" "));
      for (const t of THEMES) {
        const st = stats.get(t)!;
        if (st.kept >= perTheme) continue;
        if (!tokens.has(t)) continue;
        st.scanned += 1;
        evalPuzzle(t, fen, moves, st);
      }
    }
    if (scanned > maxScan || quotasFull()) break;
  }
  const out: Record<string, unknown> = { perTheme, scanned };
  for (const t of THEMES) {
    const st = stats.get(t)!;
    out[t] = {
      kept: st.kept,
      hits: st.hits,
      recall: st.kept ? st.hits / st.kept : null,
      oracleMates: st.oracleMates ?? undefined,
      captures: st.captures ?? undefined,
      startHits: st.startHits ?? undefined,
      msTotal: st.ms,
      msPerPuzzle: st.kept ? st.ms / st.kept : null,
      misses: st.misses,
    };
  }
  console.log(JSON.stringify(out, null, 2));
  fs.mkdirSync(outDir, { recursive: true });
  for (const t of THEMES) {
    const st = stats.get(t)!;
    fs.writeFileSync(`${outDir}/${t}.misses.json`, JSON.stringify(st.misses, null, 2));
  }
}

void main();
