// Revue 1 de L1104 : v2/budget.json relevé par deux lots du même jour entre en conflit quand le moteur reporte le second sur la branche courante
// (tout le fichier tient en quatre lignes). Ce script le fusionne à trois, module par module : lancé par le moteur sur le fichier en conflit
// (clé conflicts de cadence.yaml : node scripts/fusion-budget.mjs <fichier>), il lit l'ancêtre, la branche courante et le commit reporté dans
// l'index (:1:, :2:, :3:) et écrit le fichier fusionné ; le moteur l'indexe et poursuit le report.
// Choix : un module relevé des deux côtés à deux valeurs n'est pas fusionné (ni le plus grand, ni la somme) : chaque hausse est une entrée de
// « hausses » (d'office avec sa raison, L1268, ou citée par une note du lead « budget <module> <n> », L951 ; v2/test/budget.test.ts), et aucune
// entrée ne porte la valeur fusionnée. Le script refuse (code 1), le
// moteur abandonne le report et le lead tranche, comme L1093 (« budget sequence 1271 — remplace 1252 après le rebase sur L1089 »).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gitSpawnSync } from './git-tampon.mjs';

const somme = (modules) => Object.values(modules).reduce((a, x) => a + x, 0);
const cleHausse = (h) => `${h.lot}|${h.module}|${h.budget}`;

/** Le budget d'un module fusionné à trois ; undefined : le module n'existe plus. Lève quand les deux côtés le changent autrement. */
function fusionnerModule(nom, base, ours, theirs) {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  const dit = (v) => `${base ?? 'absent'} → ${v ?? 'retiré'}`;
  throw new Error(`${nom} relevé des deux côtés (${dit(ours)} sur la branche, ${dit(theirs)} par le lot reporté) : le budget fusionné demande sa propre hausse : écrite par un lot (+150 au plus, avec sa raison, L1268) ou accordée par une note du lead « budget ${nom} <n> » (L951)`);
}

/**
 * Le budget de la branche courante (`ours`) et celui du commit reporté (`theirs`) fusionnés depuis leur ancêtre (`base`) : chaque module prend la
 * valeur du côté qui l'a changé, le total d'un groupe est la somme de ses modules, les hausses sont celles de la branche (moins celles que le lot
 * a retirées) puis celles que le lot ajoute.
 */
export function fusionnerBudgets(base, ours, theirs) {
  const fusion = {};
  for (const groupe of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    if (groupe === 'hausses') continue;
    const [b, o, t] = [base, ours, theirs].map((x) => x[groupe]?.modules ?? {});
    const modules = {};
    for (const nom of new Set([...Object.keys(o), ...Object.keys(t)])) {
      const v = fusionnerModule(nom, b[nom], o[nom], t[nom]);
      if (v !== undefined) modules[nom] = v;
    }
    fusion[groupe] = { total: somme(modules), modules };
  }
  const [b, o, t] = [base, ours, theirs].map((x) => x.hausses ?? []);
  const dans = (liste) => new Set(liste.map(cleHausse));
  const [deBase, deOurs, deTheirs] = [dans(b), dans(o), dans(t)];
  fusion.hausses = [
    ...o.filter((h) => !deBase.has(cleHausse(h)) || deTheirs.has(cleHausse(h))),
    ...t.filter((h) => !deBase.has(cleHausse(h)) && !deOurs.has(cleHausse(h))),
  ];
  return fusion;
}

const objet = (o) => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;

/** Le fichier tel que le dépôt l'écrit : une ligne par groupe, une pour les hausses. */
export function serialiser(budget) {
  const lignes = Object.entries(budget).map(([cle, v]) => (cle === 'hausses'
    ? `  "hausses": [${v.map(objet).join(', ')}]`
    : `  ${JSON.stringify(cle)}: { "total": ${v.total}, "modules": ${objet(v.modules)} }`));
  return `{\n${lignes.join(',\n')}\n}\n`;
}

const COTES = { 1: "de l'ancêtre", 2: 'de la branche courante', 3: 'du commit reporté' };

function principal(fichier) {
  if (!fichier) {
    console.error('usage : node scripts/fusion-budget.mjs <fichier en conflit> (lancé par le moteur, clé conflicts de cadence.yaml)');
    return 2;
  }
  const versions = [1, 2, 3].map((n) => gitSpawnSync(['show', `:${n}:${fichier}`], { encoding: 'utf8' }));
  if (versions.some((v) => v.status !== 0)) {
    console.error(`${fichier} n'est pas en conflit (il faut ses trois versions dans l'index : ancêtre, branche courante, commit reporté)`);
    return 2;
  }
  try {
    const [base, ours, theirs] = versions.map((v, i) => {
      try {
        return JSON.parse(v.stdout);
      } catch (e) {
        throw new Error(`version ${COTES[i + 1]} (:${i + 1}:) illisible : ${e.message}`);
      }
    });
    writeFileSync(fichier, serialiser(fusionnerBudgets(base, ours, theirs)));
    return 0;
  } catch (e) {
    console.error(`${fichier} : ${e.message}`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(principal(process.argv[2]));
