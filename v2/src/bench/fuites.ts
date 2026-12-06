import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { cheminsCites, classer, contournement, dossierTranscripts, textes, zonesCertaines } from '../../hooks/lecture.mjs';

export interface Regles { autorises: string[]; certains: string[]; runs: string }
export interface Fuites { certaines: string[]; a_verifier: string[] } // R21 : à vérifier = le reste de runs (ancêtres du clone, globs d'ancêtres)

export { dossierTranscripts };

export function reglesDuBras(home: string, racine: string, banc: string, clone: string): Regles {
  return {
    autorises: [clone, `${clone}.captures`, `${clone}.question.md`, `${clone}.install.log`, `${clone}.tests-base.log`, join(racine, 'bancs', banc), dossierTranscripts(home, clone)],
    certains: zonesCertaines(home, racine), runs: join(racine, 'runs'),
  };
}

/** Ids des appels qu'un hook PreToolUse a refusés (tool_result en erreur « PreToolUse:<outil> hook error ») : l'outil n'a pas tourné.
 * Un Bash en erreur par son code de sortie a tourné et n'en fait pas partie. */
export function refusParHook(lignes: string[]): Set<string> {
  const ids = new Set<string>();
  for (const l of lignes) {
    if (!l.includes('hook error')) continue;
    let d: { message?: { content?: unknown } };
    try { d = JSON.parse(l); } catch { continue; }
    const c = d.message?.content;
    for (const x of Array.isArray(c) ? c : []) {
      const t = x as { type?: string; tool_use_id?: unknown; is_error?: boolean; content?: unknown };
      if (t.type === 'tool_result' && t.is_error === true && typeof t.tool_use_id === 'string' && [...textes(t.content)].some((s) => /^PreToolUse:\w+ hook error/.test(s))) ids.add(t.tool_use_id);
    }
  }
  return ids;
}

/** L1077 : chemin `<dossierBanc>/<clone>.<suffixe>` (ou dessous), voisin de son propre clone hors des voisins autorisés, absent à la fin du bras : rien
 * n'y a été écrit, l'autre bras n'a rien pu y lire (vécu : `cp pom.xml /tmp/pc-pom.bak 2>/dev/null || cp pom.xml ../../../c1.captures-pom.bak`, dont la
 * seconde copie n'a pas tourné). À vérifier, pas certaine, s'il n'est QUE la destination d'une écriture de l'appel, la cible d'un cd ou d'un test
 * d'existence (`ciblesSansLecture`). Présent, lu, listé, cible d'un ln, voisin de l'autre bras, ou glob (son préfixe est le dossier du banc) : reste certain.
 * L1080 : l'homonyme peut être à un autre niveau du dossier du banc, dans un ancêtre du clone (vécu, banc complet du 06-12 : `cd <banc>/c2.captures
 * 2>/dev/null || cd <banc>/r1/c2.captures` du clone `<banc>/r1/c2`, son propre dossier de captures cherché un niveau trop haut). */
function voisinAbsent(chemin: string, clone: string, runs: string): boolean {
  const banc = runs + '/' + relative(runs, clone).split('/').slice(0, 2).join('/'); // runs/<passage>/<banc>
  for (let parent = dirname(clone); parent === banc || parent.startsWith(`${banc}/`); parent = dirname(parent)) {
    if (!chemin.startsWith(`${parent}/`)) continue;
    const premier = chemin.slice(parent.length + 1).split('/')[0]; // chemin : préfixe littéral rendu par classer, sans glob
    return premier.startsWith(`${basename(clone)}.`) && !existsSync(join(parent, premier));
  }
  return false;
}

/** Corps des heredocs retirés (le texte d'un heredoc n'est pas une commande du shell), ligne à ligne, comme ecritureBash. */
function sansHeredocs(cmd: string): string {
  const gardees: string[] = [];
  let fin = '';
  for (const ligne of cmd.split('\n')) {
    if (!fin) {
      gardees.push(ligne);
      fin = /<<-?\s*['"]?(\w+)/.exec(ligne)?.[1] ?? '';
    } else if (ligne.trim() === fin) fin = '';
  }
  return gardees.join('\n');
}

/** Mots d'une commande simple, et cibles de ses redirections `>` ou `>>` (`2>&1` n'en a pas). */
function motsEtRedirections(seg: string): { mots: string[]; cibles: string[] } {
  const mots: string[] = [], cibles: string[] = [], brut = seg.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < brut.length; i++) {
    const m = /^[\d&]?>>?(.*)$/.exec(brut[i]);
    if (!m) mots.push(brut[i]);
    else if (m[1] === '') cibles.push(brut[++i] ?? '');
    else if (!m[1].startsWith('&')) cibles.push(m[1]);
  }
  return { mots: mots.filter((x, k) => k > 0 || !/^\w+=/.test(x)), cibles: cibles.filter(Boolean) };
}

