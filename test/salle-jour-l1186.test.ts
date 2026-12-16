// L1186 (D-70) : la salle des machines dit en tête le compteur du jour du dossier (la ligne de `cadence lead jour`), et note chaque ouverture de sa
// page dans un journal local (une ligne horodatée par chargement) ; `cadence salle --ouvertures` en fait le compte par jour.
process.env.TZ = 'Europe/Paris';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { cmdSalle } from '../src/salle/salle-commande.js';
import { fichierOuvertures, ouverturesParJour, rapportOuvertures } from '../src/salle/salle-ouvertures.js';
import { sansHeure, serveurSalle } from '../src/salle/salle-serveur.js';
import { ligneDuJour, type CompteurJour } from '../src/lead/jour.js';
import { run } from '../src/cli.js';
import { ligneLue, lireJourParCli } from '../src/salle/salle-jour.js';
import { NO_BACKGROUND_GIT, tempDir } from './helpers.js';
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
    expect(s.relire().jour).toEqual({ ligne: "aujourd'hui : livrés 2 · clos 3 · poussés 1 · en correction 0 · conformes en attente de push : 4",
      jour: '2026-12-16', lu: a('10:00:00').toISOString() });
    expect(appels).toEqual(['/lead 2026-12-16']);
  });

  it('la lecture ne bloque pas le serveur : la vue est rendue pendant qu’elle court, sans ligne inventée', async () => {
    const lente = attente<string>(), { s } = salleJour(() => lente.p);
    expect(s.relire().jour).toBeUndefined();
    lente.ok(ligne({ clos: 1 }));
    await s.relireJour();
    expect(s.relire().jour!.ligne).toContain('clos 1');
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
    expect((await voir(a('10:00:31'))).jour!.ligne).toContain('clos 2');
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
    expect(s.relire().jour!.ligne).toContain('clos 4');
    expect(appels).toHaveLength(2); // 10:00:40 : la lecture de 10:00:00 a 40 s, la suivante est partie
    lentes[1]!.ok(ligne({ clos: 5 }));
    await s.relireJour();
    expect(s.relire().jour).toMatchObject({ lu: a('10:00:40').toISOString() });
    expect(s.relire().jour!.ligne).toContain('clos 5');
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
    expect(s.relire().jour).toMatchObject({ jour: '2026-12-17', ligne: "aujourd'hui : livrés 0 · clos 0 · poussés 0 · en correction 0" });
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
    expect(j).toEqual({ ligne: "aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0", jour: '2026-12-16', lu: a('10:00:00').toISOString(),
      echec: 'git introuvable' });
    expect(texteJour(j)).toBe("aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0 · lu à 10:00");
    casse = false;
    expect((await voir(a('10:01:20'))).jour).toEqual({ ligne: "aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0", jour: '2026-12-16',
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
    const j = { ligne: "aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0", jour: '2026-12-16', lu: '2026-12-16T09:00:00.000Z' };
    // même ligne, lue à deux heures différentes : même empreinte
    expect(sansHeure({ ...v, jour: j })).toBe(sansHeure({ ...v, jour: { ...j, lu: '2026-12-16T09:00:30.000Z' } }));
    // deux comptes différents : deux empreintes ; un échec (« lu à HH:MM » à l'écran) : une autre encore
    expect(sansHeure({ ...v, jour: j })).not.toBe(sansHeure({ ...v, jour: { ...j, ligne: j.ligne.replace('clos 1', 'clos 2') } }));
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
    expect(s.relire().jour!.ligne).toBe("aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0");
  });

  it('la sortie de la commande : une ligne d’un autre jour, une autre forme ou une erreur ne donnent jamais un compteur', async () => {
    const sortie = JSON.stringify({ jour: '2026-12-16', ligne: "aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0", livres: 0 });
    expect(ligneLue(sortie, '2026-12-16')).toBe("aujourd'hui : livrés 0 · clos 1 · poussés 0 · en correction 0");
    expect(() => ligneLue(sortie, '2026-12-17')).toThrow('cadence lead jour : compteur du 2026-12-16, attendu 2026-12-17');
    expect(() => ligneLue('[]', '2026-12-16')).toThrow('sortie illisible');
    expect(() => ligneLue('{"jour":"2026-12-16","ligne":"usage : …"}', '2026-12-16')).toThrow('sortie illisible');
    expect(() => ligneLue('', '2026-12-16')).toThrow('sortie illisible');
    // la vraie commande sur un dossier absent : un refus qui dit sa raison, jamais un zéro
    await expect(lireJourParCli(join(realpathSync(tempDir()), 'absent'), '2026-12-16', process.env)).rejects.toThrow(/^cadence lead jour : /);
  });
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
  const LIGNE = "aujourd'hui : livrés 12 · clos 14 · poussés 11 · en correction 3 · conformes en attente de push : 5 · 2 projets illisibles";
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
