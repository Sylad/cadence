import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Executeur } from '../src/session/claude.js';
import { MARQUEUR } from '../src/rapport.js';
import { erreurApiPassagere } from '../../scripts/reprise-api.mjs';
import { heureLocale } from '../src/run/quota.js';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, git, horloge, io } from './run-outils.js';

// L1050 : le 03-12, trois runs rendus en « echec » sur mini-blue en 30 min par « API Error: No response from API (waited 3m, then 10m on the retry) », alors que
// le travail était là (L1034 : 45 fichiers écrits, non commités). Le run reprend la même session (--resume) après une attente, deux fois au plus ; l'état dit
// chaque reprise, la machine et l'heure de l'erreur ; au-delà, il rend comme avant.
const NO_RESPONSE = 'API Error: No response from API (waited 3m, then 10m on the retry)', COUPURE = 'API Error: Connection lost mid-response';
const ligne = (o: object) => JSON.stringify(o);
const assistant = (id: string, text: string) => ligne({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text }] } });
const resultat = (session: string, result: string, erreur: boolean) => ligne({ type: 'result', subtype: 'success', is_error: erreur, session_id: session, total_cost_usd: 0.5, result });
const valeur = (args: string[], nom: string) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : undefined);

/** `erreur` : texte du result en erreur ; `statut` : api_error_status du result (L1050 r2) ; `diagnostic` : le dernier message de l'assistant (par défaut le texte
 * de l'erreur) ; `succes` : le result n'est pas en erreur (is_error faux), seul le code de sortie l'est. */
type Tour = 'erreur' | 'travail' | { erreur: string; statut?: number; diagnostic?: string; succes?: true };
/** Un faux claude en stream-json : chaque appel joue un tour. `erreur` : la session commite avant.txt (au 1er appel seulement), écrit nc.txt sans le commiter,
 * puis s'arrête sur l'erreur d'API (code 1) ; `travail` : elle note ce qu'elle trouve en reprenant (nc.txt, commits de avant.txt), commite et rend son rapport marqué. */
function lancer(tours: Tour[]) {
  const repo = depot(), { l, out } = io(), h = horloge('2026-12-03T15:12:00Z'), appels: string[][] = [], trouve: { nc: string | null; avant: number }[] = [];
  const exec: Executeur = (args, o) => {
    appels.push(args);
    const id = valeur(args, '--session-id') ?? valeur(args, '--resume') ?? '?', t = tours[appels.length - 1];
    if (t === 'travail') {
      const nc = join(o.cwd!, 'nc.txt');
      trouve.push({ nc: existsSync(nc) ? readFileSync(nc, 'utf8') : null, avant: git(o.cwd!, 'log', '--oneline').split('\n').filter((x) => x.endsWith('ajoute avant.txt')).length });
      commite('fait.txt')(o.cwd!);
      return { stdout: [assistant(`m${appels.length}`, `${MARQUEUR}\nfait.txt commité.`), resultat(id, 'fini', false)].join('\n'), code: 0 };
    }
    if (appels.length === 1) commite('avant.txt')(o.cwd!); // un commit fait avant l'erreur (vécu L277 r2)
    writeFileSync(join(o.cwd!, 'nc.txt'), `écrit au tour ${appels.length}, non commité`); // du travail non commité (vécu L1034)
    const x = typeof t === 'object' ? t : { erreur: NO_RESPONSE };
    const fin = ligne({ type: 'result', subtype: 'success', is_error: !x.succes, session_id: id, total_cost_usd: 0.5, result: x.erreur, ...(x.statut ? { api_error_status: x.statut } : {}) });
    return { stdout: [assistant(`m${appels.length}`, 'J\'écris nc.txt.'), assistant(`e${appels.length}`, x.diagnostic ?? x.erreur), fin].join('\n'), code: 1 };
  };
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out, maintenant: h.maintenant, attendre: h.attendre });
  return { repo, e, etat: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, journal: l.join('\n'), appels, attentes: h.attentes, trouve };
}

