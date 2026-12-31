// L947 (D-47) : la boucle que cadence run enchaîne seul quand `run.loop` est déclarée : après la porte verte, revue de code (et UX d'un lot visible)
// en sous-agents de la même session, correction des écarts dans cette session, au plus `passes` passes ; après l'intégration, verdicts `raf review|ux`
// posés ; après la fin du run (branche rendue, plan appliqué), push, `cadence deliver` et QA quand `deliver:` est déclaré. Les règles :
// scripts/boucle-du-run.mjs ; ici, ce que la boucle lit et écrit de l'état du run, et les commandes qu'elle joue.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { lireBoucle, type BoucleRun } from '../../../scripts/regeneration.mjs';
import { conforme, consigneQa, consigneRevue, ligneBoucle, ligneLivraison, lireQa, lireVerdictRevue, suiteBoucle, urlQa, verdictPose, type Boucle } from '../../../scripts/boucle-du-run.mjs';
import { pousser, raisonPush } from '../../../scripts/boucle-du-run.mjs'; // L1149 : le push de la livraison, porte de livraison comprise
import { noterCompactages, suffixeCompactage, type EtatMesure } from '../../../scripts/compactages-run.mjs';
import { CONSIGNE_FINI } from '../rapport.js';
import { arreterGroupe, type AvecGroupe } from '../processus.js';

export type { Boucle };
/** Ce que la boucle lit et écrit de l'état du run (Etat, run.ts). */
interface EtatBoucle extends AvecGroupe, EtatMesure { id: string; repo: string; worktree: string; base: string; cible: string; lot?: string; lot_visible?: boolean;
  cout_usd: number; etat: string; detail: string; boucle?: Boucle }
/** Ce que run.ts prête à la boucle : la session reprise (sujet de la boucle), la question, la fin du run, l'écriture de l'état et le journal. */
interface Prets<T> { session: (prompt: string) => boolean; question: () => T | null; fin: () => T; sauver: () => void; out: (l: string) => void;
  raf: string }

const yamlDe = (dossier: string): Record<string, unknown> | null => {
  const f = join(dossier, 'cadence.yaml');
  return existsSync(f) ? (parse(readFileSync(f, 'utf8')) as Record<string, unknown> | null) : null;
};
/** `run.loop` du cadence.yaml de `dossier` (le worktree : la boucle est celle du commit du run) ; null sans elle. Mal formée : l'erreur, nommée. */
export const optionsBoucle = (dossier: string): BoucleRun | null => lireBoucle(yamlDe(dossier)?.run, join(dossier, 'cadence.yaml'));
/** Pour le socle (../socle.ts) : la boucle déclarée garde ses agents ; une clé mal formée n'en garde aucun (le run la refuse ailleurs). */
export const boucleDeclaree = (dossier: string) => { try { return optionsBoucle(dossier) !== null; } catch { return false; } };
const git = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8' });
const tete = (wt: string) => git(wt, 'rev-parse', 'HEAD').stdout.trim();
const secondes = (depuis: string) => Math.round((Date.now() - Date.parse(depuis)) / 1000);

/** La passe en cours finie : son verdict lu, ses commits comptés. Sans commit de correction, la tête jugée par la porte est remise (une reprise de
 * session retire les commits de régénération) : la porte n'est pas rejouée. Rend vrai si la porte doit être rejouée. */
function finirPasse(e: EtatBoucle, out: (l: string) => void): boolean {
  const p = e.boucle!.passes.at(-1)!;
  Object.assign(p, lireVerdictRevue(e.worktree));
  p.commits = Number(git(e.worktree, 'rev-list', '--count', `${p.sha_avant}..HEAD`).stdout.trim() || 0);
  p.duree_s = secondes(p.debut); delete p.en_cours;
  const r = !p.commits && tete(e.worktree) !== p.sha_avant ? git(e.worktree, 'reset', '-q', '--keep', p.sha_avant) : null;
  if (r && r.status !== 0) { // revue L947 (m1) : la porte rejouée sans correction n'est pas muette
    p.tete_refusee = `${r.stderr}${r.stdout}`.trim().split('\n').filter(Boolean).join(' ; ');
    out(`boucle du run (run.loop, L947) : passe de revue ${p.n} sans correction, mais la tête jugée par la porte n'a pas pu être remise (git reset --keep : ${p.tete_refusee}) : porte rejouée`);
  }
  return tete(e.worktree) !== p.sha_avant;
}

