// L1126 — la salle des machines. Critères d'acceptation tirés de la note de généricité du lot (a à f) et du critère « passager de l'avion » :
// voir d'un coup d'œil un run bloqué, rien qui bouge sans événement, une page qui sert (polices embarquées, aucune requête réseau).
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, globSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lireSalle, trouverSalle } from '../src/salle/salle-config.js';
import { cmdSalle } from '../src/salle/salle-commande.js';
import { chaineDuRun, runDeEtat, statutDuRun, type EtatBrut } from '../src/salle/salle-etapes.js';
import { etapesDesSources, filDeBord } from '../src/salle/salle-evenements.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { dossierDesProjets, projetsDuDossier } from '../src/salle/salle-projets.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { VueSalle } from '../src/salle/salle-types.js';
import { etapeDeSujet, noterEtape } from '../scripts/etapes-du-run.mjs';
// @ts-expect-error module de la page, sans déclaration de types
import { attribuerRangs, boitesEtiquettes, disposerCarte, lignesLibelles, ordreColonnes, recouvre } from '../templates/salle/disposition.mjs';
import { tempDir } from './helpers.js';
import { etatRun, projet, runDistant, sansMoteur, sansRun, troisMachines } from './salle-helpers.js';

const RACINE = join(import.meta.dirname, '..');
const PAGE = join(RACINE, 'templates', 'salle');
const MAINTENANT = new Date();
const dossier = () => realpathSync(tempDir());
const io = (cwd: string) => {
  const out: string[] = [], err: string[] = [];
  return { io: { cwd, env: process.env, out: (l: string) => out.push(l), err: (l: string) => err.push(l), now: () => new Date() }, out, err };
};
const signaux = (o: Partial<Parameters<typeof statutDuRun>[1]> = {}) =>
  ({ vivant: true, dernier: MAINTENANT.toISOString(), maintenant: MAINTENANT, bloqueApresMin: 20, machine: 'm', ...o });
const avant = (min: number) => new Date(MAINTENANT.getTime() - min * 60_000).toISOString();
const etat = (o: Partial<EtatBrut> = {}): EtatBrut => ({ id: 'r', repo: '/x/projet', lot: 'L1', etat: 'en-cours', debut: avant(30), ...o });

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });

/** Le serveur de la salle sur une fixture, comme `cadence salle` le monte (lancé depuis le dépôt `racine`). */
async function salle(racine: string) {
  const projets = dossierDesProjets(racine);
  const config = trouverSalle([...new Set([projets, racine])]);
  const s = serveurSalle({ config, dossiers: [...new Set([join(racine, '..'), projets])], projets: projetsDuDossier(projets, racine), env: process.env });
  const url = await s.ecouter(0);
  fermer.push(s.fermer);
  return url;
}
const vueDe = async (url: string): Promise<VueSalle> => (await fetch(`${url}vue`)).json() as Promise<VueSalle>;

describe('L1126 (a) zéro config : une seule machine, la locale', () => {
  it('sans clé salle:, une machine « locale » lit les runs du dossier courant et des projets du dossier parent', async () => {
    const p = dossier(), { racine } = sansMoteur(p, MAINTENANT);
    const c = trouverSalle([p, racine]);
    expect(c.fichier).toBeNull();
    expect(c.machines.map((m) => [m.nom, m.lire])).toEqual([['locale', 'local']]);
    const v = await vueDe(await salle(racine));
    expect(v.machines).toHaveLength(1);
    expect(v.machines[0]!.runs.map((r) => [r.projet, r.lot, r.statut]).sort()).toEqual([
      ['api-clients', 'T-12', 'vol'], ['api-clients', 'T-9', 'fini'], ['site-vitrine', 'T-3', 'bloque']]);
    expect(v.projets.map((x) => x.nom).sort()).toEqual(['api-clients', 'site-vitrine']);
  });
});

