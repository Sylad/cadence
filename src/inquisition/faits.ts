// L1363 : le dossier de faits de l'inquisition, lu sans modèle et sans rien écrire : le bilan des minutes de chaque lot, les refus, les échecs répétés,
// les demandes sans suite, l'écart entre le code relu et le code en service. Chaque fait vient d'un champ fixe ; ce qu'aucun champ ne dit est « inconnu ».
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { lotsJoues } from '../../scripts/fournee-run.mjs';
import { lireRefus, type RefusNote } from '../../scripts/refus-journal.mjs';
import { depotPrincipal, etatsDesDepots } from '../../scripts/runs-du-lot.mjs';
import { toDay } from '../dates.js';
import { gitCommonDir, tryGit } from '../git.js';
import { findProjects, isProject } from '../lead/lead.js';
import { dossierNomme, lireEtat, lireJournal } from '../lead/moteur-etat.js';
import { planLoader } from '../plan/plan-config.js';
import { readRegistre, sansAccent } from '../plan/demandes-registre.js';
import type { Lot } from '../plan/plan-types.js';
import { cadenceHome } from '../registre/registry.js';
import { verrouVivant } from '../salle/salle-local.js';
import { servedCadence } from '../service-version.js';
import { lastDelivery, maskSecrets, readFailedEntries } from '../session/state.js';
import { type Bilan, bilanDuLot, type EtapeLivraison, type RunLu } from './bilan.js';

type TypeRefus = 'integration' | 'livraison' | 'publication' | 'mise-en-service';
export interface Refus { id: string; type: TypeRefus; projet: string; depot: string; lot?: string; a: string; motif: string;
  /** La classe d'une livraison rouge, lue du champ [classe] de sa ligne ; absente : aucune classe écrite. */
  classe?: string }
export interface LotFaits extends Bilan { projet: string; depot: string; lot: string; runs: string[]; etat: string }
export interface Repete { projet: string; lot?: string; quoi: string; fois: number }
export interface DemandeFaits { ou: string; id: string; quoi: string; texte: string }
export interface CodeFaits { projet: string; enService: string | null; source: string; enAttente: { lot: string; commit: string }[]; introuvables: { lot: string; commit: string }[] }
export interface Faits { a: string; dossier: string; depuis: string; lots: LotFaits[]; refus: Refus[]; repetes: Repete[]; demandes: DemandeFaits[]; code: CodeFaits[]; erreurs: string[] }

interface Projet { nom: string; dir: string; depot: string; etat: string | null; lots: Lot[] }
interface Lecture { env: NodeJS.ProcessEnv; now: Date; depuis: Date; erreurs: string[] }
type RunDeProjet = RunLu & { lots: string[]; portes: { ok?: unknown }[]; motif: string };

const reel = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
const FERMES = new Set(['done', 'dropped']);

function lireProjet(dossier: string, dir: string, erreurs: string[]): Projet {
  const nom = relative(dossier, dir).split(sep).join('/') || basename(dir);
  let etat: string | null = null, lots: Lot[] = [];
  try { etat = join(gitCommonDir(dir), 'cadence'); } catch { erreurs.push(`${nom} : pas un dépôt git, livraisons et code en service inconnus`); }
  try { lots = planLoader(dir)().lots(); } catch (e) { erreurs.push(`${nom} : plan illisible (${(e as Error).message.split('\n')[0]}), états des lots inconnus`); }
  return { nom, dir, depot: etat ? depotPrincipal(dir) : reel(dir), etat, lots };
}

const lignes = (f: string): unknown[] => (existsSync(f) ? readFileSync(f, 'utf8').split('\n') : []).flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as unknown] : []; } catch { return []; } });

function livraisonsDe(p: Projet): (EtapeLivraison & { lots: string[] })[] {
  if (!p.etat) return [];
  return (lignes(join(p.etat, 'deliveries-steps.log')) as Partial<EtapeLivraison & { lots: string[] }>[])
    .filter((x): x is EtapeLivraison & { lots: string[] } => typeof x?.etape === 'string' && Array.isArray(x.lots) && !Number.isNaN(Date.parse(x.debut ?? '')) && !Number.isNaN(Date.parse(x.fin ?? '')));
}

