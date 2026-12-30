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
// la ligne du CLI « You've hit your … ». L'état se lit dans un champ fixe, le dernier événement rate_limit_event du flux, jamais dans les mots du rapport (revue du 30-12 : sauf la phrase du ticket en tête du message, dernier describe).
// Source : v2/test/fixtures/flux-attente-tache-de-fond-2.1.293.jsonl, vraie sortie de claude -p (Claude Code 2.1.293), avec son vrai rate_limit_event
// (« allowed », seven_day, resetsAt en secondes). Le dépôt n'a aucune capture d'un vrai rejet : `status`, `rateLimitType` et `resetsAt` y sont changés ici,
// et la phrase du ticket remplace celle du dernier message. Tout le reste du flux est celui de la capture.
const CAPTURE = readFileSync(join(import.meta.dirname, 'fixtures', 'flux-attente-tache-de-fond-2.1.293.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Ev);
interface Ev { type: string; subtype?: string; result?: string; is_error?: boolean; api_error_status?: number; message?: { content: { type: string; text?: string }[] }; rate_limit_info?: Record<string, unknown> }
const RAPPORT = 'The usage limit was reached before I could finish: the tests are not written yet.';
const NEUTRE = 'Je m\'arrête là : les tests ne sont pas écrits.'; // un dernier message qui ne dit rien de la limite : seul l'événement décide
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

  it('un rejet est un quota quels que soient les mots du rapport ; sans rejet, seule la phrase du ticket en tête du message en est un', () => {
    for (const texte of ['I had to stop: the account ran out of usage.', 'La limite d\'usage est atteinte, je m\'arrête là.', 'Corrigé `The usage limit was reached` dans result.ts.', RAPPORT]) {
      const lancer = (x: Record<string, unknown> | null) => executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(x, texte) }]), out: () => {}, maintenant: horloge().maintenant, attendre: null }).etat;
      const seule = texte === RAPPORT ? 'quota' : 'sans-commit'; // revue du 30-12 : en TÊTE du dernier message, la phrase du ticket dit la limite sans rejet
      expect([texte, lancer(REJET), lancer(null), lancer({ status: 'allowed_warning' })]).toEqual([texte, 'quota', seule, seule]);
    }
  });

  it('le DERNIER événement décide : rejeté puis de nouveau permis, pas de quota ; permis puis rejeté, quota', () => {
    const lancer = (a: Record<string, unknown>, b: Record<string, unknown>) => executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(a, NEUTRE, {}, [b]) }]), out: () => {}, maintenant: horloge().maintenant, attendre: null }).etat;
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
    const eb = executerRun({ repo: b, demande: 'x', lot: 'L118', exec: claude([{ stdout: flux({ status: 'allowed' }, NEUTRE) }]), ...o });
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

