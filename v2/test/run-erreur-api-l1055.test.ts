import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { Executeur } from '../src/bench/bras.js';
import { MARQUEUR } from '../src/rapport.js';
import { echecOuReprise } from '../../scripts/reprise-api.mjs';
import { heureLocale } from '../src/run/quota.js';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, horloge, io } from './run-outils.js';

// L1055 : « API Error: No response from API (waited 3m, then 10m on the retry) » (6 runs coupés sur mini-blue le 03-12, dont warhammer40k L282 après 0,34 $)
// est repris une fois, la même session, comme une coupure passagère ; revenu sur la même machine, la fin du run le dit (réseau ou proxy de la machine) et
// propose une autre machine, sans 2e reprise. Un 4xx explicite n'est jamais repris (L1054).
const NO_RESPONSE = 'API Error: No response from API (waited 3m, then 10m on the retry)';
const ligne = (o: object) => JSON.stringify(o);
const assistant = (id: string, text: string) => ligne({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text }] } });
const resultat = (session: string, result: string, erreur: boolean) => ligne({ type: 'result', subtype: 'success', is_error: erreur, session_id: session, total_cost_usd: 0.5, result });
const valeur = (args: string[], nom: string) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : undefined);

/** Un faux claude : chaque appel finit sur l'erreur de `erreurs` à son rang (result is_error, code 1) ; au-delà, il commite fait.txt et rend son rapport. */
function lancer(erreurs: string[]) {
  const repo = depot(), { l, out } = io(), h = horloge('2026-12-04T08:00:00Z'), appels: string[][] = [];
  const exec: Executeur = (args, o) => {
    appels.push(args);
    const id = valeur(args, '--session-id') ?? valeur(args, '--resume') ?? '?', erreur = erreurs[appels.length - 1];
    if (erreur) return { stdout: [assistant(`m${appels.length}`, 'J\'écris.'), resultat(id, erreur, true)].join('\n'), code: 1 };
    commite('fait.txt')(o.cwd!);
    return { stdout: [assistant(`m${appels.length}`, `${MARQUEUR}\nfait.txt commité.`), resultat(id, 'fini', false)].join('\n'), code: 0 };
  };
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out, maintenant: h.maintenant, attendre: h.attendre });
  return { e, etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, journal: l.join('\n'), appels, attentes: h.attentes };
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
    const dit = `« No response from API » revenu sur ${hostname()} après la reprise de ${heureLocale('2026-12-04T08:00:00.000Z')} (la session ${session} reprise une fois) : `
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
    const e = { session: 's1', etat: 'travail', detail: '', passes: [{}, {}, {}],
      reprises_api: [{ quand: '2026-12-03T18:00:00.000Z', machine: `${hostname()}-autre`, erreur: NO_RESPONSE, session: 's1', essai: 1, attente_s: 60, passe: 1 }] };
    const l: string[] = [];
    let relance = '';
    const fini = echecOuReprise(e, { echec: `session s1 : erreur (« ${NO_RESPONSE} »), code 1` }, { out: (x) => l.push(x), attendre: null, dormir: () => 0, heure: (x) => x, fini: 'rapport' },
      () => 0, (c) => { relance = c; return true; });
    expect(fini).toBe(true);
    expect(relance).toContain('reprends le travail');
    expect(e.reprises_api.map((x) => x.machine)).toEqual([`${hostname()}-autre`, hostname()]);
  });

  it('un 4xx explicite n\'est jamais repris, même s\'il cite « No response from API » (L1054)', () => {
    const r = lancer(['API Error: 400 {"message":"proxy » No response from API"}']);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
  });
});
