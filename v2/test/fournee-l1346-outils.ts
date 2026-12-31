// L1346 : le dépôt d'essai d'une fournée. Son plan est une copie de la chaîne L1346 → L1351 de .cadence/raf.yaml de ce dépôt au commit 8a0f2f862 (ids,
// titres, after:, note de L1351), avec L1330 clos et L1338 abandonné au même plan ; seul le statut de L1346 (doing) est celui d'un lot qu'on lance.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { depot, git } from './run-outils.js';

export const NOTE_L1351 = 'Vécu 31-12 13 h 43 : après ajout de porte.gate.install dans cadence.yaml, la porte de maritime a dit « cache utilisé (empreinte a8edeb34) »';
export const LOTS = [
  { id: 'L1338', title: 'remote-gate : porte.gate.overflow sans effet depuis 3.0.0, clé et page à retirer', status: 'dropped' },
  { id: 'L1330', title: "Lot à part de l'arbitrage de L1308 : reprendre les 4 défaut(s) « à suivre » de sa relecture", status: 'done' },
  { id: 'L1346', title: "Un run dit lui-même les lots qu'il porte (cadence run --lot L1 --avec L2,L3) : état du run, tirage, garde de commit et listes (D-149, D-140)", status: 'doing' },
  { id: 'L1347', title: 'Salle v3, serveur : place unique de chaque lot, compteurs, performance, histoire (D-149)', status: 'todo', after: ['L1346'], uses: ['navigateur'], notes: [{ date: '2026-12-31', text: 'fichiers : src/salle/serveur.ts' }] },
  { id: 'L1348', title: "Salle v3, tests d'acceptation dans un vrai navigateur, écrits depuis la fiche avant la page (D-149)", status: 'todo', after: ['L1347'] },
  { id: 'L1349', title: "Salle v3, page : parcours des lots en colonnes, histoire d'un lot, journée des machines, performance (D-149)", status: 'todo', after: ['L1348'] },
  { id: 'L1351', title: "Porte sur une autre machine : dépendances Python copiées inutilisables, refus clair, et cache rejoué", status: 'todo', notes: [{ date: '2026-12-31', text: NOTE_L1351 }] },
];
/** Le plan en YAML (JSON en est un sous-ensemble) ; `sans` : les champs que le test n'utilise pas. */
const planYaml = (lots: object[] = LOTS): string =>
  `version: 1\nproject: essai\nprefix: L\nlots:\n${lots.map((l) => `  - ${JSON.stringify({ estimate: 1, created: '2026-12-31', ...l })}`).join('\n')}\n`;
/** Un dépôt jetable avec ce plan, commité. */
export function depotFournee(porte?: string, lots?: object[]): string {
  const repo = depot(porte);
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), planYaml(lots));
  git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
  return repo;
}
/** Un commit dans le worktree : un fichier, un message. */
export const commiteMessage = (cwd: string, fichier: string, message: string): void => {
  writeFileSync(join(cwd, fichier), 'ok');
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', message);
};
