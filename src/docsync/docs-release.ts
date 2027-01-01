// L1364 (D-153) : une version ne part pas avec une doc ou un schéma périmé. La liste des documents de `docs.release` dont une source a changé depuis la
// dernière version sans que le document ait changé après elle, ni été confirmé contre son contenu actuel (cadence docs confirm).
// Tout est lu dans les commits, jamais dans l'arbre de travail : la version publie un commit.
import { createHash } from 'node:crypto';
import { shellQuote } from '../deliver/deliver-tete.js';
import { fileAt, git, resolveCommit } from '../git.js';
import { isReleaseOnly } from '../plan/audit.js';
import { RafError } from '../plan/plan.js';
import { borne } from '../release/release-revues.js';
import { type Confirmation, DOCS_RELEASE_FILE, lireConfirmations, texteConfirmations } from './docs-release-file.js';
import { docSyncSet } from './docsync.js';

/** Une entrée de `docs.release` : des documents (motifs) et les sources dont ils parlent (motifs). */
export interface DocReleaseRule { doc: string[]; from: string[] }

interface Changement { sha: string; parents: string[]; sujet: string; fichiers: string[] }
/** Un fichier suivi et l'identifiant de son contenu. */
type Arbre = Map<string, string>;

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
  /** L'empreinte du contenu des sources du document à HEAD. */
  empreinte: (document: string) => string;
}

const TON: Record<string, string> = { light: 'dark', dark: 'light', clair: 'sombre', sombre: 'clair' };
const JETON = /(^|[-_.])(light|dark|clair|sombre)(?=[-_.])/;