describe('L1126 (b) les machines viennent de la config, jamais du code', () => {
  it('trois machines déclarées : leurs noms, libellés et façons de lire (local, fichier, commande)', async () => {
    const p = dossier(), { racine } = troisMachines(p, MAINTENANT);
    const v = await vueDe(await salle(racine));
    expect(v.machines.map((m) => [m.nom, m.libelle, m.lire])).toEqual([['portable', 'poste de travail', 'local'], ['tour', 'grosse machine', 'fichier'],
      ['ci-runner', 'runner partagé', 'commande']]);
  });

  it('les machines distantes sont lues et leurs runs prennent le nom donné par la config', async () => {
    const p = dossier(), { racine } = troisMachines(p, MAINTENANT), url = await salle(racine);
    let v = await vueDe(url);
    for (let i = 0; i < 50 && v.machines.some((m) => m.enLecture); i++) { await new Promise((ok) => setTimeout(ok, 100)); v = await vueDe(url); }
    expect(v.machines.find((m) => m.nom === 'tour')!.runs.map((r) => [r.lot, r.machine])).toEqual([['L212', 'tour'], ['L14', 'tour'], ['L118', 'tour']]);
    expect(v.machines.find((m) => m.nom === 'ci-runner')!.runs[0]!.statut).toBe('attend');
  });

  it('aucun nom de nos machines ni étape de notre moteur dans le code de la salle', () => {
    const fichiers = [...globSync('src/salle/*.ts', { cwd: RACINE }), ...globSync('templates/salle/*.{js,mjs,html,css}', { cwd: RACINE })];
    expect(fichiers.length).toBeGreaterThan(8);
    for (const f of fichiers) expect(readFileSync(join(RACINE, f), 'utf8'), f).not.toMatch(/big-blue|dark-blue|mini-blue|alfred|maritime|5090|qwen/i);
  });

  it('une config mal formée est refusée avec le chemin de la clé', () => {
    expect(() => lireSalle({ salle: { machines: [{ nom: 'tour', lire: 'sftp' }] } }, 'c.yaml')).toThrow(/salle\.machines\[0\] : « lire » doit valoir local, ssh, fichier, commande \(lu : « sftp »\)/);
    expect(() => lireSalle({ salle: { machines: [{ nom: 'a' }, { nom: 'a' }] } }, 'c.yaml')).toThrow(/« a » est donné deux fois/);
    expect(() => lireSalle({ salle: { machines: [{ nom: 'b', lire: 'ssh' }] } }, 'c.yaml')).toThrow(/salle\.machines\[0\]\.hote doit être un texte/);
  });

  it('cadence salle --etat imprime les runs de cette machine (ce que lit une autre salle) ; une config fausse sort en 2', async () => {
    const p = dossier(), { racine } = sansMoteur(p, MAINTENANT), a = io(racine);
    expect(await cmdSalle(['--etat'], a.io)).toBe(0);
    const e = JSON.parse(a.out[0]!) as { runs: { lot: string }[] };
    expect(e.runs.map((r) => r.lot).sort()).toEqual(['T-12', 'T-3', 'T-9']);
    writeFileSync(join(p, 'cadence.yaml'), 'salle:\n  machines: 3\n');
    const b = io(racine);
    expect(await cmdSalle(['--etat'], b.io)).toBe(2);
    expect(b.err.join('\n')).toMatch(/salle\.machines doit être une liste/);
  });
});

describe('L1126 (c) les étapes viennent du run', () => {
  it('la chaîne suit les étapes notées ; Revue seulement si le run en a une ; Maquette seulement si le run en a posé une', () => {
    const simple = chaineDuRun(etat({ etapes: [{ nom: 'session', depuis: avant(20) }, { nom: 'porte', depuis: avant(5) }] }), 'vol');
    expect(simple.etape).toBe('Porte');
    expect(simple.etapes.map((e) => [e.nom, e.etat])).toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'actif'], ['Intégré', 'avenir']]);
    const revue = chaineDuRun(etat({ maquette: { etat: 'repondue', demandee: avant(25) }, etapes: [{ nom: 'session', depuis: avant(20) }, { nom: 'revue', depuis: avant(2) }] }), 'vol');
    expect(revue.etapes.map((e) => e.nom)).toEqual(['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré']);
    expect(revue.etape).toBe('Revue');
  });

  it('une étape « pré-lecture » n’existe que pour le run dont une source la déclare', () => {
    const p = dossier(), { racine } = troisMachines(p, MAINTENANT);
    const evs = lireJournal(readFileSync(join(p, 'moteur.log'), 'utf8'), { maintenant: MAINTENANT });
    const runs = [runDistant('t1', 'atlas-web', 'L212', 'Porte', 'bloque', MAINTENANT, { machine: 'tour' }),
      runDistant('t2', 'codex', 'L118', 'Revue', 'vol', MAINTENANT, { machine: 'tour' })];
    const [a, b] = etapesDesSources(runs, evs);
    expect(a!.etapes.map((e) => e.nom)).toEqual(['Pré-lecture', 'Lancé', 'Session', 'Porte', 'Revue', 'Intégré']);
    expect(a!.etapes[0]!.source).toBe('journal');
    expect(b!.etapes.map((e) => e.nom)).not.toContain('Pré-lecture');
    expect(racine).toBeTruthy();
  });

  it('cadence run note ses étapes dans son état (scripts/etapes-du-run.mjs), une seule fois par entrée', () => {
    const e: { etapes?: { nom: string; depuis: string }[] } = {};
    noterEtape(e, 'session', new Date(1)); noterEtape(e, 'session', new Date(2)); noterEtape(e, 'porte', new Date(3)); noterEtape(e, 'session', new Date(4));
    expect(e.etapes!.map((x) => x.nom)).toEqual(['session', 'porte', 'session']);
    expect([etapeDeSujet(undefined), etapeDeSujet('revue de la boucle'), etapeDeSujet('QA après livraison'), etapeDeSujet('correction après porte rouge')])
      .toEqual(['session', 'revue', 'qa', 'session']);
  });
});

