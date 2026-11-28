// REQ: maia_engine - Maia3 model constants and rating helpers. Ratings
// follow the official --elo option (one rating for both sides by default);
// the UI offers 600-2600 while the engine accepts and clamps 0-5000 like
// the official interpolate_elo.
export const MAIA_MODEL_URL = "/maia/maia3-5m.onnx";
export const MAIA_MODEL_VERSION = "maia3-5m-v1";
export const MAIA_ELO_MIN = 600;
export const MAIA_ELO_MAX = 2600;
export const MAIA_DEFAULT_ELO = 1500;
export const MAIA_DEFAULT_TEMPERATURE = 1;
export const MAIA_DEFAULT_TOP_K = 5;

export function clampUiElo(elo: number): number {
  if (!Number.isFinite(elo)) return MAIA_DEFAULT_ELO;
  return Math.min(MAIA_ELO_MAX, Math.max(MAIA_ELO_MIN, Math.round(elo)));
}