describe('cadence run : erreur d\'API passagère (L1050)', () => {
  it('« No response from API » puis réussite à la reprise : la même session est reprise après une attente, le run finit intégré, l\'état dit la reprise, la machine et l\'heure', () => {
    const r = lancer(['erreur', 'travail']);
    expect(r.e.etat).toBe('integre');
    expect(r.etat.etat).toBe('integre');
    expect(r.appels).toHaveLength(2);
    const session = valeur(r.appels[0], '--session-id')!;
    expect(session).toBe(r.etat.session);
    expect(valeur(r.appels[1], '--resume')).toBe(session); // la même session, pas une neuve
    expect(valeur(r.appels[1], '--session-id')).toBeUndefined();
    expect(valeur(r.appels[1], '--model')).toBe('opus');
    expect(valeur(r.appels[1], '-p')).toMatch(/erreur d'API passagère .*No response from API.*reprends le travail là où tu t'étais arrêté/s);
    expect(valeur(r.appels[1], '-p')).toContain(MARQUEUR);
    expect(r.attentes).toEqual([60_000]);
    expect(r.etat.reprises_api).toEqual([{ quand: '2026-12-03T15:12:00.000Z', machine: hostname(), erreur: NO_RESPONSE, session, essai: 1, attente_s: 60, passe: 1,
      relance: '2026-12-03T15:13:00.000Z' }]); // L1055 r1 : l'heure de la relance, après l'attente d'1 min
    const dit = `erreur d'API passagère (« ${NO_RESPONSE} ») sur ${hostname()} à ${heureLocale('2026-12-03T15:12:00.000Z')} : reprise 1/1 de la session ${session} après 1 min (L1050)`;
    expect(r.journal).toContain(dit);
    expect(r.etat.detail).toContain(dit); // la fin intégrée le redit, là où le lead lit le run
    expect(r.etat.passes?.map((p) => p.quoi)).toEqual(['travail', 'reprise']);
    expect(git(r.repo, 'log', '--oneline', '-1')).toMatch(/ajoute fait.txt/);
    // revue r2 (Codex 5) : la reprise trouve le travail de la 1re passe tel quel : le fichier non commité intact, le commit déjà fait, une seule fois
    expect(r.trouve).toEqual([{ nc: 'écrit au tour 1, non commité', avant: 1 }]);
    expect(git(r.repo, 'log', '--oneline').split('\n').filter((x) => x.endsWith('ajoute avant.txt'))).toHaveLength(1);
  });

  it('deux erreurs puis réussite : deux reprises, la seconde après 5 min, intégré', () => {
    const r = lancer(['erreur', { erreur: COUPURE }, 'travail']); // L1055 : un 2e « No response from API » n'est plus repris, la 2e erreur est une coupure
    expect(r.e.etat).toBe('integre');
    expect(r.attentes).toEqual([60_000, 300_000]);
    expect(r.etat.reprises_api?.map((x) => [x.essai, x.quand, x.passe])).toEqual([[1, '2026-12-03T15:12:00.000Z', 1], [2, '2026-12-03T15:13:00.000Z', 2]]);
    const session = valeur(r.appels[0], '--session-id');
    expect(r.appels.slice(1).map((a) => valeur(a, '--resume'))).toEqual([session, session]);
  });

  it('au-delà de deux reprises : le run rend en échec comme avant, avec l\'erreur citée et les reprises dans l\'état', () => {
    const r = lancer([{ erreur: COUPURE }, { erreur: COUPURE }, { erreur: COUPURE }, 'travail']); // L1055 : « No response from API » n'est repris qu'une fois
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(3);
    expect(r.etat.reprises_api).toHaveLength(2);
    expect(r.etat.detail).toMatch(/^session .* : erreur \(« API Error: Connection lost mid-response »\), code 1 — erreur d'API encore là après 2 reprises/);
    expect(r.journal).toMatch(/worktree gardé/);
  });

  it('une erreur qui ne passe pas (401, échec ordinaire) : échec du premier coup, aucune reprise', () => {
    const r = lancer([{ erreur: 'API Error: 401 {"type":"error","error":{"type":"authentication_error"}}' }, 'travail']);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.attentes).toEqual([]);
    expect(r.etat.reprises_api).toBeUndefined();
  });

  it('erreurs reconnues passagères : pas de réponse, connexion, délai, 5xx, surcharge ; jamais une 4xx ni un texte qui en parle sans erreur', () => {
    for (const t of [NO_RESPONSE, 'API Error: Connection error.', 'API Error: Request timed out.', 'API Error: 500 {"type":"error"}', 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}', 'API Error: Overloaded'])
      expect(erreurApiPassagere(`session s : erreur (« ${t} »), code 1`)).toBe(t);
    for (const t of ['API Error: 400 {"type":"invalid_request_error"}', 'API Error: 401 authentication_error', 'error_max_turns', 'No response from API dans la doc'])
      expect(erreurApiPassagere(t)).toBeNull();
  });

  it('revue r2 (Codex 1) : « Connection lost mid-response » (coupure ECONNRESET) est passagère : la même session est reprise', () => {
    for (const t of ['API Error: Connection lost mid-response', 'Connection lost mid-response'])
      expect(erreurApiPassagere(`session s : erreur (« ${t} »), code 1`)).toBe(t);
    const r = lancer([{ erreur: 'API Error: Connection lost mid-response' }, 'travail']);
    expect(r.e.etat).toBe('integre');
    expect(r.etat.reprises_api?.map((x) => x.erreur)).toEqual(['API Error: Connection lost mid-response']);
  });

  it('revue r2 (Codex 2) : une surcharge 529 dite par api_error_status, texte du result vide et diagnostic dans un événement assistant, est reprise', () => {
    const diag = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';
    const r = lancer([{ erreur: '', statut: 529, diagnostic: diag }, 'travail']);
    expect(r.e.etat).toBe('integre');
    expect(r.appels).toHaveLength(2);
    expect(r.etat.reprises_api?.map((x) => x.erreur)).toEqual(['API Error: 529']);
  });

  it('revue r2 (Codex 2) : le statut décide d\'abord : 500, 502, 503, 504, 529 passagers ; 400, 401, 403, 429 jamais, quel que soit le texte (L1055 r1 : 429 retiré)', () => {
    for (const s of [500, 502, 503, 504, 529]) expect(erreurApiPassagere('session s : erreur, code 1', s)).toBe(`API Error: ${s}`);
    expect(erreurApiPassagere('session s : erreur (« API Error: 503 Service Unavailable »), code 1', 503)).toBe('API Error: 503 Service Unavailable');
    for (const s of [400, 401, 403, 429]) {
      expect(erreurApiPassagere('session s : erreur (« API Error: No response from API »), code 1', s)).toBeNull();
      expect(erreurApiPassagere(`session s : erreur (« API Error: ${s} {"message":"upstream overloaded"} »), code 1`, s)).toBeNull();
    }
    const r = lancer([{ erreur: 'API Error: 400 {"type":"invalid_request_error","message":"model overloaded"}', statut: 400 }, 'travail']);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
  });

  it('revue r2 (Codex 3) : sans statut, une 4xx dont le corps parle de surcharge n\'est pas passagère', () => {
    expect(erreurApiPassagere('session s : erreur (« API Error: 400 {"message":"upstream overloaded"} »), code 1')).toBeNull();
    expect(erreurApiPassagere('session s : erreur (« API Error: Overloaded »), code 1')).toBe('API Error: Overloaded');
  });

  it('revue r2 (Claude 3) : l\'erreur est cherchée dans le diagnostic de l\'échec, jamais dans le texte final du modèle', () => {
    // un rapport qui cite « API Error: 503 », result non en erreur, seul le code de sortie l'est : échec ordinaire, aucune reprise
    const rapport = 'J\'ai corrigé le cas « API Error: 503 » dans reprise-api.mjs.';
    const r = lancer([{ erreur: rapport, succes: true }, 'travail']);
    expect(r.e.etat).toBe('echec');
    expect(r.appels).toHaveLength(1);
    expect(r.etat.reprises_api).toBeUndefined();
    expect(r.etat.detail).not.toContain('API Error');
    // le même texte, porté par le result en erreur (donc cité dans le diagnostic), est repris
    const d = lancer([{ erreur: 'API Error: 503 Service Unavailable' }, 'travail']);
    expect(d.e.etat).toBe('integre');
  });
});
