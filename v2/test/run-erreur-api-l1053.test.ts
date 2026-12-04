import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lire, type Executeur } from '../src/session/claude.js';
import { MARQUEUR } from '../src/rapport.js';
import { erreurApiPassagere } from '../../scripts/reprise-api.mjs';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, horloge, io } from './run-outils.js';

// L1053 : (1) « API Error: Connection lost before a response was produced » est passagère, comme tout « Connection lost … » ; (2) une session arrêtée sans
// result (SIGTERM, délai) n'est jamais reprise sur le texte du modèle : le diagnostic lu pour la reprise est l'arrêt seul, le détail garde le dernier message.
const PERDUE = 'API Error: Connection lost before a response was produced';
const ligne = (o: object) => JSON.stringify(o);
const assistant = (id: string, text: string) => ligne({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text }] } });
const resultat = (session: string, result: string, erreur: boolean) => ligne({ type: 'result', subtype: 'success', is_error: erreur, session_id: session, total_cost_usd: 0.5, result });
const valeur = (args: string[], nom: string) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : undefined);

type Sortie = ReturnType<Executeur>;
/** Un faux claude : le 1er appel rend `premier(id)`, les suivants finissent le travail (commit et rapport marqué). */
function lancer(premier: (id: string) => Sortie) {
  const repo = depot(), { l, out } = io(), h = horloge('2026-12-03T17:00:00Z'), appels: string[][] = [];
  const exec: Executeur = (args, o) => {
    appels.push(args);
    const id = valeur(args, '--session-id') ?? valeur(args, '--resume') ?? '?';
    if (appels.length === 1) return premier(id);
    commite('fait.txt')(o.cwd!);
    return { stdout: [assistant(`m${appels.length}`, `${MARQUEUR}\nfait.txt commité.`), resultat(id, 'fini', false)].join('\n'), code: 0 };
  };
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out, maintenant: h.maintenant, attendre: h.attendre });
  return { e, etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, journal: l.join('\n'), appels };
}

describe('cadence run : erreur d\'API passagère, suite (L1053)', () => {
  it('« API Error: Connection lost before a response was produced » est passagère : la même session est reprise', () => {
    expect(erreurApiPassagere(`session s : erreur (« ${PERDUE} »), code 1`)).toBe(PERDUE);
    const r = lancer((id) => ({ stdout: [assistant('m1', 'J\'écris.'), assistant('e1', PERDUE), resultat(id, PERDUE, true)].join('\n'), code: 1 }));
    expect(r.e.etat).toBe('integre');
    expect(r.appels).toHaveLength(2);
    expect(valeur(r.appels[1], '--resume')).toBe(valeur(r.appels[0], '--session-id'));
    expect(r.etat.reprises_api?.map((x) => x.erreur)).toEqual([PERDUE]);
  });

  it('« Connection lost » entier, sans préfixe ni suite connue, est passagère ; un 4xx qui en parle ne l\'est pas', () => {
    for (const t of ['Connection lost before a response was produced', 'Connection lost', 'API Error: Connection lost (ECONNRESET)'])
      expect(erreurApiPassagere(`session s : erreur (« ${t} »), code 1`)).toBe(t);
    expect(erreurApiPassagere(`session s : erreur (« ${PERDUE} »), code 1`, 401)).toBeNull();
  });

  it('session arrêtée par SIGTERM sans result, dernier message du modèle « API Error: … » : aucune reprise, le détail garde le message', () => {
    const r = lancer(() => ({ stdout: assistant('m1', 'Le journal dit : API Error: 503 Service Unavailable'), code: 143, erreur: 'SIGTERM' }));
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
    expect(r.etat.detail).toMatch(/^session arrêtée avant son result \(SIGTERM\) ; dernier message : Le journal dit : API Error: 503/);
  });

  it('session arrêtée par le délai sans result, dernier message du modèle « API Error: No response from API » : aucune reprise', () => {
    const r = lancer(() => ({ stdout: assistant('m1', 'API Error: No response from API (waited 3m, then 10m on the retry)'), code: 1, erreur: 'spawnSync bash ETIMEDOUT', delaiMs: 1000 }));
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
  });

  it('sortie illisible sans result ni message : la fin de la sortie (« API Error: 529 … ») n\'est pas lue pour une reprise', () => {
    const r = lancer(() => ({ stdout: 'API Error: 529 Overloaded', code: 1 }));
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.detail).toBe('sortie illisible (code 1) : API Error: 529 Overloaded');
  });

  it('lire() : sans result, le diagnostic est l\'arrêt seul, sans le texte du modèle ni la sortie', () => {
    expect(lire({ stdout: assistant('m1', PERDUE), code: 143, erreur: 'SIGTERM' })).toMatchObject({ diagnostic: 'session arrêtée avant son result (SIGTERM)', echec: `session arrêtée avant son result (SIGTERM) ; dernier message : ${PERDUE}` });
    expect(lire({ stdout: PERDUE, code: 1 })).toMatchObject({ diagnostic: 'sortie illisible (code 1)', echec: `sortie illisible (code 1) : ${PERDUE}` });
  });
});
