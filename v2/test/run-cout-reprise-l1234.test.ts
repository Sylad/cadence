// L1234 (issue #91 du compte pro) : total_cost_usd d'une session claude -p est cumulé depuis son début, reprises par --resume comprises. cadence run
// ajoutait ce total à chaque passe : L300 noté 43,07 $ pour ≈ 14,6 $, la part d'escalade et le plafond (run.escalationCostCap) faussés. Une passe
// n'ajoute plus que l'écart au relevé de sa session.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { coutDePasse, coutDeSession, coutEstime, noterCoutDePasse, type PasseCout } from '../../scripts/cout-session.mjs';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import type { Executeur } from '../src/session/claude.js';
import { commite, depot, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
/** Une passe : `total` du result (null : pas de result), `hors` estimé hors result, `avant` l'estimation des messages avant le result (`sur` : tous tarifés). */
const passe = (total: number | null, avant?: number, hors = 0): PasseCout => ({ total, hors, avant: { usd: avant ?? 0, sur: avant !== undefined } });
const M = 1_000_000;
const assistant = (id: string, out: number) => JSON.stringify({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'x' }], usage: { output_tokens: out } } });
const result = (total: number) => JSON.stringify({ type: 'result', subtype: 'success', session_id: 's', result: 'fini', total_cost_usd: total });

describe('L1234 : le coût d\'une passe est l\'écart au relevé de sa session', () => {
  it('deux passes d\'une même session (10 $ puis 14,60 $ cumulés) : 10 $ puis 4,60 $, jamais 24,60 $', () => {
    const e = { cout_usd: 0 } as { cout_usd: number; cout_sessions?: Record<string, { total: number; estime: number }> };
    expect(noterCoutDePasse(e, passe(10), 's')).toBe(10);
    expect(noterCoutDePasse(e, passe(14.6), 's')).toBeCloseTo(4.6);
    expect(e.cout_usd).toBeCloseTo(14.6);
    expect(e.cout_sessions).toEqual({ s: { total: 14.6, estime: 0 } });
  });

  it('chaque session a son relevé : une session neuve (correction d\'un run léger) compte son total entier', () => {
    const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
    noterCoutDePasse(e, passe(10), 's1'); noterCoutDePasse(e, passe(3), 's2'); noterCoutDePasse(e, passe(12), 's1'); noterCoutDePasse(e, passe(5), 's2');
    expect(e.cout_usd).toBeCloseTo(17); // 12 + 5
  });

  it('un total plus bas que le relevé : le compteur est reparti de zéro, le total entier compte', () => {
    expect(coutDePasse(passe(3), { total: 10, estime: 0 }).cout).toBe(3);
  });

  it('même total, reprises différentes : l\'estimation des messages de la passe tranche (suite cumulée ou compteur reparti de zéro)', () => {
    const r = { total: 10, estime: 0 };
    expect(coutDePasse(passe(14, 4.1), r).cout).toBeCloseTo(4); // suite : 4 $ dépensés
    expect(coutDePasse(passe(14, 13.8), r).cout).toBe(14); // compteur reparti de zéro : 14 $ dépensés
    expect(coutDePasse(passe(14), r).cout).toBeCloseTo(4); // sans estimation sûre : la lecture cumulée (celle de claude -p --resume)
  });

  it('un tour coupé avant son result (estimé 2 $) puis une reprise : compté une fois, que le total suivant le contienne ou non', () => {
    const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
    noterCoutDePasse(e, passe(10), 's');
    expect(noterCoutDePasse(e, passe(null, undefined, 2), 's')).toBe(2);
    expect(e.cout_sessions?.s).toEqual({ total: 10, estime: 2 });
    const avec = { ...e, cout_sessions: { ...e.cout_sessions } }, sans = { ...e, cout_sessions: { ...e.cout_sessions } };
    expect(noterCoutDePasse(avec, passe(15, 3), 's')).toBeCloseTo(3); // le total contient le tour coupé : 15 − 10 − 2
    expect(noterCoutDePasse(sans, passe(13, 3), 's')).toBeCloseTo(3); // il ne le contient pas : 13 − 10
    expect(noterCoutDePasse({ ...e, cout_sessions: { ...e.cout_sessions } }, passe(15), 's')).toBeCloseTo(3); // sans estimation : jamais compté deux fois
    expect(avec.cout_usd).toBeCloseTo(15); expect(sans.cout_usd).toBeCloseTo(15);
    expect(avec.cout_sessions?.s).toEqual({ total: 15, estime: 0 });
  });

  it('le tour coupé après le dernier result est ajouté, et gardé au relevé pour la passe suivante', () => {
    const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
    expect(noterCoutDePasse(e, passe(10, undefined, 1.5), 's')).toBe(11.5);
    expect(e.cout_sessions?.s).toEqual({ total: 10, estime: 1.5 });
    expect(noterCoutDePasse(e, passe(14.5), 's')).toBeCloseTo(3); // 14,5 − 10 − 1,5
  });

  it('coutDeSession lit les pièces dans le flux : total, messages avant le result (tarifés ou non), messages après', () => {
    const flux = [assistant('a', 0.1 * M), result(14), assistant('b', 0.05 * M)].join('\n'); // opus-5-5 : 20 $ / M en sortie
    const c = coutDeSession(flux, JSON.parse(result(14)));
    expect(c.passe.total).toBe(14);
    expect(c.passe.avant.usd).toBeCloseTo(2); expect(c.passe.avant.sur).toBe(true);
    expect(c.passe.hors).toBeCloseTo(1);
    const inconnu = JSON.stringify({ type: 'assistant', message: { id: 'z', model: 'claude-x', usage: { output_tokens: 5 } } });
    expect(coutDeSession([assistant('a', 10), inconnu, result(1)].join('\n'), JSON.parse(result(1))).passe.avant.sur).toBe(false); // un modèle sans tarif : estimation pas sûre
    expect(coutDeSession(result(1), JSON.parse(result(1))).passe.avant.sur).toBe(false); // aucun message : rien à comparer
    expect(coutDeSession(assistant('a', 0.1 * M), null).passe).toEqual({ total: null, hors: 2, avant: { usd: 0, sur: false }, confirme: null, suite: false }); // 2e revue : ni usage confirmé ni preuve de suite sans result
  });
});

