// L1298 (D-134) : le complément facultatif de la salle, imprimé par la commande de `salle.complement` (salle-complement.ts). Le JSON d'essai est
// celui de la demande du lot L1298, clé par clé ; les commandes sont de vrais processus lancés par `sh -c`, comme en service.
process.env.TZ = 'Europe/Paris';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bornee, lireComplement, lireComplementParCommande, suiviDuComplement } from '../src/salle/salle-complement.js';
import { lireSalle, type ConfigSalle } from '../src/salle/salle-config.js';
import { sansHeure, serveurSalle } from '../src/salle/salle-serveur.js';
import type { VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';

const BON = { machines: { tour: { prises: 3, places: 3, temperature: 86, ecartee: 'trop chaude' } }, suivre: [{ titre: 'Tri', lot: 'alpha:L1', etat: 'en relecture' }],
  reste: 37, questions: [{ texte: 'Quel port ?', depuis: '2026-12-30T09:00:00+01:00' }] };
const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });
const a = (hms: string) => new Date(`2026-12-30T${hms}+01:00`);

/** Une salle sans machine dont le complément est `lire` (lectures comptées) ; `voir(d)` recompose à `d` et attend la lecture lancée. */
function salle(lire?: (commande: string, signal: AbortSignal) => Promise<string>, commande: string | null = 'etat') {
  let t = a('10:00:00');
  const appels: string[] = [];
  const config: ConfigSalle = { machines: [], sources: [], bloqueApresMin: 20, port: 0, fichier: null, ...(commande === null ? {} : { complement: { commande } }) };
  const s = serveurSalle({ config, dossiers: [], projets: [], env: process.env, maintenant: () => t, compterCommits: async () => 0,
    ...(lire ? { lireComplement: async (c: string, signal: AbortSignal) => { appels.push(c); return lire(c, signal); } } : {}) });
  fermer.push(s.fermer);
  return { s, appels, horloge: (d: Date) => { t = d; }, voir: async (d: Date) => { t = d; s.relire(); await s.relireComplement(); return s.relire().complement; } };
}

describe('L1298 : le JSON du complément', () => {
  it('bon : chaque champ de la demande est gardé tel quel, rien n’est écarté', () => {
    expect(lireComplement(JSON.stringify(BON))).toEqual({ donnees: BON, ecartes: [] });
  });
  it('tout champ est facultatif, null vaut absent, un champ inconnu est ignoré sans être dit', () => {
    expect(lireComplement('{}')).toEqual({ donnees: {}, ecartes: [] });
    expect(lireComplement('{"machines":{"tour":{"places":2,"ecartee":null,"gpu":1}},"suivre":[{"titre":"x"}],"meteo":"beau","reste":null}'))
      .toEqual({ donnees: { machines: { tour: { places: 2 } }, suivre: [{ titre: 'x' }] }, ecartes: [] });
  });
  it('un champ du mauvais type est écarté et dit par son chemin, les autres restent', () => {
    const { donnees, ecartes } = lireComplement(JSON.stringify({ machines: { tour: { prises: '3', places: 3, temperature: 'chaud' }, ci: 4 }, suivre: [{ titre: 1, lot: 'a:L1' }, 'x'],
      reste: '37', questions: [{ texte: 'q', depuis: 'hier' }] }));
    expect(donnees).toEqual({ machines: { tour: { places: 3 } }, suivre: [{ lot: 'a:L1' }], questions: [{ texte: 'q' }] });
    expect(ecartes).toEqual(['machines.tour.prises : nombre attendu', 'machines.tour.temperature : nombre attendu', 'machines.ci : table attendue',
      'suivre[0].titre : texte attendu', 'suivre[1] : table attendue', 'reste : nombre attendu', 'questions[0].depuis : date ISO attendue']);
  });
  it('un nombre hors des nombres (1e999) et une date qui n’existe pas sont écartés', () => {
    expect(lireComplement('{"reste":1e999,"questions":[{"depuis":"2026-13-45"}]}'))
      .toEqual({ donnees: { questions: [{}] }, ecartes: ['reste : nombre attendu', 'questions[0].depuis : date ISO attendue'] });
  });
  // Second avis sur 94872f4e3 (défaut 2) : `Date.parse` reporte un jour de trop sur le mois suivant ; le jour se vérifie au calendrier.
  it.each(['2026-02-29', '2026-02-30', '2026-04-31', '2026-02-29T10:00:00+01:00'])('« %s » n’existe pas au calendrier : écartée et dite', (depuis) => {
    expect(lireComplement(JSON.stringify({ questions: [{ texte: 'q', depuis }] })))
      .toEqual({ donnees: { questions: [{ texte: 'q' }] }, ecartes: ['questions[0].depuis : date ISO attendue'] });
  });
  it.each(['2028-02-29', '2026-04-30', '2026-12-31T23:59:59.5Z', '2026-12-31T23:30-02:00'])('« %s » existe : gardée telle quelle', (depuis) => {
    expect(lireComplement(JSON.stringify({ questions: [{ depuis }] }))).toEqual({ donnees: { questions: [{ depuis }] }, ecartes: [] });
  });
  it('machines en liste, suivre en table : écartés et dits', () => {
    expect(lireComplement('{"machines":[],"suivre":{},"questions":3}')).toEqual({ donnees: {}, ecartes: ['machines : table attendue', 'suivre : liste attendue', 'questions : liste attendue'] });
  });
  it.each(['', '{"machines":', '[1]', '3', 'null', '"x"'])('mal formé : %j lève', (texte) => {
    expect(() => lireComplement(texte)).toThrow(/sortie/);
  });
});