/** L'autre version d'un schéma clair ou sombre (`x-light.svg` ↔ `x-dark.svg`, `clair` ↔ `sombre`) si elle est suivie ; null sinon. */
export function pendantDe(document: string, suivi: (f: string) => boolean): string | null {
  const coupe = document.lastIndexOf('/') + 1;
  const nom = document.slice(coupe);
  if (!JETON.test(nom)) return null;
  const autre = document.slice(0, coupe) + nom.replace(JETON, (_, avant: string, ton: string) => avant + TON[ton]!);
  return suivi(autre) ? autre : null;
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

/** Un motif qui ne désigne rien ne garderait rien : refusé en le nommant, un renommage ne retire pas un document du contrôle sans bruit. */
function verifierMotifs(rules: DocReleaseRule[], arbre: Arbre, changes: Changement[]): void {
  const suivis = [...arbre.keys()];
  const connus = [...suivis, ...new Set(changes.flatMap((c) => c.fichiers))];
  rules.forEach((r, i) => {
    for (const [cle, motifs, fichiers] of [['doc', r.doc, suivis], ['from', r.from, connus]] as const) {
      for (const m of motifs) {
        if (!m.startsWith('!') && !fichiers.some(docSyncSet([m]))) throw new RafError(`cadence.yaml : docs.release[${i}].${cle} « ${m} » ne correspond à aucun fichier suivi du dépôt`);
      }
    }
  });
}

/** Les sources de chaque document couvert ; le pendant clair ou sombre d'un document couvert l'est aussi, par les mêmes règles. */
function couverture(rules: DocReleaseRule[], arbre: Arbre): Map<string, { pendant: string | null; source: (f: string) => boolean }> {
  const suivi = (f: string) => arbre.has(f);
  const sources = new Map<string, Set<(f: string) => boolean>>();
  for (const r of rules) {
    const from = docSyncSet(r.from);
    for (const d of [...arbre.keys()].filter(docSyncSet(r.doc))) {
      for (const x of [d, pendantDe(d, suivi)]) if (x) sources.set(x, (sources.get(x) ?? new Set()).add(from));
    }
  }
  return new Map([...sources.keys()].sort().map((d) => {
    const pendant = pendantDe(d, suivi);
    return [d, { pendant, source: (f: string) => f !== d && f !== pendant && [...sources.get(d)!].some((m) => m(f)) }];
  }));
}

/** Les commits qui ont changé le pendant de `document` sans lui et que `document` n'a pas rattrapés ; `relu` : le commit où chaque document a été confirmé. */
function pendantSeul(document: string, pendant: string, changes: Changement[], relu: (d: string) => string | undefined): Changement[] {
  const rien = { cote: '', commits: [] as Changement[] };
  const suite = (attente: typeof rien, c: Changement): typeof rien => {
    const [cote, autre] = [document, pendant].filter((d) => c.fichiers.includes(d));
    if (!cote) return attente;
    // changés ensemble, ou l'un rattrape l'autre
    if (autre || (attente.cote && attente.cote !== cote)) return rien;
    return { cote, commits: [...attente.commits, c] };
  };
  let attente = rien;
  for (const c of changes) {
    attente = suite(attente, c);
    // confirmé à ce commit, l'autre côté n'a rien à rattraper : ce qui attendait est réglé
    if (attente.cote && c.sha === relu(attente.cote === document ? pendant : document)) attente = rien;
  }
  return attente.cote === pendant ? attente.commits : [];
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

/**
 * L'état des documents à HEAD. `version` : celle qu'une reprise publie ; ni son tag (il borne la suivante) ni son commit de version, qui touche
 * package.json et le CHANGELOG sans rien changer au produit, ne comptent.
 */
export function etatDocs(root: string, rules: DocReleaseRule[], version?: string): EtatDocs {
  const sha = resolveCommit(root, 'HEAD');
  if (!sha) throw new RafError('docs.release : aucun commit à contrôler — la commande se lance dans un dépôt git qui a au moins un commit');
  const { tag } = borne(root, version && `v${version}`);
  const tous = changements(root, tag, sha);
  const deVersion = version ? tous.find((c) => c.sujet === `release: ${version}` && isReleaseOnly(c.sha, root)) : undefined;
  const changes = tous.map((c) => (c === deVersion ? { ...c, fichiers: [] } : c));
  const arbre = arbreDe(root, sha);
  const avantVersion = deVersion && sansCommitDeVersion(root, arbre, deVersion);
  verifierMotifs(rules, arbre, changes);
  const couverts = couverture(rules, arbre);
  const confirmations = lireConfirmations(fileAt(root, sha, DOCS_RELEASE_FILE));
  const parSha = new Map(changes.map((c) => [c.sha, c]));
  const estSource = (d: string, f: string) => { const c = couverts.get(d); return !!c && (f === c.pendant || c.source(f)); };
  const empreinte = (d: string) => empreinteDe(arbre, (f) => estSource(d, f));
  // Confirmé avant ou après le commit de version : les deux contenus ne diffèrent que de la version.
  const confirme = (d: string, c: Confirmation | undefined) => !!c && [arbre, avantVersion].some((a) => a && empreinteDe(a, (f) => estSource(d, f)) === c.sources);
  const perimes: DocPerime[] = [];
  for (const [document, { pendant, source }] of couverts) {
    const couvert = ascendance(changes.filter((c) => c.fichiers.includes(document)).map((c) => c.sha), parSha);
    const relu = confirmations.get(document);
    const seuls = new Set(pendant ? pendantSeul(document, pendant, changes, (d) => confirmations.get(d)?.sha) : []);
    const retard = changes.filter((c) => seuls.has(c) || (!couvert.has(c.sha) && c.fichiers.some(source)));
    if (retard.length === 0 || confirme(document, relu)) continue;
    const sources = new Set(retard.flatMap((c) => c.fichiers.filter((f) => (f === pendant ? seuls.has(c) : !couvert.has(c.sha) && source(f)))));
    perimes.push({ document, sources: [...sources].sort(), commits: retard.map((c) => ({ sha: c.sha, sujet: c.sujet })), ...(seuls.size ? { pendant: pendant! } : {}) });
  }
  return { tag, sha, documents: [...couverts.keys()], perimes, estSource, empreinte };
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
    const cle = JSON.stringify([p.sources, p.commits.map((c) => c.sha)]);
    groupes.set(cle, [...(groupes.get(cle) ?? []), p]);
  }
  for (const g of groupes.values()) {
    const { sources, commits, pendant } = g[0]!;
    out.push(`  ${g.map((p) => p.document).join(', ')}`);
    if (pendant) out.push(`    ${pendant} a changé sans ${g[0]!.document} : les versions claire et sombre se changent ensemble`);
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