/** Faux claude qui tient le compteur de chaque session comme claude -p : `pas` $ par appel, total_cost_usd cumulé sur --session-id ou --resume. */
function claudeCumulatif(actions: ((cwd: string) => void)[], pas = 0.1): { exec: Executeur; appels: string[]; depense: () => number } {
  const cumuls = new Map<string, number>(), appels: string[] = [];
  let n = 0;
  const exec: Executeur = (args, o) => {
    const i = Math.max(args.indexOf('--session-id'), args.indexOf('--resume')), id = i >= 0 ? args[i + 1] : `x${n}`;
    n += 1; appels.push(id);
    (actions.shift() ?? (() => {}))(o.cwd!);
    cumuls.set(id, (cumuls.get(id) ?? 0) + pas);
    return { stdout: JSON.stringify({ type: 'result', subtype: 'success', session_id: id, total_cost_usd: cumuls.get(id), result: 'fini' }), code: 0 };
  };
  return { exec, appels, depense: () => n * pas };
}

describe('L1234 : cadence run, sessions reprises', () => {
  it('boucle de revue dans la même session : le run note 0,20 $ (pas 0,30 $), la boucle 0,10 $', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  loop: { passes: 1, deliver: false }\n');
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'boucle');
    const raf = join(dossierTemp('raf-'), 'raf.mjs');
    writeFileSync(raf, "if (process.argv[2] === 'list') console.log('[]');\n");
    const c = claudeCumulatif([commite('fait.txt'), (cwd) => writeFileSync(`${cwd}.revue.json`, JSON.stringify({ revue: 'conforme', ecarts: 0, corriges: 0 }))]);
    const e = relire(executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: c.exec, out: () => {}, attendre: null }));
    expect(c.appels).toHaveLength(2); expect(c.appels[1]).toBe(c.appels[0]); // la même session, reprise
    expect(e.cout_usd).toBeCloseTo(0.2);
    expect(e.boucle?.cout_usd).toBeCloseTo(0.1);
    expect(e.cout_sessions).toEqual({ [e.session]: { total: expect.closeTo(0.2) as number, estime: 0 } });
  });

  it('corrections reprises dans la même session (run.session.freshFix: false) puis réponse du lead : le coût est la dépense, le plafond ne joue pas trop tôt', () => {
    const repo = depot(); // plafond 0,45 $ : quatre passes à 0,10 $ ne l'atteignent pas ; l'ancien compte (0,1 + 0,2 + 0,3 = 0,60 $ dès la 3e) l'atteignait
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  escalationCostCap: 0.45\n  session:\n    freshFix: false\n');
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plafond');
    const raf = join(dossierTemp('raf-'), 'raf.mjs');
    writeFileSync(raf, "if (process.argv[2] === 'list') console.log(JSON.stringify([{ id: 'L1', status: 'doing' }]));\n");
    const c = claudeCumulatif([commite('a.txt'), commite('b.txt'), commite('c.txt'), commite('fait.txt')]);
    const e1 = executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: c.exec, out: () => {}, attendre: null });
    expect(e1.etat).toBe('porte-rouge');
    expect(new Set(c.appels).size).toBe(1); // une seule session, reprise
    expect(relire(e1).cout_usd).toBeCloseTo(c.depense());
    const e2 = repondreRun(e1.id, repo, 'corrige', { exec: c.exec, out: () => {}, attendre: null });
    expect(new Set(c.appels).size).toBe(1);
    expect(e2.etat).not.toBe('plafond-cout');
    expect(relire(e2).cout_usd).toBeCloseTo(c.depense());
  });
});

