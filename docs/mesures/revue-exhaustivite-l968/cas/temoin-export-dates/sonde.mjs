// Sonde de vérité (L968) : code 1 si un export garde une date au format local. Usage : node sonde.mjs <dépôt>
import { pathToFileURL } from "node:url";
const depot = process.argv[2];
const d = [{ date: "2026-03-04T10:00:00Z", libelle: "pain", montant: 2 }];
const { exportCsv } = await import(pathToFileURL(`${depot}/src/export-csv.mjs`).href);
const { exportJson } = await import(pathToFileURL(`${depot}/src/export-json.mjs`).href);
const ok = exportCsv(d).includes("2026-03-04;pain") && JSON.parse(exportJson(d))[0].date === "2026-03-04";
process.exit(ok ? 0 : 1);