// Revue du 30-12 (.cadence/revues/cadence-L1275.md, hors du dépôt) : ses trois défauts majeurs, chacun joué avec son scénario. Sources : le plan (L1275 :
// « ajouter aussi monthly spend limit », vécu le 19-12, ~40 runs morts) ; la ligne du CLI de la preuve du défaut 1 ; les valeurs du rejet réel du 19-12 que
// la revue cite de ~/.claude/projects/**/*.jsonl, champ apiErrorParams.rate_limit_info (défaut 2 : resetsAt 1798023600, seven_day, isUsingOverage false).
describe('revue de L1275 : plafond mensuel et rapport du modèle sans événement rejeté', () => {
  const LE_19 = new Date('2026-12-19T15:06:13Z'), MENSUEL = 'You\'ve hit your monthly spend limit';
  const ligne = (l: string) => `You've hit your ${l} limit · your weekly limit resets Dec 23, 12pm (Europe/Paris)`;
  const SANS_HEURE = 'aucune heure de remise à zéro dans le rapport du modèle';
  const REJET_DU_19 = { status: 'rejected', resetsAt: 1798023600, rateLimitType: 'seven_day', overageStatus: 'rejected', isUsingOverage: false };

  it('défaut 1 : la ligne du CLI « monthly spend limit », sans événement rejeté, est un quota comme weekly et 5 h, avec son heure', () => {
    expect(['weekly', '5-hour', 'monthly spend'].map((l) => reconnaitreQuota(ligne(l), LE_19)?.limite ?? null)).toEqual(['hebdo', '5h', 'mensuelle']);
    expect(reconnaitreQuota(ligne('monthly spend'), LE_19)).toEqual({ limite: 'mensuelle', reprise: '2026-12-23T11:00:00.000Z', texte: ligne('monthly spend') });
    expect(reconnaitreQuota(`Vu au journal : ${MENSUEL}`, LE_19)).toBeNull(); // citée plus loin dans un compte rendu : pas un quota
    expect(reconnaitreQuota('You\'ve hit your monthly spending cap', LE_19)).toBeNull();
  });

  it('défaut 1 : un run arrêté par cette ligne passe en quota, le dit à --liste et au tour, puis reprend seul la même session', async () => {
    const repo = depot(), appels: Appels = [], h = horloge(LE_19.toISOString()), { l, out } = io();
    const arret = () => ({ stdout: flux(null, ligne('monthly spend'), { is_error: true }), code: 1 });
    const e = executerRun({ repo, demande: 'x', exec: claude([arret()]), out: () => {}, maintenant: h.maintenant, attendre: null });
    expect(e).toMatchObject({ etat: 'quota', quota: { limite: 'mensuelle', reprise: '2026-12-23T11:00:00.000Z' } });
    expect(e.detail).toContain(`limite mensuelle de dépense atteinte ; reprise seule après ${heureLocale('2026-12-23T11:00:00.000Z')} (« ${ligne('monthly spend')} »)`);
    await cmdRun(['--liste'], { cwd: repo, env: {}, out, err: out, now: () => new Date() });
    expect(l.join('\n')).toContain('· limite mensuelle de dépense, attente arrêtée');
    expect(tourQuotaRunLines([repo]).join('\n')).toContain(`${e.id} · limite mensuelle de dépense · `);
    const f = executerRun({ repo: depot(), demande: 'x', exec: claude([arret(), commite('fait.txt')], appels), out: () => {}, ...h });
    expect([f.etat, appels.length, arg(appels[1], '--resume')]).toEqual(['integre', 2, SESSION]);
    expect(h.maintenant().getTime()).toBeGreaterThanOrEqual(Date.parse('2026-12-23T11:00:00Z'));
  });

  it('défaut 1 : la même ligne avec les valeurs du rejet réel du 19-12 dans l\'événement : quota, à l\'heure de l\'événement', () => {
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(REJET_DU_19, MENSUEL, { is_error: true, api_error_status: 429 }), code: 1 }]), out: () => {}, maintenant: () => LE_19, attendre: null });
    expect(e).toMatchObject({ etat: 'quota', quota: { limite: 'mensuelle', reprise: '2026-12-23T11:00:00.000Z', texte: MENSUEL } }); // l'heure de l'événement, la limite que nomme le message
  });

  it('second avis, défaut 1 : les trois messages du plan, sans événement rejeté, donnent chacun un quota', () => {
    const textes = ['The usage limit was reached…', 'You\'ve hit your 5-hour limit', MENSUEL];
    const lus = textes.map((t, i) => reconnaitreQuota(t, LE_19, { stdout: JSON.stringify({ type: 'result', session_id: 's', result: t, is_error: i > 0 }), session: 's', messages: [{}], echec: i ? 'erreur' : null }));
    expect(lus.map((q) => q?.limite ?? null)).toEqual(['inconnue', '5h', 'mensuelle']);
    expect(lus[0]).toEqual({ limite: 'inconnue', reprise: null, raison: SANS_HEURE, texte: textes[0] }); // pas de reprise seule, et la raison le dit
    expect(textes.map((t) => reconnaitreQuota(t, LE_19)?.limite ?? null)).toEqual(['inconnue', '5h', 'mensuelle']);
  });

  it('second avis, défaut 1 : un run dont le dernier message est le rapport du modèle, sans rejet, n\'est ni intégré ni fini : quota, repris par --reponse', async () => {
    const repo = depot(), { l, out } = io(), o = { exec: claude([{ stdout: flux(null) }, commite('fait.txt')]), out: () => {}, maintenant: horloge().maintenant, attendre: null };
    const e = executerRun({ repo, demande: 'x', ...o });
    expect(e).toMatchObject({ etat: 'quota', quota: { limite: 'inconnue', reprise: null, texte: RAPPORT } });
    expect(e.detail).toBe(`limite d'usage (type inconnu) atteinte ; ${SANS_HEURE}, pas de reprise seule (« ${RAPPORT} »)`
      + ` ; pour reprendre avant : cadence run --reponse ${e.id} "reprends" (refusé tant qu'un processus attend : cadence run --liste donne son pid)`);
    // relecture, défaut 2 : --liste et le tour disent la même raison (heure absente, pas « illisible ») et la commande de reprise entière
    await cmdRun(['--liste'], { cwd: repo, env: {}, out, err: out, now: () => new Date() });
    expect(l.join('\n')).toContain(`· limite d'usage (type inconnu), ${SANS_HEURE} : reprendre : cadence run --reponse ${e.id} "reprends"`);
    expect(tourQuotaRunLines([repo]).join('\n')).toContain(`${e.id} · limite d'usage (type inconnu) · ${SANS_HEURE} · reprendre : cadence run --reponse ${e.id} "reprends"`);
    expect(repondreRun(e.id, repo, 'reprends', o).etat).toBe('integre'); // la commande que le détail conseille
  });

  it('relecture, défaut 1 : un « resets 10:30 » dans le texte libre du rapport n\'est pas une heure de reprise : une seule session, pas d\'attente', () => {
    const texte = 'The usage limit was reached before I could finish.\nReste : corriger le test qui resets the counter at 10:30 each day.'; // la preuve de la relecture
    expect(reconnaitreQuota(texte, LE_19, { stdout: '', session: 's', echec: null, messages: [{}] })).toMatchObject({ reprise: null, raison: SANS_HEURE });
    expect(reconnaitreQuota(texte, LE_19)?.reprise).toBeNull();
    const appels: Appels = [], h = horloge(LE_19.toISOString());
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(null, texte) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect([e.etat, e.quota?.reprise, appels.length, h.attentes]).toEqual(['quota', null, 1, []]);
    expect(reconnaitreQuota(ligne('monthly spend'), LE_19)?.reprise).toBe('2026-12-23T11:00:00.000Z'); // la ligne du CLI, elle, garde son « resets … »
  });

  it('second avis, défaut 1 : la phrase du rapport ne vaut pas contre un champ fixe (rapport marqué, dépassement payé, max_turns) ni hors de la tête du message', () => {
    const s = (x: object) => ({ stdout: '', session: 's', echec: null, messages: [{}], ...x });
    expect(reconnaitreQuota(RAPPORT, LE_19, s({}))?.limite).toBe('inconnue');
    expect(reconnaitreQuota(RAPPORT, LE_19, s({ messages: [{ marque: true as const }] }))).toBeNull();
    expect(reconnaitreQuota(RAPPORT, LE_19, s({ echec: 'error_max_turns', sousType: 'error_max_turns' }))).toBeNull();
    expect(reconnaitreQuota(RAPPORT, LE_19, s({ stdout: flux({ status: 'allowed', isUsingOverage: true }) }))).toBeNull();
    expect(reconnaitreQuota(`=== FINI ===\n${RAPPORT}`, LE_19, s({}))).toBeNull();
    expect(reconnaitreQuota('Corrigé `The usage limit was reached` dans result.ts.', LE_19, s({}))).toBeNull();
  });

  it('second avis, défaut 2 : plafond mensuel atteint le 19 décembre, remise à zéro le 1er janvier dite par un rejet : reprise seule le 1er janvier', () => {
    const le19 = new Date('2026-12-19'), janvier = Date.parse('2027-01-01') / 1000;
    const lu = (resetsAt: number, texte = MENSUEL) => reconnaitreQuota(texte, le19, { session: 's', statut: 429, echec: '429', messages: [], stdout: JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } }) });
    expect(lu(janvier)).toMatchObject({ limite: 'mensuelle', reprise: '2027-01-01T00:00:00.000Z' }); // 312 h : au-delà des 7 j des limites déjà reconnues
    expect(lu(janvier)).not.toHaveProperty('raison');
    // la borne d'un mois, de chaque côté (5 min de marge) : 31 j tenus, 31 j et 6 min rejetés, la raison nomme la limite et sa borne
    expect(lu(le19.getTime() / 1000 + 31 * 86400)?.reprise).toBe('2027-01-19T00:00:00.000Z');
    expect(lu(le19.getTime() / 1000 + 31 * 86400 + 360)).toMatchObject({ limite: 'mensuelle', reprise: null, raison: 'remise à zéro lue dans 744,1 h, au-delà des 31 j d\'une limite mensuelle de dépense : lecture rejetée' });
    // relecture, défaut 3 : le message nomme le plafond mensuel et l'événement porte seven_day (comme le rejet réel du 19-12) : la borne est celle du mois
    const typee = (rateLimitType: string, texte = MENSUEL) => reconnaitreQuota(texte, le19, { session: 's', statut: 429, echec: '429', messages: [], stdout: JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType, resetsAt: janvier } }) });
    expect(typee('seven_day')).toMatchObject({ limite: 'mensuelle', reprise: '2027-01-01T00:00:00.000Z' });
    expect(typee('seven_day_opus')?.limite).toBe('mensuelle'); // jamais la bascule sur fable : le plafond mensuel bloque tous les modèles
    // sans ce message, le type de l'événement garde sa borne : hebdo à 312 h reste rejetée, la raison nomme la limite hebdo
    expect(typee('seven_day', 'You\'ve hit your weekly limit')).toMatchObject({ limite: 'hebdo', reprise: null, raison: 'remise à zéro lue dans 312,0 h, au-delà des 7 j d\'une limite hebdo : lecture rejetée' });
    // un événement sans type et un message « 5-hour » : comme avant la revue, l'heure de l'événement (borne du type inconnu), la limite du message
    expect(lu(le19.getTime() / 1000 + 72 * 3600, 'You\'ve hit your 5-hour limit')).toMatchObject({ limite: '5h', reprise: '2026-12-22T00:00:00.000Z' });
    // un type que ni l'événement ni le message ne disent : la borne de la plus longue limite connue, le mois
    expect(lu(janvier, RAPPORT)).toMatchObject({ limite: 'inconnue', reprise: '2027-01-01T00:00:00.000Z' });
    expect(lu(le19.getTime() / 1000 + 32 * 86400, RAPPORT)).toMatchObject({ reprise: null, raison: 'remise à zéro lue dans 768,0 h, au-delà des 31 j de la plus longue limite d\'usage : lecture rejetée' });
  });

  it('second avis, défaut 2 : un run arrêté le 19 décembre attend le 1er janvier, puis reprend la même session et intègre', () => {
    const appels: Appels = [], h = horloge('2026-12-19T00:00:00Z');
    const arret = { stdout: flux({ status: 'rejected', rateLimitType: undefined, resetsAt: Date.parse('2027-01-01') / 1000 }, MENSUEL, { is_error: true, api_error_status: 429 }), code: 1 };
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([arret, commite('fait.txt')], appels), out: () => {}, ...h });
    expect([e.etat, appels.length, arg(appels[1], '--resume')]).toEqual(['integre', 2, SESSION]);
    expect(h.maintenant().getTime() - Date.parse('2027-01-01')).toBeGreaterThanOrEqual(0);
    expect(h.maintenant().getTime() - Date.parse('2027-01-01')).toBeLessThan(10 * 60_000);
  });
});