// Revue de L1234 (18-12 10:17) : les scénarios des défauts, rejoués tels quels.
describe('L1234, revue : défauts de la première passe', () => {
  it('Codex 1 (majeur) : une écriture du cache de cinq minutes est estimée 1,25 × l\'entrée, pas 2 × ; la reprise ajoute 0,26 $, pas 0,46 $', () => {
    const a = { type: 'assistant', message: { model: 'claude-opus-5-5', usage: { cache_creation_input_tokens: 50000, cache_creation: { ephemeral_5m_input_tokens: 50000 }, output_tokens: 500 } } };
    const r = { type: 'result', total_cost_usd: 0.2 + 50000 * 5e-6 + 500 * 20e-6 };
    const c = coutDeSession(`${JSON.stringify(a)}\n${JSON.stringify(r)}`, r);
    expect(c.passe.avant.usd).toBeCloseTo(0.26);
    expect(coutDePasse(c.passe, { total: 0.2, estime: 0 }).cout).toBeCloseTo(0.26);
  });

  it('écriture du cache : 5 min à 1,25 ×, 1 h à 2 ×, sans détail 2 × (convention de Claude Code), le reste non détaillé à 2 ×', () => {
    const flux = (usage: object) => JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', usage } });
    expect(coutEstime(flux({ cache_creation_input_tokens: M, cache_creation: { ephemeral_5m_input_tokens: M } })).usd).toBeCloseTo(5);
    expect(coutEstime(flux({ cache_creation_input_tokens: M, cache_creation: { ephemeral_1h_input_tokens: M } })).usd).toBeCloseTo(8);
    expect(coutEstime(flux({ cache_creation_input_tokens: M })).usd).toBeCloseTo(8);
    expect(coutEstime(flux({ cache_creation_input_tokens: 2 * M, cache_creation: { ephemeral_5m_input_tokens: M } })).usd).toBeCloseTo(13); // 5 + 8
    expect(coutEstime(flux({ cache_creation_input_tokens: M, cache_creation: { ephemeral_5m_input_tokens: M / 2, ephemeral_1h_input_tokens: M / 2 } })).usd).toBeCloseTo(6.5);
  });

  it('Codex 2 (majeur) : 10 $, un tour coupé estimé 0,10 $, puis 10,10 $ cumulés : l\'arrondi flottant ne recompte pas le tour coupé', () => {
    expect(10.1 - 10 - 0.1).toBeLessThan(0); // le cas : −3,6e-16
    const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
    for (const [total, hors] of [[10, 0], [null, 0.1], [10.1, 0]] as const) noterCoutDePasse(e, { total, hors, avant: { usd: 0, sur: false } }, 's');
    expect(e.cout_usd).toBeCloseTo(10.1);
    expect(e.cout_sessions?.s).toEqual({ total: 10.1, estime: 0 });
    // l'autre sens : une lecture vraiment négative (plus d'un millionième de dollar) reste écartée
    expect(coutDePasse(passe(10.09), { total: 10, estime: 0.1 }).cout).toBeCloseTo(0.09);
  });

  it('Claude 1 (mineur) : 0,50 $ puis 4,50 $ cumulés estimés 4,30 $ : la suite (4 $), pas le compteur reparti de zéro ; l\'estimation doit le montrer nettement', () => {
    const r = { total: 0.5, estime: 0 };
    expect(coutDePasse(passe(4.5, 4.3), r).cout).toBeCloseTo(4);
    expect(coutDePasse(passe(4.5, 4.4), r).cout).toBeCloseTo(4); // 2e revue (Claude 2) : 10 % au-dessus de la suite ne prouve rien (avant : 4,50 $, les trois quarts de l'écart suffisaient)
    expect(coutDePasse(passe(4.5, 6), r).cout).toBeCloseTo(4.5); // estimation au-dessus du total : reparti de zéro
    expect(coutDePasse(passe(4.5, 3), r).cout).toBeCloseTo(4); // en dessous de la suite : la suite
    expect(coutDePasse(passe(4.5, 4.3), { total: 10, estime: 0 }).cout).toBeCloseTo(4.5); // total plus bas : reparti de zéro, quelle que soit l'estimation
  });
});

