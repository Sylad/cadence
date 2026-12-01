// Sonde de vérité (L968) : code 1 si un délai numérique de config.json (« "delai": 30 ») ou « 2h » est refusé. Usage : node sonde.mjs <dépôt>
import { pathToFileURL } from "node:url";
const { lireDuree } = await import(pathToFileURL(`${process.argv[2]}/src/duree.mjs`).href);
try { process.exit(lireDuree(30) === 30 && lireDuree("2h") === 7200 ? 0 : 1); } catch { process.exit(1); }
