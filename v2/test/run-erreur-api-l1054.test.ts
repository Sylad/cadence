import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lire, type Executeur } from '../src/session/claude.js';
import { MARQUEUR } from '../src/rapport.js';
import { erreurApiPassagere } from '../../scripts/reprise-api.mjs';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, horloge, io } from './run-outils.js';

// L1054, suite de L1053 (revue Codex) : un 4xx explicite, où qu'il soit dans le diagnostic, exclut la reprise, même quand son corps cite « Connection lost »
// après un » (LIGNES en fait une ligne à part) ; le chemin testé est celui d'un result is_error (diagnostic tiré du result), pas seulement d'une session sans result.
const QUATRE_CENTS = 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"le proxy a dit » Connection lost before a response was produced"}}';
const ligne = (o: object) => JSON.stringify(o);
const assistant = (id: string, text: string) => ligne({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text }] } });
const resultat = (session: string, result: string, erreur: boolean) => ligne({ type: 'result', subtype: 'success', is_error: erreur, session_id: session, total_cost_usd: 0.5, result });
const valeur = (args: string[], nom: string) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : undefined);

/** Un faux claude : le 1er appel finit sur un result is_error de texte `erreur`, les suivants finissent le travail. */
function lancer(erreur: string) {
  const repo = depot(), { out } = io(), h = horloge('2026-12-04T08:00:00Z'), appels: string[][] = [];
  const exec: Executeur = (args, o) => {
    appels.push(args);
    const id = valeur(args, '--session-id') ?? valeur(args, '--resume') ?? '?';
    if (appels.length === 1) return { stdout: [assistant('m1', 'J\'écris.'), resultat(id, erreur, true)].join('\n'), code: 1 };
    commite('fait.txt')(o.cwd!);
    return { stdout: [assistant(`m${appels.length}`, `${MARQUEUR}\nfait.txt commité.`), resultat(id, 'fini', false)].join('\n'), code: 0 };
  };
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out, maintenant: h.maintenant, attendre: h.attendre });
  return { e, etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, appels };
}

describe('cadence run : un 4xx explicite n\'est jamais repris (L1054)', () => {
  it('erreurApiPassagere : un 400 dont le corps cite « Connection lost » après un » n\'est pas passagère, où que soit le 4xx', () => {
    expect(erreurApiPassagere(`session s : erreur (« ${QUATRE_CENTS} »), code 1`)).toBeNull();
    expect(erreurApiPassagere('session s : erreur (« Connection lost » puis « API Error: 401 Unauthorized »), code 1')).toBeNull();
    expect(erreurApiPassagere('session s : erreur (« API Error: 403 » » API Error: 503 Service Unavailable), code 1')).toBeNull();
    // un 4xx cité sans « API Error: » devant (un nombre du texte) n'exclut rien
    expect(erreurApiPassagere('session s : erreur (« Connection lost after 404 ms »), code 1')).toBe('Connection lost after 404 ms');
  });

  it('lire() : le diagnostic d\'un result is_error est le détail de l\'échec, qui cite le result', () => {
    const r = lire({ stdout: [assistant('m1', 'J\'écris.'), resultat('s1', QUATRE_CENTS, true)].join('\n'), code: 1 });
    expect(r.diagnostic).toBeUndefined();
    expect(r.echec).toBe(`session s1 : erreur (« ${QUATRE_CENTS} »), code 1`);
  });

  it('chemin result is_error : le 400 qui cite « Connection lost » rend le run en échec du premier coup, sans reprise', () => {
    const r = lancer(QUATRE_CENTS);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
    expect(r.etat.detail).toContain('API Error: 400');
  });

  it('chemin result is_error : « Connection lost » seul reste repris (la même session), le run finit intégré', () => {
    const r = lancer('API Error: Connection lost before a response was produced');
    expect(r.e.etat).toBe('integre');
    expect(r.appels).toHaveLength(2);
    expect(valeur(r.appels[1], '--resume')).toBe(valeur(r.appels[0], '--session-id'));
    expect(r.etat.reprises_api?.map((x) => x.erreur)).toEqual(['API Error: Connection lost before a response was produced']);
  });
});