/** La boucle finie : son temps et son coût comptés, les verdicts à poser après l'intégration écrits. */
function terminer(e: EtatBoucle, max: number, arret: string | undefined, out: (l: string) => void): void {
  const b = e.boucle!, p = b.passes.at(-1), o = { id: e.id, n: p?.n ?? 0, max, arret };
  b.fin = new Date().toISOString(); b.duree_s = secondes(b.debut); b.cout_usd = e.cout_usd - b.cout_debut;
  if (p?.rendu) { b.revue = verdictPose(p.revue, o); if (e.lot_visible) b.ux = verdictPose(p.ux ?? 'non conforme — revue UX non rendue', o); }
  if (arret) b.arret = arret;
  out(ligneBoucle(b));
}

/**
 * Après chaque porte verte du run : la boucle joue sa passe suivante ou s'arrête. Rend 'suite' (intégrer), 'rejouer' (la passe a commité des
 * corrections : la porte est rejouée, puis la boucle décide) ou l'état de fin du run (question à Sylvain, session en échec ou en quota).
 */
export function passeBoucle<T>(e: EtatBoucle, p: Prets<T>): 'suite' | 'rejouer' | T {
  const opts = optionsBoucle(e.worktree);
  if (!opts || e.boucle?.fin) return 'suite';
  if (!e.lot) { p.out('boucle du run (run.loop, L947) : sans --lot, ni revue ni verdict : le lead garde la boucle'); return 'suite'; }
  const b = (e.boucle ??= { debut: new Date().toISOString(), cout_debut: e.cout_usd, passes: [] }), visible = !!e.lot_visible;
  const derniere = b.passes.at(-1);
  if (derniere?.en_cours && finirPasse(e, p.out)) { p.sauver(); return 'rejouer'; }
  if (derniere) {
    const s = suiteBoucle(derniere, opts.passes, visible);
    if (s.fini) { terminer(e, opts.passes, s.arret, p.out); p.sauver(); return 'suite'; }
  }
  const n = b.passes.length + 1;
  b.passes.push({ n, debut: new Date().toISOString(), sha_avant: tete(e.worktree), en_cours: true }); p.sauver();
  p.out(`boucle du run (run.loop, L947) : passe de revue ${n}/${opts.passes}${visible ? ' (code et UX)' : ''}, dans la même session`);
  if (!p.session(consigneRevue({ lot: e.lot, worktree: e.worktree, base: e.base, visible, n, max: opts.passes, fini: CONSIGNE_FINI }))) return p.fin();
  return p.question() ?? passeBoucle(e, p);
}

/** Revue L947 (M1) : une reprise (réponse, quota) pendant une passe de revue finit d'abord la passe : 'rejouer' la porte seulement si elle a commité
 * des corrections, sinon 'suite' (la boucle finie, ou une passe de plus jouée) ; hors d'une passe en cours, 'rejouer' (la porte du run). */
export const repriseBoucle = <T>(e: EtatBoucle, p: Prets<T>): 'suite' | 'rejouer' | T => (e.boucle?.passes.at(-1)?.en_cours ? passeBoucle(e, p) : 'rejouer');

/** Les commandes jouées par la boucle hors de toute session : sans la marque d'une session de cadence (raf refuserait review, ux et deliver). */
const envHote = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CADENCE_ORCHESTRATED'));
const jouer = (cmd: string, args: string[], cwd: string, timeout: number) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: envHote(), timeout, maxBuffer: 64 << 20 });
  return { ok: r.status === 0, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim() };
};

/** Après l'intégration, la branche encore tenue : les verdicts de la boucle posés par raf (mis en attente, appliqués à la fin du run). */
function poserVerdicts(e: EtatBoucle, raf: string, out: (l: string) => void): void {
  const b = e.boucle;
  if (!b?.fin || !e.lot) return;
  b.verdicts = [];
  for (const [quoi, v] of [['review', b.revue], ['ux', b.ux]] as const) {
    if (!v) continue;
    const r = jouer(process.execPath, [raf, quoi, e.lot, v], e.repo, 60_000), l = `raf ${quoi} ${e.lot} : ${r.ok ? 'posé' : `refusé (${r.sortie.split('\n')[0]})`}`;
    b.verdicts.push(l); out(l);
  }
}

