// L1126, revue complète du 11-12 18 h 07 : un test (ou plus) par défaut, écrit d'après le scénario de la revue.
// 1. `cadence salle --etat` exporte les lignes brutes : la ligne `etape` d'un journal partagé, lue ici et exportée par `tour`, est une ligne,
//    une étape, un « (source) » au fil — jamais deux.
// 2. Une heure `HH:MM` d'un journal qu'on ne vide pas chaque jour : la ligne d'hier est d'hier (date de modification du fichier, lignes qui se
//    suivent, lignes de date) ; au-delà de 24 h elle sort du fil, des compteurs et des étapes.
// 3. La liste des projets est relue pendant que la salle tourne. 4. « Intégrés » compte chaque intégration.
// 5. Flux coupé après la première vue : la page s'arrête (test dans un vrai navigateur, plus bas). 6. Un en-tête Host étranger est refusé.
process.env.TZ = 'Europe/Paris';
import { utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { etatDeCetteMachine } from '../src/salle/salle-commande.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { compteursDuJour } from '../src/salle/salle-evenements.js';
import { hoteLocal, serveurSalle } from '../src/salle/salle-serveur.js';
import { lireJournal, lireSources } from '../src/salle/salle-sources.js';
import type { EtatMachine, Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { runDistant } from './salle-helpers.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const a = (hm: string, jour = 11) => new Date(`2026-12-${String(jour).padStart(2, '0')}T${hm}:00+01:00`);
const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

/** Un journal maison écrit pour la dernière fois à `modifie`. */
function journal(lignes: string[], modifie: Date): string {
  const f = join(tempDir(), 'journal.tsv');
  writeFileSync(f, lignes.map((l) => `${l}\n`).join(''));
  utimesSync(f, modifie, modifie);
  return f;
}
const run = (id: string, lot: string, debut: Date, plus: Partial<RunSalle> = {}): RunSalle =>
  ({ ...runDistant(id, lot.split(':')[0]!, lot.split(':')[1]!, 'Session', 'vol', debut, { debut: debut.toISOString(), dernier: debut.toISOString(), ...plus }), machine: 'tour' });
const config = (sources: ConfigSalle['sources'], machines: MachineConfig[] = []): ConfigSalle => ({ machines, sources, bloqueApresMin: 20, port: 0, fichier: null });
const LOCALE = { nom: 'portable', libelle: '', lire: 'local' } as MachineConfig, TOUR = { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' } as MachineConfig;

/** Une salle : la machine locale (aucun run), `tour` lue par ssh (ce que rend `distante`), les sources locales données. */
async function salle(o: { sources?: ConfigSalle['sources']; distante: (t: Date) => EtatMachine; maintenant: Date }): Promise<VueSalle> {
  const s = serveurSalle({ config: config(o.sources ?? [], [LOCALE, TOUR]), dossiers: [], projets: [], env: {}, maintenant: () => o.maintenant,
    compterCommits: async () => 0, lireDistante: async () => o.distante(o.maintenant) });
  fermer.push(s.fermer);
  await s.relireDistantes();
  return s.relire();
}
const etapesDeSource = (v: VueSalle) => v.machines.flatMap((m) => m.runs).flatMap((r) => r.etapes.filter((e) => e.source).map((e) => e.nom));
const filEtapes = (v: VueSalle) => v.evenements.filter((e) => e.type === 'etape').map((e) => e.texte);

describe('revue du 11-12 (1) : cadence salle --etat exporte la ligne brute, la salle qui la lit la fusionne avec la sienne', () => {
  const T = a('14:40'), LIGNES = ['14:26\tetape\ttour\tatlas-web:L212\tPré-lecture', '14:27\tlance\ttour\tatlas-web:L212\tlancé par le moteur'];
  const L212 = run('t1', 'atlas-web:L212', a('14:27'));

  it('--etat rend « Pré-lecture », sans « (source) » : le texte de la ligne du journal', () => {
    const etat = etatDeCetteMachine(config([{ fichier: journal(LIGNES, T) }]), [], {}, T);
    expect(etat.evenements!.map((e) => [e.type, e.texte])).toEqual([['lance', 'lancé par le moteur'], ['etape', 'Pré-lecture']]);
  });

  it('journal partagé, lu ici et exporté par tour : une ligne au fil (« Pré-lecture (source) »), une étape « Pré-lecture » sur le run, un seul lancement', async () => {
    const f = journal(LIGNES, T);
    const exporte = (t: Date): EtatMachine => ({ ...etatDeCetteMachine(config([{ fichier: f }]), [], {}, t), runs: [L212] });
    const v = await salle({ sources: [{ fichier: f }], distante: exporte, maintenant: T });
    expect(filEtapes(v)).toEqual(['Pré-lecture (source)']);
    expect(etapesDeSource(v)).toEqual(['Pré-lecture']);
    expect(v.compteurs!.lances).toBe(1);
  });

  it('sans journal partagé (la ligne ne vient que de tour) : « Pré-lecture (source) » une fois, jamais « (source) (source) »', async () => {
    const f = journal(LIGNES, T);
    const v = await salle({ distante: (t) => ({ ...etatDeCetteMachine(config([{ fichier: f }]), [], {}, t), runs: [L212] }), maintenant: T });
    expect(filEtapes(v)).toEqual(['Pré-lecture (source)']);
    expect(etapesDeSource(v)).toEqual(['Pré-lecture']);
  });

  it('tour avec un cadence d’avant le correctif (elle exporte « Pré-lecture (source) ») : la ligne redevient brute et fusionne avec celle lue ici', async () => {
    const ancienne: Evenement = { heure: a('14:26').toISOString(), type: 'etape', machine: 'tour', lot: 'atlas-web:L212', texte: 'Pré-lecture (source)', source: 'moteur' };
    const v = await salle({ sources: [{ fichier: journal(LIGNES, T) }], distante: (t) => ({ lu: t.toISOString(), runs: [L212], evenements: [ancienne] }), maintenant: T });
    expect(filEtapes(v)).toEqual(['Pré-lecture (source)']);
    expect(etapesDeSource(v)).toEqual(['Pré-lecture']);
  });

  it('deux étapes différentes du même lot restent deux lignes et deux étapes (la fusion ne mange que la même ligne)', async () => {
    const f = journal([...LIGNES, '14:30\tetape\ttour\tatlas-web:L212\tRelecture'], T);
    const v = await salle({ sources: [{ fichier: f }], distante: (t) => ({ ...etatDeCetteMachine(config([{ fichier: f }]), [], {}, t), runs: [L212] }), maintenant: T });
    expect(filEtapes(v)).toEqual(['Relecture (source)', 'Pré-lecture (source)']);
    expect(etapesDeSource(v).sort()).toEqual(['Pré-lecture', 'Relecture']);
  });
});

describe('revue du 11-12 (2) : une heure HH:MM ne date jamais d’aujourd’hui une ligne d’hier', () => {
  const heures = (f: string, t: Date) => lireSources([{ fichier: f }], t).map((e) => `${new Date(e.heure).getDate()} ${new Date(e.heure).toTimeString().slice(0, 5)} ${e.type}`);

  it('journal écrit hier à 9 h, lu aujourd’hui à 10 h : la ligne « 09:00 » est d’hier (25 h), elle n’est plus lue ; écrite ce matin à 9 h, elle l’est', () => {
    const ligne = ['09:00\tlance\ttour\tp:L1\tlancé'];
    expect(heures(journal(ligne, a('09:00', 10)), a('10:00'))).toEqual([]);
    expect(lireJournal(`${ligne[0]}\n`, { maintenant: a('10:00'), modifie: a('09:00', 10) }).map((e) => e.heure)).toEqual([a('09:00', 10).toISOString()]);
    expect(heures(journal(ligne, a('09:00')), a('10:00'))).toEqual(['11 09:00 lance']);
  });

  it('à 23 h 59 d’âge la ligne d’hier est encore lue, datée d’hier ; à 24 h 01 elle ne l’est plus', () => {
    const f = journal(['10:30\tlance\ttour\tp:L1\tlancé'], a('10:30', 10));
    expect(heures(f, a('10:29'))).toEqual(['10 10:30 lance']);
    expect(heures(f, a('10:31'))).toEqual([]);
  });

  it('journal qu’on ne vide pas : les lignes d’hier matin sortent, celle d’hier soir reste datée d’hier, celle de ce matin est d’aujourd’hui', () => {
    const f = journal(['09:00\tlance\ttour\tp:L1\tlancé', '09:10\tetape\ttour\tp:L1\tPré-lecture', '18:00\tfini\ttour\tp:L1\tfini', '09:05\tlance\ttour\tp:L1\trelancé'], a('09:05'));
    expect(heures(f, a('10:00'))).toEqual(['10 18:00 fini', '11 09:05 lance']);
  });

  it('dans la salle : la ligne LANCÉ d’hier ne compte pas dans « Lancés aujourd’hui », l’étape d’hier ne s’accroche pas au run d’aujourd’hui du même lot', async () => {
    const hier = ['09:00\tlance\ttour\tp:L1\tlancé', '09:10\tetape\ttour\tp:L1\tPré-lecture', '18:00\tfini\ttour\tp:L1\tfini'];
    const distante = (t: Date): EtatMachine => ({ lu: t.toISOString(), runs: [run('t2', 'p:L1', a('09:05'))] });
    const v = await salle({ sources: [{ fichier: journal([...hier, '09:05\tlance\ttour\tp:L1\trelancé'], a('09:05')) }], distante, maintenant: a('10:00') });
    expect([v.compteurs!.lances, etapesDeSource(v), v.evenements.filter((e) => e.source).map((e) => e.texte)]).toEqual([1, [], ['relancé', 'fini']]);
    // l'autre sens : les mêmes heures écrites ce matin (rien ne recule) sont d'aujourd'hui — deux lancements, l'étape au run
    const matin = ['09:00\tlance\ttour\tp:L1\tlancé', '09:03\tetape\ttour\tp:L1\tPré-lecture', '09:05\tlance\ttour\tp:L1\trelancé'];
    const w = await salle({ sources: [{ fichier: journal(matin, a('09:05')) }], distante, maintenant: a('10:00') });
    expect([w.compteurs!.lances, etapesDeSource(w)]).toEqual([2, ['Pré-lecture']]);
  });

  it('lignes de date (« 2026-12-10 », « # 2026-12-11 ») : chaque heure est de son jour, même quand les heures montent d’un jour à l’autre', () => {
    const lignes = ['2026-12-10', '09:00\tlance\ttour\tp:L1\thier', '18:00\tfini\ttour\tp:L1\tfini', '# 2026-12-11', '09:40\tlance\ttour\tp:L1\taujourd’hui'];
    expect(heures(journal(lignes, a('09:40')), a('10:00'))).toEqual(['10 18:00 fini', '11 09:40 lance']);
    // sans les lignes de date, ces heures qui montent seraient lues du même jour : c'est la ligne de date qui tranche
    const dates = lireJournal(lignes.map((l) => `${l}\n`).join(''), { maintenant: a('10:00') }).map((e) => e.heure);
    expect(dates).toEqual([a('09:00', 10), a('18:00', 10), a('09:40')].map((d) => d.toISOString()));
  });

  it('après une ligne de date, une heure qui recule est du jour suivant ; les lignes d’avant la première ligne de date sont d’avant ce jour', () => {
    const lignes = ['22:00\tlance\t-\tp:L1\tavant', '2026-12-10', '23:50\tlance\t-\tp:L1\tsoir', '00:10\tfini\t-\tp:L1\tnuit'];
    const dates = lireJournal(lignes.map((l) => `${l}\n`).join(''), { maintenant: a('10:00') }).map((e) => e.heure);
    expect(dates).toEqual([a('22:00', 9), a('23:50', 10), a('00:10')].map((d) => d.toISOString()));
  });

  it('une heure ISO sert de repère : la ligne HH:MM écrite avant elle n’est jamais datée après elle', () => {
    const lignes = ['15:00\tlance\t-\tp:L1\tavant', '2026-12-10T14:00:00+01:00\tfini\t-\tp:L1\tfini'];
    const dates = lireJournal(lignes.map((l) => `${l}\n`).join(''), { maintenant: a('16:00') }).map((e) => e.heure);
    expect(dates).toEqual([a('15:00', 9), a('14:00', 10)].map((d) => d.toISOString()));
  });
});

describe('revue du 11-12 (3) : la liste des projets est relue pendant que la salle tourne', () => {
  it('un projet créé après le démarrage entre dans l’océan avec ses commits et dans le compte ; retiré, il en sort ; une liste illisible garde la dernière', async () => {
    let liste: string[] | Error = ['/d/api'];
    const comptes: string[] = [];
    const s = serveurSalle({ config: config([], [LOCALE]), dossiers: [], projets: ['/d/api'], env: {}, maintenant: () => a('10:00'),
      lireProjets: () => { if (liste instanceof Error) throw liste; return liste; }, compterCommits: async (d) => { comptes.push(d); return d === '/d/neuf' ? 7 : 3; } });
    fermer.push(s.fermer);
    await s.relireCommits();
    const noms = () => s.relire().projets.map((p) => [p.nom, p.commits30]);
    expect(noms()).toEqual([['api', 3]]);
    await s.relireProjets(); // rien de neuf : rien n'est recompté
    expect([noms(), comptes]).toEqual([[['api', 3]], ['/d/api']]);
    liste = ['/d/neuf', '/d/api'];
    await s.relireProjets();
    expect([noms(), comptes]).toEqual([[['neuf', 7], ['api', 3]], ['/d/api', '/d/neuf']]);
    liste = new Error('cadence.yaml en cours d’écriture');
    await s.relireProjets();
    expect(noms()).toEqual([['neuf', 7], ['api', 3]]);
    liste = ['/d/neuf'];
    await s.relireProjets();
    expect(noms()).toEqual([['neuf', 7]]);
  });

  it('sans relecture déclarée (tests, anciens appels), la liste du démarrage reste', async () => {
    const s = serveurSalle({ config: config([], [LOCALE]), dossiers: [], projets: ['/d/api'], env: {}, maintenant: () => a('10:00'), compterCommits: async () => 1 });
    fermer.push(s.fermer);
    await s.relireProjets();
    expect(s.relire().projets.map((p) => p.nom)).toEqual(['api']);
  });
});

describe('revue du 11-12 (4) : « Intégrés » compte chaque intégration', () => {
  const T = a('16:00');
  const integre = (id: string, hm: string) => run(id, 'p:L1', a('14:00'), { statut: 'fini', integre: 'abc1234', fin: a(hm).toISOString(), raison: 'intégré' });
  const ligne = (hm: string, lot = 'p:L1', jour = 11): Evenement => ({ heure: a(hm, jour).toISOString(), type: 'intégré-auto', machine: '', lot, texte: 'conforme, sur main', source: 'moteur' });
  const n = (runs: RunSalle[], lignes: Evenement[]) => compteursDuJour(runs, lignes, T).integresSeuls;

  it('lot intégré deux fois, premier run clos (il n’est plus lu) : deux lignes INTÉGRÉ, un run → 2', () => {
    expect(n([integre('b', '15:00')], [ligne('09:00'), ligne('15:01')])).toBe(2);
  });
  it('le second run intégré n’a pas encore sa ligne : la ligne de 9 h est celle du premier → 2', () => {
    expect(n([integre('b', '15:00')], [ligne('09:00')])).toBe(2);
  });
  it('un run et sa ligne (écrite après sa fin, ou jusqu’à 10 min avant) → 1, pas 2', () => {
    expect(n([integre('b', '15:00')], [ligne('15:20')])).toBe(1);
    expect(n([integre('b', '15:00')], [ligne('14:50')])).toBe(1);
    expect(n([integre('b', '15:00')], [ligne('14:49')])).toBe(2);
  });
  it('un run sans ligne → 1 ; une ligne sans run → 1 ; la ligne d’un autre lot ne vaut pas pour ce run → 2 ; rien d’hier', () => {
    expect(n([integre('b', '15:00')], [])).toBe(1);
    expect(n([], [ligne('15:00')])).toBe(1);
    expect(n([integre('b', '15:00')], [ligne('15:01', 'p:L2')])).toBe(2);
    expect(n([], [ligne('23:00', 'p:L1', 10)])).toBe(0);
  });
  it('deux runs intégrés du lot et une seule ligne : une ligne pour un run → 2', () => {
    expect(n([integre('a', '11:00'), integre('b', '15:00')], [ligne('15:01')])).toBe(2);
  });
});

describe('revue du 11-12 (6) : le serveur refuse un en-tête Host qui n’est pas le sien', () => {
  const demander = (port: number, chemin: string, host: string) => new Promise<{ code: number; corps: string }>((ok, ko) => {
    const r = request({ host: '127.0.0.1', port, path: chemin, headers: { host } }, (res) => {
      let corps = '';
      res.on('data', (d: Buffer) => { corps += String(d); if (chemin === '/flux') res.destroy(); });
      res.on('close', () => ok({ code: res.statusCode ?? 0, corps }));
    });
    r.on('error', ko); r.end();
  });
  async function ouvert() {
    const s = serveurSalle({ config: config([], [LOCALE]), dossiers: [], projets: ['/d/secret'], env: {}, compterCommits: async () => 1 });
    fermer.push(s.fermer);
    return Number(new URL(await s.ecouter(0)).port);
  }

  it('une page d’un autre nom redirigé vers 127.0.0.1 (rebinding DNS) ne lit ni /vue, ni /flux, ni la page : 403, sans donnée', async () => {
    const port = await ouvert();
    for (const chemin of ['/vue', '/flux', '/', '/salle.js']) {
      for (const host of [`attaquant.example:${port}`, 'attaquant.example', `127.0.0.1.attaquant.example:${port}`, `localhost.attaquant.example:${port}`, `127.0.0.1:${port + 1}`, '127.0.0.1']) {
        const r = await demander(port, chemin, host);
        expect([chemin, host, r.code, r.corps.includes('secret')]).toEqual([chemin, host, 403, false]);
      }
    }
  });

  it('127.0.0.1:port et localhost:port (quelle que soit la casse) sont servis', async () => {
    const port = await ouvert();
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`]) {
      const vue = await demander(port, '/vue', host);
      expect([host, vue.code, vue.corps.includes('secret')]).toEqual([host, 200, true]);
      expect((await demander(port, '/flux', host)).code).toBe(200);
      expect((await demander(port, '/', host)).code).toBe(200);
    }
  });

  it('une requête sans en-tête Host (HTTP/1.0) est refusée', async () => {
    const port = await ouvert();
    const reponse = await new Promise<string>((ok, ko) => {
      const c = connect(port, '127.0.0.1', () => c.write('GET /vue HTTP/1.0\r\n\r\n'));
      let lu = '';
      c.on('data', (d) => { lu += String(d); }); c.on('end', () => ok(lu)); c.on('error', ko);
    });
    expect([reponse.startsWith('HTTP/1.1 403'), reponse.includes('secret')]).toEqual([true, false]);
  });

  it('hoteLocal : le port est celui qu’écoute la salle ; sans port, seulement si c’est 80', () => {
    expect([hoteLocal('127.0.0.1:4173', 4173), hoteLocal('localhost:4173', 4173), hoteLocal('localhost', 80), hoteLocal('127.0.0.1', 80)]).toEqual([true, true, true, true]);
    expect([hoteLocal('localhost', 4173), hoteLocal('localhost:80', 4173), hoteLocal(undefined, 4173), hoteLocal('', 4173), hoteLocal('[::1]:4173', 4173), hoteLocal('127.0.0.1:4173 x', 4173)])
      .toEqual([false, false, false, false, false, false]);
  });
});

describe.skipIf(!AVEC_CHROME)('revue du 11-12 (5) : flux coupé après la première vue, dans un vrai navigateur', () => {
  it('à la coupure la page s’arrête (positions, durées, « À bord ») et le dit avec l’heure à la seconde ; tout reste cliquable ; au retour du serveur elle reprend seule', async () => {
    const t0 = Date.now(), il = (min: number) => new Date(t0 - min * 60_000).toISOString();
    const session = run('s1', 'api:L1', new Date(t0 - 20 * 60_000));
    const bloque = { ...run('b1', 'api:L2', new Date(t0 - 50 * 60_000), { statut: 'bloque', raison: 'porte rouge, corrections épuisées', dernier: il(12), fin: il(12) }) };
    const vue = (maintenant: number): VueSalle => ({ maintenant: new Date(maintenant).toISOString(), bloqueApresMin: 20, evenements: [], projets: [], sources: [],
      compteurs: { lances: 2, integresSeuls: 0, revues: 0 }, machines: [{ nom: 'tour', libelle: '', lire: 'local', lu: new Date(maintenant).toISOString(), runs: [session, bloque] }] });
    const { n, pousser, serveur } = await pageDeVues(1440, vue(t0), fermer);
    const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    const quand = async (cond: string, max = 15_000) => { for (const fin = Date.now() + max; Date.now() < fin; await attendre(100)) if (await n.eval<boolean>(cond)) return; throw new Error(`attente : ${cond}`); };
    /** Ce qui avance avec le temps : la place de chaque appareil, la longueur de sa traînée, les durées de son étiquette et de « À bord ». */
    const lire = () => n.eval<string>(`JSON.stringify({ avions: [...document.querySelectorAll('#avions .appareil')].map((g) => [g.dataset.run, g.style.transform, g.querySelector('.etiquette').textContent]),
      trainees: [...document.querySelectorAll('#trainees .trainee rect')].map((r) => r.style.width), bord: document.getElementById('chaine').textContent, meta: document.getElementById('bord-meta').textContent })`);
    /** L'horloge du navigateur avance de `min` minutes d'un coup (dix minutes de vraie attente, sans attendre). */
    const avancer = (min: number) => n.eval(`(() => { const d = Date.now.bind(Date), saut = ${min} * 60000; Date.now = () => d() + saut; })()`);
    const VISIBLE = `!document.getElementById('connexion').hidden`;
    /** Les minutes de « bloqué depuis N min » à l'écran ; l'arrondi à la minute peut en donner une de plus que le saut. */
    const MIN = `Number((/bloqué depuis (\\d+) min/.exec(document.getElementById('avions').textContent) || [0, -1])[1])`;
    const entre = (lo: number) => `(${MIN} >= ${lo} && ${MIN} <= ${lo + 1})`;

    // témoin : en direct, dix minutes de plus déplacent les appareils et font monter « bloqué depuis »
    const direct = await lire();
    const N = Number(/bloqué depuis (\d+) min/.exec(direct)![1]);
    expect(N).toBeGreaterThan(5);
    await avancer(10);
    await quand(entre(N + 10));
    const avant = await lire();
    expect(JSON.parse(avant).avions.map((a: string[]) => a[1])).not.toEqual(JSON.parse(direct).avions.map((a: string[]) => a[1]));
    expect(await n.eval(`[${VISIBLE}, window.salleEtat().coupe]`)).toEqual([false, null]);

    // le serveur tombe : le bandeau dit l'heure de la coupure à la seconde, celle où la page est figée
    serveur.couper();
    await quand(VISIBLE);
    const [texte, coupe] = await n.eval<[string, number]>(`[document.getElementById('connexion').textContent, window.salleEtat().coupe]`);
    expect(texte).toBe(`Connexion au serveur perdue à ${new Date(coupe).toTimeString().slice(0, 8)} (cadence salle arrêté ?) : la page reste à cet instant, les avions et les durées n’avancent plus. Nouvel essai en cours…`);
    expect(Math.abs(coupe - (t0 + 10 * 60_000))).toBeLessThan(60_000);
    await attendre(800); // le dessin fait à la coupure a fini son glissement
    const fige = await lire();
    expect(await n.eval(entre(N + 10))).toBe(true);
    // dix minutes de plus, et plus d'une relecture de 5 s : rien n'a bougé, les compteurs sont ceux de la dernière vue
    await avancer(10);
    await attendre(6_500);
    expect(await lire()).toBe(fige);
    expect(await n.eval(`[${VISIBLE}, window.salleEtat().coupe, document.getElementById('lances').textContent]`)).toEqual([true, coupe, '2']);
    // tout reste cliquable : choisir l'autre run ouvre « À bord » sur lui, sans rien faire avancer
    const nomAvant = await n.eval<string>(`document.getElementById('bord-nom').textContent`);
    await n.eval(`document.querySelector('#avions .appareil:not(.choisi)').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    const nomApres = await n.eval<string>(`document.getElementById('bord-nom').textContent`);
    expect([nomAvant, nomApres].sort()).toEqual(['api:L1', 'api:L2']);
    expect(JSON.parse(await lire()).avions).toEqual(JSON.parse(fige).avions);

    // le serveur revient : le navigateur se rebranche seul, le bandeau part, la page reprend à l'heure du serveur
    serveur.retablir();
    serveur.pousser(vue(t0 + 30 * 60_000));
    await quand(`!(${VISIBLE})`);
    await quand(entre(N + 30));
    expect(await n.eval(`window.salleEtat().coupe`)).toBe(null);
    // et elle avance de nouveau : cinq minutes de plus se voient à la relecture suivante
    await avancer(5);
    await quand(entre(N + 35));
  }, 90_000);
});