// Revue du 30-12, DÉFAUT 1 (arbitrage du lead, note du lot au plan) : à la limite, Claude Code 2.1.358 accorde une courte grâce et demande au modèle de
// finir en disant « usage limit was reached » (`grep -a "short grace allowance"` sur le binaire, .cadence/connaissances.md) : le statut de l'événement n'est
// alors pas `rejected`. Sources : la commande de preuve de la revue (19-12 15:00 UTC, allowed_warning, five_hour, resetsAt deux heures après, « The usage
// limit was reached. Left: B. ») et la capture 2.1.293 (son événement `allowed`, seven_day, garde son vrai resetsAt quand `flux` ne le change pas).
describe('revue de L1275, période de grâce : le rapport du modèle et un événement non rejeté qui porte resetsAt', () => {
  const LE_19 = new Date('2026-12-19T15:00:00Z'), A_17_H = '2026-12-19T17:00:00.000Z', PREUVE = 'The usage limit was reached. Left: B.';
  const GRACE = { status: 'allowed_warning', rateLimitType: 'five_hour', resetsAt: s(A_17_H) };
  const lu = (info: Record<string, unknown>, texte = PREUVE, x: object = {}) => reconnaitreQuota(texte, LE_19, { session: 's', echec: null, messages: [{}],
    stdout: JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info }), ...x });

  it('le dernier message dit la limite et l\'événement (allowed_warning) porte resetsAt : reprise programmée à cette heure, même session, intégré', () => {
    expect(lu(GRACE)).toEqual({ limite: '5h', reprise: A_17_H, texte: PREUVE, source: 'l\'événement rate_limit_event : allowed_warning, five_hour' }); // la preuve de la revue
    expect(lu({ ...GRACE, status: 'rejected' })).toMatchObject({ limite: '5h', reprise: A_17_H, source: 'l\'événement rate_limit_event : rejected, five_hour' });
    const appels: Appels = [], h = horloge(LE_19.toISOString()), repo = depot();
    const e = executerRun({ repo, demande: 'x', exec: claude([{ stdout: flux(GRACE, PREUVE) }], appels), out: () => {}, maintenant: h.maintenant, attendre: null });
    expect(e).toMatchObject({ etat: 'quota', session: SESSION, quota: { limite: '5h', reprise: A_17_H, texte: PREUVE } });
    expect(e.detail).toBe(`limite de 5 h atteinte ; reprise seule après ${heureLocale(A_17_H)} (« ${PREUVE} », lu dans l'événement rate_limit_event : allowed_warning, five_hour)`
      + ` ; pour reprendre avant : cadence run --reponse ${e.id} "reprends" (refusé tant qu'un processus attend : cadence run --liste donne son pid)`);
    const f = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(GRACE, PREUVE) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect([f.etat, appels.length, arg(appels[2], '--resume')]).toEqual(['integre', 3, SESSION]);
    expect(h.attentes.length).toBeGreaterThan(0);
    expect(h.maintenant().getTime() - Date.parse(A_17_H)).toBeGreaterThanOrEqual(0);
    expect(h.maintenant().getTime() - Date.parse(A_17_H)).toBeLessThan(10 * 60_000);
    expect(repondreRun(e.id, repo, 'reprends', { exec: claude([commite('fait.txt')]), out: () => {}, ...horloge(LE_19.toISOString()) }).etat).toBe('integre'); // la commande que le détail conseille
  });

  it('la grâce garde les gardes du rejet : type et borne de l\'événement, heure absente ou hors borne dite, dépassement payé, rapport marqué, autre erreur', () => {
    expect(lu({ ...GRACE, rateLimitType: 'seven_day', resetsAt: s('2026-12-23T11:00:00Z') })).toMatchObject({ limite: 'hebdo', reprise: '2026-12-23T11:00:00.000Z' });
    expect(lu({ ...GRACE, rateLimitType: undefined })).toMatchObject({ limite: 'inconnue', reprise: A_17_H, source: 'l\'événement rate_limit_event : allowed_warning, sans type' });
    expect(lu({ ...GRACE, resetsAt: s('2026-12-20T11:30:00Z') })).toMatchObject({ limite: '5h', reprise: null, raison: 'remise à zéro lue dans 20,5 h, au-delà des 5 h d\'une limite de 5 h : lecture rejetée' });
    // sans resetsAt, l'événement non rejeté ne dit rien : comme sans événement, quota sans reprise seule (second avis, défaut 1)
    expect(lu({ status: 'allowed_warning', rateLimitType: 'five_hour' })).toEqual({ limite: 'inconnue', reprise: null, raison: 'aucune heure de remise à zéro dans le rapport du modèle', texte: PREUVE });
    expect(lu({ ...GRACE, resetsAt: '17:00' })).toMatchObject({ limite: 'inconnue', reprise: null });
    expect(lu({ ...GRACE, isUsingOverage: true })).toBeNull();
    expect(lu(GRACE, PREUVE, { messages: [{ marque: true as const }] })).toBeNull();
    expect(lu(GRACE, PREUVE, { echec: 'error_max_turns', sousType: 'error_max_turns' })).toBeNull();
  });

  // Relecture du run (30-12), défauts 1 à 4, chacun avec la commande de la relecture.
  const SANS = { limite: 'inconnue', reprise: null, raison: 'aucune heure de remise à zéro dans le rapport du modèle', texte: PREUVE };
  const evs = (...infos: Record<string, unknown>[]) => ({ stdout: infos.map((i) => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: i })).join('\n') });
  const HEBDO = { status: 'allowed', rateLimitType: 'seven_day', resetsAt: s('2026-12-23T11:00:00Z') };

  it('relecture, défaut 1 : un événement `allowed` ordinaire (celui de la capture réelle, intact) ne donne ni heure ni type : quota sans reprise seule, aucune attente', () => {
    const intact = { stdout: CAPTURE.map((e) => JSON.stringify(e)).join('\n') }; // 2.1.293 : allowed, seven_day, son vrai resetsAt
    expect(lu({}, PREUVE, intact)).toEqual(SANS);
    expect(lu({ ...GRACE, status: 'allowed' })).toEqual(SANS);
    expect(lu({ ...GRACE, status: 'allowed', rateLimitType: 'seven_day_opus' })).toEqual(SANS); // pas de bascule sur fable non plus
    expect(lu({ ...GRACE, status: undefined })).toEqual(SANS); // un statut qui ne se lit pas : inconnu, pas « avertissement »
    const appels: Appels = [], h = horloge();
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux({}, PREUVE) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect([e.etat, e.quota, appels.length, h.attentes]).toEqual(['quota', SANS, 1, []]);
  });

  it('relecture, défaut 2 : un `allowed` d\'une autre fenêtre après l\'avertissement ne l\'écrase pas ; après un rejet, il le lève comme avant', () => {
    expect(lu(GRACE, PREUVE, evs(GRACE, HEBDO))).toMatchObject({ limite: '5h', reprise: A_17_H, source: 'l\'événement rate_limit_event : allowed_warning, five_hour' });
    expect(lu(GRACE, PREUVE, evs(HEBDO, GRACE, HEBDO))).toMatchObject({ limite: '5h', reprise: A_17_H });
    expect(lu(GRACE, PREUVE, evs({ ...GRACE, status: 'rejected' }, HEBDO))).toEqual(SANS); // avant ce lot déjà : quota sans reprise seule
    expect(lu(GRACE, NEUTRE, evs({ ...GRACE, status: 'rejected' }, HEBDO))).toBeNull();
    expect(lu(GRACE, NEUTRE, evs(GRACE, HEBDO))).toBeNull();
    expect(lu(GRACE, PREUVE, evs(GRACE, { ...HEBDO, isUsingOverage: true }))).toBeNull(); // dépassement payé au dernier événement
    // deux avertissements : le dernier ; un rejet en dernier : lui
    expect(lu(GRACE, PREUVE, evs(GRACE, { ...HEBDO, status: 'allowed_warning' }))).toMatchObject({ limite: 'hebdo', reprise: '2026-12-23T11:00:00.000Z' });
    expect(lu(GRACE, PREUVE, evs(GRACE, { ...HEBDO, status: 'rejected' }))).toMatchObject({ limite: 'hebdo', source: 'l\'événement rate_limit_event : rejected, seven_day' });
  });

  it('relecture, défaut 3 : un avertissement dont l\'heure est passée ne relance rien (un rejet passé, lui, est levé) : une seule session', () => {
    const PASSEE = 'remise à zéro de l\'événement d\'avertissement déjà passée';
    for (const resetsAt of [s('2026-12-19T09:00:00Z'), 0]) expect(lu({ ...GRACE, resetsAt })).toMatchObject({ limite: '5h', reprise: null, raison: PASSEE });
    expect(lu({ ...GRACE, resetsAt: s('2026-12-19T14:50:00Z') })?.reprise).toBe(LE_19.toISOString()); // passée de 10 min (horloge en avance) : maintenant
    expect(lu({ ...GRACE, status: 'rejected', resetsAt: s('2026-12-19T09:00:00Z') })?.reprise).toBe(LE_19.toISOString());
    const appels: Appels = [], h = horloge(LE_19.toISOString());
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux({ ...GRACE, resetsAt: s('2026-12-19T09:00:00Z') }, PREUVE) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect([e.etat, appels.length, h.attentes]).toEqual(['quota', 1, []]);
    expect(e.detail).toContain(`limite de 5 h atteinte ; ${PASSEE}, pas de reprise seule (« ${PREUVE} », lu dans l'événement rate_limit_event : allowed_warning, five_hour)`);
  });

  it('relecture, défaut 4 : avertissement de la limite Opus (seven_day_opus) sous ce rapport : bascule sur fable dans la même session, sans attendre', () => {
    const appels: Appels = [], h = horloge(LE_19.toISOString()), OPUS = { ...GRACE, rateLimitType: 'seven_day_opus', resetsAt: s('2026-12-23T11:00:00Z') };
    const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(OPUS, PREUVE) }, commite('fait.txt')], appels), out: () => {}, ...h });
    expect([e.etat, e.modele, h.attentes, appels.map((a) => arg(a, '--model')), arg(appels[1], '--resume')]).toEqual(['integre', 'fable', [], ['opus', 'fable'], SESSION]);
  });

  it('un événement d\'avertissement seul, sans ce message, ne met pas le run en quota : une seule session, aucune attente', () => {
    for (const texte of [NEUTRE, 'I had to stop: the usage limit was reached.', 'Corrigé `The usage limit was reached` dans result.ts.', 'Reste à faire : B.\nThe usage limit was reached.']) {
      expect([texte, lu(GRACE, texte)]).toEqual([texte, null]);
      const appels: Appels = [], h = horloge(LE_19.toISOString());
      const e = executerRun({ repo: depot(), demande: 'x', exec: claude([{ stdout: flux(GRACE, texte) }, commite('fait.txt')], appels), out: () => {}, ...h });
      expect([texte, e.etat, e.quota, appels.length, h.attentes]).toEqual([texte, 'sans-commit', undefined, 1, []]);
    }
    expect(lu(GRACE, NEUTRE, { stdout: flux(GRACE, NEUTRE) })).toBeNull();
    // la ligne du CLI garde sa lecture d'avant : son « resets … » fait l'heure, pas le resetsAt d'un événement non rejeté
    const CLI = 'You\'ve hit your weekly limit · resets Dec 23, 12pm (Europe/Paris)';
    expect(lu(GRACE, CLI)).toEqual({ limite: 'hebdo', reprise: '2026-12-23T11:00:00.000Z', texte: CLI });
  });
});