/** La livraison est prévue : boucle finie conforme (code, et UX d'un lot visible), `run.loop.deliver` et `deliver:` déclarés. Sinon, pourquoi pas. */
function livraisonPrevue(e: EtatBoucle): { oui: boolean; pourquoi?: string } {
  const b = e.boucle, opts = b?.fin ? optionsBoucle(e.worktree) : null;
  if (!b?.fin || !opts?.deliver || yamlDe(e.repo)?.deliver == null) return { oui: false };
  if (!conforme(b.revue) || (e.lot_visible && !conforme(b.ux))) return { oui: false, pourquoi: 'livraison non faite : la boucle n\'a pas rendu le lot conforme' };
  return { oui: true };
}

/**
 * Après la fin du run intégré (branche rendue, verdicts appliqués) : push de la cible, `cadence deliver`, puis QA par la même session quand
 * deliver.verify donne une URL. Le worktree, gardé pour la QA, est retiré ensuite (`retirer`). L'état reste `integre` quoi qu'il arrive.
 */
function livrer<T>(e: EtatBoucle, p: Prets<T>): void {
  const b = e.boucle!, debut = new Date().toISOString();
  try {
    const cadence = join(dirname(p.raf), 'cadence.js'), push = pousser(jouer, cadence, e.repo, e.cible, p.out); // bin/cadence.js, à côté de bin/raf.js ; L1149 : porte de livraison si le sha n'a pas de verdict
    const d = push.ok ? jouer(process.execPath, [cadence, 'deliver'], e.repo, 2 * 3600_000) : null;
    const detail = !push.ok ? push.detail ?? `push refusé : ${raisonPush(push.sortie)}` : d!.ok ? 'cadence deliver vert' : `cadence deliver rouge : ${d!.sortie.split('\n').slice(-3).join(' ; ')}`;
    b.livraison = { ok: !!d?.ok, detail, duree_s: secondes(debut) }; p.sauver(); p.out(`livraison (L947) : ${detail}`);
    if (!d?.ok) return;
    const url = urlQa(yamlDe(e.repo));
    if (!url) { b.qa = { non_jouee: 'aucune URL dans deliver.verify' }; p.out('QA (L947) non jouée : aucune URL dans deliver.verify'); return; }
    const etat = e.etat, detailRun = e.detail;
    const fait = p.session(consigneQa({ lot: e.lot!, repo: e.repo, worktree: e.worktree, url, fini: CONSIGNE_FINI }));
    e.etat = etat; e.detail = detailRun; // une session en quota ou en échec ne défait pas l'intégration
    const qa = fait ? lireQa(e.worktree) : null;
    b.qa = qa ?? { non_jouee: fait ? 'la session n\'a pas rendu le verdict de la QA' : 'session de QA en échec ou en quota' };
    p.out(qa ? `QA (L947) : ${qa.verdict}${qa.defauts !== null ? ` (${qa.defauts} défaut(s))` : ''}` : `QA (L947) non jouée : ${(b.qa as { non_jouee: string }).non_jouee}`);
  } finally {
    arreterGroupe(e, p.out); p.sauver(); // ce que la QA a lancé (un serveur) ne survit pas au run
  }
}

/**
 * La fin d'un run intégré, branche encore tenue : la ligne de la boucle au détail (la revue conseillée retirée quand la boucle a rendu le lot
 * conforme), les verdicts posés (raf les met en attente, fin() les applique). Sans livraison : worktree retiré, fin. Avec : fin (branche rendue, plan
 * appliqué : le hook pre-push lit le verdict), push, deliver et QA dans le worktree gardé, retiré ensuite.
 */
export function finBoucle<T>(e: EtatBoucle, p: Prets<T> & { retirer: () => void }): T {
  const b = e.boucle, l = livraisonPrevue(e);
  if (b) {
    const garde = (x: string) => !(conforme(b.revue) && x.startsWith('revue conseillée : '));
    e.detail = [...e.detail.split('\n').filter((x) => x && garde(x)), ligneBoucle(b), ...(l.pourquoi ? [l.pourquoi] : [])].join('\n');
  }
  poserVerdicts(e, p.raf, p.out);
  if (!l.oui) { p.retirer(); return p.fin(); }
  const f = p.fin();
  try { livrer(e, p); } finally {
    p.retirer();
    const l = ligneLivraison(b!); // revue L947 (m2) : la ligne de fin est passée sans la livraison ni la QA ; elles sont dites en dernier, au détail aussi
    noterCompactages(e, process.env); // L1304 : la QA a pu compacter après la mesure de fin()
    if (l) { e.detail = `${e.detail}\n${l}`; p.out(`cadence run ${e.id} : ${e.etat} · ${l}${suffixeCompactage(e.compactages)}`); }
    p.sauver();
  }
  return f;
}
