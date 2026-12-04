// Les options de `cadence sondes` (L778) : seuils par défaut, ligne de commande, et barres de défilement classiques (L1066). Playwright lance
// Chromium sans tête avec `--hide-scrollbars` : les barres n'y prennent aucune largeur, et les défauts de mise en page qu'elles causent (liste
// écrasée, barre décalée de la largeur de la barre) ne s'y voient jamais. `--barres` retire ce drapeau ; le rapport dit avec quelles barres la
// passe a été jouée.
import { parseArgs } from 'node:util';

/** Les seuils par défaut, documentés dans docs/sondes-interaction.md#thresholds. */
export const DEFAUTS = Object.freeze({ seuil: 1, max: 30, parListe: 3, attente: 1000, charge: 5000, repos: 3000, largeur: 1440, hauteur: 900 });

const USAGE = 'usage : cadence sondes <url> [--largeur 1440] [--hauteur 900] [--seuil 1] [--max 30] [--par-liste 3] [--attente 1000] [--charge 5000] '
  + '[--repos 3000] [--attendus docs/qa/expectations.md] [--route /chemin] [--sans-balayage] [--barres] [--json fichier] [--captures dossier]';

const NOMBRES = { largeur: 'largeur', hauteur: 'hauteur', seuil: 'seuil', max: 'max', 'par-liste': 'parListe', attente: 'attente', charge: 'charge', repos: 'repos' };

/** La ligne de commande en options ; lève une Error lisible. */
export function lireOptions(argv) {
  const opts = Object.fromEntries(Object.keys(NOMBRES).map((k) => [k, { type: 'string' }]));
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { ...opts, attendus: { type: 'string' }, route: { type: 'string' },
    json: { type: 'string' }, captures: { type: 'string' }, 'sans-balayage': { type: 'boolean' }, barres: { type: 'boolean' } } });
  if (positionals.length !== 1 || !/^(https?|file):/.test(positionals[0])) throw new Error(USAGE);
  const { attendus, route, json, captures, barres = false } = values;
  const o = { ...DEFAUTS, url: positionals[0], attendus, route, json, captures, sansBalayage: !!values['sans-balayage'], barres };
  for (const [cle, champ] of Object.entries(NOMBRES)) {
    if (values[cle] === undefined) continue;
    const n = Number(values[cle]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${cle} : nombre positif attendu, reçu « ${values[cle]} »`);
    o[champ] = n;
  }
  return o;
}

/** Les options de lancement de Chromium : `ignoreDefaultArgs: ['--hide-scrollbars']` avec barres, rien sinon. */
export const optionsBarres = (barres) => (barres ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {});

/** Le libellé de l'en-tête du rapport : barres classiques, ou masquées (le lancement par défaut de Playwright). */
export const libelleBarres = (barres) => (barres ? 'barres de défilement classiques' : 'barres de défilement masquées (sans --barres)');
