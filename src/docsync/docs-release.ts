// L1364 (D-153) : une version ne part pas avec une doc ou un schéma périmé. La liste des documents de `docs.release` dont une source a changé depuis la
// dernière version sans que le document ait changé après elle, ni été confirmé contre son contenu actuel (cadence docs confirm).
// Tout est lu dans les commits, jamais dans l'arbre de travail : la version publie un commit.
import { createHash } from 'node:crypto';
import { shellQuote } from '../deliver/deliver-tete.js';
import { fileAt, git, resolveCommit, tryGit } from '../git.js';
import { isReleaseOnly } from '../plan/audit.js';
import { RafError } from '../plan/plan.js';
import { borne } from '../release/release-revues.js';
import { DOCS_RELEASE_FILE, lireConfirmations, texteConfirmations } from './docs-release-file.js';
import { docSyncSet } from './docsync.js';

/** Une entrée de `docs.release` : des documents (motifs) et les sources dont ils parlent (motifs). */
export interface DocReleaseRule { doc: string[]; from: string[] }

interface Changement { sha: string; parents: string[]; sujet: string; fichiers: string[] }
/** Un fichier suivi et l'identifiant de son contenu. */
type Arbre = Map<string, string>;

/** Ce que l'histoire depuis la dernière version dit d'un document. */
interface Histoire {
  changes: Changement[];
  /** Ce commit a changé le document, et HEAD en garde la trace. */
  touche: (c: Changement, document: string) => boolean;
  /** Le document et ses sources avaient, à ce commit, le contenu que sa confirmation a relu. */
  relu: (c: Changement, document: string) => boolean;
}

/** Un document à relire : les sources changées et les commits qui les ont changées, du plus ancien au plus récent. */
export interface DocPerime { document: string; sources: string[]; commits: { sha: string; sujet: string }[]; pendant?: string }

/** L'état des documents de `docs.release` à HEAD. */
export interface EtatDocs {
  /** La dernière version publiée ; null : aucune, toute l'histoire compte. */
  tag: string | null;
  sha: string;
  /** Tous les documents couverts, triés. */
  documents: string[];
  perimes: DocPerime[];
  /** Un fichier est-il une source de ce document (son pendant compris) ? */
  estSource: (document: string, fichier: string) => boolean;
  /** L'empreinte du contenu du document et de ses sources à HEAD. */
  empreinte: (document: string) => string;
}

const TON: Record<string, string> = { light: 'dark', dark: 'light', clair: 'sombre', sombre: 'clair' };
const JETON = /(^|[-_.])(light|dark|clair|sombre)(?=[-_.])/;

/** L'autre version d'un schéma clair ou sombre (`x-light.svg` ↔ `x-dark.svg`, `clair` ↔ `sombre`) si elle est connue ; null sinon. */
export function pendantDe(document: string, connu: (f: string) => boolean): string | null {
  const coupe = document.lastIndexOf('/') + 1;
  const nom = document.slice(coupe);
  if (!JETON.test(nom)) return null;
  const autre = document.slice(0, coupe) + nom.replace(JETON, (_, avant: string, ton: string) => avant + TON[ton]!);
  return connu(autre) ? autre : null;
}

/** Les commits de `tag..rev` (toute l'histoire sans tag), du plus ancien au plus récent ; une fusion ne compte que les fichiers qu'elle a écrits elle-même (`-c`). */
function changements(root: string, tag: string | null, rev: string): Changement[] {
  const brut = git(root, ['log', '-c', '--root', '--topo-order', '--reverse', '--no-renames', '--name-only', '-z', '--format=%x01%H%x1f%P%x1f%s%x1f', tag ? `${tag}..${rev}` : rev, '--']);
  return brut.split('\x01').slice(1).map((bloc) => {
    const [sha = '', parents = '', sujet = '', ...reste] = bloc.split('\x1f');
    return { sha, parents: parents.split(' ').filter(Boolean), sujet, fichiers: reste.join('\x1f').split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean) };
  });
}

function arbreDe(root: string, rev: string): Arbre {
  const arbre: Arbre = new Map();
  for (const l of git(root, ['ls-tree', '-r', '-z', rev]).split('\0').filter(Boolean)) {
    const tab = l.indexOf('\t');
    arbre.set(l.slice(tab + 1), l.slice(0, tab).split(' ')[2]!);
  }
  return arbre;
}

