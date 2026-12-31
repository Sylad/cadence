// L1186 (D-70) : la salle des machines dit en tête le compteur du jour du dossier (la ligne de `cadence lead jour`), et note chaque ouverture de sa
// page dans un journal local (une ligne horodatée par chargement) ; `cadence salle --ouvertures` en fait le compte par jour.
process.env.TZ = 'Europe/Paris';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { cmdSalle } from '../src/salle/salle-commande.js';
import { fichierOuvertures, ouverturesParJour, rapportOuvertures } from '../src/salle/salle-ouvertures.js';
import { sansHeure, serveurSalle } from '../src/salle/salle-serveur.js';
import { ligneDuJour, type CompteurJour } from '../src/lead/jour.js';
import { run } from '../src/cli.js';
import { ligneLue } from '../src/salle/salle-jour.js';
import { toDay } from '../src/dates.js';
import { NO_BACKGROUND_GIT, tempDir, testPackage } from './helpers.js';
import { MAINTENANT as FIGE, vueFigee } from './salle-fixture-11-12.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const { texteJour } = await import('../templates/salle/bord.mjs' as string) as { texteJour: (j: unknown) => string | null };

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

const CONFIG: ConfigSalle = { machines: [], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
const a = (hm: string, jour = 16) => new Date(`2026-12-${jour}T${hm}+01:00`);
const compteur = (o: Partial<CompteurJour> = {}): CompteurJour => ({ jour: '2026-12-16', dossier: '/d', livres: 0, clos: 0, pousses: 0, enCorrection: 0,
  aPousser: 0, illisibles: 0, projets: [], ...o });

/**
 * Une salle sans machine dont le compteur du jour est `lire` (un appel par lecture, compté) et l'horloge `t`. `voir(d)` met l'horloge à `d`,
 * recompose (ce que fait la minuterie de 2 s), attend la lecture du compteur qu'elle a pu lancer, et rend la vue.
 */
function salleJour(lire: (dossier: string, jour: string) => Promise<string> | string) {
  let t = a('10:00:00');
  const appels: string[] = [];
  const s = serveurSalle({ config: CONFIG, dossiers: [], projets: [], env: {}, maintenant: () => t, compterCommits: async () => 0, dossierJour: '/lead',
    lireJour: async (d, j) => { appels.push(`${d} ${j}`); return lire(d, j); } });
  fermer.push(s.fermer);
  return { s, appels, horloge: (d: Date) => { t = d; }, voir: async (d: Date) => { t = d; s.relire(); await s.relireJour(); return s.relire(); } };
}
const ligne = (o: Partial<CompteurJour> = {}) => ligneDuJour(compteur(o));
/** Une promesse qu'on résout à la main : une lecture lente. */
function attente<T>() { let ok!: (v: T) => void, ko!: (e: Error) => void; const p = new Promise<T>((a1, b1) => { ok = a1; ko = b1; }); return { p, ok, ko }; }

describe('L1186 — le compteur du jour dans la vue de la salle', () => {
  it('la vue porte la ligne du dossier lead, la même que `cadence lead jour`', async () => {
    const { s, appels } = salleJour(() => ligne({ livres: 2, clos: 3, pousses: 1, aPousser: 4 }));
    await s.relireJour();
    expect(s.relire().jour).toEqual({ ligne: "aujourd'hui, en lots : livrés au plan 2 · clos au plan 3 · poussés sur le distant 1 · en correction 0 · conformes en attente de push : 4",
      jour: '2026-12-16', lu: a('10:00:00').toISOString() });
    expect(appels).toEqual(['/lead 2026-12-16']);
  });

  it('la lecture ne bloque pas le serveur : la vue est rendue pendant qu’elle court, sans ligne inventée', async () => {
    const lente = attente<string>(), { s } = salleJour(() => lente.p);
    expect(s.relire().jour).toBeUndefined();
    lente.ok(ligne({ clos: 1 }));
    await s.relireJour();
    expect(s.relire().jour!.ligne).toContain('clos au plan 1');
  });

  it('sans dossier lead (aucun dossierJour), pas de compteur : aucune ligne, aucun zéro', () => {
    const s = serveurSalle({ config: CONFIG, dossiers: [], projets: [], env: {}, compterCommits: async () => 0 });
    fermer.push(s.fermer);
    expect(s.relire().jour).toBeUndefined();
  });

  it('relu toutes les 30 s, pas à chaque recomposition de 2 s ; tout de suite quand le jour change ou que l’horloge recule', async () => {
    let n = 0;
    const { appels, voir } = salleJour(() => ligne({ clos: ++n }));
    await voir(a('10:00:02')); await voir(a('10:00:20'));
    expect(appels).toHaveLength(1); // la lecture de la construction suffit
    expect((await voir(a('10:00:31'))).jour!.ligne).toContain('clos au plan 2');
    expect(appels).toHaveLength(2);
    // minuit passé 5 s après une lecture : la ligne d'hier ne reste pas 30 s
    await voir(a('23:59:58'));
    const apres = (await voir(a('00:00:03', 17))).jour!;
    expect(apres.jour).toBe('2026-12-17');
    expect(appels.at(-1)).toBe('/lead 2026-12-17');
    // l'horloge recule (réglage de la machine) : relu, jamais figé jusqu'à ce qu'elle rattrape
    const k = appels.length;
    await voir(a('23:00:00', 17));
    expect(appels).toHaveLength(k + 1);
  });

  it('deux recompositions pendant une lecture lente n’en lancent pas une deuxième ; la vue suit la lecture quand elle finit', async () => {
    const lentes = [attente<string>(), attente<string>()];
    let i = 0;
    const { s, appels, horloge } = salleJour(() => lentes[i++]!.p);
    horloge(a('10:00:40')); s.relire(); s.relire();
    expect(appels).toHaveLength(1);
    lentes[0]!.ok(ligne({ clos: 4 }));
    await s.relireJour();
    expect(s.relire().jour!.ligne).toContain('clos au plan 4');
    expect(appels).toHaveLength(2); // 10:00:40 : la lecture de 10:00:00 a 40 s, la suivante est partie
    lentes[1]!.ok(ligne({ clos: 5 }));
    await s.relireJour();
    expect(s.relire().jour).toMatchObject({ lu: a('10:00:40').toISOString() });
    expect(s.relire().jour!.ligne).toContain('clos au plan 5');
  });

  it('une réponse en retard : la lecture commencée avant minuit et finie après est jetée, la ligne du jour neuf la remplace', async () => {
    const lentes = [attente<string>(), attente<string>()];
    let i = 0;
    const { s, appels, horloge } = salleJour(() => lentes[i++]!.p);
    horloge(a('00:00:01', 17));
    lentes[0]!.ok(ligne({ clos: 9 })); // la lecture du 16, finie le 17
    await s.relireJour();
    expect(s.relire().jour).toBeUndefined(); // jamais « clos 9 » pour le 17
    expect(appels).toEqual(['/lead 2026-12-16', '/lead 2026-12-17']);
    lentes[1]!.ok(ligne({ clos: 0 }));
    await s.relireJour();
    expect(s.relire().jour).toMatchObject({ jour: '2026-12-17', ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 0 · poussés sur le distant 0 · en correction 0" });
  });

  it('la salle arrêtée pendant une lecture : la lecture est interrompue, sa réponse n’écrit rien et ne lève pas', async () => {
    const lente = attente<string>();
    let signal: AbortSignal | undefined;
    const s = serveurSalle({ config: CONFIG, dossiers: [], projets: [], env: {}, maintenant: () => a('10:00:00'), compterCommits: async () => 0,
      dossierJour: '/lead', lireJour: (_d, _j, sig) => { signal = sig; return lente.p; } });
    await s.fermer();
    expect(signal!.aborted).toBe(true);
    lente.ok(ligne({ clos: 1 }));
    await s.relireJour();
    expect(s.relire().jour).toBeUndefined();
  });

  it('une lecture qui échoue garde la ligne du même jour, avec l’heure de la dernière réussie ; une réussite efface l’échec', async () => {
    let casse = false;
    const { s, voir } = salleJour(() => { if (casse) throw new Error('git introuvable\ndétail'); return ligne({ clos: 1 }); });
    await s.relireJour();
    casse = true;
    const j = (await voir(a('10:00:40'))).jour!;
    expect(j).toEqual({ ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0", jour: '2026-12-16', lu: a('10:00:00').toISOString(),
      echec: 'git introuvable' });
    expect(texteJour(j)).toBe("aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0 · lu à 10:00");
    casse = false;
    expect((await voir(a('10:01:20'))).jour).toEqual({ ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0", jour: '2026-12-16',
      lu: a('10:01:20').toISOString() });
  });

  it('donnée périmée : la ligne d’hier ne passe jamais pour celle d’aujourd’hui quand la première lecture du jour échoue', async () => {
    let casse = false;
    const { s, voir } = salleJour(() => { if (casse) throw new Error('plan illisible'); return ligne({ clos: 7 }); });
    await s.relireJour();
    casse = true;
    const j = (await voir(a('00:00:10', 17))).jour!;
    expect(j).toEqual({ ligne: null, jour: '2026-12-17', lu: '', echec: 'plan illisible' });
    expect(texteJour(j)).toBe("aujourd'hui : compteur illisible — plan illisible");
  });

  it('pousser à la page : un compteur relu sans rien de neuf ne pousse rien ; un chiffre changé ou un échec, si', () => {
    const v = { maintenant: 'x', machines: [], evenements: [], projets: [], bloqueApresMin: 20 };
    const j = { ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0", jour: '2026-12-16', lu: '2026-12-16T09:00:00.000Z' };
    // même ligne, lue à deux heures différentes : même empreinte
    expect(sansHeure({ ...v, jour: j })).toBe(sansHeure({ ...v, jour: { ...j, lu: '2026-12-16T09:00:30.000Z' } }));
    // deux comptes différents : deux empreintes ; un échec (« lu à HH:MM » à l'écran) : une autre encore
    expect(sansHeure({ ...v, jour: j })).not.toBe(sansHeure({ ...v, jour: { ...j, ligne: j.ligne.replace('clos au plan 1', 'clos au plan 2') } }));
    expect(sansHeure({ ...v, jour: j })).not.toBe(sansHeure({ ...v, jour: { ...j, echec: 'x' } }));
    // deux échecs du même jour, lus à des heures différentes, ne se confondent pas : l'heure affichée change
    expect(sansHeure({ ...v, jour: { ...j, echec: 'x' } })).not.toBe(sansHeure({ ...v, jour: { ...j, lu: '2026-12-16T09:01:00.000Z', echec: 'x' } }));
  });

  it('le vrai compte d’un dossier : un projet avec un lot clos le jour de l’horloge de la salle (celui que la commande reçoit)', async () => {
    const d = realpathSync(tempDir()), p = join(d, 'api');
    mkdirSync(join(p, '.cadence'), { recursive: true });
    writeFileSync(join(p, '.cadence', 'raf.yaml'), 'version: 1\nproject: api\nprefix: L\nlots:\n'
      + '  - id: L1\n    title: "Un"\n    status: done\n    estimate: 1\n    finished: 2026-12-16\n'
      + '  - id: L2\n    title: "Deux"\n    status: done\n    estimate: 1\n    finished: 2026-12-15\n');
    execFileSync('git', [...NO_BACKGROUND_GIT, 'init', '-q', '-b', 'main', p]);
    // la commande, jouée en processus par `run` avec le RAF_TODAY que la salle lui passe
    const s = serveurSalle({ config: CONFIG, dossiers: [], projets: [p], env: {}, maintenant: () => a('12:00:00'), compterCommits: async () => 0, dossierJour: d,
      lireJour: async (dossier, jour) => {
        const out: string[] = [];
        const code = await run(['lead', 'jour', dossier, '--json'], { cwd: d, env: { RAF_TODAY: jour }, out: (l) => out.push(l), err: () => {}, now: () => new Date() });
        expect(code).toBe(0);
        return ligneLue(out.join('\n'), jour);
      } });
    fermer.push(s.fermer);
    await s.relireJour();
    expect(s.relire().jour!.ligne).toBe("aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0");
  });

  it('la sortie de la commande : une ligne d’un autre jour, une autre forme ou une erreur ne donnent jamais un compteur', async () => {
    const sortie = JSON.stringify({ jour: '2026-12-16', ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0", livres: 0 });
    expect(ligneLue(sortie, '2026-12-16')).toBe("aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0");
    expect(() => ligneLue(sortie, '2026-12-17')).toThrow('cadence lead jour : compteur du 2026-12-16, attendu 2026-12-17');
    expect(() => ligneLue('[]', '2026-12-16')).toThrow('sortie illisible');
    expect(() => ligneLue('{"jour":"2026-12-16","ligne":"usage : …"}', '2026-12-16')).toThrow('sortie illisible');
    expect(() => ligneLue('', '2026-12-16')).toThrow('sortie illisible');
  });
});

/** Un projet `nom` dans `parent` : un dépôt git et un plan dont chaque lot `[id, jour]` est clos ce jour-là. */
function projetClos(parent: string, nom: string, lots: [string, string][]): string {
  const p = join(parent, nom);
  mkdirSync(join(p, '.cadence'), { recursive: true });
  writeFileSync(join(p, '.cadence', 'raf.yaml'), `version: 1\nproject: ${nom}\nprefix: L\nlots:\n`
    + lots.map(([id, jour]) => `  - id: ${id}\n    title: "Lot ${id}"\n    status: done\n    estimate: 1\n    finished: ${jour}\n`).join(''));
  execFileSync('git', [...NO_BACKGROUND_GIT, 'init', '-q', '-b', 'main', p]);
  return p;
}

// Revue du 16-12 (majeur 1, mineur) : dans les tests, `src/` n'a pas de `dist/` — un fils `bin/cadence.js` lancé depuis `src/` meurt toujours
// (ERR_MODULE_NOT_FOUND), et un refus qui commence par « cadence lead jour : » passait pour cette raison-là. Le vrai chemin se joue donc dans le
// paquet construit (CADENCE_TEST_PACKAGE), par la lecture par défaut de `suiviDuJour` (`lireJourParCli`) : son PACKAGE_ROOT, l'aiguillage de son bin/cadence.js, le RAF_TODAY que la salle passe au fils.
describe('L1186 — le vrai chemin de la salle, dans le paquet construit', () => {
  /**
   * Le suivi du jour du paquet construit, sans `lire` donné : sa lecture par défaut, `lireJourParCli` (un fils `bin/cadence.js`), à midi de `jour`.
   * RAF_TODAY de l'appelant est posé à un autre jour : c'est le jour de l'horloge de la salle qui compte.
   */
  function lireDansLePaquet(dossier: string, jour: string): { ligne?: string | null; jour?: string; echec?: string } {
    const module = pathToFileURL(join(testPackage(), 'dist', 'salle', 'salle-jour.js')).href;
    const script = `import { suiviDuJour } from ${JSON.stringify(module)};
      const [dossier, jour] = process.argv.slice(1), midi = new Date(jour + 'T12:00:00');
      const suivi = suiviDuJour({ dossier, env: process.env, maintenant: () => midi, recomposer: () => {}, estFerme: () => false });
      await suivi.attendre();
      const { ligne, jour: lu, echec } = suivi.avec({}, midi).jour ?? {};
      console.log(JSON.stringify({ ligne, jour: lu, echec }));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, dossier, jour], { encoding: 'utf8', env: { ...process.env, RAF_TODAY: '2026-01-01' } });
    expect(r.stderr).toBe('');
    return JSON.parse(r.stdout) as { ligne?: string | null; jour?: string; echec?: string };
  }

  it('la lecture par défaut (lireJourParCli) réussit par le vrai bin/cadence.js et compte le jour de l’horloge de la salle, pas celui de la machine ni celui de l’environnement', () => {
    const d = realpathSync(tempDir());
    projetClos(d, 'api', [['L1', '2026-12-16'], ['L2', '2026-12-15'], ['L3', '2026-12-15']]);
    expect(lireDansLePaquet(d, '2026-12-16')).toEqual({ ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 1 · poussés sur le distant 0 · en correction 0", jour: '2026-12-16' });
    expect(lireDansLePaquet(d, '2026-12-15')).toEqual({ ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 2 · poussés sur le distant 0 · en correction 0", jour: '2026-12-15' });
    expect(lireDansLePaquet(d, '2026-12-14')).toEqual({ ligne: "aujourd'hui, en lots : livrés au plan 0 · clos au plan 0 · poussés sur le distant 0 · en correction 0", jour: '2026-12-14' });
  });

  it('la lecture par défaut refuse pour la vraie raison : le dossier absent est nommé (pas un module introuvable), jamais un zéro', () => {
    const absent = join(realpathSync(tempDir()), 'absent');
    expect(lireDansLePaquet(absent, '2026-12-16')).toEqual({ ligne: null, jour: '2026-12-16', echec: `cadence lead jour : raf: lead jour : dossier introuvable : ${absent}` });
  });

  it('`cadence salle` (le serveur) : le compteur est celui du dossier des projets, et la page chargée est notée dans le journal de $XDG_STATE_HOME', async () => {
    const d = realpathSync(tempDir()), etat = realpathSync(tempDir()), maison = realpathSync(tempDir());
    // deux jours dans les plans : si minuit passe pendant le test, la ligne attendue est celle du jour que la vue dit
    const jour = toDay(new Date()), demain = toDay(new Date(Date.now() + 86_400_000));
    const api = projetClos(d, 'api', [['L1', jour], ['L2', demain], ['L3', demain]]);
    projetClos(d, 'web', [['L1', jour], ['L2', demain], ['L3', demain]]);
    const env = { ...process.env, XDG_STATE_HOME: etat, HOME: maison };
    delete (env as NodeJS.ProcessEnv).RAF_TODAY;
    const bin = join(testPackage(), 'bin', 'cadence.js'), journal = join(etat, 'cadence', 'salle', 'ouvertures.log');
    // lancée depuis le projet api : le compteur est celui du dossier parent (api + web), pas celui du dépôt courant
    const fils = spawn(process.execPath, [bin, 'salle', '--port', '0'], { cwd: api, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const fini = new Promise<void>((ok) => fils.once('exit', () => ok()));
    fermer.push(async () => { fils.kill('SIGKILL'); await fini; });
    let sortie = '', erreurs = '';
    fils.stderr.on('data', (c: Buffer) => { erreurs += String(c); });
    const url = await new Promise<string>((ok, ko) => {
      fils.stdout.on('data', (c: Buffer) => { sortie += String(c); const m = /salle des machines : (http:\/\/127\.0\.0\.1:\d+\/)/.exec(sortie); if (m) ok(m[1]!); });
      fils.once('exit', (code) => ko(new Error(`cadence salle s'est arrêtée (code ${code}) : ${erreurs}`)));
    });
    type Vue = { jour?: { ligne: string | null; jour: string; echec?: string } };
    let vue: Vue = {};
    for (let i = 0; i < 300 && !vue.jour; i++) {
      vue = await (await fetch(`${url}vue`)).json() as Vue;
      if (!vue.jour) await new Promise((ok) => setTimeout(ok, 100));
    }
    expect(vue.jour).toEqual({ ligne: `aujourd'hui, en lots : livrés au plan 0 · clos au plan ${vue.jour?.jour === jour ? 2 : 4} · poussés sur le distant 0 · en correction 0`, jour: vue.jour?.jour, lu: expect.any(String) });
    expect([jour, demain]).toContain(vue.jour!.jour);
    // la vue lue par /vue n'est pas une ouverture ; la page, si — dans le journal de XDG_STATE_HOME, que `--ouvertures` du même environnement compte
    expect(existsSync(journal)).toBe(false);
    expect(await (await fetch(url)).text()).toContain('Salle des machines');
    expect(readFileSync(journal, 'utf8').split('\n').filter(Boolean)).toHaveLength(1);
    expect(existsSync(join(maison, '.local'))).toBe(false);
    const compte = spawnSync(process.execPath, [bin, 'salle', '--ouvertures'], { cwd: api, env, encoding: 'utf8' });
    expect(compte.stdout.split('\n')[0]).toBe(`ouvertures de la salle : 1 (${journal})`);
    fils.kill('SIGTERM');
    await fini;
    expect(erreurs).toBe('');
  }, 60_000);
});

describe('L1186 — le journal des ouvertures de la page', () => {
  async function salleOuverte(fichier: string) {
    const signale: string[] = [];
    const s = serveurSalle({ config: CONFIG, dossiers: [], projets: [], env: {}, compterCommits: async () => 0,
      maintenant: () => a('09:15:00'), ouvertures: { fichier, signaler: (m) => signale.push(m) } });
    fermer.push(s.fermer);
    const url = await s.ecouter(0);
    return { url, signale };
  }
  const lignes = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);

  it('une ligne horodatée par chargement de la page ; son script, ses polices, la vue et un 404 ne comptent pas', async () => {
    const f = join(realpathSync(tempDir()), 'etat', 'cadence', 'salle', 'ouvertures.log'), { url, signale } = await salleOuverte(f);
    for (const u of ['', 'index.html', '?une-fois', 'salle.js', 'salle.css', 'vue', 'polices/B612-Regular.woff2', 'absent.html']) await (await fetch(url + u)).arrayBuffer();
    await fetch(url, { method: 'HEAD' });
    expect(lignes(f)).toEqual(Array(3).fill(a('09:15:00').toISOString()));
    expect(signale).toEqual([]);
  });

  it('deux chargements à la fois, et deux salles sur le même journal : chaque ouverture a sa ligne, aucune n’en écrase une autre', async () => {
    const f = join(realpathSync(tempDir()), 'ouvertures.log'), s1 = await salleOuverte(f), s2 = await salleOuverte(f);
    await Promise.all([...Array(6)].map((_, i) => fetch(i % 2 ? s1.url : s2.url).then((r) => r.text())));
    expect(lignes(f)).toHaveLength(6);
  });

  it('le client parti juste après sa requête : l’ouverture est notée quand même (le journal compte les chargements demandés)', async () => {
    const f = join(realpathSync(tempDir()), 'ouvertures.log'), { url } = await salleOuverte(f), port = Number(new URL(url).port);
    await new Promise<void>((ok) => {
      const c = connect(port, '127.0.0.1', () => { c.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`); c.destroy(); ok(); });
    });
    for (let i = 0; i < 50 && lignes(f).length === 0; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect(lignes(f)).toHaveLength(1);
  });

  it('une page d’un autre nom (Host étranger, refusée 403) n’est pas une ouverture : le journal ne compte que les pages servies à la salle', async () => {
    const f = join(realpathSync(tempDir()), 'ouvertures.log'), { url } = await salleOuverte(f), port = Number(new URL(url).port);
    const demander = (host: string) => new Promise<string>((ok, ko) => {
      let lu = '';
      const c = connect(port, '127.0.0.1', () => c.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
      c.on('data', (d) => { lu += String(d); }); c.on('end', () => ok(lu)); c.on('error', ko);
    });
    expect(await demander(`salle.exemple.test:${port}`)).toMatch(/^HTTP\/1\.1 403/);
    expect(lignes(f)).toEqual([]);
    expect(await demander(`localhost:${port}`)).toMatch(/^HTTP\/1\.1 200/);
    expect(lignes(f)).toHaveLength(1);
  });

  it('un journal qui ne s’écrit pas : la page est servie, l’échec dit une fois par suite d’échecs, et redit après une écriture réussie', async () => {
    const d = realpathSync(tempDir()), bouchon = join(d, 'salle');
    writeFileSync(bouchon, 'un fichier là où le dossier du journal devrait être');
    const f = join(bouchon, 'ouvertures.log'), { url, signale } = await salleOuverte(f);
    for (let i = 0; i < 3; i++) {
      const r = await fetch(url);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain('Salle des machines');
    }
    expect(signale).toHaveLength(1);
    expect(signale[0]).toMatch(/^cadence salle : ouverture non notée dans .*ouvertures\.log \(.*\) ; la page reste servie$/);
    rmSync(bouchon);
    await (await fetch(url)).text();
    expect(lignes(f)).toHaveLength(1); // le message disait vrai : les trois chargements en échec ne sont pas dans le journal
    rmSync(bouchon, { recursive: true });
    writeFileSync(bouchon, '');
    await (await fetch(url)).text();
    expect(signale).toHaveLength(2);
  });
});

describe('L1186 — `cadence salle --ouvertures` : le compte par jour', () => {
  it('par jour local (23 h 30 UTC le 15 est le 16 à Paris), du plus ancien au plus récent ; une ligne qui n’est pas une heure à part', () => {
    const texte = ['2026-12-16T08:00:00.000Z', '2026-12-15T23:30:00.000Z', '2026-12-14T10:00:00.000Z', 'pas une heure',
      '2026-12-16T09:00:00.000Z x', '', '16/12/2026'].join('\n');
    expect(ouverturesParJour(texte)).toEqual({ jours: [['2026-12-14', 1], ['2026-12-16', 2]], illisibles: 3 });
  });

  it('le journal par défaut est hors de tout dépôt : $XDG_STATE_HOME, sinon ~/.local/state', () => {
    expect(fichierOuvertures({ XDG_STATE_HOME: '/e', HOME: '/h' })).toBe('/e/cadence/salle/ouvertures.log');
    expect(fichierOuvertures({ HOME: '/h' })).toBe('/h/.local/state/cadence/salle/ouvertures.log');
  });

  it('la commande : le total et chaque jour ; un journal absent le dit ; --ouvertures se lance seul', async () => {
    const etat = realpathSync(tempDir()), f = join(etat, 'cadence', 'salle', 'ouvertures.log');
    const lancer = async (args: string[]) => {
      const out: string[] = [], err: string[] = [];
      const code = await cmdSalle(args, { cwd: etat, env: { XDG_STATE_HOME: etat, HOME: etat }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date() });
      return { code, out, err };
    };
    expect(await lancer(['--ouvertures'])).toEqual({ code: 0, out: [`ouvertures de la salle : aucune notée (${f} absent)`], err: [] });
    mkdirSync(join(etat, 'cadence', 'salle'), { recursive: true });
    writeFileSync(f, '2026-12-16T08:00:00.000Z\n2026-12-16T09:00:00.000Z\n2026-12-17T09:00:00.000Z\n');
    expect(await lancer(['--ouvertures'])).toEqual({ code: 0, out: [`ouvertures de la salle : 3 (${f})`, '  2026-12-16  2', '  2026-12-17  1'], err: [] });
    expect(rapportOuvertures(f)).toEqual([`ouvertures de la salle : 3 (${f})`, '  2026-12-16  2', '  2026-12-17  1']);
    const r = await lancer(['--ouvertures', '--etat']);
    expect(r.code).toBe(2);
    expect(r.err[0]).toMatch(/--ouvertures se lance seul/);
  });
});

describe.skipIf(!AVEC_CHROME)('L1186 — la ligne du jour sur la page (Chrome)', () => {
  const LIGNE = "aujourd'hui, en lots : livrés au plan 12 · clos au plan 14 · poussés sur le distant 11 · en correction 3 · conformes en attente de push : 5 · 2 projets illisibles";
  for (const largeur of [1440, 390, 320]) {
    it(`à ${largeur} px : la ligne est sous le sous-titre, entière, sans défilement horizontal`, async () => {
      const v = await vueFigee(FIGE);
      const { n, pousser } = await pageDeVues(largeur, { ...v, jour: { ligne: LIGNE, jour: '2026-12-11', lu: FIGE.toISOString() } }, fermer);
      const lu = () => n.eval<{ texte: string; cache: boolean; defile: boolean; echec: boolean; sous: boolean }>(`(() => { const j = document.getElementById('jour');
        const r = j.getBoundingClientRect();
        return { texte: j.textContent, cache: j.hidden || r.height === 0, defile: document.documentElement.scrollWidth > innerWidth || r.right > innerWidth,
          echec: j.classList.contains('echec'), sous: r.top >= document.getElementById('sous-titre').getBoundingClientRect().bottom }; })()`);
      expect(await lu()).toEqual({ texte: LIGNE, cache: false, defile: false, echec: false, sous: true });
      await pousser({ ...v, jour: { ligne: LIGNE, jour: '2026-12-11', lu: new Date('2026-12-11T08:05:00+01:00').toISOString(), echec: 'git' } });
      expect(await lu()).toMatchObject({ texte: `${LIGNE} · lu à 08:05`, cache: false, defile: false, echec: true });
      await pousser({ ...v });
      expect(await lu()).toMatchObject({ cache: true });
    }, 60_000);
  }
});
