import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { attendreTour, demanderTour, PAS_TOUR_MS, type ReponseTour } from '../../scripts/tour-reprise.mjs';
import { commite, depot, etats, fauxClaude, horloge, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

// L1250 (issue Sylad/cadence#95) : un run qui attend la remise à zéro du quota reste inscrit au registre des créneaux (le moteur de lots
// compte sa place), son état sur disque reste « quota » avec le coût de la session coupée jusqu'à ce que son tour vienne, et il demande ce
// tour (cadence moteur reprise) avant de reprendre. La limite et son texte : ceux de run-quota.test.ts (L864, issue #75).
const CINQ_H = "You've hit your 5-hour limit · resets 1:30pm";
const MATIN = new Date(2026, 10, 11, 10, 0).toISOString();
const inscrits = () => { const d = join(process.env.CADENCE_HOME!, 'runs'); return existsSync(d) ? readdirSync(d) : []; };
type Appels = { args: string[]; env: NodeJS.ProcessEnv }[];
/** Un claude qui bute sur la limite de 5 h après avoir coûté 0,42 $ (la sortie de claude -p à la limite : is_error, code 1, le texte en résultat). */
const mur = (appels: Appels, suite = commite('fait.txt')) => {
  const apres = fauxClaude([suite], []);
  return ((args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) => {
    appels.push({ args, env: o.env });
    if (appels.length === 1) return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0.42, result: CINQ_H, is_error: true, subtype: 'success' }), code: 1 };
    return apres(args, o as never);
  }) as ReturnType<typeof fauxClaude>;
};

describe('L1250 — cadence run : l\'attente du quota garde l\'inscription, l\'état quota et le coût', () => {
  it('pendant l\'attente de l\'heure puis du tour : inscrit, état quota, coût de la session coupée ; le tour venu : reprise, puis inscription retirée', () => {
    const repo = depot(), appels: Appels = [], { l, out } = io(), h = horloge(MATIN);
    const vus: { inscrits: string[]; etat: string; cout: number; ms: number }[] = [];
    const attendre = (ms: number) => { const x = etats(repo)[0]; vus.push({ inscrits: inscrits(), etat: x.etat, cout: x.cout_usd, ms }); h.attendre(ms); };
    const reponses: ReponseTour[] = [{ code: 1, sortie: '2/2 places prises sur ici' }, { code: 1, sortie: '2/2 places prises sur ici' }, { code: 1, sortie: 'machine chaude : processeur 96 %' }, { code: 0, sortie: '2/2 places prises sur ici' }];
    const demandes: string[][] = [];
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: mur(appels), out, maintenant: h.maintenant, attendre, tour: (id, d) => { demandes.push([id, d]); return reponses.shift()!; } });
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    // chaque attente (l'heure, puis trois tours refusés) a vu le run inscrit, en état quota, avec son coût : jamais en-cours ni 0
    expect(vus.length).toBeGreaterThanOrEqual(4);
    for (const v of vus) expect(v).toMatchObject({ inscrits: [`${e.id}.json`], etat: 'quota', cout: 0.42 });
    expect(vus.slice(-3).map((v) => v.ms)).toEqual([PAS_TOUR_MS, PAS_TOUR_MS, PAS_TOUR_MS]);
    expect(demandes).toEqual(Array(4).fill([e.id, repo]));
    // la raison est dite quand elle change, pas à chaque demande
    const j = l.filter((x) => x.includes('la reprise attend son tour'));
    expect(j).toEqual([`cadence run ${e.id} : quota revenu, la reprise attend son tour : 2/2 places prises sur ici`, `cadence run ${e.id} : quota revenu, la reprise attend son tour : machine chaude : processeur 96 %`]);
    expect(l.findIndex((x) => x.includes('quota revenu : reprise de la session s1'))).toBeGreaterThan(l.indexOf(j[1]));
    expect(inscrits()).toEqual([]);
  });

  it('repris ailleurs pendant l\'attente du tour : cette attente s\'arrête sans relancer la session', () => {
    const repo = depot(), appels: Appels = [], { l, out } = io(), h = horloge(MATIN);
    const tour = () => {
      const x = etats(repo)[0];
      writeFileSync(x.fichier, JSON.stringify({ ...x, etat: 'en-cours' })); // un --reponse a repris le run
      return { code: 1, sortie: '1/1 places prises sur ici' };
    };
    const e = executerRun({ repo, demande: 'x', exec: mur(appels), out, ...h, tour });
    expect(appels).toHaveLength(1);
    expect(e.etat).toBe('en-cours');
    expect(l.join('\n')).toMatch(/repris ailleurs pendant l'attente du quota, cette attente s'arrête/);
    expect(l.join('\n')).not.toMatch(/quota revenu : reprise de la session/);
    // l'inscription reste à celui qui a repris (son processus la retire à sa fin ; mort, le registre la retire)
    expect(inscrits()).toContain(`${e.id}.json`);
  });

  it('tour non jugé (cadence en échec, sortie illisible) : le run reprend et dit pourquoi le tour n\'a pas été jugé', () => {
    const repo = depot(), appels: Appels = [], { l, out } = io(), h = horloge(MATIN);
    const e = executerRun({ repo, demande: 'x', exec: mur(appels), out, ...h, tour: () => ({ code: null, sortie: 'code 1 : Cannot find module dist/cli.js' }) });
    expect(e.etat).toBe('integre');
    expect(l).toContain(`cadence run ${e.id} : tour de reprise non jugé (code 1 : Cannot find module dist/cli.js) : reprise sans attendre son tour`);
  });

  it('sans attente (attendre: null) ou sans heure lisible : personne n\'attend, l\'inscription est retirée', () => {
    const repo = depot(), h = horloge(MATIN);
    const e = executerRun({ repo, demande: 'x', exec: mur([]), out: () => {}, maintenant: h.maintenant, attendre: null });
    expect(e.etat).toBe('quota');
    expect(inscrits()).not.toContain(`${e.id}.json`);
    const sansHeure = executerRun({ repo: depot(), demande: 'x', exec: fauxClaude([() => "You've hit your 5-hour limit"]), out: () => {}, ...horloge(MATIN) });
    expect(sansHeure).toMatchObject({ etat: 'quota', quota: { reprise: null } });
    expect(inscrits()).not.toContain(`${sansHeure.id}.json`);
  });

  it('le quota bute à chaque reprise : après la dernière reprise seule, l\'inscription est retirée (plus personne n\'attend)', () => {
    const repo = depot(), appels: Appels = [], h = horloge(MATIN);
    // chaque session rend la limite, une heure plus tard à chaque fois (l'heure est lue dans le fuseau de la machine)
    const exec = fauxClaude(Array.from({ length: 8 }, (_, i) => () => `You've hit your 5-hour limit · resets ${i + 1}:30pm`), appels);
    const e = executerRun({ repo, demande: 'x', exec, out: () => {}, ...h, tour: () => ({ code: 0, sortie: '' }) });
    expect(e.etat).toBe('quota');
    expect(appels.length).toBeGreaterThan(2);
    expect(inscrits()).not.toContain(`${e.id}.json`);
  });
});

