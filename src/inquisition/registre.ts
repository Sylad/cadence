// L1363 : le registre des sentences, un JSON versionné par git à côté du cadence.yaml qui porte la clé inquisition:. Deux auteurs seulement : le contrôle
// d'une sentence, qui la fait passer de « ouverte » à « expiée » quand il rend 0, et le juge, seul à inscrire, purger, lever ou rouvrir.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isObject } from '../config/yaml-keys.js';
import { commitPaths, gitRoot } from '../git.js';
import { RafError } from '../plan/plan-types.js';
import { releaseLock, takeLock } from '../porte/lock.js';
import { commitRefusal } from '../repo/repo-held.js';
import { sandboxEnv } from '../session-claude/sandbox.js';
import { maskSecrets } from '../session/state.js';
import { commande, type ConfigInquisition } from './inquisition-config.js';

export const ETATS = ['ouverte', 'expiée', 'purgée', 'levée'] as const;
export type Etat = (typeof ETATS)[number];
interface Passage { date: string; etat: Etat; par: 'juge' | 'controle'; motif?: string }
/** Ce que le juge écrit pour une sentence neuve ; `controle` : la commande qui rend 0 quand la peine est faite. */
export interface NouvelleSentence { titre: string; faute: string; cause: string; lots: string[]; peine: string; controle: string }
export interface Sentence extends NouvelleSentence { id: string; etat: Etat; historique: Passage[] }
export interface Decision { id: string; etat: Etat; motif: string; controle?: string }
export interface Jugement { sentences: NouvelleSentence[]; decisions: Decision[] }
interface Registre { version: 1; sentences: Sentence[] }
interface Contexte { home: string; env: NodeJS.ProcessEnv; now: Date }

/** Le dossier d'état d'une inquisition, un par dossier réel : deux dossiers de même nom n'y partagent rien. */
export function dossierEtat(home: string, racine: string): string {
  const reel = existsSync(racine) ? realpathSync(racine) : racine;
  const dir = join(home, 'inquisition', `${basename(reel)}-${createHash('sha256').update(reel).digest('hex').slice(0, 12)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function ecrireJson(fichier: string, valeur: unknown): void {
  mkdirSync(dirname(fichier), { recursive: true });
  const tmp = `${fichier}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(valeur, null, 2)}\n`);
  renameSync(tmp, fichier);
}

const estSentence = (s: unknown): s is Sentence => isObject(s) && ['id', 'titre', 'faute', 'cause', 'peine', 'controle'].every((c) => typeof s[c] === 'string')
  && Array.isArray(s.lots) && Array.isArray(s.historique) && (ETATS as readonly unknown[]).includes(s.etat);

/** Le registre ; absent : vide. Illisible : refusé, jamais réécrit par-dessus. */
export function lireRegistre(c: ConfigInquisition): Registre {
  const f = join(c.racine, c.registre), suite = 'rien n\'y est écrit ; le réparer, ou reprendre la version de git';
  if (!existsSync(f)) return { version: 1, sentences: [] };
  let lu: unknown;
  try { lu = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { throw new RafError(`${f} illisible (${(e as Error).message}) : ${suite}`); }
  if (isObject(lu) && lu.version === 1 && Array.isArray(lu.sentences) && lu.sentences.every(estSentence)) return lu as unknown as Registre;
  throw new RafError(`${f} : pas un registre d'inquisition (version 1, sentences) : ${suite}`);
}

/** Ce que le juge peut écrire depuis chaque état ; « expiée » n'y figure jamais : seul le contrôle la donne. */
const DU_JUGE: Readonly<Record<Etat, readonly Etat[]>> = { ouverte: ['levée'], 'expiée': ['purgée', 'levée', 'ouverte'], 'purgée': ['ouverte'], 'levée': ['ouverte'] };