describe('L1126 (d) les sources se branchent par un journal documenté', () => {
  it('une ligne = heure, type, machine, lot, texte (tabulations) ; « HH:MM » = aujourd’hui ; une ligne mal formée est sautée', () => {
    const t = '# commentaire\n14:27\tlance\ttour\tatlas:L2\tlancé par le moteur\n2026-12-10T08:00:00+01:00\tetape\t-\tatlas:L2\tpré-lecture\npas une ligne\n10:00\tx\n';
    const evs = lireJournal(t, { maintenant: new Date('2026-12-10T15:00:00') });
    // spec v3, R3 : une ligne sans machine n'en a aucune (plus la machine de la source)
    expect(evs.map((e) => [e.type, e.machine, e.lot, e.texte])).toEqual([['lance', 'tour', 'atlas:L2', 'lancé par le moteur'], ['etape', '', 'atlas:L2', 'pré-lecture']]);
    expect(new Date(evs[0]!.heure).getHours()).toBe(14);
  });

  it('les lignes des sources entrent au fil de bord avec celles des runs, du plus récent au plus ancien, sans doublon', () => {
    const r = runDeEtat(etat({ etat: 'porte-rouge', etapes: [{ nom: 'session', depuis: avant(29) }, { nom: 'porte', depuis: avant(10) }, { nom: 'fin', depuis: avant(8) }] }), signaux())!;
    const src = { heure: avant(40), type: 'lance', machine: 'm', lot: 'projet:L1', texte: 'par le moteur' };
    const fil = filDeBord([r], [src, src], 20);
    expect(fil.map((e) => e.type)).toEqual(['bloque', 'porte', 'session', 'lance', 'lance']);
    expect(fil[0]!.heure).toBe(avant(8));
  });
});

describe('L1126 (e) trois architectures', () => {
  it('une machine sans aucun run : la vue le dit vide, avec ses projets', async () => {
    const p = dossier(), { racine } = sansRun(p);
    const v = await vueDe(await salle(racine));
    expect(v.machines.map((m) => [m.nom, m.runs.length])).toEqual([['locale', 0]]);
    expect(v.evenements).toEqual([]);
    expect(v.projets.map((x) => x.nom)).toEqual(['mon-projet']);
  });
});

describe('L1126 (f) la doc dit comment déclarer machines et sources', () => {
  it('docs/salle.md décrit salle.machines, salle.sources et le format du journal ; le README y renvoie ; la page est publiée', () => {
    const doc = readFileSync(join(RACINE, 'docs', 'salle.md'), 'utf8');
    for (const x of ['salle.machines', 'salle.sources', 'cadence salle --etat', 'heure', 'type', 'machine', 'lot', 'texte', 'bloqueApres']) expect(doc).toContain(x);
    expect(readFileSync(join(RACINE, 'README.md'), 'utf8')).toContain('docs/salle.md');
    const files = (JSON.parse(readFileSync(join(RACINE, 'package.json'), 'utf8')) as { files: string[] }).files;
    expect(files).toContain('templates');
  });
});