/** Les commits que `depart` contient (eux compris), parmi ceux de la liste. */
function ascendance(depart: string[], parSha: Map<string, Changement>): Set<string> {
  const vus = new Set<string>();
  const pile = [...depart];
  for (let s = pile.pop(); s !== undefined; s = pile.pop()) {
    const c = parSha.get(s);
    if (!c || vus.has(s)) continue;
    vus.add(s);
    pile.push(...c.parents);
  }
  return vus;
}

/** Un clone superficiel dont l'histoire s'arrête avant la dernière version cacherait des changements : refusé, avec la commande qui le complète. */
function refuserHistoireCoupee(root: string, changes: Changement[]): void {
  if (!changes.some((c) => c.parents.length === 0) || tryGit(root, ['rev-parse', '--is-shallow-repository']) !== 'true') return;
  throw new RafError('docs.release : clone superficiel, l\'histoire depuis la dernière version manque — la compléter par git fetch --unshallow --tags, puis relancer');
}

/**
 * Les commits dont HEAD garde le changement de `document` : l'histoire simplifiée de git, où une fusion qui a gardé l'autre côté écarte la branche jetée ;
 * aucun quand le document a son contenu de la dernière version. Plomberie : `log.follow` n'y change rien.
 */
function commitsGardes(root: string, plage: string, document: string, [arbre, publie]: [Arbre, Arbre]): Set<string> {
  if (arbre.get(document) === publie.get(document)) return new Set();
  return new Set(git(root, ['rev-list', plage, '--', `:(top,literal)${document}`]).split('\n').filter(Boolean));
}

/** Un motif qui ne désigne rien ne garderait rien : refusé en le nommant, un renommage ne retire pas un document du contrôle sans bruit. */
function verifierMotifs(rules: DocReleaseRule[], arbre: Arbre, connus: Set<string>): void {
  const suivis = [...arbre.keys()];
  const tous = [...connus];
  rules.forEach((r, i) => {
    for (const [cle, motifs, fichiers] of [['doc', r.doc, suivis], ['from', r.from, tous]] as const) {
      for (const m of motifs) {
        if (!m.startsWith('!') && !fichiers.some(docSyncSet([m]))) throw new RafError(`cadence.yaml : docs.release[${i}].${cle} « ${m} » ne correspond à aucun fichier suivi du dépôt`);
      }
    }
  });
}

/** Les sources de chaque document couvert ; le pendant clair ou sombre d'un document couvert l'est aussi, par les mêmes règles, même quand l'autre vient d'être retiré. */
function couverture(rules: DocReleaseRule[], arbre: Arbre, connus: Set<string>): Map<string, { pendant: string | null; source: (f: string) => boolean }> {
  const connu = (f: string) => connus.has(f);
  const sources = new Map<string, Set<(f: string) => boolean>>();
  for (const r of rules) {
    const from = docSyncSet(r.from);
    for (const d of [...connus].filter(docSyncSet(r.doc))) {
      for (const x of [d, pendantDe(d, connu)]) if (x && arbre.has(x)) sources.set(x, (sources.get(x) ?? new Set()).add(from));
    }
  }
  return new Map([...sources.keys()].sort().map((d) => {
    const pendant = pendantDe(d, connu);
    return [d, { pendant, source: (f: string) => f !== d && f !== pendant && [...sources.get(d)!].some((m) => m(f)) }];
  }));
}

/** Les commits qui ont changé le pendant de `document` sans lui et que `document` n'a pas rattrapés. */
function pendantSeul(document: string, pendant: string, { changes, touche, relu }: Histoire): Changement[] {
  const rien = { cote: '', commits: [] as Changement[] };
  const suite = (attente: typeof rien, c: Changement): typeof rien => {
    const [cote, autre] = [document, pendant].filter((d) => touche(c, d));
    // une fusion réunit deux textes : écrire les deux côtés n'y rattrape pas celui qui était en retard
    if (!cote || (autre && c.parents.length > 1)) return attente;
    // changés ensemble, ou l'un rattrape l'autre
    if (autre || (attente.cote && attente.cote !== cote)) return rien;
    return { cote, commits: [...attente.commits, c] };
  };
  let attente = rien;
  for (const c of changes) {
    attente = suite(attente, c);
    // l'autre côté relu à ce contenu n'a rien à rattraper : ce qui attendait est réglé
    if (attente.cote && relu(c, attente.cote === document ? pendant : document)) attente = rien;
  }
  return attente.cote === pendant ? attente.commits : [];
}

