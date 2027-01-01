// Les options d'un lancement de `cadence run "<demande>"` (ou de --relire, L1009) et les mots de la demande. `--fond`, `--sans-maquette`, `--hors-ordre`
// sont relus dans les arguments par v2/src/run/cli.ts. JavaScript, comme scripts/reponse-fond.mjs (lireReponse) : le budget de lignes de v2/src (R29).

/** Les options sans valeur et le champ qu'elles posent. */
const DRAPEAUX = { '--sans-porte': 'sansPorte', '--complet': 'complet', '--relire': 'relire', '--sans-integration': 'sansIntegration' };

/** Les options suivies d'une valeur et ce qu'elles en font ; `v` est undefined quand la valeur manque. Une Map : un mot de la demande n'y trouve jamais une méthode d'objet. */
const A_VALEUR = new Map([
  ['--piece', (o, v) => { o.pieces.push(v); }],
  ['--taille', (o, v) => { o.taille = v; }],
  ['--sans-spec', (o, v) => { o.sansSpec = v ?? ''; }],
  ['--lot', (o, v) => { o.lot = v; }],
  ['--avec', (o, v) => { o.avec = [o.avec, v ?? ''].filter((x) => x !== undefined).join(','); }], // L1346 : plusieurs --avec s'ajoutent
  ['--registre', (o, v) => { o.registres.push(/^D-\d+$/.test(v ?? '') ? v : ''); }], // ou --demande-humaine : une seule des deux, et un id D-<n>
  ['--modele', (o, v) => { o.choix = v ?? ''; }],
]);

/** Les options lues ; une valeur manquante reste vide ou undefined, cli.ts refuse alors l'usage. */
export function optionsLancement(a) {
  const o = { pieces: [], mots: [], registres: [], taille: undefined, lot: undefined, avec: undefined, choix: undefined,
    sansPorte: false, complet: false, relire: false, sansIntegration: false, sansSpec: undefined };
  for (let i = 0; i < a.length; i++) {
    const lireValeur = A_VALEUR.get(a[i]);
    if (lireValeur) lireValeur(o, a[++i]);
    else if (DRAPEAUX[a[i]]) o[DRAPEAUX[a[i]]] = true;
    else if (a[i] === '--demande-humaine') o.registres.push('humaine');
    else if (!['--fond', '--sans-maquette', '--hors-ordre'].includes(a[i])) o.mots.push(a[i]);
  }
  return o;
}

/**
 * L1123 : `--sans-integration` avec une option qui le contredit, ou ailleurs qu'au lancement d'un run ; null quand la combinaison a un sens.
 * --sans-porte n'existe que pour intégrer sans porte ; --relire ne lance aucun run ; un run repris (--reponse) garde le choix fait à son lancement.
 */
export function refusSansIntegration(a) {
  if (!a.includes('--sans-integration')) return null;
  const avec = ['--sans-porte', '--relire', '--reponse'].find((x) => a.includes(x));
  if (!avec) return null;
  const pourquoi = avec === '--sans-porte' ? '--sans-porte sert à intégrer un run sans porte, --sans-integration garde la porte et n\'intègre pas'
    : avec === '--relire' ? '--relire ne lance aucun run, il n\'y a rien à intégrer'
      : 'un run repris garde le choix fait à son lancement ; --sans-integration se donne au lancement (cadence run "<demande>" --sans-integration)';
  return `cadence run : --sans-integration et ${avec} ne vont pas ensemble : ${pourquoi} (L1123)`;
}

/** L1346 : `--avec` sans porteur (--lot), ou là où aucun run ne se lance ; la ligne nomme les lots demandés. null quand la combinaison a un sens. */
export function refusAvec(a) {
  if (!a.includes('--avec')) return null;
  const lots = a[a.indexOf('--avec') + 1] ?? '';
  const pourquoi = a.includes('--reponse') ? 'un run repris garde les lots de son lancement'
    : a.includes('--relire') ? '--relire ne lance aucun run, aucun lot n\'est porté'
      : !a.includes('--lot') ? '--lot manque : il nomme le lot porteur (cadence run "<demande>" --lot L1 --avec L2,L3)'
        : lots.split(',').some((l) => !l.trim()) ? 'une liste d\'ids séparés par des virgules est attendue (--avec L2,L3)' : '';
  return pourquoi ? `cadence run : --avec ${lots} refusé : ${pourquoi} (L1346)` : null;
}

/**
 * L1327 : `--sans-spec` sans raison (vide, ou l'option suivante prise pour elle), ou ailleurs qu'au lancement d'un run ; null quand elle a un sens. Une reprise
 * (--reponse) et une relecture de brief (--relire) ne demandent pas de spec prête : la raison y serait notée au plan pour rien.
 */
export function refusSansSpec(a) {
  const i = a.indexOf('--sans-spec');
  if (i < 0) return null;
  const avec = ['--relire', '--reponse'].find((x) => a.includes(x)), raison = a[i + 1]?.trim();
  if (avec) return `cadence run : --sans-spec et ${avec} ne vont pas ensemble : ${avec} ne demande pas de spec prête ; --sans-spec se donne au lancement (cadence run "<demande>" --sans-spec "<raison>") (L1327)`;
  return !raison || raison.startsWith('-') ? 'cadence run : --sans-spec veut sa raison, notée au plan : --sans-spec "<raison>" (L1327)' : null;
}

/**
 * Le refus d'un lancement, message complet, ou null : --sans-integration (L1123), --avec (L1346) ou --sans-spec (L1327) contredit ou incomplet, puis une option inconnue (un mot de
 * `mots` qui commence par « - » : une option mal tapée, ou une demande qui commence par « - », ne part pas en session).
 */
export function refusLancement(a, mots, aide) {
  const inconnue = mots.find((m) => m.startsWith('-'));
  return refusSansIntegration(a) ?? refusAvec(a) ?? refusSansSpec(a) ?? (inconnue ? `cadence run : option inconnue : ${inconnue}\nusage :\n${aide}` : null);
}

/** L1123 : les lignes de l'aide de cadence run (AIDE_RUN, v2/src/run/cli.ts) qui disent --sans-integration. */
export const AIDE_SANS_INTEGRATION = `  --sans-integration (L1123) : tout comme d'habitude (worktree, session, porte complète, correction si rouge) mais la cible ne bouge pas : les commits restent
           sur la branche du run, état fini-sans-integration (« fini sans intégration, branche <nom> à revoir », code 0), intégrés par le lead après la revue ;
           --liste et --clore le traitent comme un run fini sans intégration (L745) ; refusé avec --sans-porte, --relire ou --reponse`;
export { AIDE_BRIEF, titreDemande } from './echanges-ia.mjs'; // L1195 : l'aide de --brief, dans AIDE_RUN ; le nom d'un run dans --liste (revue L1195, D2)

/** L1327 : les lignes de l'aide de cadence run qui disent la garde de la spec et --sans-spec. */
export const AIDE_SANS_SPEC = `  L1327 : un lot visible (visible: true, ou screen: au plan) ne part qu'avec sa spec prête et commitée (cadence spec pret <fiche>) ; sinon refus avant toute écriture,
           avec ce qui manque et la commande à jouer ; un lot déjà commencé (une correction) passe ; --sans-spec "<raison>" lance quand même, la raison notée au plan`;