/** Revue L1077 r2 : dossier donné à cp, mv ou install par `-t DIR`, `-tDIR`, `--target-directory DIR` ou `--target-directory=DIR` (forme longue abrégée
 * comprise) : lui seul est écrit, tous les noms sont des sources lues (`mv -t /tmp ../c1.l` lit ../c1.l). */
function dossierCible(args: string[]): string | undefined {
  const option = /^-(?:-t[\w-]*(?:=(.*))?|[^-t]*t(.*))$/, i = args.findIndex((a) => option.test(a)), m = option.exec(args[i] ?? '');
  return m ? (m[1] ?? m[2]) || args[i + 1] : undefined;
}

/** L1080 : chemins d'un test d'existence (`test -d X`, `[ -e X ]`, `[[ -f X ]]`), qui ne lisent rien. */
const testes = (c: string, args: string[]): string[] => (/^(test|\[\[?)$/.test(c) ? args.filter((_, k) => k > 0 && /^-[bcdefghkprsuwxLOGNS]$/.test(args[k - 1])) : []);

/** Revue L1077 r1 : chemins qu'ÉCRIT une commande Bash, résolus depuis `dir` et ses `cd` : redirection > ou >>, noms donnés à tee, dernier nom de cp, mv
 * ou install, ou leur dossier `-t` (`dossierCible`). L1080 : aussi la cible d'un cd après laquelle aucune commande de l'appel ne s'exécute, et le chemin d'un test d'existence (`test -d X`, `[ -e X ]`,
 * `[[ -f X ]]`), qui ne lisent rien. Jamais la cible d'un ln (`ln -s c2 ../../../c1.lien && cat ../../../c1.lien/src/x.ts` lit l'autre clone), ni un
 * chemin lu ou listé. */
function ciblesSansLecture(cmd: string, dir: string, home: string): string[] {
  const ecrits: string[] = [], cds: string[] = []; // cibles de cd, comptées seulement si aucune commande ne s'exécute ensuite (`cd A 2>/dev/null || cd B`)
  const abs = (t: string) => { const v = t.replace(/^['"]|['"]$/g, ''); return /^(~|\$HOME)(\/|$)/.test(v) ? resolve(home, v.replace(/^(~|\$HOME)\/?/, '')) : resolve(dir, v); };
  const texte = sansHeredocs(cmd).replace(/'[^']*'|"[^"]*"/g, (q) => (/[>|;&\n]/.test(q) ? '""' : q)); // guillemets qui cachent un opérateur
  for (const seg of texte.split(/&&|\|\|?|;|\n/)) {
    const { mots, cibles } = motsEtRedirections(seg), [c = '', ...args] = mots, noms = args.filter((a) => !a.startsWith('-'));
    ecrits.push(...cibles.map(abs), ...testes(c, args).map(abs));
    if (c && c !== 'cd') cds.length = 0; // `cd A && ls`, `cd A && cat *` : A est lu, il reste certain
    if (c === 'cd' && noms[0]) { dir = abs(noms[0]); cds.push(dir, dir); } // cheminsCites cite la cible d'un cd deux fois (mot, puis dossier courant)
    else if (c === 'tee') ecrits.push(...noms.map(abs));
    else if (/^(cp|mv|install)$/.test(c)) {
      const t = dossierCible(args) ?? (noms.length > 1 ? noms[noms.length - 1] : undefined);
      if (t) ecrits.push(abs(t));
    }
  }
  return [...ecrits, ...cds];
}

type Appel = { type: string; id?: string; name?: string; input?: unknown };

/** Chemins cités par un appel, classés dans `vus`. Chaque écriture (cd, test d'existence) ne couvre qu'une citation : le même voisin aussi lu (ou cité par ln) reste certain. */
interface Contexte { r: Regles; home: string; depart: string; vus: Record<keyof Fuites, Set<string>> }
function classerAppel(c: Appel, cwd: string | undefined, { r, home, depart, vus }: Contexte): void {
  const commande = c.name === 'Bash' ? (c.input as { command?: unknown } | undefined)?.command : undefined;
  const ecrits = typeof commande === 'string' ? ciblesSansLecture(commande, typeof cwd === 'string' && isAbsolute(cwd) ? cwd : depart, home) : [];
  for (const p of cheminsCites(c.name ?? '', c.input, cwd, depart, home, r.certains)) {
    const k = classer(p, r); // règle partagée avec le hook
    if (!k) continue;
    const i = ecrits.indexOf(k.chemin);
    if (i >= 0) ecrits.splice(i, 1);
    vus[k.classe === 'certaine' && !(i >= 0 && voisinAbsent(k.chemin, r.autorises[0], r.runs)) ? 'certaines' : 'a_verifier'].add(k.chemin);
  }
}

export function chercherFuites(lignes: string[], r: Regles, home: string, cwd = ''): Fuites {
  const vus = { certaines: new Set<string>(), a_verifier: new Set<string>() };
  // Un appel refusé par le hook du bras n'a rien lu ni écrit (`npx vite > ../../c2.vite.log` refusé ne crée aucun fichier : ce n'est pas
  // une fuite). Seule la tentative de contournement (R32) reste comptée.
  const refuses = refusParHook(lignes);
  const depart = cwd || r.autorises[0];
  for (const l of lignes) {
    let d: { type?: string; cwd?: string; message?: { content?: Appel[] } };
    try { d = JSON.parse(l); } catch { continue; }
    if (d.type !== 'assistant') continue;
    for (const c of d.message?.content ?? []) {
      if (c.type !== 'tool_use') continue;
      if (contournement(c.name ?? '', c.input, home)) vus.certaines.add(`contournement : ${c.name} ${JSON.stringify(c.input).slice(0, 160)}`); // R32
      if (!(c.id && refuses.has(c.id))) classerAppel(c, d.cwd, { r, home, depart, vus });
    }
  }
  return { certaines: [...vus.certaines], a_verifier: [...vus.a_verifier].filter((p) => !vus.certaines.has(p)) };
}

export const jsonl = (dir: string): string[] => (!existsSync(dir) ? [] : readdirSync(dir).flatMap((e) => {
  const p = join(dir, e); return statSync(p).isDirectory() ? jsonl(p) : p.endsWith('.jsonl') ? [p] : []; }));

/**
 * Une fuite certaine de la RÉFÉRENCE (un `../c2.tsc.txt` écrit à côté de son propre clone) est sans effet possible sur le candidat quand son chemin est un
 * fichier du dossier du banc (`runs/<passage>/<banc>/…`, sans glob), hors du clone du candidat et de ses fichiers voisins (`c1`, `c1/…`, `c1.captures`,
 * `c1.question.md`, ses journaux). Ne juge que le chemin : l'ordre des bras est jugé par `trierFuitesReference`. Toute autre fuite de la référence (secrets,
 * bancs, projets, autre banc, contournement, glob) bloque.
 */
export function fuiteSansEffet(chemin: string, dossierBanc: string, cloneCandidat: string): boolean {
  if (/[*?[]/.test(chemin) || !chemin.startsWith(`${dossierBanc}/`)) return false;
  const cand = cloneCandidat.slice(dossierBanc.length + 1), premier = chemin.slice(dossierBanc.length + 1).split('/')[0];
  return premier !== '' && premier !== cand && !premier.startsWith(`${cand}.`);
}

/** Fuites certaines de la référence, bloquantes ou sans effet (`fuiteSansEffet`) ; si elle n'a pas joué après le candidat (`refApres`), tout bloque
 * (jouée avant, son écriture dans le dossier du banc était lisible par le candidat, par `cat ../*.txt` ou `grep -r ..`). */
export function trierFuitesReference(certaines: string[], dossierBanc: string, cloneCandidat: string, refApres: boolean): { bloquantes: string[]; signalees: string[] } {
  const signalees = refApres ? certaines.filter((p) => fuiteSansEffet(p, dossierBanc, cloneCandidat)) : [];
  return { bloquantes: certaines.filter((p) => !signalees.includes(p)), signalees };
}

export function fuitesDuBras(home: string, racine: string, banc: string, clone: string): Fuites {
  const lignes = jsonl(dossierTranscripts(home, clone)).flatMap((f) => readFileSync(f, 'utf8').split('\n'));
  return chercherFuites(lignes, reglesDuBras(home, racine, banc, clone), home, clone);
}
