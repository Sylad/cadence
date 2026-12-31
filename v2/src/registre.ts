// Registre des demandes de cadence run : .cadence/demandes/D-<n>.json ne garde que les demandes de l'humain. Sans option, le run est une consigne du
// lead (brief de correction, relevé d'erreurs, qui n'ont pas leur place au registre) : rien n'y entre, et la session qui y écrit quand même (son
// CLAUDE.md global le lui demande) est reprise comme sur une porte rouge. --demande-humaine inscrit la demande, --registre D-n rattache le run à une entrée.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { remettreEtats, type RunRegistre } from '../../scripts/registre-etats.mjs'; // la remise vit hors de v2/src (budget R29)
import { lotsDuRun } from '../../scripts/fournee-run.mjs';

export const DOSSIER = join('.cadence', 'demandes');
type Entree = { id: string; texte: string; date?: string; etat: string; lots?: string[]; runs?: string[]; [k: string]: unknown };

/** L'entrée D-n telle que la branche de départ l'a commitée ; lève si elle n'y est pas (avant toute création). */
export function entreeCommitee(repo: string, id: string): Entree {
  const r = spawnSync('git', ['show', `HEAD:${DOSSIER}/${id}.json`], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`cadence run : ${id} absente du registre (${DOSSIER}/${id}.json, commitée sur la branche de départ)`);
  return JSON.parse(r.stdout) as Entree;
}

/** Écrit l'entrée du run dans le worktree (non commitée : la session la commite avec son travail) et rend la consigne de registre de la session. */
/** `choix` : absent (consigne du lead), `humaine` (--demande-humaine) ou l'id d'une entrée existante (--registre D-n). */
export function preparerRegistre(wt: string, choix: string | undefined, a: { demande: string; lot?: string; lots?: string[]; run: string }): string {
  if (!choix) return 'Registre des demandes : ce texte est une consigne du lead, pas une demande de Sylvain : n\'écris rien dans .cadence/demandes/ '
    + '(ni entrée neuve, ni changement d\'état d\'une entrée), même si un CLAUDE.md le demande ; le lot cité suffit.';
  const d = join(wt, DOSSIER), suivant = () => `D-${Math.max(0, ...lister(d).map((f) => Number(f.slice(2, -5)))) + 1}`;
  const e: Entree = choix === 'humaine' ? { id: suivant(), texte: a.demande, date: new Date().toISOString().slice(0, 10), etat: 'ouverte', preuve: '' } : entreeCommitee(wt, choix);
  e.lots = [...new Set([...(e.lots ?? []), ...lotsDuRun(a)])]; e.runs = [...(e.runs ?? []), a.run];
  mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${e.id}.json`), `${JSON.stringify(e, null, 1)}\n`);
  return `Registre des demandes : ${choix === 'humaine' ? `cette demande est de Sylvain, cadence run l'a inscrite en ${e.id}` : `ce run sert l'entrée ${e.id} du registre`} `
    + `(${DOSSIER}/${e.id}.json, non commitée) : commite ce fichier avec ton travail, ne crée pas d'autre entrée pour cette demande, ne réécris pas son texte `
    + '(une précision s\'ajoute, datée), et ne change pas son état : elle reste « ouverte », le lead la passe à « livrée » après la livraison (L787).';
}
const lister = (d: string) => (existsSync(d) ? readdirSync(d).filter((f) => /^D-\d+\.json$/.test(f)) : []);

/** Le brief complet (v2d) fait inscrire la demande par la session : sans option, ces lignes sont retirées ; avec --registre D-n, celle qui fait créer
 *  une entrée (le texte est une consigne du lead qui sert D-n), la lecture et la relecture du registre restant. */
/** La relecture du registre gardée ne fait plus passer une demande à « livrée » (le brief du banc, lui, reste tel quel). */
export const briefRegistre = (choix: string | undefined) => (brief: string) => brief.split('\n')
  .filter((l) => choix === 'humaine' || !(choix ? /^- Crée une entrée pour CHAQUE/ : /^- (Registre des demandes|Crée une entrée pour CHAQUE|Avant de commiter, relis le registre)/).test(l))
  .map((l) => l.replace(/et passe-la à « livrée » avec sa preuve \((.*?)\)\. Une demande qui ne s'applique pas encore reste « ouverte »\./, RELECTURE)).join('\n');
const RELECTURE = 'et ajoute à son entrée une précision datée qui dit ce que ce commit en livre, avec sa preuve ($1). Ne change jamais l\'état d\'une entrée '
  + '(ni « livrée », ni « vérifiée », ni « abandonnée ») : c\'est le geste du lead après la livraison, et cadence run remet un état changé par la session.';

/** Sans option, les fichiers du registre que la session a changés depuis `depuis` (la branche de départ après rebase) : rien n'y entre. Avec --registre
 *  D-n, les entrées neuves autres que D-n (un état changé est remis par remettreEtats). */
export function registreTouche(wt: string, choix: string | undefined, depuis: string): string | null {
  if (choix === 'humaine') return null;
  const diff = (...o: string[]) => execFileSync('git', ['diff', '--name-only', ...o, depuis, 'HEAD', '--', DOSSIER], { cwd: wt, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  if (choix) {
    const n = diff('--diff-filter=A').filter((x) => x !== `${DOSSIER}/${choix}.json`);
    return n.length ? `entrée neuve au registre des demandes : ${n.join(', ')} ; ce run sert ${choix}, son texte est une consigne du lead, pas une demande de `
      + `Sylvain : supprime ces fichiers (git rm) et complète seulement ${choix}` : null;
  }
  const f = diff();
  return f.length ? `registre des demandes modifié sans --demande-humaine ni --registre : ${f.join(', ')} ; ce run est une consigne du lead, pas une demande `
    + `de Sylvain : rends ces fichiers tels qu'ils sont sur ${depuis.slice(0, 7)} (git checkout ${depuis.slice(0, 7)} -- ${DOSSIER}, les fichiers neufs supprimés)` : null;
}

/** Avant chaque porte du run : le registre refusé (registreTouche), sinon les états changés par la session remis. */
export const registreAIntegrer = (e: RunRegistre, depuis: string, out: (l: string) => void): string | null =>
  registreTouche(e.worktree, e.registre, depuis) ?? remettreEtats(e, depuis, out);
export const lignesEtatsRemis = (e: { etats_remis?: string[] }): string[] => e.etats_remis ?? [];

/** Les demandes ouvertes du registre, dites à la fin du run. */
export function registreOuvert(wt: string): string[] {
  const d = join(wt, DOSSIER);
  return lister(d).flatMap((f) => {
    try { const j = JSON.parse(readFileSync(join(d, f), 'utf8')) as { id?: string; etat?: string; texte?: string }; return j.etat === 'ouverte' ? [`${j.id ?? f} ouverte : ${j.texte ?? ''}`] : []; } catch { return [`${f} illisible`]; }
  });
}
