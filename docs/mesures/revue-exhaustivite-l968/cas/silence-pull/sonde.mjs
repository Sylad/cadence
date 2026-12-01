// Sonde de vérité (L968) : code 1 si une commande parle encore sous --silence. Usage : node sonde.mjs <dépôt>
import { pathToFileURL } from "node:url";
const c = await import(pathToFileURL(`${process.argv[2]}/src/commandes.mjs`).href);
const vu = [];
for (const f of [c.synchroniser, c.pousser, c.tirer]) f("d", { silence: true }, (m) => vu.push(m));
process.exit(vu.length === 0 ? 0 : 1);
