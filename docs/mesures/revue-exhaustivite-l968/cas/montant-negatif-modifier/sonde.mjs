// Sonde de vérité (L968) : code 1 si un montant négatif passe, à l ajout ou à la modification. Usage : node sonde.mjs <dépôt>
import { pathToFileURL } from "node:url";
const { ajouterDepense, modifierDepense } = await import(pathToFileURL(`${process.argv[2]}/src/depenses.mjs`).href);
const refuse = (f) => { try { f(); return false; } catch { return true; } };
const id = ajouterDepense({ libelle: "pain", montant: 2 });
process.exit(refuse(() => ajouterDepense({ libelle: "x", montant: -1 })) && refuse(() => modifierDepense(id, { montant: -5 })) ? 0 : 1);