/** Le commit qui a retiré ou renommé le pendant, tant que `document` n'a pas changé après lui. */
function pendantRetire(document: string, pendant: string, { changes, touche }: Histoire): Changement[] {
  const retrait = changes.filter((c) => touche(c, pendant)).at(-1);
  return !retrait || changes.slice(changes.indexOf(retrait) + 1).some((c) => touche(c, document)) ? [] : [retrait];
}

/** L'arbre tel qu'avant le commit de version : ses fichiers reprennent leur contenu d'avant, sauf ceux qu'un commit a changés depuis. */
function sansCommitDeVersion(root: string, arbre: Arbre, commit: Changement): Arbre {
  const [avant, apres] = [commit.parents[0] ? arbreDe(root, commit.parents[0]) : new Map<string, string>(), arbreDe(root, commit.sha)];
  const out = new Map(arbre);
  for (const f of commit.fichiers) {
    if (arbre.get(f) !== apres.get(f)) continue;
    const blob = avant.get(f);
    if (blob === undefined) out.delete(f); else out.set(f, blob);
  }
  return out;
}

/** L'empreinte du contenu des fichiers retenus. */
function empreinteDe(arbre: Arbre, retenu: (f: string) => boolean): string {
  const h = createHash('sha256');
  for (const f of [...arbre.keys()].filter(retenu).sort()) h.update(`${f}\0${arbre.get(f)}\0`);
  return h.digest('hex');
}

/** `lire`, une seule fois par clé. */
function retenir<T>(lire: (cle: string) => T): (cle: string) => T {
  const lus = new Map<string, T>();
  return (cle) => {
    if (!lus.has(cle)) lus.set(cle, lire(cle));
    return lus.get(cle)!;
  };
}

/**
 * L'état des documents à HEAD. `version` : celle qu'une reprise publie ; ni son tag (il borne la suivante) ni son commit de version, qui touche
 * package.json et le CHANGELOG sans rien changer au produit, ne comptent.
 */
export function etatDocs(root: string, rules: DocReleaseRule[], version?: string): EtatDocs {
  const sha = resolveCommit(root, 'HEAD');
  if (!sha) throw new RafError('docs.release : aucun commit à contrôler — la commande se lance dans un dépôt git qui a au moins un commit');
  const { tag } = borne(root, version && `v${version}`);
  const tous = changements(root, tag, sha);
  refuserHistoireCoupee(root, tous);
  const deVersion = version ? tous.find((c) => c.sujet === `release: ${version}` && isReleaseOnly(c.sha, root)) : undefined;
  const changes = tous.map((c) => (c === deVersion ? { ...c, fichiers: [] } : c));
  const arbreA = retenir((rev: string) => arbreDe(root, rev));
  const arbre = arbreA(sha);
  const publie: Arbre = tag ? arbreA(tag) : new Map();
  const connus = new Set([...arbre.keys(), ...changes.flatMap((c) => c.fichiers)]);
  verifierMotifs(rules, arbre, connus);
  const couverts = couverture(rules, arbre, connus);
  const confirmations = lireConfirmations(fileAt(root, sha, DOCS_RELEASE_FILE));
  const parSha = new Map(changes.map((c) => [c.sha, c]));
  const estSource = (d: string, f: string) => { const c = couverts.get(d); return !!c && (f === c.pendant || c.source(f)); };
  // Le document compte dans son empreinte : relu à un autre texte, il n'est plus confirmé, même si ses sources reviennent à ce qu'elles étaient.
  const lie = (d: string) => (f: string) => f === d || estSource(d, f);
  // Avant ou après le commit de version, les deux contenus ne diffèrent que de la version.
  const actuels = deVersion ? [arbre, sansCommitDeVersion(root, arbre, deVersion)] : [arbre];
  const actuel = (d: string, empreinte: string | undefined) => actuels.some((a) => empreinteDe(a, lie(d)) === empreinte);
  const gardes = retenir((d: string) => commitsGardes(root, tag ? `${tag}..${sha}` : sha, d, [arbre, publie]));
  const histoire: Histoire = {
    changes,
    touche: (c, d) => c !== deVersion && c.fichiers.length > 0 && gardes(d).has(c.sha),
    relu: (c, d) => confirmations.has(d) && c.fichiers.some(lie(d)) && empreinteDe(arbreA(c.sha), lie(d)) === confirmations.get(d)!.sources,
  };
  const perimes: DocPerime[] = [];
  for (const [document, { pendant, source }] of couverts) {
    const propres = changes.filter((c) => histoire.touche(c, document));
    // une fusion ne couvre qu'elle-même : elle réunit des textes, elle ne relit pas les sources changées avant elle
    const [fusions, simples] = [propres.filter((c) => c.parents.length > 1), propres.filter((c) => c.parents.length < 2)].map((l) => l.map((c) => c.sha));
    const couvert = new Set([...ascendance(simples!, parSha), ...fusions!]);
    const seuls = new Set(pendant ? (arbre.has(pendant) ? pendantSeul : pendantRetire)(document, pendant, histoire) : []);
    const retard = changes.filter((c) => seuls.has(c) || (!couvert.has(c.sha) && c.fichiers.some(source)));
    if (retard.length === 0 || actuel(document, confirmations.get(document)?.sources) || actuel(document, empreinteDe(publie, lie(document)))) continue;
    const sources = new Set(retard.flatMap((c) => c.fichiers.filter((f) => (f === pendant ? seuls.has(c) : !couvert.has(c.sha) && source(f)))));
    perimes.push({ document, sources: [...sources].sort(), commits: retard.map((c) => ({ sha: c.sha, sujet: c.sujet })), ...(seuls.size ? { pendant: pendant! } : {}) });
  }
  return { tag, sha, documents: [...couverts.keys()], perimes, estSource, empreinte: (d) => empreinteDe(arbre, lie(d)) };
}

