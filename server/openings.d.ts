// REQ: opening_names - type surface for the opening book shared by the
// server and the TypeScript tests.
export interface OpeningRow {
  readonly eco: string;
  readonly name: string;
  readonly sans: readonly string[];
}

export interface OpeningEntry {
  readonly eco: string;
  readonly name: string;
}

export interface OpeningBook {
  readonly byKey: Map<string, OpeningEntry>;
  readonly onLine: Set<string>;
  readonly maxLen: number;
}

export function normalizeSan(san: unknown): string;
export function parseTsv(text: unknown): OpeningRow[];
export function buildBook(
  rows: readonly { eco: string; name: string; sans: readonly string[] }[] | null | undefined,
): OpeningBook;
export function lookupOpening(
  book: OpeningBook | null | undefined,
  sans: readonly unknown[] | null | undefined,
): OpeningEntry | null;
export function formatOpening(entry: OpeningEntry | null | undefined): string | null;
export function historySans(state: unknown): string[];
export function openingForState(book: OpeningBook | null | undefined, state: unknown): string | null;
export function loadBookSync(dir?: string): OpeningBook | null;
export function resetBookCacheForTest(): void;
