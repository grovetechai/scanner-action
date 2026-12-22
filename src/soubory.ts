import { basename } from "node:path";

/** Limity endpointu /api/github/scan-from-action (server/github-action-routes.ts). */
export const MAX_FILES = 200;
export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_TOTAL_BYTES = 256 * 1024;
/** Celé tělo požadavku je na serveru do 320 kB a uvozovky i konce řádků se v JSON escapují. */
export const MAX_BODY_BYTES = 310 * 1024;

export interface Soubor { path: string; content: string }

/** Kde bývají klíče nejčastěji, to jde první, aby to limit neuřízl. */
export function poradi(path: string): number {
  const n = basename(path);
  if (n.startsWith(".env")) return 0;
  if (n === "package.json" || n === "firebase.json" || /\.config\.\w+$/.test(n)) return 1;
  return 2;
}

/** Vybere soubory, které se vejdou do limitů, a řekne, kolik se jich nevešlo. */
export function vyberDoLimitu(soubory: Soubor[]): { files: Soubor[]; skipped: number } {
  const files: Soubor[] = [];
  let obsah = 0;
  let telo = 0;
  const serazene = [...soubory].sort((a, b) => poradi(a.path) - poradi(b.path) || (a.path < b.path ? -1 : 1));
  for (const f of serazene) {
    const o = Buffer.byteLength(f.content, "utf8");
    const t = Buffer.byteLength(JSON.stringify(f), "utf8") + 1;
    if (files.length >= MAX_FILES || o > MAX_FILE_BYTES || obsah + o > MAX_TOTAL_BYTES || telo + t > MAX_BODY_BYTES) continue;
    files.push(f);
    obsah += o;
    telo += t;
  }
  return { files, skipped: soubory.length - files.length };
}