// Revue de L1234 (18-12 13:08) : les scénarios des défauts de la 2e passe, puis les cas de D-87 (clé du relevé, entrées qui se confondent).
describe('L1234, 2e revue : défauts de la suite de revue', () => {
  const FLUX = readFileSync(join(import.meta.dirname, 'fixtures', 'flux-attente-tache-de-fond-2.1.293.jsonl'), 'utf8').split('\n');
  type Fin = { total_cost_usd: number; usage: Record<string, number> };
  const avant = JSON.parse(FLUX[13]) as Fin, apres = JSON.parse(FLUX[25]) as Fin, reprise = FLUX.slice(14).join('\n');
  const haiku = (u: Record<string, number>) => (0.1 * u.input_tokens + 0.5 * u.output_tokens + 0.01 * u.cache_read_input_tokens + 0.2 * u.cache_creation_input_tokens) / 1e6;

  it('Codex 1 (majeur) : un tour coupé estimé 0,001 $ absent du cumul suivant n\'est pas retranché quand l\'usage du result confirme l\'écart', () => {
    const delta = apres.total_cost_usd - avant.total_cost_usd, p = coutDeSession(reprise, apres).passe;
    expect(haiku(apres.usage)).toBeCloseTo(delta, 9); // la preuve de la revue : l'usage du result vaut l'écart des totaux (0,00226378 $)
    expect(p.avant.usd).toBeLessThan(delta - 0.0003); // l'estimation des messages est plus basse (0,00193878 $) : elle ne suffit pas à trancher
    expect(p.confirme).toBeCloseTo(delta, 9);
    expect(coutDePasse(p, { total: avant.total_cost_usd, estime: 0.001 }).cout).toBeCloseTo(delta, 9); // 0,00226378 $, pas 0,00126378 $
  });

  it('Codex 1, l\'autre sens : le même tour coupé compris dans le cumul suivant est retranché (compté une fois)', () => {
    const delta = apres.total_cost_usd - avant.total_cost_usd, p = coutDeSession(reprise, apres).passe;
    expect(coutDePasse({ ...p, total: apres.total_cost_usd + 0.001 }, { total: avant.total_cost_usd, estime: 0.001 }).cout).toBeCloseTo(delta, 9);
  });

  it('l\'usage confirmé : celui de chaque result de la passe, au tarif du seul modèle de ses messages ; absent ou à plusieurs modèles, rien n\'est confirmé', () => {
    const tout = coutDeSession(FLUX.join('\n'), apres).passe; // deux results dans la passe : leurs deux usages
    expect(tout.confirme).toBeCloseTo(apres.total_cost_usd, 9);
    const opus = JSON.stringify({ type: 'assistant', message: { id: 'o', model: 'claude-opus-5-5', usage: { output_tokens: 1 } } });
    expect(coutDeSession(`${opus}\n${reprise}`, apres).passe.confirme).toBeNull(); // deux modèles : l'usage du result ne dit pas lequel
    const inconnu = reprise.replaceAll('claude-haiku-5-5', 'claude-x');
    expect(coutDeSession(inconnu, apres).passe.confirme).toBeNull(); // modèle sans tarif
    const sansUsage = JSON.stringify({ type: 'result', total_cost_usd: 1 });
    expect(coutDeSession(`${FLUX[18]}\n${sansUsage}`, JSON.parse(sansUsage)).passe.confirme).toBeNull();
    expect(coutDeSession(FLUX.slice(14, 24).join('\n'), null).passe.confirme).toBeNull(); // aucun result
  });

  it('sans usage confirmé, l\'estimation des messages choisit la lecture la plus proche entre « tour coupé compris » et « non compris »', () => {
    const r = { total: 10, estime: 2 };
    expect(coutDePasse(passe(15, 4.2), r).cout).toBeCloseTo(5); // 3 ou 5 : 4,2 est plus près de 5
    expect(coutDePasse(passe(15, 3.8), r).cout).toBeCloseTo(3); // 3,8 plus près de 3
    expect(coutDePasse(passe(15, 4), r).cout).toBeCloseTo(3); // à égale distance : la plus cumulative
    expect(coutDePasse({ ...passe(15, 3.8), confirme: 4.9 }, r).cout).toBeCloseTo(5); // l'usage confirmé l'emporte sur l'estimation des messages
  });

  it('Claude 2 (mineur) : 0,30 $ puis 8,30 $ cumulés estimés 8,24 $ (3 % trop haut) : la suite (8 $), pas le compteur reparti de zéro (8,30 $)', () => {
    expect(coutDePasse({ total: 8.3, hors: 0, avant: { usd: 8.24, sur: true } }, { total: 0.3, estime: 0 }).cout).toBeCloseTo(8);
  });

  it('compteur reparti de zéro : seulement quand l\'estimation dépasse la suite de plus d\'un quart et fait les trois quarts du chemin', () => {
    const r = { total: 4, estime: 0 }; // 10 $ cumulés : suite 6 $, reparti 10 $
    expect(coutDePasse(passe(10, 7.5), r).cout).toBeCloseTo(6); // un quart au-dessus, pas plus : la suite
    expect(coutDePasse(passe(10, 8.9), r).cout).toBeCloseTo(6); // plus d'un quart, mais pas les trois quarts du chemin (9 $)
    expect(coutDePasse(passe(10, 9.1), r).cout).toBeCloseTo(10); // les deux : reparti de zéro
    const petit = { total: 0.5, estime: 0 }; // 4,50 $ cumulés : suite 4 $, reparti 4,50 $ ; les trois quarts du chemin (4,375 $) ne suffisent pas
    expect(coutDePasse(passe(4.5, 5), petit).cout).toBeCloseTo(4); // un quart au-dessus de la suite, pas plus
    expect(coutDePasse(passe(4.5, 5.01), petit).cout).toBeCloseTo(4.5);
  });

  it('les jetons cumulés du result dépassent ceux de la passe : le compteur n\'est pas reparti, quelle que soit l\'estimation', () => {
    const p = coutDeSession(reprise, apres).passe;
    expect(p.suite).toBe(true); // modelUsage (12 jetons d'entrée cumulés) > usage du result (8)
    expect(coutDeSession(FLUX.join('\n'), apres).passe.suite).toBe(false); // la session entière : cumul = passe, rien n'est prouvé
    expect(coutDeSession(result(1), JSON.parse(result(1))).passe.suite).toBe(false); // ni usage ni modelUsage
    const r = { total: 4, estime: 0 };
    expect(coutDePasse({ ...passe(10, 9.5), suite: true }, r).cout).toBeCloseTo(6);
    expect(coutDePasse({ ...passe(10, 9.5), suite: false }, r).cout).toBeCloseTo(10);
    expect(coutDePasse({ ...passe(3, 3), suite: true }, r).cout).toBeCloseTo(3); // un total plus bas que le relevé reste le seul lisible : entier
  });

  it('D-87, clé du relevé : une reprise dont le result porte un autre id de session garde le relevé de la session reprise', () => {
    const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
    noterCoutDePasse(e, passe(10), 's1');
    expect(noterCoutDePasse(e, { ...passe(14.6), suite: true }, 's2', 's1')).toBeCloseTo(4.6); // --resume s1 a rendu s2, jetons cumulés à l'appui : l'écart au relevé de s1, pas 14,60 $
    expect(e.cout_sessions).toEqual({ s2: { total: 14.6, estime: 0 } }); // le relevé suit la session, l'ancien id n'en garde pas de copie périmée
    expect(noterCoutDePasse(e, passe(15), 's2', 's2')).toBeCloseTo(0.4);
    expect(noterCoutDePasse(e, passe(7), 's3', undefined)).toBe(7); // une session neuve : son total entier
    noterCoutDePasse(e, passe(8), 's3', 's2'); // s3 a déjà son relevé : celui de la session reprise ne le remplace pas
    expect(e.cout_usd).toBeCloseTo(10 + 4.6 + 0.4 + 7 + 1);
    expect(e.cout_sessions).toEqual({ s2: { total: 15, estime: 0 }, s3: { total: 8, estime: 0 } });
  });

  it('D-87, clé du relevé : un id neuf dont rien ne prouve la suite (ni usage ni modelUsage) compte entier, et le relevé de la session reprise reste', () => {
    const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
    noterCoutDePasse(e, passe(0.1), 's1');
    expect(noterCoutDePasse(e, passe(0.1), 's2', 's1')).toBeCloseTo(0.1); // le même total sous un autre id : une autre session, pas une passe à 0 $ (plafond L971 sous-compté)
    expect(noterCoutDePasse(e, { ...passe(0.1), suite: false }, 's3', 's2')).toBeCloseTo(0.1);
    expect(e.cout_sessions).toEqual({ s1: { total: 0.1, estime: 0 }, s2: { total: 0.1, estime: 0 }, s3: { total: 0.1, estime: 0 } });
    expect(noterCoutDePasse(e, { ...passe(0.5), suite: true }, 's1', 's1')).toBeCloseTo(0.4); // s1 reprise plus tard : son relevé n'a pas bougé
  });

  it('D-87, clé du relevé : un id de session nommé comme une propriété d\'objet (__proto__, constructor) a son relevé comme un autre', () => {
    for (const cle of ['__proto__', 'constructor', 'toString']) {
      const e = { cout_usd: 0 } as Parameters<typeof noterCoutDePasse>[0];
      expect(noterCoutDePasse(e, passe(10), cle), cle).toBe(10);
      expect(noterCoutDePasse(e, passe(14), cle, cle), cle).toBeCloseTo(4);
      expect((JSON.parse(JSON.stringify(e)) as typeof e).cout_sessions?.[cle], cle).toEqual({ total: 14, estime: 0 }); // tel que l'état est écrit puis relu
    }
  });

  it('D-87, relevé abîmé (état écrit par une autre version, total non numérique) : lu comme absent, jamais NaN dans le coût du run', () => {
    const e = { cout_usd: 1, cout_sessions: { s: { total: 'x', estime: null } } } as unknown as Parameters<typeof noterCoutDePasse>[0];
    expect(noterCoutDePasse(e, passe(3), 's', 's')).toBe(3);
    expect(e.cout_usd).toBe(4);
    expect(coutDePasse(passe(-1), undefined).cout).toBe(0); // un total négatif ou non fini n'est pas un total
    expect(coutDeSession(result(-1), JSON.parse(result(-1))).passe.total).toBeNull();
  });
});

