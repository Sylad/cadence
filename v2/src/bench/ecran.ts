// Recette d'écran donnée aux deux bras d'un banc ou d'une étape visible, et temps « app + Playwright » d'une étape.
// Diagnostic du 02-12 (banc complet de la 3.0.0, aether-b68-court) : 190 à 710 s par étape à faire marcher Playwright sur le globe WebGL sans tête de
// mini-blue, à brief identique, selon que la session regarde l'écran ou non. La recette (v2/scripts/ecran.mjs) sert l'app déclarée, lance Chromium
// avec WebGL logiciel et prend les captures ; elle est copiée à côté du clone de chaque bras et le même paragraphe s'ajoute au brief des deux.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';

/** Clé `ecran:` de banc.yaml ou de sequence.yaml : la commande qui sert l'app ({{PORT}} : le port), l'url qui répond quand elle est prête, le dossier du dépôt où la lancer. */
export interface Ecran { commande: string; url: string; dossier?: string }
export const RECETTE = join(import.meta.dirname, '..', '..', 'scripts', 'ecran.mjs');
const CLES = ['commande', 'url', 'dossier'];

const dossierDuDepot = (d: unknown): boolean => typeof d === 'string' && d !== '' && !isAbsolute(d) && !d.split('/').includes('..');

/** La clé `ecran:` lue ; absente : undefined ; mal formée : `ko` (banc ou séquence refusé avant tout bras). */
export function lireEcran(v: unknown, ko: (m: string) => never): Ecran | undefined {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ko('« ecran » doit être { commande, url, dossier }');
  const e = v as Record<string, unknown>, inconnue = Object.keys(e).find((k) => !CLES.includes(k));
  if (inconnue) ko(`« ecran.${inconnue} » inconnue (${CLES.join(', ')})`);
  if (typeof e.commande !== 'string' || !e.commande.trim()) ko('« ecran.commande » manquante (la commande qui sert l\'app, {{PORT}} pour le port)');
  if (typeof e.url !== 'string' || !/^https?:\/\/\S+$/.test(e.url)) ko('« ecran.url » doit être une url http:// ou https:// ({{PORT}} pour le port)');
  if (e.dossier !== undefined && !dossierDuDepot(e.dossier)) ko('« ecran.dossier » doit être un dossier du dépôt, relatif, sans ..');
  return { commande: e.commande as string, url: e.url as string, ...(e.dossier ? { dossier: e.dossier as string } : {}) };
}

/** Le paragraphe ajouté, mot pour mot, au brief de chaque bras ({{CLONE}} remplacé ensuite, hors de l'empreinte du bras). */
export function paragrapheEcran(e?: Ecran): string {
  const app = e ? `sert l'app (\`${e.commande}\`${e.dossier ? ` dans ${e.dossier}/` : ''}, dans son propre groupe de processus, arrêté à la fin), attend ${e.url}`
    : 'sert l\'app que tu lui donnes (`--commande "<commande qui sert l\'app, {{PORT}} pour le port>" --url http://127.0.0.1:{{PORT}}/`, arrêtée à la fin), attend qu\'elle réponde';
  return `\n\nÉcran (recette du banc, la même pour chaque session) : pour voir l'app, lance depuis le dépôt \`node {{CLONE}}.captures/ecran.mjs\`. Elle ${app}, ouvre un navigateur `
    + 'où WebGL marche (le Chrome de la machine par CDP quand CADENCE_CDP est posé et qu\'il dessine, sinon Chromium sans tête avec le rendu WebGL logiciel (SwiftShader)) et le nomme, '
    + 'écrit une capture à 1440 et à 390 px dans {{CLONE}}.captures/ (jamais par-dessus une autre : sa ligne « ecran : <chemin> » dit le fichier) ; elle dit si chaque canvas est dessiné. '
    + 'Options : `--chemin /page`, `--attendre <sélecteur>`, `--etapes <fichier.mjs>` (export par défaut `async (page) => { … }`, les clics à faire avant la capture), `--nom <préfixe>` '
    + '(avant, après…), `--largeurs 1440,390`, `--pause <ms>`. Ne cherche ni un autre navigateur ni d\'autres options de Chromium : regarde les images (outil Read).';
}

/** Ce que reçoit un bras à son lancement : à une étape visible, la recette posée à côté de son clone et le paragraphe de son brief ; sinon rien. */
export const recetteDuBras = (b: { visible: boolean; ecran?: Ecran }, clone: string): string => {
  if (!b.visible) return '';
  poserRecette(clone, b.ecran);
  return paragrapheEcran(b.ecran);
};

/** Copie la recette à côté du clone (`<clone>.captures/ecran.mjs`) avec l'app déclarée (ecran.json, retiré sans déclaration). */
export function poserRecette(clone: string, e?: Ecran, recette = RECETTE): void {
  const d = `${clone}.captures`;
  mkdirSync(d, { recursive: true }); copyFileSync(recette, join(d, 'ecran.mjs'));
  if (e) writeFileSync(join(d, 'ecran.json'), JSON.stringify(e, null, 1)); else rmSync(join(d, 'ecran.json'), { force: true });
}