const liste = <T>(v: unknown): T[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') as T[] : []);

function runsDe(projets: Projet[]): Map<string, RunDeProjet[]> {
  const parDepot = new Map<string, RunDeProjet[]>();
  for (const { depot, fichier, etat: e } of etatsDesDepots(projets.map((p) => p.dir))) {
    if (typeof e.id !== 'string' || typeof e.etat !== 'string' || typeof e.debut !== 'string' || Number.isNaN(Date.parse(e.debut))) continue;
    const run: RunDeProjet = {
      id: e.id, etat: e.etat, debut: e.debut, etapes: liste(e.etapes), travail: liste(e.travail), reponses: liste(e.reponses), portes: liste(e.portes),
      ...(e.clos && typeof e.clos === 'object' ? { clos: e.clos as { date?: string } } : {}),
      vivant: verrouVivant(fichier.replace(/\.json$/, '.verrou')), ecrit: statSync(fichier).mtimeMs, lots: lotsJoues(e as Parameters<typeof lotsJoues>[0]),
      motif: e.etat === 'refus-integration' && typeof e.detail === 'string' ? maskSecrets(court(e.detail)) : '',
    };
    const cle = depotPrincipal(depot);
    parDepot.set(cle, [...(parDepot.get(cle) ?? []), run]);
  }
  return parDepot;
}

/** Les bilans des lots dont le dernier fait daté est dans la fenêtre. */
function bilansDe(p: Projet, runs: RunDeProjet[], o: Lecture): LotFaits[] {
  const livraisons = livraisonsDe(p);
  return [...new Set(runs.flatMap((r) => r.lots))].flatMap((lot): LotFaits[] => {
    const siens = runs.filter((r) => r.lots.includes(lot)), auPlan = p.lots.find((l) => l.id === lot);
    const revue = auPlan?.review?.instant;
    const b = bilanDuLot(siens, livraisons.filter((l) => l.lots.includes(lot)), { now: o.now, ferme: !!auPlan && FERMES.has(auPlan.status), ...(revue ? { faits: [revue] } : {}) });
    if (!b || Date.parse(b.dernierFait) < o.depuis.getTime()) return [];
    return [{ projet: p.nom, depot: p.depot, lot, runs: siens.map((r) => r.id), etat: auPlan?.status ?? 'absent du plan', ...b }];
  });
}

/**
 * Les refus d'intégration d'un run : son état, et ceux qu'une réponse du lead a déjà fait repartir (`reponses[].etat`). L'identité est la fin du tour refusé,
 * lue d'un champ de l'état (étape « fin », sinon dernier tronçon de travail, sinon début du run) : jamais la date d'écriture du fichier, qui change sans nouveau refus.
 */
function refusDesRuns(p: Projet, runs: RunDeProjet[]): Refus[] {
  return runs.flatMap((r) => {
    const fins = (r.etapes ?? []).filter((e) => e.nom === 'fin').map((e) => e.depuis);
    const repris = (r.reponses ?? []).filter((x) => x.etat === 'refus-integration').map((x) => fins.filter((f) => f <= x.date).at(-1) ?? x.date);
    const courant = r.etat === 'refus-integration' && !r.vivant ? [fins.at(-1) ?? r.travail?.at(-1)?.fin ?? r.debut] : [];
    return [...new Set([...repris, ...courant])].map((a): Refus => ({
      id: `integration|${p.depot}|${r.id}|${a}`, type: 'integration', projet: p.nom, depot: p.depot, ...(r.lots.length ? { lot: r.lots.join(', ') } : {}), a, motif: r.motif || `run ${r.id} : intégration refusée`,
    }));
  });
}

/** Les livraisons rouges : le journal ne date qu'au jour, le rang distingue deux refus du même sha le même jour. */
function refusDeLivraison(p: Projet): Refus[] {
  if (!p.etat) return [];
  const vus = new Map<string, number>();
  return readFailedEntries(p.etat).map((f): Refus => {
    // la classe déduite du libellé (ligne d'avant le champ [classe]) n'est pas un fait : inconnue
    const classe = f.cls && !f.deduced ? f.cls : null;
    const cle = `livraison|${p.depot}|${f.day}|${f.sha}|${classe ?? 'inconnue'}`, rang = (vus.get(cle) ?? 0) + 1;
    vus.set(cle, rang);
    return { id: `${cle}|${rang}`, type: 'livraison', projet: p.nom, depot: p.depot, a: f.day, motif: `${classe ?? 'classe inconnue'} : ${f.reason}`, ...(classe ? { classe } : {}) };
  });
}

/** Les refus de publication, de mise en service et de livraison d'avant l'action, notés par scripts/refus-journal.mjs ; le rang distingue deux refus du même instant. */
function refusNotes(p: Projet, notes: RefusNote[]): Refus[] {
  const vus = new Map<string, number>();
  return notes.filter((n) => n.depot === p.depot).map((n): Refus => {
    const cle = `${n.type}|${n.depot}|${n.a}`, rang = (vus.get(cle) ?? 0) + 1;
    vus.set(cle, rang);
    return { id: `${cle}|${rang}`, type: n.type as TypeRefus, projet: p.nom, depot: p.depot, a: n.a, motif: maskSecrets(`${n.version ? `${n.version} : ` : ''}${n.motif ?? ''}`) };
  });
}

/**
 * Les lignes du journal du moteur, chacune au projet qu'elle désigne : par son champ `dossier` (suites d'intégration), sinon par `projet`, qui est un chemin
 * depuis le dossier où le moteur passe (`dossier` de son état). Jamais par la fin du nom : `x/alpha` et `y/alpha` se confondraient. Sans l'un ni l'autre, dit.
 */
function journalDuMoteur(projets: Projet[], o: Lecture) {
  const home = cadenceHome(o.env), passage = lireEtat(home).dossier;
  const parDossier = new Map(projets.map((p) => [reel(p.dir), p]));
  let perdues = 0;
  const lus = lireJournal(home).filter((e) => e.projet !== undefined && Date.parse(e.a) >= o.depuis.getTime()).flatMap((e) => {
    const dossier = e.dossier ?? (passage ? dossierNomme(passage, e.projet!) : null);
    if (!dossier) { perdues++; return []; }
    const p = parDossier.get(reel(resolve(dossier)));
    return p ? [{ e, p }] : [];
  });
  if (perdues) o.erreurs.push(`journal du moteur : ${perdues} ligne(s) sans dossier, et l'état du moteur ne dit pas d'où il passe : non attribuée(s)`);
  return lus;
}

function repetitions(p: Projet, runs: RunDeProjet[], livraison: Refus[], moteur: { lot?: string }[]): Repete[] {
  const compte = new Map<string, Repete>();
  const ajouter = (quoi: string, lot?: string) => {
    const cle = JSON.stringify([lot ?? null, quoi]), r = compte.get(cle) ?? { projet: p.nom, ...(lot ? { lot } : {}), quoi, fois: 0 };
    compte.set(cle, { ...r, fois: r.fois + 1 });
  };
  for (const r of runs) {
    for (const lot of r.lots) {
      if (r.etat !== 'integre' && !r.vivant) ajouter(`run fini « ${r.etat === 'en-cours' ? 'mort en route' : r.etat} »`, lot);
      r.portes.filter((x) => x.ok === false).forEach(() => ajouter('porte rouge', lot));
      (r.reponses ?? []).forEach((x) => ajouter(`run rendu « ${x.etat} » puis relancé`, lot));
    }
  }
  livraison.forEach((f) => ajouter(`livraison rouge (${f.classe ?? 'classe inconnue'})`));
  moteur.forEach((e) => ajouter('lancement refusé par le moteur', e.lot));
  return [...compte.values()].filter((r) => r.fois >= 2).sort((a, b) => b.fois - a.fois);
}

const court = (t: string): string => { const l = t.split('\n')[0]!; return l.length > 140 ? `${l.slice(0, 139)}…` : l; };

/** Une demande ouverte sans lot, ouverte alors que tous ses lots sont clos, ou livrée sans que son effet soit vérifié. */
function demandesDe(ou: string, dir: string, lots: Lot[], erreurs: string[]): DemandeFaits[] {
  const lu = readRegistre(dir);
  if (lu.error) erreurs.push(`${ou} : registre des demandes illisible (${lu.error})`);
  return lu.files.flatMap(({ id, entry, error }): DemandeFaits[] => {
    if (!entry) { erreurs.push(`${ou} : ${id} illisible (${error})`); return []; }
    const etat = sansAccent((entry.etat ?? '').trim()), siens = entry.lots ?? [];
    const dit = (quoi: string) => [{ ou, id, quoi, texte: court(entry.texte ?? '') }];
    if (etat === 'livree') return dit('livrée, effet non vérifié');
    if (etat !== 'ouverte') return [];
    if (!siens.length) return dit('ouverte sans lot');
    return siens.every((l) => FERMES.has(lots.find((x) => x.id === l)?.status ?? '')) ? dit(`ouverte, ses lots sont clos (${siens.join(', ')})`) : [];
  });
}

/** Le code en service d'un projet : la copie servie de cadence quand c'est son dépôt, sinon son dernier sha livré ; null : inconnu. */
function codeServi(p: Projet, env: NodeJS.ProcessEnv): { sha: string | null; source: string } {
  const s = servedCadence(env);
  if (s && 'repo' in s && s.repo && reel(s.repo) === p.depot) return { sha: tryGit(s.dir, ['rev-parse', 'HEAD']), source: 'copie en service' };
  const livre = p.etat ? lastDelivery(p.etat) : null;
  return livre ? { sha: tryGit(p.dir, ['rev-parse', '--verify', `${livre}^{commit}`]), source: `dernière livraison ${livre.slice(0, 7)}` } : { sha: null, source: 'ni copie en service, ni livraison notée' };
}

function codeDe(p: Projet, o: Lecture): CodeFaits | null {
  const relus = p.lots.flatMap((l) => (l.review?.verdict === 'conforme' && l.review.commit ? [{ lot: l.id, commit: l.review.commit, date: l.review.date }] : []));
  if (!relus.length || !p.etat) return null;
  const { sha, source } = codeServi(p, o.env);
  if (!sha) return { projet: p.nom, enService: null, source, enAttente: [], introuvables: [] };
  const histoire = (rev: string) => (tryGit(p.dir, ['rev-list', rev]) ?? '').split('\n');
  const contient = (h: string[]) => { const s = new Set(h); return (c: string) => s.has(c) || (c.length < 40 && h.some((x) => x.startsWith(c))); };
  const servi = contient(histoire(sha)), branche = contient(histoire('HEAD')), hors = relus.filter((r) => !servi(r.commit));
  const nu = ({ lot, commit }: { lot: string; commit: string }) => ({ lot, commit: commit.slice(0, 7) });
  return { projet: p.nom, enService: sha.slice(0, 7), source, enAttente: hors.filter((r) => branche(r.commit)).map(nu),
    introuvables: hors.filter((r) => !branche(r.commit) && r.date >= toDay(o.depuis)).map(nu) };
}

/** Les projets lus : le dossier lui-même quand il porte un plan, et ceux qu'il contient. */
const projetsDe = (dossier: string, depth: number): string[] => [...(isProject(dossier) ? [dossier] : []), ...findProjects(dossier, depth)];

/** Le dossier de faits de `dossier` depuis `depuis`. Lecture seule. */
export function lireFaits(dossier: string, o: { env: NodeJS.ProcessEnv; now: Date; depuis: Date; depth: number }): Faits {
  const l: Lecture = { ...o, erreurs: [] };
  const projets = projetsDe(dossier, o.depth).map((d) => lireProjet(dossier, d, l.erreurs));
  const runs = runsDe(projets), moteur = journalDuMoteur(projets, l), notes = lireRefus(cadenceHome(o.env));
  const depuisJour = toDay(o.depuis), recent = (r: Refus) => (r.a.length === 10 ? r.a >= depuisJour : Date.parse(r.a) >= o.depuis.getTime());
  const faits: Faits = { a: o.now.toISOString(), dossier, depuis: o.depuis.toISOString(), lots: [], refus: [], repetes: [], demandes: [], code: [], erreurs: l.erreurs };
  for (const p of projets) {
    const siens = runs.get(p.depot) ?? [], bilans = bilansDe(p, siens, l), dansFenetre = new Set(bilans.flatMap((b) => b.runs)), livraison = refusDeLivraison(p).filter(recent);
    const duMoteur = moteur.filter((x) => x.p === p).map((x) => x.e);
    faits.lots.push(...bilans);
    faits.refus.push(...refusDesRuns(p, siens).filter(recent), ...livraison,
      ...refusNotes(p, notes).filter(recent),
      ...duMoteur.filter((e) => e.type === 'suite' && e.refus === 'integration')
        .map((e): Refus => ({ id: `integration|moteur|${p.depot}|${e.lot}|${e.a}`, type: 'integration', projet: p.nom, depot: p.depot, ...(e.lot ? { lot: e.lot } : {}), a: e.a, motif: e.cause ?? '' })));
    faits.repetes.push(...repetitions(p, siens.filter((r) => dansFenetre.has(r.id)), livraison, duMoteur.filter((e) => e.type === 'refus')));
    faits.demandes.push(...demandesDe(p.nom, p.dir, p.lots, l.erreurs));
    const code = codeDe(p, l);
    if (code) faits.code.push(code);
  }
  if (!projets.some((p) => p.dir === dossier)) faits.demandes.push(...demandesDe('dossier', dossier, [], l.erreurs));
  faits.lots.sort((a, b) => b.minutes - a.minutes);
  return faits;
}