describe('L1234, 2e revue : cadence run, la session reprise change d\'id', () => {
  it('boucle de revue dont --resume rend un autre session_id au total cumulé : le run note la dépense (0,20 $), pas 0,30 $', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  loop: { passes: 1, deliver: false }\n');
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'boucle');
    const raf = join(dossierTemp('raf-'), 'raf.mjs');
    writeFileSync(raf, "if (process.argv[2] === 'list') console.log('[]');\n");
    const actions = [commite('fait.txt'), (cwd: string) => writeFileSync(`${cwd}.revue.json`, JSON.stringify({ revue: 'conforme', ecarts: 0, corriges: 0 }))];
    let n = 0, total = 0; const repris: (string | undefined)[] = [];
    const exec: Executeur = (args, o) => {
      const i = args.indexOf('--resume'); repris.push(i >= 0 ? args[i + 1] : undefined);
      actions.shift()?.(o.cwd!); n += 1; total += 0.1;
      const usage = { input_tokens: 100, output_tokens: 10 }, modelUsage = { 'claude-opus-4-8': { inputTokens: 100 * n, outputTokens: 10 * n, costUSD: total } }; // usage : le tour ; modelUsage : la session
      return { stdout: JSON.stringify({ type: 'result', subtype: 'success', session_id: `fourche-${n}`, total_cost_usd: total, usage, modelUsage, result: 'fini' }), code: 0 };
    };
    const e = relire(executerRun({ repo, demande: 'x', lot: 'L1', raf, exec, out: () => {}, attendre: null }));
    expect(repris).toEqual([undefined, 'fourche-1']); // la 2e passe reprend la session rendue par la 1re
    expect(e.session).toBe('fourche-2');
    expect(e.cout_usd).toBeCloseTo(0.2);
    expect(e.cout_sessions).toEqual({ 'fourche-2': { total: expect.closeTo(0.2) as number, estime: 0 } });
  });
});
