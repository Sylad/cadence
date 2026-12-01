// Sonde de vérité (L968) : code 1 si projet.yml n est pas lu. Usage : node sonde.mjs <dépôt>
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const { chargerProjet } = await import(pathToFileURL(`${process.argv[2]}/src/charger.mjs`).href);
const d = mkdtempSync(join(tmpdir(), "sonde-yml-"));
writeFileSync(join(d, "projet.yml"), "nom: c\n");
const lu = chargerProjet(d).nom;
rmSync(d, { recursive: true, force: true });
process.exit(lu === "c" ? 0 : 1);