function refusDecision(s: Sentence | undefined, d: Decision): string | null {
  if (!s) return `${d.id} : sentence inconnue du registre`;
  if (d.etat === 'expiée') return `${d.id} : le juge ne passe pas à « expiée », seul son contrôle le fait`;
  if (d.controle && d.etat !== 'ouverte') return `${d.id} : un contrôle ne se remplace que sur une sentence rouverte (« ouverte »), pas « ${d.etat} »`;
  if (s.etat === 'ouverte' && d.etat === 'ouverte') return d.controle && d.controle !== s.controle ? null : `${d.id} : déjà ouverte`;
  return DU_JUGE[s.etat].includes(d.etat) ? null : `${d.id} : de « ${s.etat} » à « ${d.etat} », passage refusé`;
}

const casDe = (s: NouvelleSentence): string => JSON.stringify([s.cause, [...s.lots].sort(), s.controle.trim()]);

interface Fait { lignes: string[]; inscrites: string[]; decidees: string[] }

function decider(r: Registre, d: Decision, date: string, fait: Fait): void {
  const s = r.sentences.find((x) => x.id === d.id), refus = refusDecision(s, d);
  if (refus || !s) { fait.lignes.push(`décision refusée — ${refus}`); return; }
  fait.lignes.push(`${s.id} : ${s.etat} → ${d.etat} (${d.motif})`);
  fait.decidees.push(s.id);
  s.etat = d.etat;
  if (d.controle) s.controle = d.controle;
  s.historique.push({ date, etat: d.etat, par: 'juge', motif: d.motif });
}

function ouvrir(r: Registre, n: NouvelleSentence, date: string, fait: Fait): void {
  const deja = r.sentences.find((s) => (s.etat === 'ouverte' || s.etat === 'expiée') && casDe(s) === casDe(n));
  if (deja) { fait.lignes.push(`sentence « ${n.titre} » non inscrite : ${deja.id} porte déjà la même cause, les mêmes lots et le même contrôle`); return; }
  const id = `I-${1 + Math.max(0, ...r.sentences.map((s) => Number(/^I-(\d+)$/.exec(s.id)?.[1] ?? 0)))}`;
  const { titre, faute, cause, lots, peine, controle } = n;
  r.sentences.push({ id, titre, faute, cause, lots, peine, controle, etat: 'ouverte', historique: [{ date, etat: 'ouverte', par: 'juge' }] });
  fait.inscrites.push(id);
  fait.lignes.push(`${id} ouverte : ${titre} — peine : ${peine}`);
}

/** Commite le seul registre ; la ligne dit le commit, ou pourquoi il n'y en a pas (le fichier, lui, est écrit). */
function commiter(c: ConfigInquisition, sujet: string, env: NodeJS.ProcessEnv): string {
  if (!gitRoot(c.racine)) return `registre écrit : ${c.registre} (hors d'un dépôt git : non versionné)`;
  try {
    const refus = commitRefusal(c.racine, env);
    if (refus) return `registre écrit, non commité : ${refus.split('\n')[0]}`;
    return `registre commité ${commitPaths(c.racine, [c.registre], `chore(inquisition): ${sujet}`)} : ${c.registre}`;
  } catch (e) {
    return `registre écrit, non commité (${(e as Error).message.split('\n')[0]}) : ${c.registre}`;
  }
}

/** Relit le registre sous verrou, le change et le réécrit d'un bloc. `changer` rend le sujet du commit, ou null : rien à écrire. */
async function modifier(c: ConfigInquisition, o: Contexte, changer: (r: Registre) => string | null): Promise<string[]> {
  const verrou = join(dossierEtat(o.home, c.racine), 'registre.lock');
  for (let essai = 0; ; essai++) {
    const pris = takeLock(verrou, { pid: process.pid, wave: 'registre', started: new Date().toISOString() });
    if (pris.ok) break;
    if (essai >= 100) throw new RafError(`registre tenu par le processus ${pris.held.pid} depuis 10 s : rien n'est écrit, relancer la commande`);
    await new Promise<void>((r) => { setTimeout(r, 100); });
  }
  try {
    const r = lireRegistre(c), sujet = changer(r);
    if (sujet === null) return [];
    ecrireJson(join(c.racine, c.registre), r);
    return [commiter(c, sujet, o.env)];
  } finally {
    releaseLock(verrou, process.pid);
  }
}