const mort = (pid: number) => { try { return /^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return true; } };
describe('L1298 : la commande du complément', () => {
  const lancer = (commande: string, delaiMs = 20_000, signal = new AbortController().signal) => lireComplementParCommande(commande, process.env, signal, delaiMs);
  it('rend la sortie de la commande', async () => { expect(await lancer(`printf '%s' '${JSON.stringify(BON)}'`)).toBe(JSON.stringify(BON)); });
  it('en échec : le code et la dernière ligne d’erreur', async () => {
    await expect(lancer('echo début >&2; echo "base fermée" >&2; exit 3')).rejects.toThrow('code 3 : base fermée');
    await expect(lancer('exit 4')).rejects.toThrow('code 4');
  });
  it('trop long : arrêté au délai avec ses fils, et dit', async () => {
    const f = join(realpathSync(tempDir()), 'pid');
    await expect(lancer(`sleep 60 & echo $! > ${f}; wait`, 300)).rejects.toThrow('pas de réponse en 0,3 s');
    const pid = Number(readFileSync(f, 'utf8'));
    await expect.poll(() => mort(pid)).toBe(true);
  });
  it('un fils laissé en arrière-plan ne retient pas la réponse', async () => {
    // sans la garde, la réponse attendrait la fin du fils : le délai tomberait avant elle
    expect(await lancer("sleep 30 & echo '{}'", 10_000)).toBe('{}\n');
  });
  it('la salle s’arrête : la commande est tuée', async () => {
    const ctl = new AbortController(), p = lancer('sleep 60', 20_000, ctl.signal);
    ctl.abort();
    await expect(p).rejects.toThrow('arrêtée');
  });
  it('salle tuée net : la commande et ses fils s’arrêtent seuls', async () => {
    // lancée comme la salle la lance, mais sans personne pour l'arrêter au délai
    const f = join(realpathSync(tempDir()), 'pid'), fils = spawn('sh', bornee(`sleep 60 & echo $! > ${f}; wait`, 100), { detached: true, stdio: 'ignore' });
    const signal = await new Promise((ok) => fils.once('exit', (_, par) => ok(par)));
    expect(signal).toBe('SIGKILL');
    await expect.poll(() => mort(Number(readFileSync(f, 'utf8')))).toBe(true);
  });
  it('une sortie sans fin est coupée', async () => { await expect(lancer('yes')).rejects.toThrow('plus de 1 Mo'); });
});

