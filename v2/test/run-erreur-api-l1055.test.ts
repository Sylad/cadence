import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { Executeur } from '../src/session/claude.js';
import { MARQUEUR } from '../src/rapport.js';
import { echecOuReprise } from '../../scripts/reprise-api.mjs';
import { heureLocale } from '../src/run/quota.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { commite, depot, horloge, io } from './run-outils.js';

// L1055 : « API Error: No response from API (waited 3m, then 10m on the retry) » (6 runs coupés sur mini-blue le 03-12, dont warhammer40k L282 après 0,34 $)
// est repris une fois, la même session, comme une coupure passagère ; revenu sur la même machine, la fin du run le dit (réseau ou proxy de la machine) et
// propose une autre machine, sans 2e reprise. Un 4xx explicite n'est jamais repris (L1054).
const NO_RESPONSE = 'API Error: No response from API (waited 3m, then 10m on the retry)';
const ligne = (o: object) => JSON.stringify(o);
const assistant = (id: string, text: string) => ligne({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text }] } });
const resultat = (session: string, result: string, erreur: boolean, statut?: number) =>
  ligne({ type: 'result', subtype: 'success', is_error: erreur, session_id: session, total_cost_usd: 0.5, result, ...(statut ? { api_error_status: statut } : {}) });
const valeur = (args: string[], nom: string) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : undefined);

/** Un faux claude : chaque appel finit sur l'erreur de `erreurs` à son rang (result is_error, code 1, `statut` en api_error_status) ; au-delà, il commite fait.txt et rend son rapport. */
function fauxClaude(erreurs: string[], appels: string[][], statut?: number): Executeur {
  return (args, o) => {
    appels.push(args);
    const id = valeur(args, '--session-id') ?? valeur(args, '--resume') ?? '?', erreur = erreurs[appels.length - 1];
    if (erreur) return { stdout: [assistant(`m${appels.length}`, 'J\'écris.'), resultat(id, erreur, true, statut)].join('\n'), code: 1 };
    commite('fait.txt')(o.cwd!);
    return { stdout: [assistant(`m${appels.length}`, `${MARQUEUR}\nfait.txt commité.`), resultat(id, 'fini', false)].join('\n'), code: 0 };
  };
}
function lancer(erreurs: string[], statut?: number) {
  const repo = depot(), { l, out } = io(), h = horloge('2026-12-04T08:00:00Z'), appels: string[][] = [];
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude(erreurs, appels, statut), out, maintenant: h.maintenant, attendre: h.attendre });
  return { e, etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, journal: l.join('\n'), appels, attentes: h.attentes };
}
const T0 = Date.parse('2026-12-04T08:00:00.000Z'), iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
/** Appel direct : un état dont la seule reprise (« No response », cette machine, session s1) a été notée à T0 ; `relance` : sa relance, absente si jamais faite. */
function apres(min: number, reprise: { relance?: string; session?: string }) {
  const e = { session: 's1', etat: 'travail', detail: '', passes: [{}, {}, {}],
    reprises_api: [{ quand: iso(0), machine: hostname(), erreur: NO_RESPONSE, session: reprise.session ?? 's1', essai: 1, attente_s: 60, passe: 1, ...(reprise.relance ? { relance: reprise.relance } : {}) }] };
  const l: string[] = [];
  let relances = 0;
  const fini = echecOuReprise(e, { echec: `session s1 : erreur (« ${NO_RESPONSE} »), code 1` },
    { out: (x) => l.push(x), maintenant: () => new Date(T0 + min * 60_000), attendre: null, dormir: () => 0, heure: (x) => x, fini: 'rapport' }, () => 0, () => { relances++; return true; });
  return { e, fini, relances, journal: l.join('\n') };
}