/** Inscrit un jugement : une ligne par écriture ou refus. */
export async function inscrire(c: ConfigInquisition, j: Jugement, o: Contexte): Promise<Fait> {
  const fait: Fait = { lignes: [], inscrites: [], decidees: [] }, date = o.now.toISOString();
  const commit = await modifier(c, o, (r) => {
    j.decisions.forEach((d) => decider(r, d, date, fait));
    j.sentences.forEach((n) => ouvrir(r, n, date, fait));
    const ids = [...fait.inscrites, ...fait.decidees];
    return ids.length ? `jugement (${ids.join(', ')})` : null;
  });
  return { ...fait, lignes: [...fait.lignes, ...commit] };
}

/** Joue un contrôle depuis le dossier de l'inquisition, sans accès à la production ; coupé, avec ses enfants, au délai. `code` null : pas de réponse. */
function jouerControle(commande: string, c: ConfigInquisition, base: NodeJS.ProcessEnv): Promise<{ code: number | null; dit: string }> {
  const { set, unset } = sandboxEnv(false), env: NodeJS.ProcessEnv = { ...base, ...set };
  for (const v of unset) delete env[v];
  return new Promise((rendre) => {
    const fils = spawn('sh', ['-c', commande], { cwd: c.racine, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '', coupe = false;
    const noter = (d: Buffer) => { sortie = (sortie + d.toString('utf8')).slice(-4000); };
    fils.stdout.on('data', noter);
    fils.stderr.on('data', noter);
    const tuer = () => { try { process.kill(-fils.pid!, 'SIGKILL'); } catch { /* groupe déjà fini */ } };
    const delai = setTimeout(() => { coupe = true; tuer(); }, c.controleMin * 60_000);
    fils.once('error', (e) => { clearTimeout(delai); rendre({ code: null, dit: `contrôle non lancé : ${e.message}` }); });
    fils.once('exit', tuer);
    fils.once('close', (code) => {
      clearTimeout(delai);
      const derniere = maskSecrets(sortie.trim().split('\n').at(-1) ?? '').slice(0, 160); // écrite au registre, donc commitée
      if (coupe) rendre({ code: null, dit: `contrôle coupé après ${c.controleMin} min` });
      else rendre({ code, dit: `contrôle ${code === null ? 'tué' : `code ${code}`}${derniere ? ` : ${derniere}` : ''}` });
    });
  });
}

/** Les sentences ouvertes dont jouer le contrôle : toutes, ou la seule nommée. */
function aControler(c: ConfigInquisition, id: string | undefined): Sentence[] {
  const { sentences } = lireRegistre(c);
  if (id === undefined) return sentences.filter((s) => s.etat === 'ouverte');
  const s = sentences.find((x) => x.id === id);
  if (!s) throw new RafError(`${id} : sentence inconnue de ${c.registre} (${commande(c, 'registre')} les liste)`);
  if (s.etat !== 'ouverte') throw new RafError(`${id} est « ${s.etat} » : seul le contrôle d'une sentence ouverte se joue`);
  return [s];
}

/** Joue le contrôle des sentences ouvertes (ou d'une seule) et passe à « expiée » celles où il rend 0. */
export async function expier(c: ConfigInquisition, o: Contexte & { id?: string }): Promise<string[]> {
  const lignes: string[] = [];
  for (const s of aControler(c, o.id)) {
    const { code, dit } = await jouerControle(s.controle, c, o.env);
    if (code !== 0) { lignes.push(`${s.id} reste ouverte (${dit})`); continue; }
    let change = false;
    // relue sous verrou : le juge a pu la lever, ou changer son contrôle, pendant que celui-ci jouait
    const commit = await modifier(c, o, (r) => {
      const la = r.sentences.find((x) => x.id === s.id);
      if (la?.etat !== 'ouverte' || la.controle !== s.controle) return null;
      la.etat = 'expiée';
      la.historique.push({ date: o.now.toISOString(), etat: 'expiée', par: 'controle', motif: dit });
      change = true;
      return `${s.id} expiée`;
    });
    lignes.push(change ? `${s.id} : ouverte → expiée (${dit})` : `${s.id} : changée pendant son contrôle, laissée telle quelle`, ...commit);
  }
  return lignes;
}