/** Un appel qui sert l'app, la sonde ou la regarde : outil de navigateur (MCP), segment de commande Bash qui le dit, ou qui lance une sonde de la session. */
const SONDE = /playwright|puppeteer|chromium|headless|swiftshader|webgl|screenshot/i;
const APP = [SONDE, /\bchrome\b|ecran\.mjs|\.captures\/|localhost|127\.0\.0\.1/i, /\bng serve\b|\bvite\b|\bnpm (run )?(start|dev|serve)\b/i];
const NAVIGATEUR = /playwright|puppeteer|browser|chrome/i;
// Exclus du temps d'écran, comme le dit docs/v2/banc.md : tests (playwright test compris), builds et git, même quand ils citent Playwright ou une sonde.
const EXCLU = [/^git\b/, /\b(vitest|jest|mocha|karma|pytest)\b/, /\b(npm|pnpm|yarn)( run)? (test|build)\b/, /\b(ng|playwright|go|cargo) test\b|\bng e2e\b/,
  /\b(ng|vite|cargo) build\b|\btsc\b/, /\b(mvnw?|gradlew?)\b.*\b(test|verify|package|install|compile|build)\b/];
type Bloc = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string };
type Ligne = { t: number; blocs: Bloc[] };

/** Les lignes d'une commande sans le corps de ses heredocs (`<<'EOF'` … `EOF`) : ce qu'ils écrivent n'est pas lancé. */
function sansHeredocs(cmd: string): string[] {
  const garde: string[] = [];
  let fin: string | undefined;
  for (const l of cmd.split('\n')) {
    if (fin === undefined) {
      garde.push(l);
      fin = /<<-?\s*['"]?(\w+)/.exec(l)?.[1];
    } else if (l.trim() === fin) fin = undefined;
  }
  return garde;
}
const LANCEUR = /^(\w+=\S*|npx|exec|timeout\s+\S+)\s+/;
const sansLanceur = (s: string): string => (LANCEUR.test(s) ? sansLanceur(s.replace(LANCEUR, '')) : s);
/** Les commandes d'un appel Bash, corps des heredocs retirés, sans `cd`, variables posées ni lanceurs (`npx`, `timeout N`) en tête. */
const segments = (cmd: string): string[] => sansHeredocs(cmd).flatMap((l) => l.split(/&&|\|\||;|\|/))
  .map((s) => sansLanceur(s.trim())).filter((s) => s && !/^cd\b/.test(s));
const exclu = (s: string): boolean => EXCLU.some((r) => r.test(s));
const mots = (s: string): string[] => s.split(/[\s'"=]+/).map((m) => basename(m));
const script = (f: string): boolean => /\.[cm]?[jt]s$/.test(f) && !/\.(spec|test)\.[cm]?[jt]s$/.test(f);

/** Les scripts qu'une commande écrit par redirection (`cat > probe.cjs <<EOF`). */
const redirections = (cmd: string): string[] => {
  const m = cmd.split(/\s+/);
  return m.map((x, i) => (x === '>' ? (m[i + 1] ?? '') : x.startsWith('>') ? x.slice(1) : '')).map((x) => basename(x)).filter(script);
};

/** L'appel compte-t-il pour l'écran ? Note au passage les sondes que la session écrit (Write, heredoc) : un script neuf, hors fichier de test, qui cite le navigateur. */
function appelEcran(c: Bloc, scripts: Set<string>): boolean {
  const i = c.input ?? {}, cmd = String(i.command ?? ''), contenu = String(i.content ?? '');
  if (c.name === 'Write' && typeof i.file_path === 'string' && script(basename(i.file_path)) && SONDE.test(contenu)) scripts.add(basename(i.file_path));
  if (SONDE.test(cmd)) for (const f of redirections(cmd)) scripts.add(f);
  if (c.name !== 'Bash') return NAVIGATEUR.test(c.name ?? '');
  return segments(cmd).some((s) => !exclu(s) && (APP.some((r) => r.test(s)) || mots(s).some((m) => scripts.has(m))));
}

const lignesDatees = (lignes: string[]): Ligne[] => lignes.flatMap((l) => {
  try { const d = JSON.parse(l) as { timestamp?: string; message?: { content?: unknown } }, t = Date.parse(d.timestamp ?? '');
    return !Number.isNaN(t) && Array.isArray(d.message?.content) ? [{ t, blocs: d.message.content as Bloc[] }] : []; } catch { return []; }
});

/** Longueur de l'union des intervalles, en secondes arrondies. */
const union = (intervalles: [number, number][]): number => {
  let total = 0, fin = -Infinity;
  for (const [a, b] of [...intervalles].sort((x, y) => x[0] - y[0])) { if (b > fin) { total += b - Math.max(a, fin); fin = b; } }
  return Math.round(total / 1000);
};

/** Secondes passées dans les outils « app + Playwright » de l'étape (tool_use → tool_result, appels parallèles comptés une fois), comme le diagnostic du 02-12. */
export function tempsEcran(lignes: string[]): number {
  const debuts = new Map<string, number>(), intervalles: [number, number][] = [], scripts = new Set<string>();
  for (const { t, blocs } of lignesDatees(lignes)) for (const c of blocs) {
    if (c.type === 'tool_use' && c.id && appelEcran(c, scripts)) debuts.set(c.id, t);
    const debut = c.type === 'tool_result' && c.tool_use_id ? debuts.get(c.tool_use_id) : undefined;
    if (debut !== undefined) intervalles.push([debut, t]);
  }
  return union(intervalles);
}