describe('L1298 : le complément dans la vue', () => {
  it('clé absente : pas de complément, aucune lecture', async () => {
    const { voir, appels } = salle(async () => '{}', null);
    expect(await voir(a('10:00:00'))).toBeUndefined();
    expect(appels).toEqual([]);
  });
  it('bon : les données, l’heure de lecture ; relu au plus toutes les 30 s', async () => {
    const { voir, appels } = salle(async () => JSON.stringify(BON));
    expect(await voir(a('10:00:00'))).toEqual({ donnees: BON, lu: a('10:00:00').toISOString() });
    await voir(a('10:00:29'));
    expect(appels).toEqual(['etat']);
    expect((await voir(a('10:00:30')))!.lu).toBe(a('10:00:30').toISOString());
    expect(appels).toHaveLength(2);
  });
  it('la vraie commande de la config est lancée', async () => {
    const { voir } = salle(undefined, "echo '{\"reste\": 5}'");
    expect(await voir(a('10:00:00'))).toMatchObject({ donnees: { reste: 5 } });
  });
  it('échec puis JSON mal formé : la dernière valeur reste, avec son heure et la raison ; une bonne lecture efface la raison', async () => {
    const suite = [async () => JSON.stringify(BON), () => Promise.reject(new Error('code 3 : base fermée')), async () => '{"mach', async () => '{"reste":"x"}'];
    const { voir } = salle(() => suite.shift()!());
    await voir(a('10:00:00'));
    expect(await voir(a('10:01:00'))).toEqual({ donnees: BON, lu: a('10:00:00').toISOString(), echec: 'code 3 : base fermée' });
    expect(await voir(a('10:02:00'))).toMatchObject({ donnees: BON, lu: a('10:00:00').toISOString(), echec: expect.stringContaining('JSON') });
    expect(await voir(a('10:03:00'))).toEqual({ donnees: {}, lu: a('10:03:00').toISOString(), ecartes: ['reste : nombre attendu'] });
  });
  it('échec dès la première lecture : aucune donnée, la raison ; le serveur répond', async () => {
    const { voir } = salle(() => Promise.reject(new Error('code 127 : introuvable')));
    expect(await voir(a('10:00:00'))).toEqual({ donnees: null, lu: '', echec: 'code 127 : introuvable' });
  });
  it('une lecture lente ne bloque pas la vue et n’est pas doublée', async () => {
    let finir!: (s: string) => void;
    const { s, appels, horloge } = salle(() => new Promise((ok) => { finir = ok; }));
    expect(s.relire().complement).toBeUndefined();
    horloge(a('10:02:00')); // L1347 : au-delà de 2 min 30, la valeur lue à 10:00 ne serait plus montrée
    s.relire();
    expect(appels).toHaveLength(1);
    finir('{"reste":1}');
    await s.relireComplement();
    expect(s.relire().complement).toMatchObject({ donnees: { reste: 1 } });
  });
  it('relire la même valeur ne pousse rien ; un échec, si', async () => {
    const suite = [async () => '{"reste":1}', async () => '{"reste":1}', () => Promise.reject(new Error('code 1'))];
    const { s, voir } = salle(() => suite.shift()!());
    await voir(a('10:00:00'));
    const avant = sansHeure(s.relire());
    await voir(a('10:01:00'));
    expect(sansHeure(s.relire())).toBe(avant);
    await voir(a('10:02:00'));
    expect(sansHeure(s.relire())).not.toBe(avant);
  });
  // Revue de L1298 (second avis, défaut 2 ; voisins 8 à 10) : deux raisons d'échec sont la même si elles sont le même texte, mot pour mot. La
  // règle d'avant (effacer les nombres pour qu'un pid qui change ne pousse rien) confondait HTTP 429 et 401, code 1 et code 2, runner-1 et runner-2.
  const suivre = (lire: () => Promise<string>) => {
    let t = a('10:00:00');
    const vues: (string | undefined)[] = [];
    const suivi = suiviDuComplement({ commande: 'etat', lire, env: {}, maintenant: () => t, recomposer: () => { vues.push(suivi.avec({} as VueSalle, t).complement!.echec); }, estFerme: () => false });
    return { vues, tour: async (h: string) => { t = a(h); suivi.avec({} as VueSalle, t); await suivi.attendre(); return suivi.avec({} as VueSalle, t).complement!.echec; } };
  };
  it('le même échec, mot pour mot, ne recompose pas la vue ; la moindre différence, un nombre compris, si', async () => {
    const suite = ['code 3 : pid 12', 'code 3 : pid 12', 'code 3 : pid 345', 'code 3 : disque plein'];
    const { vues, tour } = suivre(async () => { throw new Error(suite.shift()); });
    for (const h of ['10:00:00', '10:00:31', '10:01:02', '10:01:33']) await tour(h);
    expect(vues).toEqual(['code 3 : pid 12', 'code 3 : pid 345', 'code 3 : disque plein']);
  });
  it('second avis, défaut 2 : HTTP 429 puis HTTP 401 (curl, code 22), la vue poussée porte la seconde raison', async () => {
    const codes = [429, 401];
    const { vues, tour } = suivre(() => Promise.reject(new Error(`code 22 : HTTP ${codes.shift()}`)));
    await tour('10:00:00');
    expect(await tour('10:00:30')).toBe('code 22 : HTTP 401');
    expect(vues).toEqual(['code 22 : HTTP 429', 'code 22 : HTTP 401']);
  });
  it('voisin 8 : la vraie commande sortie en code 1 puis en code 2 donne deux vues différentes pour le flux', async () => {
    const lire = (n: number) => lireComplementParCommande(`exit ${n}`, process.env, new AbortController().signal).catch((e: Error) => e.message);
    const cle = (echec: string) => sansHeure({ machines: [], complement: { donnees: null, lu: '', echec } } as unknown as VueSalle);
    const [un, deux] = [await lire(1), await lire(2)];
    expect([un, deux]).toEqual(['code 1', 'code 2']);
    expect(cle(un)).not.toBe(cle(deux));
    expect(cle(un)).toBe(cle(await lire(1)));
  });
  it('voisin 9 : un JSON mal formé qui cite L1297 puis L1298 : la dernière vue recomposée nomme L1298', async () => {
    const lots = [1297, 1298];
    const { vues, tour } = suivre(async () => `{"suivre":[{"lot":L${lots.shift()}}]}`);
    await tour('10:00:00');
    const dit = await tour('10:00:30');
    expect(vues).toHaveLength(2);
    expect(vues[0]).toContain('L1297');
    expect(vues[1]).toContain('L1298');
    expect(vues[1]).toBe(dit);
  });
  it('voisin 10 : après une bonne lecture, saturation sur runner-1 puis runner-2 : chaque raison est poussée', async () => {
    const file = [0, 1, 2];
    const { vues, tour } = suivre(async () => { const n = file.shift(); if (n) throw new Error(`code 3 : capacité atteinte sur runner-${n}`); return '{"reste":37}'; });
    for (const h of ['10:00:00', '10:00:30', '10:01:00']) await tour(h);
    expect(vues).toEqual([undefined, 'code 3 : capacité atteinte sur runner-1', 'code 3 : capacité atteinte sur runner-2']);
  });
  it('relire la même valeur ne recompose pas la vue ; une valeur neuve, si', async () => {
    const suite = ['{"reste":1}', '{"reste":1}', '{"reste":2}'];
    let t = a('10:00:00'), n = 0;
    const suivi = suiviDuComplement({ commande: 'etat', lire: async () => suite.shift()!, env: {}, maintenant: () => t, recomposer: () => { n++; }, estFerme: () => false });
    const lire = async (d: Date) => { t = d; const v = suivi.avec({} as VueSalle, t); await suivi.attendre(); return v; };
    await lire(t);
    expect(n).toBe(1);
    await lire(a('10:00:30'));
    expect(n).toBe(1);
    expect(suivi.avec({} as VueSalle, t).complement!.lu).toBe(a('10:00:30').toISOString()); // l'heure de lecture suit quand même
    await lire(a('10:01:00'));
    expect(n).toBe(2);
  });
  it('par le serveur : le même échec ne pousse rien de plus ; le même au pid près, si (la raison affichée est celle de la dernière lecture)', async () => {
    const suite = ['code 1 : pid 4312 perdu', 'code 1 : pid 4312 perdu', 'code 1 : pid 4377 perdu'];
    const { s, voir } = salle(() => Promise.reject(new Error(suite.shift())));
    await voir(a('10:00:00'));
    const avant = sansHeure(s.relire());
    await voir(a('10:01:00'));
    expect(sansHeure(s.relire())).toBe(avant);
    expect((await voir(a('10:02:00')))!.echec).toContain('4377');
    expect(sansHeure(s.relire())).not.toBe(avant);
  });
  it('salle fermée pendant une lecture : la commande est tuée, rien n’est plus écrit', async () => {
    const f = join(realpathSync(tempDir()), 'trop-tard'), { s } = salle(undefined, `sleep 1; touch ${f}`);
    await s.fermer();
    fermer.length = 0;
    await new Promise((ok) => setTimeout(ok, 1_300));
    expect(existsSync(f)).toBe(false);
  });
});

describe('L1298 : la clé salle.complement', () => {
  it('lue ; absente : absent', () => {
    expect(lireSalle({ salle: { complement: { commande: ' etat --json ' } } }, 'c.yaml').complement).toEqual({ commande: 'etat --json' });
    expect(lireSalle({ salle: {} }, 'c.yaml')).not.toHaveProperty('complement');
  });
  it.each([[{ complement: 'etat' }, 'salle.complement doit être une table'], [{ complement: {} }, 'salle.complement.commande doit être un texte non vide'],
    [{ complement: { commande: 3 } }, 'salle.complement.commande doit être un texte non vide']])('%j : refusé en nommant la clé', (s, message) => {
    expect(() => lireSalle({ salle: s }, 'c.yaml')).toThrow(`c.yaml : ${message}`);
  });
});
