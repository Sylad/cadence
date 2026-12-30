import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Executeur } from '../src/session/claude.js';
import { cmdRun } from '../src/run/cli.js';
import { heureLocale, reconnaitreQuota } from '../src/run/quota.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { tourQuotaRunLines } from '../../src/lead/quota-tour.js';
import { commite, depot, git, horloge, io } from './run-outils.js';

// L1275 (ticket #101) : une session arrêtée par une limite d'usage dont le dernier message est un rapport du modèle (« The usage limit was reached… »), pas
// la ligne du CLI « You've hit your … ». L'état se lit dans un champ fixe, le dernier événement rate_limit_event du flux, jamais dans les mots du rapport.
// Source : v2/test/fixtures/flux-attente-tache-de-fond-2.1.293.jsonl, vraie sortie de claude -p (Claude Code 2.1.293), avec son vrai rate_limit_event
// (« allowed », seven_day, resetsAt en secondes). Le dépôt n'a aucune capture d'un vrai rejet : `status`, `rateLimitType` et `resetsAt` y sont changés ici,
// et la phrase du ticket remplace celle du dernier message. Tout le reste du flux est celui de la capture.
const CAPTURE = readFileSync(join(import.meta.dirname, 'fixtures', 'flux-attente-tache-de-fond-2.1.293.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Ev);
interface Ev { type: string; subtype?: string; result?: string; is_error?: boolean; api_error_status?: number; message?: { content: { type: string; text?: string }[] }; rate_limit_info?: Record<string, unknown> }
const RAPPORT = 'The usage limit was reached before I could finish: the tests are not written yet.';
const RESET = '2026-11-11T19:00:00.000Z'; // 3 h après l'horloge simulée (11-11 16:00 UTC)
const s = (iso: string) => Date.parse(iso) / 1000;
const REJET = { status: 'rejected', rateLimitType: 'five_hour', resetsAt: s(RESET) };

/** La capture, son rate_limit_event changé (null : retiré), son dernier message et son dernier result aussi ; `suivants` : d'autres événements de limite après. */
function flux(limite: Record<string, unknown> | null, texte = RAPPORT, fin: Partial<Ev> = {}, suivants: Record<string, unknown>[] = []): string {
  const evs = structuredClone(CAPTURE), dernier = evs.findLastIndex((e) => e.type === 'result'), i = evs.findIndex((e) => e.type === 'rate_limit_event');
  const evenement = (x: Record<string, unknown>) => ({ ...CAPTURE[i], rate_limit_info: { ...CAPTURE[i].rate_limit_info, ...x } });
  evs.slice(0, dernier).findLast((e) => e.type === 'assistant')!.message!.content = [{ type: 'text', text: texte }];
  Object.assign(evs[dernier], { result: texte }, fin);
  evs.splice(dernier, 0, ...suivants.map(evenement));
  evs.splice(i, 1, ...(limite ? [evenement(limite)] : []));
  return evs.map((e) => JSON.stringify(e)).join('\n');
}
type Pas = { stdout: string; code?: number } | ((cwd: string) => void);
type Appels = string[][];
const claude = (pas: Pas[], appels: Appels = []): Executeur => (args, o) => {
  appels.push(args);
  const p = pas.shift()!;
  if (typeof p !== 'function') return { code: 0, ...p };
  p(o.cwd);
  return { stdout: flux(null, '=== FINI ===\nfait'), code: 0 };
};
const arg = (a: string[], nom: string) => a[a.indexOf(nom) + 1];
const SESSION = 'e4e9732e-b2c0-4da2-83f5-8a01af4a3c8f'; // celle de la capture

describe('cadence run : limite d\'usage dite par un rapport du modèle (L1275)', () => {
  it('la capture non changée (allowed) n\'est pas un quota ; un rejet l\'est, avec sa limite et son heure', () => {
    const repo = depot(), { l, out } = io();
    const intacte = executerRun({ repo, demande: 'x', exec: claude([{ stdout: CAPTURE.map((e) => JSON.stringify(e)).join('\n') }]), out, ...horloge() });
    expect(intacte.etat).toBe('sans-commit');
    const e = executerRun({ repo, demande: 'y', exec: claude([{ stdout: flux(REJET) }]), out, maintenant: horloge().maintenant, attendre: null });
    expect(e).toMatchObject({ etat: 'quota', session: SESSION, quota: { limite: '5h', reprise: RESET, texte: RAPPORT } });
    expect(e.detail).toBe(`limite de 5 h atteinte ; reprise seule après ${heureLocale(RESET)} (« ${RAPPORT} », lu dans l'événement rate_limit_event : rejected, five_hour)`
      + ` ; pour reprendre avant : cadence run --reponse ${e.id} "reprends" (refusé tant qu'un processus attend : cadence run --liste donne son pid)`);
    expect(JSON.parse(readFileSync(e.fichier, 'utf8'))).toMatchObject({ etat: 'quota', quota: { limite: '5h', reprise: RESET } });
    expect(e.rapport).toBeUndefined(); // ce n'est pas le rapport du travail
    expect(l.join('\n')).toContain(`dernier message avant l'arrêt (travail non fini) : ${RAPPORT}`);
  });

  it('le run attend l\'heure de l\'événement, reprend LA MÊME session et intègre', () => {
    const repo = depot(), appels: Appels = [], h = horloge();
    const e = executerRun({ repo, demande: 'x', exec: claude([{ stdout: flux(REJET) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(arg(appels[1], '--resume')).toBe(SESSION);
    expect(arg(appels[1], '-p')).toMatch(/quota est revenu/);
    expect(h.maintenant().getTime() - Date.parse(RESET)).toBeGreaterThanOrEqual(0);
    expect(h.maintenant().getTime() - Date.parse(RESET)).toBeLessThan(10 * 60_000);
    expect(git(repo, 'log', '--oneline', '-1')).toMatch(/ajoute fait.txt/);
  });

  it('les mots du rapport ne décident de rien : reformulé ou en français, un rejet reste un quota ; sans rejet, la phrase seule n\'en est pas un', () => {
    for (const texte of ['I had to stop: the account ran out of usage.', 'La limite d\'usage est atteinte, je m\'arrête là.', 'Corrigé `The usage limit was reached` dans result.ts.', RAPPORT]) {
      const lancer = (x: Record<string, unknown> | null) => executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(x, texte) }]), out: () => {}, maintenant: horloge().maintenant, attendre: null }).etat;
      expect([texte, lancer(REJET), lancer(null), lancer({ status: 'allowed_warning' })]).toEqual([texte, 'quota', 'sans-commit', 'sans-commit']);
    }
  });

  it('le DERNIER événement décide : rejeté puis de nouveau permis, pas de quota ; permis puis rejeté, quota', () => {
    const lancer = (a: Record<string, unknown>, b: Record<string, unknown>) => executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(a, RAPPORT, {}, [b]) }]), out: () => {}, maintenant: horloge().maintenant, attendre: null }).etat;
    expect(lancer(REJET, { status: 'allowed' })).toBe('sans-commit');
    expect(lancer({ status: 'allowed' }, REJET)).toBe('quota');
  });

  it('pas un quota malgré un rejet : travail rendu (rapport marqué), dépassement payé, erreur 5xx, max_turns, session tuée avant son result', () => {
    const lancer = (stdout: string, code = 0) => executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout, code }]), out: () => {}, maintenant: horloge().maintenant, attendre: null });
    expect(lancer(flux(REJET, `=== FINI ===\n${RAPPORT}`)).etat).toBe('sans-commit');
    expect(lancer(flux({ ...REJET, isUsingOverage: true })).etat).toBe('sans-commit');
    expect(lancer(flux(REJET, 'API Error: 500 x', { is_error: true, api_error_status: 500 }), 1)).toMatchObject({ etat: 'echec' });
    const tours = lancer(flux(REJET, RAPPORT, { is_error: true, subtype: 'error_max_turns' }), 1);
    expect(tours).toMatchObject({ etat: 'echec', detail: expect.stringContaining('error_max_turns') });
    const coupee = flux(REJET).split('\n').filter((l) => (JSON.parse(l) as Ev).type !== 'result').join('\n');
    expect(lancer(coupee, 143)).toMatchObject({ etat: 'echec', detail: expect.stringContaining('session arrêtée avant son result (code 143)') });
  });

  it('un rapport marqué rendu en erreur (429) est un quota ; un travail marqué et commité s\'intègre malgré le rejet', () => {
    const erreur = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(REJET, '=== FINI ===\nx', { is_error: true, api_error_status: 429 }), code: 1 }]), out: () => {}, maintenant: horloge().maintenant, attendre: null });
    expect(erreur.etat).toBe('quota');
    const exec: Executeur = (_, o) => { commite('fait.txt')(o.cwd); return { stdout: flux(REJET, '=== FINI ===\nfait'), code: 0 }; };
    expect(executerRun({ repo: depot(), demande: 'x', exec, out: () => {}, ...horloge() }).etat).toBe('integre');
  });

  it('limite Opus (seven_day_opus) : bascule sur fable dans la même session, sans attendre', () => {
    const appels: Appels = [], h = horloge();
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux({ ...REJET, rateLimitType: 'seven_day_opus' }) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect(e).toMatchObject({ etat: 'integre', modele: 'fable' });
    expect(h.attentes).toEqual([]);
    expect(appels.map((a) => arg(a, '--model'))).toEqual(['opus', 'fable']);
    expect(arg(appels[1], '--resume')).toBe(SESSION);
  });

  it('pendant la correction de la porte et après --reponse : même reconnaissance', () => {
    const corrige = executerRun({ repo: depot(), demande: 'x', exec: claude([commite('autre.txt'), { stdout: flux(REJET) }, commite('fait.txt')]), out: () => {}, ...horloge() });
    expect(corrige.etat).toBe('integre');
    const repo = depot(), exec = claude([{ stdout: flux(REJET) }, { stdout: flux({ ...REJET, rateLimitType: 'seven_day' }) }, commite('fait.txt')]);
    const o = { exec, out: () => {}, maintenant: horloge().maintenant, attendre: null };
    const e = executerRun({ repo, demande: 'x', ...o });
    expect(repondreRun(e.id, repo, 'reprends', o)).toMatchObject({ etat: 'quota', quota: { limite: 'hebdo' } }); // la commande que le détail conseille
    expect(repondreRun(e.id, repo, 'reprends', o).etat).toBe('integre');
  });

  it('un état changé pendant l\'attente (--reponse ailleurs) : la session n\'est pas relancée', () => {
    const appels: Appels = [], h = horloge(); let fichier = '';
    const exec: Executeur = (args, o) => { fichier = `${o.cwd}.json`; appels.push(args); return { stdout: flux(REJET), code: 0 }; };
    const attendre = (ms: number) => { h.attendre(ms); writeFileSync(fichier, JSON.stringify({ ...JSON.parse(readFileSync(fichier, 'utf8')) as Etat, etat: 'en-cours', quota: undefined })); };
    expect(executerRun({ repo: depot(), demande: 'x', exec, out: () => {}, maintenant: h.maintenant, attendre }).etat).toBe('en-cours');
    expect(appels).toHaveLength(1);
  });

  it('deux projets voisins de même nom (« projet ») : seul celui dont le flux est rejeté est en quota, et le tour n\'attribue pas son run à l\'autre', () => {
    const [a, b] = [depot(), depot()], o = { out: () => {}, maintenant: horloge().maintenant, attendre: null };
    const ea = executerRun({ repo: a, demande: 'x', lot: 'L11', exec: claude([{ stdout: flux(REJET) }]), ...o });
    const eb = executerRun({ repo: b, demande: 'x', lot: 'L118', exec: claude([{ stdout: flux({ status: 'allowed' }) }]), ...o });
    expect([basename(a), ea.etat, eb.etat]).toEqual([basename(b), 'quota', 'sans-commit']);
    expect(tourQuotaRunLines([a, b])).toEqual(tourQuotaRunLines([a]));
    expect([tourQuotaRunLines([a]).length, tourQuotaRunLines([b])]).toEqual([1, []]);
  });

  it('type que cadence ne connaît pas, heure absente : « type inconnu », dit pareil par --liste et lead tour, avec une commande de reprise entière', async () => {
    const repo = depot(), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: claude([{ stdout: flux({ status: 'rejected', rateLimitType: 'seven_day_sonnet', resetsAt: undefined }) }]), out: () => {}, ...horloge() });
    const raison = 'heure de remise à zéro absente de l\'événement rate_limit_event';
    expect(e).toMatchObject({ etat: 'quota', quota: { limite: 'inconnue', reprise: null, raison } });
    expect(e.detail).toContain('rejected, seven_day_sonnet');
    await cmdRun(['--liste'], { cwd: repo, env: {}, out, err: out, now: () => new Date() });
    expect(l.join('\n')).toContain(`· limite d'usage (type inconnu), ${raison} : reprendre : cadence run --reponse ${e.id} "reprends"`);
    expect(tourQuotaRunLines([repo]).join('\n')).toContain(`${e.id} · limite d'usage (type inconnu) · ${raison} · reprendre : cadence run --reponse ${e.id} "reprends"`);
  });
});