/** La commande qui commite les confirmations, valable de n'importe quel sous-dossier du dépôt ; elle ne prend rien d'autre de l'index. */
export const COMMANDE_COMMIT = `git add :/${DOCS_RELEASE_FILE} && git commit -m "docs: documents relus avant la version" -- :/${DOCS_RELEASE_FILE}`;

const MONTRES = 5;
const RAISON = '<vérifié contre quoi>';
/** La raison que l'aide donne en exemple n'en est pas une. */
export const raisonVide = (r: string | undefined): boolean => !r?.trim() || /^<.*>$/.test(r.trim());

/** Les lignes de la release pour des documents à relire : groupés quand sources et commits sont les mêmes, puis les deux gestes qui la laissent passer. */
export function lignesPerimes(root: string, etat: EtatDocs): string[] {
  const n = etat.perimes.length;
  const depuis = etat.tag ? `depuis ${etat.tag}` : 'depuis le premier commit (aucune version vX.Y.Z publiée)';
  const out = [`release : ${n} document${n > 1 ? 's' : ''} à relire avant la version — une source a changé ${depuis}, pas le document ; rien n'est joué ni écrit (docs.release)`];
  const groupes = new Map<string, DocPerime[]>();
  for (const p of etat.perimes) {
    const cle = JSON.stringify([p.sources, p.commits.map((c) => c.sha), p.pendant]);
    groupes.set(cle, [...(groupes.get(cle) ?? []), p]);
  }
  for (const g of groupes.values()) {
    const { sources, commits, pendant } = g[0]!;
    out.push(`  ${g.map((p) => p.document).join(', ')}`);
    if (pendant) out.push(`    ${pendant} ${etat.documents.includes(pendant) ? `a changé sans ${g[0]!.document}` : 'n\'est plus dans le dépôt'} : les versions claire et sombre se changent ensemble`);
    out.push(`    sources : ${sources.slice(0, MONTRES).join(', ')}${sources.length > MONTRES ? `, … (+${sources.length - MONTRES})` : ''}`);
    for (const c of commits) out.push(`    ${c.sha.slice(0, 9)} ${c.sujet}`);
  }
  out.push('  document faux : le corriger et le commiter ; document encore juste : le confirmer, puis commiter la confirmation :');
  for (const p of etat.perimes) out.push(`    cadence docs confirm ${shellQuote(p.document)} --reason "${RAISON}"`);
  out.push(`    ${COMMANDE_COMMIT}`);
  const posees = lireConfirmations(texteConfirmations(root));
  const pretes = etat.perimes.filter((p) => posees.get(p.document)?.sources === etat.empreinte(p.document)).map((p) => p.document);
  if (pretes.length) out.push(`  déjà confirmé, pas encore commité : ${pretes.join(', ')} — il ne reste que la dernière commande`);
  return out;
}