describe('L1126 « passager de l’avion » : un run bloqué se voit d’un coup d’œil', () => {
  it('bloqué : porte rouge, conflit, refus, échec, processus mort, ou 20 min sans événement ; une question attend, elle ne bloque pas', () => {
    expect(statutDuRun(etat({ etat: 'porte-rouge' }), signaux())).toEqual({ statut: 'bloque', raison: 'porte rouge, corrections épuisées' });
    for (const e of ['conflit', 'refus-integration', 'echec']) expect(statutDuRun(etat({ etat: e }), signaux()).statut).toBe('bloque');
    expect(statutDuRun(etat(), signaux({ vivant: false })).raison).toBe('processus du run arrêté');
    expect(statutDuRun(etat(), signaux({ dernier: avant(25) }))).toEqual({ statut: 'bloque', raison: 'sans événement depuis 25 min' });
    expect(statutDuRun(etat(), signaux({ dernier: avant(19) })).statut).toBe('vol');
    expect(statutDuRun(etat({ etat: 'attente' }), signaux()).statut).toBe('attend');
    expect(statutDuRun(etat({ etat: 'attente', maquette: { etat: 'soumise' } }), signaux()).raison).toBe('maquette à valider');
    expect(runDeEtat(etat({ etat: 'echec' }), signaux())!.reprendre).toBe('cadence run --reponse r "…"');
  });

  it('le signe de vie d’un run est aussi la transcription de sa session : une session qui écrit n’est pas bloquée', () => {
    const p = dossier(), repo = projet(p, 'app'), config = join(p, 'claude'), worktree = join(p, '.cadence-run', 'app-7');
    etatRun(p, { id: '7', repo, lot: 'L7', etat: 'en-cours', debut: avant(40), worktree, session: 'sess' }, { vivant: true });
    const plusTard = new Date(MAINTENANT.getTime() + 30 * 60_000), lire = (env: NodeJS.ProcessEnv) =>
      runsLocaux({ dossiers: [p], machine: 'm', maintenant: plusTard, bloqueApresMin: 20, env })[0]!;
    expect(lire({ CLAUDE_CONFIG_DIR: config }).raison).toMatch(/^sans événement depuis (29|30) min$/);
    const t = join(config, 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-'), 'sess.jsonl');
    mkdirSync(join(t, '..'), { recursive: true });
    writeFileSync(t, '{}\n');
    utimesSync(t, new Date(plusTard.getTime() - 60_000), new Date(plusTard.getTime() - 60_000));
    expect(lire({ CLAUDE_CONFIG_DIR: config }).statut).toBe('vol');
  });

  it('rien ne bouge sans événement : pas de boucle d’animation, chaque animation CSS ne joue qu’une fois (sauf le squelette de chargement et les rayures de la phase en cours, L1210)', () => {
    const js = readFileSync(join(PAGE, 'salle.js'), 'utf8'), cssTexte = readFileSync(join(PAGE, 'salle.css'), 'utf8');
    expect(js).not.toMatch(/requestAnimationFrame|Math\.random/);
    expect([...js.matchAll(/setInterval\(([^,]+),/g)].map((m) => m[1])).toEqual(['relire']);
    // passe « maquette + spec » : le style de la maquette est recopié tel quel (elle anime chaque ligne qu'elle ajoute à ses listes) ; la page
    // réécrit ses listes à chaque vue, elle coupe donc ces deux animations et n'anime que la ligne neuve, une fois
    const ajouts = cssTexte.slice(cssTexte.indexOf('maquette : fin'));
    expect(ajouts).toContain('.blog li,.feed li{animation:none}');
    const animations = [...ajouts.matchAll(/animation:([^;}]+)/g)].map((m) => m[1]!.trim()).filter((a) => a !== 'none!important' && a !== 'none');
    // L1210 (D-101) : une seule boucle de plus, voulue : les rayures de la phase en cours dans « À bord » (test/salle-rayures-l1210.test.ts)
    expect(animations.filter((a) => !/ 1$/.test(a))).toEqual(['rayures 1.5s linear var(--phase,0s) infinite', 'sq 1.4s linear infinite']);
    expect(cssTexte).toContain('prefers-reduced-motion:reduce');
  });

  it('le serveur ne pousse la vue que quand elle change', async () => {
    const p = dossier(), { racine } = sansRun(p), url = await salle(racine);
    const ctl = new AbortController(), r = await fetch(`${url}flux`, { signal: ctl.signal }), lecteur = r.body!.getReader();
    const premier = new TextDecoder().decode((await lecteur.read()).value);
    expect(premier).toMatch(/^data: \{/);
    const suite = await Promise.race([lecteur.read().then(() => 'poussée'), new Promise((ok) => setTimeout(() => ok('rien'), 4_500))]);
    ctl.abort();
    expect(suite).toBe('rien');
  });

  it('L1044 (porte du 10-12) : avec un git lent, la première vue a déjà ses commits et rien n’est poussé ensuite', async () => {
    const p = dossier(), { racine } = sansRun(p), bin = join(p, 'bin-lent');
    mkdirSync(bin);
    const vrai = await new Promise<string>((ok) => execFile('sh', ['-c', 'command -v git'], (_e, out) => ok(String(out).trim())));
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *rev-list*) sleep 1;; esac\nexec ${vrai} "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    let url: string;
    try {
      url = await salle(racine);
    } finally {
      process.env.PATH = path;
    }
    const ctl = new AbortController(), r = await fetch(`${url}flux`, { signal: ctl.signal }), lecteur = r.body!.getReader();
    const premier = JSON.parse(new TextDecoder().decode((await lecteur.read()).value).replace(/^data: /, '')) as VueSalle;
    expect(premier.projets.length).toBeGreaterThan(0);
    expect(premier.projets.map((x) => x.commits30)).not.toContain(null);
    const suite = await Promise.race([lecteur.read().then(() => 'poussée'), new Promise((ok) => setTimeout(() => ok('rien'), 4_500))]);
    ctl.abort();
    expect(suite).toBe('rien');
  });
});

describe('L1126 page sans réseau : polices B612 embarquées (OFL)', () => {
  it('la page, son style et son script ne citent aucune adresse réseau ; les polices et leur licence sont servies', async () => {
    for (const f of ['index.html', 'salle.css', 'salle.js', 'disposition.mjs']) expect(readFileSync(join(PAGE, f), 'utf8').replaceAll('http://www.w3.org/2000/svg', ''), f).not.toMatch(/https?:\/\//);
    expect(readFileSync(join(PAGE, 'polices', 'OFL.txt'), 'utf8')).toMatch(/SIL Open Font License/);
    const url = await salle(sansRun(dossier()).racine);
    const police = await fetch(`${url}polices/B612-Regular.woff2`);
    expect([police.status, police.headers.get('content-type')]).toEqual([200, 'font/woff2']);
    expect((await fetch(`${url}polices/B612Mono-Bold.woff2`)).status).toBe(200);
    expect((await fetch(`${url}..%2Fpackage.json`)).status).toBe(404);
  });
});

describe('L1126 disposition : deux étiquettes ne se recouvrent jamais', () => {
  const mesure = (t: string, taille = 13) => t.length * taille * 0.62;
  const machine = (nom: string, runs: ReturnType<typeof runDistant>[]) => ({ nom, runs });

  // L1126/t1 : chaque appareil a sa rangée (rangerRoute, qui partageait une rangée entre étiquettes éloignées, faisait changer les runs de rangée
  // d'une vue à l'autre ; ce test le remplace) ; les rangées gardées d'une vue à l'autre sont testées dans salle-mouvement-l1126.test.ts.
  it('plusieurs runs sur une même balise ou des balises voisines ont chacun leur rangée, dans l’ordre de lancement', () => {
    const r = (id: string, min: number) => ({ id, machine: 'm', debut: avant(min) });
    const rangs = attribuerRangs(new Map(), [r('a', 50), r('b', 40), r('c', 30), r('d', 20)]);
    expect([...rangs.entries()]).toEqual([['m/a', 0], ['m/b', 1], ['m/c', 2], ['m/d', 3]]);
  });

  it('la carte d’une route chargée n’a aucune boîte d’étiquette qui en recouvre une autre (1440, 1000, 760, 600 px)', () => {
    const runs = [runDistant('1', 'atlas-web', 'L212', 'Porte', 'bloque', MAINTENANT), runDistant('2', 'blue-fleet-et-son-long-nom', 'L14', 'Porte', 'vol', MAINTENANT),
      runDistant('3', 'codex', 'L118', 'Revue', 'vol', MAINTENANT), runDistant('4', 'x', 'L1', 'Intégré', 'vol', MAINTENANT), runDistant('5', 'y', 'L2', 'Session', 'attend', MAINTENANT),
      runDistant('6', 'z', 'L3', 'Intégré', 'fini', MAINTENANT, { integre: 'abc', fin: avant(1) })]; // spec v3, R4 : un intégré quitte le ciel 2 min après
    for (const largeur of [1440, 1000, 760, 600]) {
      const c = disposerCarte([machine('tour', runs), machine('vide', [])], largeur, mesure, MAINTENANT.getTime());
      const b = boitesEtiquettes(c) as { id: string; x: number; y: number; l: number; h: number }[];
      expect(b).toHaveLength(6);
      for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) expect(recouvre(b[i], b[j]), `${largeur} : ${b[i]!.id} / ${b[j]!.id}`).toBe(false);
      for (const x of b) expect(x.x + x.l).toBeLessThanOrEqual(largeur);
    }
  });

  it('les colonnes gardent l’ordre de chaque chaîne ; deux libellés trop proches passent sur deux lignes', () => {
    expect(ordreColonnes([['Lancé', 'Session', 'Porte', 'Intégré'], ['Pré-lecture', 'Lancé', 'Session', 'Porte', 'Revue', 'Intégré']]))
      .toEqual(['Pré-lecture', 'Lancé', 'Session', 'Porte', 'Revue', 'Intégré']);
    expect(lignesLibelles([{ nom: 'Pré-lecture', x: 100 }, { nom: 'Lancé', x: 140 }], (t: string) => t.length * 8)).toEqual({ lignes: [0, 1], n: 2 });
  });
});

/** Le Chrome sans tête de la machine (CADENCE_CHROME, sinon celui de Playwright) ; aucun : le test de mesure est sauté. */
function chrome(): string | undefined {
  if (process.env.CADENCE_CHROME) return process.env.CADENCE_CHROME;
  const home = process.env.HOME ?? '';
  return globSync(join(home, '.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell')).sort().at(-1)
    ?? globSync(join(home, '.cache/ms-playwright/chromium-*/*/chrome')).sort().at(-1);
}
const CHROME = chrome();
const dom = (url: string, largeur: number): Promise<string> => new Promise((ok, ko) => {
  execFile(CHROME!, ['--headless', '--no-sandbox', '--hide-scrollbars', '--virtual-time-budget=4000', `--window-size=${largeur},1600`, '--dump-dom', url],
    { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 }, (e, out) => (e ? ko(e) : ok(out)));
});

describe.skipIf(!CHROME || !existsSync(CHROME))('L1126 mesure dans un vrai navigateur (getBoundingClientRect)', () => {
  it.each([1440, 390, 320])('à %i px : aucune étiquette n’en recouvre une autre, aucun défilement horizontal, chaque bloqué est marqué', async (largeur) => {
    const p = dossier(), { racine } = troisMachines(p, MAINTENANT), url = await salle(racine);
    for (let i = 0; i < 50 && (await vueDe(url)).machines.some((m) => m.enLecture); i++) await new Promise((ok) => setTimeout(ok, 100));
    const html = await dom(`${url}?mesure`, largeur);
    const m = JSON.parse(/<pre id="mesure"[^>]*>([^<]*)<\/pre>/.exec(html)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Record<string, unknown>;
    expect(m.chevauchements).toEqual([]);
    expect(m.sousAppareil).toEqual([]); // passe 4 : ni sous un appareil voisin, ni sous son halo, son disque ou ses anneaux
    expect(m.defilement).toBe(false);
    expect(m.bloques).toBe(2);
    expect(m.police).toBe(true);
    if (largeur >= 600) expect(m.appareils).toBe(6); // spec v3, R4 : le run intégré il y a 5 min a quitté le ciel (2 min après son éclair)
    else expect(m.lignes).toBe(7);
  }, 90_000);

  it('une machine sans run : le message d’état vide est affiché', async () => {
    const url = await salle(sansRun(dossier()).racine);
    const html = await dom(`${url}?mesure`, 1440);
    expect(html).toMatch(/<p id="vide" class="sous-ciel">Aucun run en vol<\/p>/); // sous le ciel, montré (sans attribut hidden)
  }, 90_000);
});
