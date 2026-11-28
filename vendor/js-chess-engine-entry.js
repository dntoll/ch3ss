// Browser bundle entry: re-export the js-chess-engine API the app uses so
// esbuild can produce named ESM exports from the package's CommonJS dist.
export { ai } from "js-chess-engine";