describe('L1250 — le tour de reprise (scripts/tour-reprise.mjs)', () => {
  /** Un faux cadence.js : imprime `sortie` et rend `code`. */
  const bin = (sortie: string, code: number) => {
    const f = join(dossierTemp('tour-'), 'cadence.js');
    writeFileSync(f, `process.stdout.write(${JSON.stringify(sortie)}); process.stderr.write(${JSON.stringify(code > 1 ? 'Error: boum\n' : '')}); process.exit(${code});`);
    chmodSync(f, 0o644);
    return f;
  };
  const dir = dossierTemp('tour-depot-');

  it('demanderTour lit le champ accord de la sortie, confirmé par le code ; tout le reste est non jugé, jamais « attendre »', () => {
    expect(demanderTour('r1', dir, bin('{"accord":true,"raison":"1/2 places prises sur ici"}\n', 0))).toEqual({ code: 0, sortie: '1/2 places prises sur ici' });
    expect(demanderTour('r1', dir, bin('{"accord":false,"raison":"2/2 places prises sur ici"}\n', 1))).toEqual({ code: 1, sortie: '2/2 places prises sur ici' });
    // node rend 1 quand cadence ne démarre pas : sans la réponse du moteur, ce n'est pas « attendre »
    expect(demanderTour('r1', dir, bin('', 1))).toEqual({ code: null, sortie: 'code 1' });
    expect(demanderTour('r1', dir, bin('', 2))).toEqual({ code: null, sortie: 'code 2 : Error: boum' });
    // sortie et code en désaccord, formes voisines : non jugé
    expect(demanderTour('r1', dir, bin('{"accord":true,"raison":"x"}', 1)).code).toBeNull();
    expect(demanderTour('r1', dir, bin('{"accord":"false","raison":"x"}', 1)).code).toBeNull();
    expect(demanderTour('r1', dir, bin('reprise de r1 : en attente (2/2 places prises sur ici)', 1)).code).toBeNull();
    expect(demanderTour('r1', dir, join(dir, 'absent.js')).code).toBeNull();
  });

  it('le vrai bin/cadence.js, dans un dossier sans clé moteur: : jamais « attendre » (accord, ou non jugé si dist/ n\'est pas construit)', () => {
    const r = demanderTour('r1', dir);
    expect(r.code).not.toBe(1);
    if (r.code === 0) expect(r.sortie).toBe('aucune clé moteur: au-dessus de ce dépôt, places inconnues');
  });

  it('attendreTour : une demande par minute tant que la réponse est « attendre » ; l\'attente qui n\'est plus la sienne rend faux', () => {
    const lignes: string[] = [], attentes: number[] = [];
    const reponses: ReponseTour[] = [{ code: 1, sortie: '' }, { code: 1, sortie: '' }, { code: 0, sortie: 'ok' }];
    expect(attendreTour('r1', dir, { out: (x) => lignes.push(x), attendre: (ms) => attentes.push(ms), attendu: () => true, tour: () => reponses.shift()! })).toBe(true);
    expect(attentes).toEqual([PAS_TOUR_MS, PAS_TOUR_MS]);
    expect(lignes).toEqual(['cadence run r1 : quota revenu, la reprise attend son tour : raison non dite']);
    expect(attendreTour('r1', dir, { out: () => {}, attendre: () => {}, attendu: () => false, tour: () => ({ code: 1, sortie: 'x' }) })).toBe(false);
    expect(readFileSync(new URL('../../scripts/tour-reprise.d.mts', import.meta.url), 'utf8')).toContain('PAS_TOUR_MS');
  });
});
