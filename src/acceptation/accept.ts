import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { Ref } from '../plan/plan.js';
import { admettreFiche, type Acquittement, type Amendement } from './fiche-amendee.js';
import { PLAN_ACTIONS } from '../plan/plan-commit.js';
import { gitSync } from '../../scripts/git-tampon.mjs';

// Acceptation d'un lot (spec etape-spec S5) : le fichier acceptation.json d'un lot et le verrou de ses tests rouges.
//
// acceptation.json (`<spec.dir>/<écran>/acceptation-<lot>.json`, un fichier par lot : deux lots sur un même écran ne se
// partagent pas le verrou) : { lot, fiche, fichiers[], vert, empreintes? }. La session accept écrit lot, fiche,
// fichiers et `vert: false` ; une fois ses contrôles passés, le PROGRAMME scelle le fichier (empreinte git de chaque
// fichier de tests) et le commite : ce commit est le commit rouge. Le sha du commit rouge n'est écrit nulle part dans
// le fichier (une session pourrait le réécrire) : c'est le dernier commit de l'historique git qui a changé le fichier
// autrement que par sa clé `vert` (`redSha`). La seule différence tolérée sur ce fichier, par rapport à ce commit, est
// la clé `vert`, posée par le cycle (`setVert`).

export interface Acceptation {
  lot: string;
  fiche: string;
  fichiers: string[];
  vert: boolean;
  /**
   * Acceptation de bout en bout (navigateur, build requis) : même à `vert: true` elle reste hors du lanceur ordinaire et de la CI unitaire ; la suite
   * e2e la lance après le build.
   */
  e2e?: boolean;
  /** Empreinte git (blob) de chaque fichier de tests, posée par le programme au scellé. */
  empreintes?: Record<string, string>;
  /**
   * Ids des règles de la fiche dont le lot doit les tests ; lue telle quelle (`reglesDuLotPourBrief` ignore une valeur qui n'est pas une liste non
   * vide d'ids). Comptée dans le verrou comme toute clé autre que `vert`.
   */
  regles?: unknown;
  /** Journal des rescellés d'un seul test (`cadence spec reseal`) : le test, la raison donnée par le lead, la date et les deux empreintes. */
  resceaux?: {
    test: string; raison: string; date: string; avant: string; apres: string; porteur?: string; ficheAmendee?: string; amendements?: Amendement[];
  }[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function git(repo: string, ...args: string[]): string {
  return gitSync(args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

const gitOk = (repo: string, ...args: string[]): boolean => {
  try {
    gitSync(args, { cwd: repo, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

/** Un fichier d'acceptation : `acceptation-<lot>.json` (ou l'ancien `acceptation.json`, lu tel quel). */
export const isAcceptationFile = (path: string): boolean => /(^|\/)acceptation(-[^/]+)?\.json$/.test(path);

/** Les `acceptation.json` suivis sous `dir` à une révision (HEAD par défaut). */
export function listAcceptations(repo: string, dir: string, rev = 'HEAD'): string[] {
  try {
    return git(repo, 'ls-tree', '-r', '--name-only', '-z', rev, '--', dir).split('\0').filter(isAcceptationFile);
  } catch {
    return [];
  }
}

/** Forme du fichier lu, ou la raison pour laquelle il n'en a pas. */
export function parseAcceptation(text: string): Acceptation | string {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return `JSON illisible (${(e as Error).message})`;
  }
  if (!isObj(doc)) return 'objet attendu';
  const { lot, fiche, fichiers, vert } = doc;
  if (typeof lot !== 'string' || !lot) return 'clé « lot » (id du lot) attendue';
  if (typeof fiche !== 'string' || !fiche) return 'clé « fiche » (chemin de la fiche) attendue';
  if (!Array.isArray(fichiers) || fichiers.length === 0 || fichiers.some((f) => typeof f !== 'string' || !f)) return 'clé « fichiers » : liste non vide de chemins attendue';
  if (typeof vert !== 'boolean') return 'clé « vert » (booléen) attendue';
  const empreintes = isObj(doc.empreintes)
    ? (Object.fromEntries(Object.entries(doc.empreintes).filter(([, v]) => typeof v === 'string')) as Record<string, string>) : undefined;
  const resceaux = Array.isArray(doc.resceaux)
    ? (doc.resceaux.filter((r) => isObj(r) && ['test', 'raison', 'date', 'avant', 'apres'].every((k) => typeof r[k] === 'string')) as NonNullable<Acceptation['resceaux']>)
    : undefined;
  return {
    lot, fiche, fichiers: fichiers as string[], vert, ...(doc.e2e === true ? { e2e: true } : {}), ...(empreintes ? { empreintes } : {}),
    ...(doc.regles !== undefined ? { regles: doc.regles } : {}), ...(resceaux?.length ? { resceaux } : {}),
  };
}

/** JSON à clés triées, sans la clé `vert` : la forme que le verrou compare. */
const canon = (a: Obj): string => JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'vert').sort(([x], [y]) => x.localeCompare(y))));

const show = (repo: string, rev: string, path: string): Obj | null => {
  try {
    const v = JSON.parse(git(repo, 'show', `${rev}:${path}`)) as unknown;
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
};

/** Le commit rouge : le plus récent qui a changé le fichier autrement que par sa clé `vert` (l'ajout, ou le scellé du programme). Null hors historique. */
export function redSha(repo: string, path: string): string | null {
  let shas: string[];
  try {
    shas = git(repo, 'log', '--format=%H', '--', path).split('\n').filter(Boolean);
  } catch {
    return null;
  }
  for (const sha of shas) {
    const cur = show(repo, sha, path);
    if (!cur) continue; // suppression
    const prev = show(repo, `${sha}^`, path);
    if (!prev || canon(cur) !== canon(prev)) return sha;
  }
  return null;
}

/** Chemin (relatif au dépôt) de l'`acceptation.json` du lot sous `dir`, ou null. Avec `fiche`, seule une acceptation qui vise cette fiche compte. */
export function findAcceptation(repo: string, dir: string, lot: string, fiche?: string): string | null {
  for (const path of listAcceptations(repo, dir).sort()) {
    try {
      const a = parseAcceptation(readFileSync(join(repo, path), 'utf8'));
      if (typeof a !== 'string' && a.lot === lot && (!fiche || posix.normalize(a.fiche) === posix.normalize(fiche))) return path;
    } catch {
      // illisible : pas celui du lot
    }
  }
  return null;
}

/**
 * Rescelle un ou plusieurs tests (`cadence spec reseal`, le lead — jamais une session) : le test d'un lot en cours
 * contredit sa fiche et le verrou total ne laisse aucun chemin de correction. Seules les empreintes des tests nommés
 * sont refaites, tout ou rien (les autres fichiers listés restent inchangés), la raison et les deux empreintes vont
 * dans `resceaux`. Le commit (test + acceptation) est à faire : il devient le commit rouge. La fiche est celle du
 * commit rouge, ou une fiche amendée par des commits qui citent tous le lot (`refsOf` : `plan.refs`, lu comme
 * `citedRefs` ; lot livré : le lot, son `porteur` ou un lot fini ou abandonné selon `au.etats`, statut au plan de
 * chaque lot — `admettreFiche`) et commitée : l'entrée porte alors `ficheAmendee`, le sha court du dernier commit qui
 * l'a touchée, et `amendements`, chaque commit admis pour son seul lot fini ou abandonné (sha, lot, état, raison) ou
 * parce qu'il est acquitté (`au.acquittes` : `plan.acknowledged` ; sha, état `acquitté`, raison de l'acquittement).
 */
export function resealAcceptation(
  repo: string, path: string, test: string | string[], reason: string, today: string, porteur?: string, refsOf: (text: string) => Ref[] = () => [],
  au: { etats?: Record<string, string>; acquittes?: Acquittement[] } = {},
): { resceles: { test: string; avant: string; apres: string }[]; lot: string; ficheAmendee?: string; amendements: Amendement[] } {
  const file = join(repo, path);
  const a = parseAcceptation(readFileSync(file, 'utf8'));
  if (typeof a === 'string') throw new Error(`${path} : ${a}`);
  if (!reason.trim()) throw new Error('--reason est obligatoire : la raison du rescellé va dans acceptation.json et en note du lot');
  if (porteur && !a.vert) throw new Error(`${path} n'est pas verte : un lot porteur (${porteur}) ne vaut que pour le test scellé d'un lot livré (vert: true)`);
  const norms = [...new Set([test].flat().map((t) => posix.normalize(t)))];
  if (!norms.length) throw new Error('aucun test à resceller : nommer au moins un test scellé');
  const fichiers = a.fichiers.map((f) => posix.normalize(f));
  const inconnu = norms.find((n) => !fichiers.includes(n));
  if (inconnu) throw new Error(`${inconnu} n'est pas listé dans ${path} (fichiers : ${fichiers.join(', ')})`);
  const nonScelle = norms.find((n) => !a.empreintes?.[n]);
  if (nonScelle) throw new Error(`${path} n'est pas scellée (pas d'empreinte pour ${nonScelle}) : l'étape accept n'est pas finie, rien à resceller`);
  const red = redSha(repo, path);
  if (!red) throw new Error(`${path} : pas de commit rouge lisible`);
  const absent = norms.find((n) => !existsSync(join(repo, n)));
  if (absent) throw new Error(`${absent} : fichier absent (un test supprimé ne se rescelle pas)`);
  // Une fiche modifiée dans l'arbre de travail ou l'index n'est pas celle d'un commit du lot : elle se commite d'abord.
  if (git(repo, 'status', '--porcelain', '--', a.fiche).trim() !== '') throw new Error(`la fiche ${a.fiche} a des modifications non commitées : la commiter (en citant ${a.lot}) avant le rescellé`);
  let amendee: ReturnType<typeof admettreFiche> = { amendements: [] };
  if (!gitOk(repo, 'diff', '--quiet', red, '--', a.fiche)) {
    if (!existsSync(join(repo, a.fiche))) throw new Error(`la fiche ${a.fiche} a été supprimée ou renommée depuis le commit rouge ${red.slice(0, 7)} : le rescellé ne vaut que pour une fiche présente`);
    amendee = admettreFiche(repo, { fiche: a.fiche, lot: a.lot, red, porteur, refsOf, etats: au.etats ?? {}, acquittes: au.acquittes ?? [] });
  }
  const { ficheAmendee, amendements } = amendee;
  const touches = fichiers.filter((f) => !norms.includes(f)
    && (!gitOk(repo, 'diff', '--quiet', red, '--', f) || !existsSync(join(repo, f)) || a.empreintes?.[f] !== git(repo, 'hash-object', '--', f).trim()));
  if (touches.length) throw new Error(`autre(s) test(s) listé(s) modifié(s) depuis le commit rouge : ${touches.join(', ')} (le rescellé ne couvre que ${norms.join(', ')}, le verrou garde le reste)`);
  // Tout ou rien : un test nommé inchangé refuse la commande entière, avant la moindre écriture.
  const resceles = norms.map((norm) => ({ test: norm, avant: a.empreintes![norm]!, apres: git(repo, 'hash-object', '--', norm).trim() }));
  const inchanges = resceles.filter((r) => r.apres === r.avant).map((r) => r.test);
  if (inchanges.length) throw new Error(`${inchanges.map((t) => `${t} est inchangé depuis le scellé`).join(' ; ')} : rien à resceller`);
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Obj;
  for (const r of resceles) (doc.empreintes as Record<string, string>)[r.test] = r.apres;
  const journal = Array.isArray(doc.resceaux) ? doc.resceaux : [];
  doc.resceaux = [...journal, ...resceles.map((r) => ({
    test: r.test, raison: reason.trim(), date: today, avant: r.avant, apres: r.apres,
    ...(porteur ? { porteur } : {}), ...(ficheAmendee ? { ficheAmendee } : {}), ...(amendements.length ? { amendements } : {}),
  }))];
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  return { resceles, lot: a.lot, ...(ficheAmendee ? { ficheAmendee } : {}), amendements };
}

/** Les acceptations de `dir` à `vert: false` au HEAD : leur chemin et le lot qu'elles portent. Un fichier illisible n'en est pas une. */
export function redAcceptations(repo: string, dir: string): { path: string; lot: string }[] {
  const out: { path: string; lot: string }[] = [];
  for (const path of listAcceptations(repo, dir).sort()) {
    try {
      const a = parseAcceptation(readFileSync(join(repo, path), 'utf8'));
      if (typeof a !== 'string' && !a.vert) out.push({ path, lot: a.lot });
    } catch {
      // illisible ou absent de l'arbre de travail : le verrou en parle, pas ce signalement
    }
  }
  return out;
}

/**
 * La commande dédiée (`porte.accept`) lancée à la main, sous les mêmes règles que le cycle (`runAccept`) : chaque
 * commande dont la racine contient un fichier listé, `{acceptation}` substitué, `CADENCE_ACCEPTATION` et
 * `CADENCE_ACCEPTATION_ROOT` posés. Un fichier listé sous la racine d'aucune commande est rendu (`orphans`) sans rien
 * lancer.
 */
export function runAcceptation(
  repo: string, json: string, accept: string | string[] | undefined,
): { runs: { command: string; code: number; output: string }[]; orphans: string[] } {
  const abs = join(repo, json);
  const doc = parseAcceptation(readFileSync(abs, 'utf8'));
  const plan = planAcceptRuns(acceptCommands(accept), typeof doc === 'string' ? [] : doc.fichiers, !isAcceptList(accept));
  if (plan.orphans.length) return { runs: [], orphans: plan.orphans };
  const runs = plan.runs.map((r) => {
    const done = spawnSync('sh', ['-c', r.command.replaceAll('{acceptation}', abs)], {
      cwd: repo, encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, CADENCE_ACCEPTATION: abs, CADENCE_ACCEPTATION_ROOT: r.root || '.' },
    });
    return { command: r.command, code: done.status ?? 1, output: `${done.stdout ?? ''}${done.stderr ?? ''}${done.error ? done.error.message : ''}` };
  });
  return { runs, orphans: [] };
}

/**
 * `cadence spec green` : la commande d'acceptation vient de passer au vert sur les tests tels qu'ils sont. Ceux qu'un
 * lot mené à la main a mis au point après le commit rouge ont une empreinte scellée périmée : le verrou les signalerait
 * encore à chaque lot suivant. Chaque empreinte différente est refaite et journalisée dans `resceaux` (comme
 * `spec reseal`, sans fiche amendée) ; le commit qui pose `vert: true` devient ainsi le commit rouge. Un test SANS
 * empreinte (lot clos avant le scellement) n'a rien de périmé : il est scellé (empreinte posée, sans entrée de
 * journal). Rend les tests rescellés (`refaits`) et ceux qui viennent d'être scellés (`scelles`). L'appelant s'est
 * assuré que les tests listés sont commités (l'empreinte rescellée est celle de l'arbre de travail) ; un test absent
 * est refusé.
 */
export function resealForGreen(repo: string, path: string, today: string): { refaits: string[]; scelles: string[] } {
  const file = join(repo, path);
  const a = parseAcceptation(readFileSync(file, 'utf8'));
  if (typeof a === 'string') throw new Error(`${path} : ${a}`);
  const fichiers = [...new Set(a.fichiers.map((f) => posix.normalize(f)))];
  const absents = fichiers.filter((f) => !existsSync(join(repo, f)));
  if (absents.length) throw new Error(`test(s) listé(s) absent(s) de ${path} : ${absents.join(', ')}`);
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Obj;
  const empreintes = isObj(doc.empreintes) ? (doc.empreintes as Record<string, string>) : {};
  const journal = Array.isArray(doc.resceaux) ? doc.resceaux : [];
  const scelles = fichiers.filter((f) => !empreintes[f]);
  const refaits = fichiers.filter((f) => empreintes[f] && empreintes[f] !== git(repo, 'hash-object', '--', f).trim());
  for (const f of scelles) empreintes[f] = git(repo, 'hash-object', '--', f).trim();
  for (const f of refaits) {
    const apres = git(repo, 'hash-object', '--', f).trim();
    journal.push({ test: f, raison: 'cadence spec green : tests mis au point après le commit rouge, acceptation verte sur ces tests', date: today, avant: empreintes[f]!, apres });
    empreintes[f] = apres;
  }
  if (refaits.length || scelles.length) {
    doc.empreintes = empreintes;
    if (refaits.length) doc.resceaux = journal;
    writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  }
  return { refaits, scelles };
}

/** Les fichiers listés qui n'ont pas d'empreinte scellée (lot clos à `vert: true` avant le scellement, ou scellé en partie). */
export function sansEmpreinte(a: Acceptation): string[] {
  return a.fichiers.map((f) => posix.normalize(f)).filter((f) => !a.empreintes?.[f]);
}

/**
 * Ce que `cadence spec green` fait d'une acceptation : rien si elle est verte et scellée ; sinon rejouer, puis poser `vert: true` (rouge) ou
 * seulement les empreintes (verte, clos avant le scellement).
 */
export function modeSpecGreen(a: Acceptation): { deja: boolean; action: string; reste: string; fait: string } {
  const sansSceau = a.vert && sansEmpreinte(a).length > 0;
  return {
    deja: a.vert && !sansSceau, action: sansSceau ? PLAN_ACTIONS.specGreenScelle : PLAN_ACTIONS.specGreen,
    reste: sansSceau ? 'reste sans empreintes' : 'reste à vert: false', fait: sansSceau ? 'empreintes posées' : 'vert: true',
  };
}

/** Pose `vert: true` dans le fichier (le cycle, jamais une session) ; le commit est à faire. */
export function setVert(repo: string, path: string): void {
  const file = join(repo, path);
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Obj;
  doc.vert = true;
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}

/**
 * Une liste (même d'un seul élément) lance chaque entrée sous sa racine ; une chaîne garde le dépôt pour racine. Le
 * brief et le cycle décident par cette seule fonction.
 */
export function isAcceptList(accept: string | string[] | undefined): accept is string[] {
  return Array.isArray(accept);
}

/** Commandes de `porte.accept` : une chaîne ou une liste, toujours rendue en liste. */
export function acceptCommands(accept: string | string[] | undefined): string[] {
  return accept === undefined ? [] : isAcceptList(accept) ? accept : [accept];
}

/**
 * Racine d'une commande : le dossier de son `cd <dossier> &&` initial (relatif au dépôt, normalisé), sinon le dépôt
 * (''). Un `cd` qui sort du dépôt n'est pas une racine.
 */
export function acceptRoot(command: string): string {
  const m = /^\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*&&/.exec(command);
  const dir = posix.normalize(m?.[1] ?? m?.[2] ?? m?.[3] ?? '.');
  return dir === '.' || dir === '..' || dir.startsWith('../') || posix.isAbsolute(dir) ? '' : dir.replace(/\/$/, '');
}

/** Le fichier est sous la racine (le dépôt, '', contient tout). */
export const underRoot = (file: string, root: string): boolean => {
  const f = posix.normalize(file);
  return root === '' || f.startsWith(`${root}/`);
};

/**
 * Lancements d'une liste de commandes (`single` : la chaîne seule de `porte.accept`, dont la racine reste le dépôt,
 * `cd` ou non, comme avant la liste) pour les fichiers de l'acceptation : une commande sans fichier sous sa racine
 * n'est pas lancée ; un fichier sous aucune racine est un orphelin.
 */
export function planAcceptRuns(commands: string[], fichiers: string[], single = false): { runs: { command: string; root: string }[]; orphans: string[] } {
  const all = commands.map((command) => ({ command, root: single ? '' : acceptRoot(command) }));
  return { runs: all.filter((r) => fichiers.some((f) => underRoot(f, r.root))), orphans: fichiers.filter((f) => !all.some((r) => underRoot(f, r.root))) };
}
