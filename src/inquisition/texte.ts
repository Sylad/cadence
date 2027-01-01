// L1363 : le dossier de faits et le registre en texte, tels que les lisent le terminal et le juge.
import { longDuration } from '../duree.js';
import { ATTENTE, NON_CLASSE } from './inquisition-config.js';
import type { Faits, LotFaits } from './faits.js';
import type { Sentence } from './registre.js';

const NOMS: Readonly<Record<string, string>> = { integration: 'intégration', deploiement: 'déploiement', verification: 'vérification', [NON_CLASSE]: 'non classé' };

/** Le nom affiché d'une cause du bilan. */
export function nomDeCause(cause: string): string {
  if (cause === `${ATTENTE}:mort`) return 'attente après un run mort en route';
  if (cause.startsWith(`${ATTENTE}:`)) return `attente après « ${cause.slice(ATTENTE.length + 1)} »`;
  return NOMS[cause] ?? cause;
}

const min = (n: number): string => (n < 60 ? `${n} min` : `${n} min (${longDuration(n * 60_000)})`);

function ligneDuLot(l: LotFaits): string {
  const causes = [...l.causes.filter((c) => c.cause !== NON_CLASSE), { cause: NON_CLASSE, minutes: l.causes.find((c) => c.cause === NON_CLASSE)?.minutes ?? 0 }];
  return `  ${l.projet}:${l.lot} [${l.etat}] ${min(l.minutes)}${l.ouvert ? ', en cours' : ''} = ${causes.map((c) => `${nomDeCause(c.cause)} ${c.minutes}`).join(' + ')}`;
}

const rubrique = (titre: string, lignes: string[]): string[] => ['', `${titre} : ${lignes.length || 'rien'}`, ...lignes];
const lotsEtCommits = (x: { lot: string; commit: string }[]): string => x.map((r) => `${r.lot} (${r.commit})`).join(', ');
const ou = (x: { projet: string; lot?: string }): string => `${x.projet}${x.lot ? `:${x.lot}` : ''}`;

function lignesDuCode(f: Faits): string[] {
  return f.code.flatMap((c) => {
    if (c.enService === null) return [`  ${c.projet} : code en service inconnu (${c.source})`];
    const ecart = c.enAttente.length ? `relu, pas en service : ${lotsEtCommits(c.enAttente)}` : 'tout le code relu de la branche est en service';
    const perdus = c.introuvables.length ? ` ; commit relu absent de la branche : ${lotsEtCommits(c.introuvables)}` : '';
    return [`  ${c.projet} : en service ${c.enService} (${c.source}) ; ${ecart}${perdus}`];
  });
}

/** Le dossier de faits en lignes ; chaque lot dit sa somme et ce qui n'est pas classé, même nul. */
export function rendreFaits(f: Faits): string[] {
  return [
    `Inquisition, faits de ${f.dossier} du ${f.depuis} au ${f.a}`,
    ...rubrique('Bilan des minutes par lot', f.lots.map(ligneDuLot)),
    ...rubrique('Refus', f.refus.map((r) => `  ${r.a} ${r.type} ${ou(r)} — ${r.motif || 'motif non noté'}`)),
    ...rubrique('Échecs répétés', f.repetes.map((r) => `  ${ou(r)} — ${r.quoi} × ${r.fois}`)),
    ...rubrique('Demandes sans lot ou sans effet vérifié', f.demandes.map((d) => `  ${d.ou}:${d.id} — ${d.quoi} — ${d.texte}`)),
    ...rubrique('Code relu et code en service', lignesDuCode(f)),
    ...(f.erreurs.length ? rubrique('Non lu', f.erreurs.map((e) => `  ${e}`)) : []),
  ];
}

/** Une sentence en bloc : ce qu'elle reproche, sa peine, son contrôle, et son dernier passage. */
export function rendreSentence(s: Sentence): string[] {
  const d = s.historique.at(-1), motif = d?.motif ? ` (${d.motif})` : '';
  return [
    `${s.id} [${s.etat}] ${s.titre}`,
    `  faute : ${s.faute}`,
    `  cause : ${s.cause}${s.lots.length ? ` ; lots : ${s.lots.join(', ')}` : ''}`,
    `  peine : ${s.peine}`,
    `  contrôle : ${s.controle}`,
    ...(d ? [`  dernier passage : ${d.date} ${d.etat}, par le ${d.par === 'juge' ? 'juge' : 'contrôle'}${motif}`] : []),
  ];
}