describe('reconnaitreQuota : le champ fixe et la ligne du CLI (L1275)', () => {
  const MAINTENANT = new Date('2026-11-11T16:00:00Z');
  const lu = (info: Record<string, unknown>, resultat = RAPPORT) => reconnaitreQuota(resultat, MAINTENANT, { stdout: flux(info, resultat), session: SESSION, echec: null, messages: [] });
  it('heure passée : maintenant ; au-delà de la borne de sa limite (ou en ms) : pas de reprise seule, la raison dite', () => {
    expect(lu({ ...REJET, resetsAt: s('2026-11-11T09:00:00Z') })?.reprise).toBe(MAINTENANT.toISOString());
    expect(lu({ ...REJET, resetsAt: s('2026-11-12T12:30:00Z') })).toMatchObject({ reprise: null, raison: 'remise à zéro lue dans 20,5 h, au-delà des 5 h d\'une limite de 5 h : lecture rejetée' });
    expect(lu({ ...REJET, rateLimitType: 'seven_day', resetsAt: Date.parse(RESET) })).toMatchObject({ limite: 'hebdo', reprise: null, raison: expect.stringContaining('au-delà des 7 j d\'une limite hebdo') });
    expect(lu({ ...REJET, resetsAt: '19:00' })).toMatchObject({ reprise: null, raison: 'heure de remise à zéro absente de l\'événement rate_limit_event' });
  });
  it('la ligne du CLI complète ce que l\'événement ne dit pas ; quand il le dit, il prime', () => {
    const CLI = 'You\'ve hit your weekly limit · resets Thu 9am (Europe/Paris)';
    expect(lu({ status: 'rejected', rateLimitType: undefined, resetsAt: undefined }, CLI)).toMatchObject({ limite: 'hebdo', reprise: '2026-11-12T08:00:00.000Z', texte: CLI });
    expect(lu({ status: 'rejected', rateLimitType: undefined, resetsAt: undefined }, CLI)).not.toHaveProperty('raison');
    expect(lu(REJET, CLI)).toMatchObject({ limite: '5h', reprise: RESET });
    expect(lu({ status: 'allowed' }, CLI)).toEqual({ limite: 'hebdo', reprise: '2026-11-12T08:00:00.000Z', texte: CLI });
  });
});
