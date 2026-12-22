/**
 * Rozbalení složených závorek ve vzorech cest.
 *
 * `@actions/glob` závorky neumí: `*.{ts,tsx}` bere doslova, nenajde nic
 * a neohlásí chybu. Výchozí vzory akce je přitom používají, takže se do verze
 * 1.0.2 zdrojový kód vůbec neskenoval a běh skončil zeleně.
 */
export function rozbalZavorky(vzor: string): string[] {
  const konec = vzor.indexOf("}");
  const zacatek = konec < 0 ? -1 : vzor.lastIndexOf("{", konec);
  if (zacatek < 0) return [vzor];
  const pred = vzor.slice(0, zacatek);
  const po = vzor.slice(konec + 1);
  return vzor
    .slice(zacatek + 1, konec)
    .split(",")
    .flatMap((cast) => rozbalZavorky(pred + cast.trim() + po));
}

/** Víceřádkový vstup `paths` → vzory pro @actions/glob. Komentáře a pořadí zůstávají. */
export function rozbalVzory(paths: string): string {
  return paths
    .split("\n")
    .map((r) => r.trim())
    .filter(Boolean)
    .flatMap((r) => (r.startsWith("#") ? [r] : rozbalZavorky(r)))
    .join("\n");
}