describe('cadence run : « No response from API » repris une fois, récidive dite (L1055)', () => {
  it('une fois : la même session est reprise après 1 min, le run finit intégré', () => {
    const r = lancer([NO_RESPONSE]);
    expect(r.e.etat).toBe('integre');
    expect(r.appels).toHaveLength(2);
    expect(valeur(r.appels[1], '--resume')).toBe(valeur(r.appels[0], '--session-id'));
    expect(r.attentes).toEqual([60_000]);
    expect(r.etat.reprises_api?.map((x) => [x.erreur, x.machine, x.essai])).toEqual([[NO_RESPONSE, hostname(), 1]]);
  });

  it('récidive sur la même machine : pas de 2e reprise, la fin du run nomme la machine (réseau ou proxy) et propose une autre machine', () => {
    const r = lancer([NO_RESPONSE, NO_RESPONSE]);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(2);
    expect(r.attentes).toEqual([60_000]);
    expect(r.etat.reprises_api).toHaveLength(1);
    const session = valeur(r.appels[0], '--session-id');
    const dit = `« No response from API » revenu sur ${hostname()} : première erreur à ${heureLocale('2026-12-04T08:00:00.000Z')}, session ${session} relancée à `
      + `${heureLocale('2026-12-04T08:01:00.000Z')}, second échec à ${heureLocale('2026-12-04T08:01:00.000Z')} (0 min après la relance) : `
      + `réseau ou proxy de ${hostname()} à vérifier ; relancer le run sur une autre machine (L1055)`;
    expect(r.etat.detail).toBe(`session ${session} : erreur (« ${NO_RESPONSE} »), code 1 — ${dit}`);
    expect(r.journal).toContain(dit);
    expect(r.journal).toMatch(new RegExp(`cadence run ${r.e.id} : echec[^\\n]*\\n[^\\n]*relancer le run sur une autre machine`)); // la ligne de fin le redit
  });

  it('récidive après une autre coupure : la coupure est reprise, le 2e « No response » ne l\'est pas', () => {
    const r = lancer([NO_RESPONSE, 'API Error: Connection lost mid-response', NO_RESPONSE]);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(3);
    expect(r.etat.reprises_api?.map((x) => x.essai)).toEqual([1, 2]);
    expect(r.etat.detail).toContain('relancer le run sur une autre machine (L1055)');
  });

  it('une reprise « No response » faite sur une autre machine n\'est pas une récidive : celle-ci est reprise', () => {
    const e = { session: 's1', etat: 'travail', detail: '', passes: [{}, {}, {}], // relancée 5 min avant, même session : seule la machine diffère
      reprises_api: [{ quand: '2026-12-03T18:00:00.000Z', machine: `${hostname()}-autre`, erreur: NO_RESPONSE, session: 's1', essai: 1, attente_s: 60, passe: 1, relance: '2026-12-03T18:01:00.000Z' }] };
    const l: string[] = [];
    let relance = '';
    const fini = echecOuReprise(e, { echec: `session s1 : erreur (« ${NO_RESPONSE} »), code 1` },
      { out: (x) => l.push(x), maintenant: () => new Date('2026-12-03T18:06:00.000Z'), attendre: null, dormir: () => 0, heure: (x) => x, fini: 'rapport' },
      () => 0, (c) => { relance = c; return true; });
    expect(fini).toBe(true);
    expect(relance).toContain('reprends le travail');
    expect(e.reprises_api.map((x) => x.machine)).toEqual([`${hostname()}-autre`, hostname()]);
  });

  it('revue r1 (Codex 1) : reprise notée, lanceur arrêté pendant l\'attente, run repris par --reponse : le « No response » suivant est repris, pas une récidive', () => {
    const repo = depot(), { l, out } = io(), h = horloge('2026-12-04T08:00:00Z'), appels: string[][] = [];
    const exec = fauxClaude([NO_RESPONSE, NO_RESPONSE], appels);
    const coupe = () => { throw new Error('lanceur arrêté pendant l\'attente'); };
    const e1 = executerRun({ repo, demande: 'Crée fait.txt', exec, out, maintenant: h.maintenant, attendre: coupe });
    expect(e1.detail).toContain('lanceur arrêté'); // le run rend la main pendant l'attente, sans avoir relancé la session
    expect(appels).toHaveLength(1);
    const e = repondreRun(e1.id, repo, 'reprends', { exec, out, maintenant: h.maintenant, attendre: h.attendre });
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(3); // --reponse, le « No response » repris, le travail
    expect(l.join('\n')).not.toContain('relancer le run sur une autre machine');
    const etat = JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
    expect(etat.reprises_api?.map((x) => x.relance === undefined)).toEqual([true, false]); // la 1re jamais relancée, la 2e relancée
  });

  it('revue r1 (Codex 1) : une reprise notée sans relance ne compte pas ; relancée, elle compte (appel direct)', () => {
    const jamais = apres(5, {});
    expect(jamais.fini).toBe(true);
    expect(jamais.relances).toBe(1);
    expect(jamais.e.etat).toBe('travail');
    const relancee = apres(5, { relance: iso(1) });
    expect(relancee.fini).toBe(false);
    expect(relancee.relances).toBe(0);
    expect(relancee.e.etat).toBe('echec');
  });

  it('revue r1 (Claude 3) : la récidive ne vaut que dans la même session et moins de 60 min après la relance ; au-delà, nouvel incident repris', () => {
    const dedans = apres(60, { relance: iso(1) }); // 59 min après la relance
    expect(dedans.e.etat).toBe('echec');
    expect(dedans.relances).toBe(0);
    const dehors = apres(62, { relance: iso(1) }); // 61 min après
    expect(dehors.e.etat).toBe('travail');
    expect(dehors.relances).toBe(1);
    expect(dehors.e.reprises_api).toHaveLength(2);
    const autreSession = apres(5, { relance: iso(1), session: 's0' });
    expect(autreSession.e.etat).toBe('travail');
    expect(autreSession.relances).toBe(1);
  });

  it('revue r1 (Codex 3) : la ligne de récidive dit la première erreur, la relance, le second échec et le délai depuis la relance', () => {
    const r = apres(40, { relance: iso(1) });
    expect(r.e.detail).toContain(`première erreur à ${iso(0)}, session s1 relancée à ${iso(1)}, second échec à ${iso(40)} (39 min après la relance)`);
    expect(r.journal).toContain(`second échec à ${iso(40)}`);
  });

  it('revue r1 (Claude 2) : le journal d\'une reprise « No response » dit 1/1, celui d\'une coupure 1/2', () => {
    const r = lancer([NO_RESPONSE]);
    expect(r.journal).toContain(`« ${NO_RESPONSE} »`);
    expect(r.journal).toMatch(/No response from API[^\n]*reprise 1\/1 de la session/);
    expect(r.journal).not.toContain('reprise 1/2');
    const c = lancer(['API Error: Connection lost mid-response']);
    expect(c.journal).toContain('reprise 1/2 de la session');
  });

  it('revue r1 (Codex 2) : un 429 (api_error_status et « API Error: 429 » au diagnostic) n\'est jamais repris', () => {
    const r = lancer(['API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your rate limit"}}'], 429);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.attentes).toEqual([]);
    expect(r.etat.reprises_api).toBeUndefined();
  });

  it('un 4xx explicite n\'est jamais repris, même s\'il cite « No response from API » (L1054)', () => {
    const r = lancer(['API Error: 400 {"message":"proxy » No response from API"}']);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
  });
});
