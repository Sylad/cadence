// L1184 (D-68) : le banc complet borné. Le 13-12, 5 h 26 et ~26 $ de crédits pour un rouge que le pré-vol aurait vu (hook lecture-obligatoire
// chargé dans 1 session sur 3) : devis et plafond, refus sur forfait épuisé, instrument vérifié d'abord, banc éclair vert exigé, arrêt du court
// dès que la relecture aveugle ne peut plus être tenue.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  avantLancement, budgetDonne, coutPrudent, depense, devis, hooksIncomplets, INSTRUMENT, ligneDevis, lireForfait, partieDe, plafond, refusChargeExterne,
  refusEclair, refusForfait, secretsDuCourt, suiviRelecture, tailleHistorique, type Forfait, type Rigueur,
} from '../src/bench/borne.js';
import { horlogeAPas, passage } from '../src/bench/cli.js';
import type { Banc } from '../src/bench/banc.js';
import { lancerBras } from '../src/bench/bras.js';
import { resteAJouer, statut } from '../src/bench/verdict.js';
import { run } from '../src/cli.js';
import { compterHooks, releveVide, type Hook, type ReleveHooks } from '../../scripts/environnement-banc.mjs';
import { complet, FICHIER_DELAIS, USAGE_COMPLET, type Construction } from '../src/bench/complet.js';
import { COURT } from '../src/bench/ordre.js';
import { prevol } from '../src/bench/prevol.js';
import type { Executeur } from '../src/session/claude.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';
import { sequenceSansSortie } from './temoins.js';

const l = (o: Record<string, unknown> = {}) => JSON.stringify({ date: '2026-11-30T10:00:00Z', empreinte: 'e1', candidat: 'cadence-run', reference: 'A', modele_candidat: 'opus',
  bancs: ['1-a', '3-b', '7-c'], hebdo: false, frais: 0, vert: true, rouges: [], ...o });
const seq = (id: string, o: Record<string, unknown> = {}) => l({ type: 'sequence', sequence: id, run: `r-${id}`, repetition: 1, repetitions: 2, bancs: [id], ...o });
const eclair = (o: Record<string, unknown> = {}) => l({ bancs: ['1-a'], niveau: undefined, eclair_ok: true, ...o });

/** Le rapport d'un court (nom à l'heure de Paris : 10 h Z le 30-11 donne 11 h) ou d'une répétition de séquence, au coût donné (deux bras). */
function rapportCourt(r: string, date: string, cout: number, emp = 'e1'): void {
  const d = new Date(date), jour = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const hhmm = d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', '');
  mkdirSync(join(r, 'rapports'), { recursive: true });
  writeFileSync(join(r, 'rapports', `${jour}-${hhmm}-${emp}.json`), JSON.stringify({ resultats: [{ mesures: { A: { cout_usd: cout / 2, duree_s: 100 }, 'cadence-run': { cout_usd: cout / 2, duree_s: 100 } } }] }));
}
function rapportSequence(r: string, run: string, id: string, k: number, cout: number): void {
  mkdirSync(join(r, 'rapports'), { recursive: true });
  writeFileSync(join(r, 'rapports', `${run}-${id}-r${k}.json`), JSON.stringify({ resultat: { etapes: { A: [{ mesure: { cout_usd: cout / 2, duree_s: 600 } }], 'cadence-run': [{ mesure: { cout_usd: cout / 2, duree_s: 600 } }] } } }));
}
/** Les bancs 1, 3 et 7 du court, banc.yaml lisible et secrets/<banc>/mesure.md présents. */
function bancsDuCourt(r: string): void {
  for (const id of ['1-a', '3-b', '7-c']) {
    mkdirSync(join(r, 'bancs', id), { recursive: true }); mkdirSync(join(r, 'secrets', id), { recursive: true });
    writeFileSync(join(r, 'bancs', id, 'banc.yaml'), 'projet: p\nsource: /s\nbase: HEAD\ninstall: "true"\ntests: "true"\ntaille: fonction\n');
    writeFileSync(join(r, 'secrets', id, 'mesure.md'), 'm');
  }
}

describe('devis : la partie que mesure une ligne, son coût lu au rapport (L1184)', () => {
  it('court avec juges : bancs 1, 3, 7 du couple publié ; éclair, hebdo, niveau, autre couple, bancs partiels ne sont pas le court', () => {
    expect(partieDe(JSON.parse(l()))).toBe(COURT);
    expect(partieDe(JSON.parse(l({ bancs: ['7-c', '1-a', '3-b', '3-b'] })))).toBe(COURT); // répétitions, ordre : mêmes bancs de base
    for (const o of [{ eclair_ok: true }, { hebdo: true }, { niveau: 'micro' }, { candidat: 'sequence-v2' }, { reference: 'B' }, { bancs: ['1-a', '3-b'] }, { bancs: ['1-a', '3-b', '7-c', '8-d'] }]) {
      expect(partieDe(JSON.parse(l(o))), JSON.stringify(o)).toBeNull();
    }
    expect(partieDe(JSON.parse(seq('s1')))).toBe('s1');
    expect(partieDe(JSON.parse(seq('s1', { candidat: 'sequence-v2' })))).toBeNull();
  });
  it('médiane des trois derniers passages mesurés ; × répétitions pour une séquence ; jamais mesurée : null', () => {
    const r = dossierTemp('devis-l1184-'), dates = ['2026-11-01T10:00:00Z', '2026-11-02T10:00:00Z', '2026-11-03T10:00:00Z', '2026-11-04T10:00:00Z'];
    [100, 10, 12, 14].forEach((c, i) => rapportCourt(r, dates[i], c));
    rapportSequence(r, 'r-s1', 's1', 1, 4); rapportSequence(r, 'r-s1b', 's1', 1, 6);
    const hist = [...dates.map((date) => l({ date, duree_s: 3600 })), seq('s1'), seq('s1', { run: 'r-s1b' }), l({ date: '2026-11-05T10:00:00Z' })]; // dernier court sans rapport : ignoré
    const es = devis(r, hist, [COURT, 's1', 's2'], 2);
    expect(es).toEqual([{ partie: COURT, cout: 12, duree_s: 3600 }, { partie: 's1', cout: 10, duree_s: 2400 }, { partie: 's2', cout: null, duree_s: null }]);
    expect(coutPrudent(es[2], es)).toBe(12); // jamais mesurée : au prix de la plus chère
    const p = plafond(null, es);
    expect(p.usd).toBe(Math.ceil((12 + 10 + 12) * 1.5));
    expect(ligneDevis(es, p)).toMatch(/^DEVIS — banc complet : ~22 \$ et ~1 h 40 hors pré-vol \(~20 min\), plus 1 partie\(s\) jamais mesurée\(s\) \(court ~12 \$ · 1 h 00 ; séquence s1 ~10 \$ · 40 min ; séquence s2 jamais mesurée\) ; plafond 51 \$/);
  });
  it('plafond : --budget, sinon 1,5 × devis, sinon 10 % du quota hebdo ; --budget invalide refusé', () => {
    expect(plafond(30, [{ partie: COURT, cout: 50, duree_s: 1 }])).toEqual({ usd: 30, source: '--budget' });
    expect(plafond(null, [{ partie: COURT, cout: null, duree_s: null }]).usd).toBe(270);
    expect(budgetDonne([])).toBeNull();
    expect(budgetDonne(['--budget', '40'])).toBe(40);
    for (const a of [['--budget'], ['--budget', '0'], ['--budget', '-3'], ['--budget', 'abc'], ['--budget', ' '], ['--budget', 'Infinity']]) expect(typeof budgetDonne(a), a.join(' ')).toBe('string');
  });
});

describe('dépense du banc : en trop, jamais en moins (L1184, D-87)', () => {
  it('seules les lignes écrites après le départ comptent ; une ligne d\'un autre banc du couple publié écrite pendant compte aussi', () => {
    const r = dossierTemp('depense-l1184-');
    rapportCourt(r, '2026-11-01T10:00:00Z', 50); rapportCourt(r, '2026-11-02T10:00:00Z', 7); rapportCourt(r, '2026-11-03T10:00:00Z', 3);
    rapportCourt(r, '2026-11-04T10:00:00Z', 1000); rapportCourt(r, '2026-11-05T10:00:00Z', 1000);
    writeFileSync(join(r, 'historique.jsonl'), `${l({ date: '2026-11-01T10:00:00Z' })}\n`);
    const depart = tailleHistorique(r);
    expect(depense(r, depart)).toBe(0);
    appendFileSync(join(r, 'historique.jsonl'), `${l({ date: '2026-11-02T10:00:00Z' })}\n`); // le court de ce banc
    appendFileSync(join(r, 'historique.jsonl'), `${l({ date: '2026-11-03T10:00:00Z', bancs: ['1-a', '3-b'] })}\n`); // un court arrêté par la relecture : compte
    appendFileSync(join(r, 'historique.jsonl'), `${l({ date: '2026-11-04T10:00:00Z', candidat: 'sequence-v2' })}\n`); // autre couple : pas ce banc
    appendFileSync(join(r, 'historique.jsonl'), `${l({ date: '2026-11-05T10:00:00Z', eclair_ok: true, bancs: ['1-a'] })}\n`); // éclair : pas une partie
    expect(depense(r, depart)).toBe(10);
  });
  it('sans historique ni rapport lisible : 0, sans erreur', () => {
    const r = dossierTemp('depense-vide-l1184-');
    expect(depense(r, 0)).toBe(0);
    writeFileSync(join(r, 'historique.jsonl'), `${l()}\n{pas du json\n`);
    expect(depense(r, 0)).toBe(0);
  });
});

describe('forfait hebdo : épuisé seulement sur un relevé seven_day ≥ 100 % d\'avant sa remise à zéro (L1184, D-87)', () => {
  const quand = new Date('2026-12-16T10:00:00Z');
  const avec = (q: unknown) => { const h = dossierTemp('forfait-l1184-'); if (q !== undefined) writeFileSync(join(h, 'hud-quota.json'), JSON.stringify(q)); return lireForfait({ CADENCE_HOME: h }, quand); };
  it('relevé absent, illisible, d\'une autre fenêtre ou d\'avant la remise : inconnu, jamais épuisé, et dit', () => {
    expect(avec(undefined)).toEqual({ epuise: false, ligne: expect.stringMatching(/^forfait hebdo inconnu \(pas de relevé/) });
    expect(avec({ window: 'five_hour', percent: 100 }).epuise).toBe(false);
    expect(avec({ window: 'seven_day', percent: '100' }).epuise).toBe(false);
    expect(avec({ window: 'seven_day', percent: 100, resetsAt: '2026-12-16T09:00:00Z' })).toEqual({ epuise: false, ligne: expect.stringContaining('d\'avant la remise à zéro') });
  });
  it('100 % avant la remise : épuisé, refus sans --budget, accepté avec ; 99 % ne l\'est pas ; un relevé vieux dit son âge', () => {
    const f = avec({ window: 'seven_day', percent: 100, resetsAt: '2026-12-18T09:00:00Z', at: quand.getTime() - 3 * 3600_000 });
    expect(f.epuise).toBe(true);
    expect(f.ligne).toBe('forfait hebdo : 100 %, remise à zéro 2026-12-18T09:00:00.000Z, relevé il y a 3 h 00');
    expect(refusForfait(f, null, 'refusé')).toMatch(/^refusé : forfait hebdo : 100 %.*épuisé.*--budget <\$> pour accepter de payer$/);
    expect(refusForfait(f, 40, 'refusé')).toBeNull();
    expect(avec({ window: 'seven_day', percent: 99.6, resetsAt: '2026-12-18T09:00:00Z' }).epuise).toBe(false);
  });
});

describe('banc éclair vert exigé, sur l\'empreinte et le couple publiés (L1184, D-87)', () => {
  it('aucun, rouge, vert puis rouge, autre empreinte ou autre candidat : refus ; rouge puis vert : accepté', () => {
    expect(refusEclair([], 'e1')).toMatch(/aucun banc éclair sur l'empreinte e1.*cadence2 bench eclair/);
    expect(refusEclair([eclair()], 'e1')).toBeNull();
    expect(refusEclair([eclair(), eclair({ eclair_ok: false, vert: false, date: '2026-12-01T00:00:00Z' })], 'e1')).toMatch(/dernier banc éclair .*2026-12-01.* est rouge/);
    expect(refusEclair([eclair({ eclair_ok: false }), eclair()], 'e1')).toBeNull();
    expect(refusEclair([eclair({ vert: false })], 'e1')).toMatch(/est rouge/); // contrôles passés, verdict rouge
    expect(refusEclair([eclair({ empreinte: 'e0' })], 'e1')).toMatch(/aucun banc éclair/);
    expect(refusEclair([eclair({ candidat: 'sequence-v2' })], 'e1')).toMatch(/aucun banc éclair/);
    expect(refusEclair([eclair(), l()], 'e1')).toBeNull(); // un court après l'éclair ne le remplace pas
  });
});

describe('l\'instrument d\'abord : secrets, charge externe, hooks de chaque bras (L1184)', () => {
  it('secrets du court : banc absent, banc.yaml invalide ou illisible, mesure.md absent', () => {
    const r = dossierTemp('secrets-l1184-');
    bancsDuCourt(r);
    expect(secretsDuCourt(r)).toEqual([]);
    execFileSync('rm', ['-r', join(r, 'bancs', '7-c'), join(r, 'secrets', '3-b', 'mesure.md')]);
    writeFileSync(join(r, 'bancs', '1-a', 'banc.yaml'), 'projet: p\n');
    expect(secretsDuCourt(r)).toEqual([`banc 7 du court absent de ${join(r, 'bancs')}`, 'banc 1-a : banc 1-a : champ « source » manquant', `banc 3-b : ${join(r, 'secrets', '3-b', 'mesure.md')} absent`]);
  });
  it('charge externe au-dessus du seuil : refus ; égale, en dessous ou illisible : rien', () => {
    expect(refusChargeExterne(9.5, 8)).toBe('charge externe 9,50 au-dessus du seuil 8 : les temps ne se mesureraient pas');
    for (const x of [8, 2, null]) expect(refusChargeExterne(x, 8)).toBeNull();
  });
  const releve = (sessions: number, hooks: Record<string, number>, sans_init = 0) => ({ sessions, sans_init,
    hooks: Object.fromEntries(Object.entries(hooks).map(([n, c]) => [n, { appels: 0, incomplets: 0, sessions: 0, sessions_appel: 0, chargees: c }])) });
  it('un hook chargé dans 1 session sur 3 (13-12), sommé sur les bancs ou étapes ; sessions sans system/init ; bras non relevé', () => {
    expect(hooksIncomplets('banc 1', { A: [releve(2, {})], 'cadence-run': [releve(2, { 'lecture-obligatoire': 2 })] })).toEqual([]);
    expect(hooksIncomplets('séquence s1', { 'cadence-run': [releve(1, { 'lecture-obligatoire': 1 }), releve(2, {})] })) // chargé à l'étape 1, absent des 2 sessions de l'étape 2
      .toEqual([`${INSTRUMENT}séquence s1, bras cadence-run : hook lecture-obligatoire chargé dans 1 session(s) sur 3`]);
    expect(hooksIncomplets('banc 1', { A: [releve(3, {}, 1)] })).toEqual([`${INSTRUMENT}banc 1, bras A : 1 session(s) sur 3 sans system/init, hooks non relevés`]);
    expect(hooksIncomplets('banc 1', { A: [undefined, undefined], B: [] })).toEqual([`${INSTRUMENT}banc 1, bras A : hooks non relevés`, `${INSTRUMENT}banc 1, bras B : hooks non relevés`]);
  });
  // Revue du 16-12, majeur 1 : cadence-run est aiguillé. Dans une séquence, l'étape qui a une référence part en mode complet (lecture-obligatoire.mjs),
  // l'étape sans pièce en mode léger (lecture-obligatoire.mjs --recherche) : deux sessions, chacune a chargé et appelé SON hook. Avant : deux lignes
  // « instrument invalide … chargé dans 1 session(s) sur 2 », pré-vol rouge à chaque lancement.
  afterEach(() => { vi.unstubAllEnvs(); });
  const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', claude_code_version: '2.1.337', plugins: [] });
  const fin = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', total_cost_usd: 0.1, modelUsage: {}, result: '=== FINI ===\nfait.' });
  /** Un Read du fil principal ; `hook` : son hook PreToolUse est parti. */
  const lu = (id: string, hook = true) => [JSON.stringify({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Read' }] } }),
    ...(hook ? [JSON.stringify({ type: 'system', subtype: 'hook_started', hook_name: 'PreToolUse:Read', hook_event: 'PreToolUse' })] : []),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } })].join('\n');
  const session = (id: string, hook = true) => [init, lu(id, hook), fin].join('\n');
  const MATCHER = 'PreToolUse[Edit|Write|MultiEdit|NotebookEdit|Bash|Read|Glob|Grep]';
  it('séquence, bras aiguillé : étape 1 en mode complet, étape 2 en mode léger, chaque session a chargé et appelé son hook : instrument valide', () => {
    vi.stubEnv('HOME', dossierTemp('l1184-home-')); vi.stubEnv('CLAUDE_CONFIG_DIR', undefined); vi.stubEnv('CADENCE_BANC_REGLAGES_ADMINISTRES', dossierTemp('l1184-admin-'));
    const briefs = join(import.meta.dirname, '..', 'briefs'), bras = { nom: 'cadence-run', modele: 'opus', brief: join(briefs, 'bras-A.md'), aiguillage: true };
    const etape = (id: string, demande: string): ReleveHooks => {
      const r = dossierTemp('l1184-aig-'), dir = join(r, 'bancs', id), clone = join(r, 'runs', 'x', id, 'c1');
      mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'demande.md'), demande);
      mkdirSync(join(clone, 'docs', 'normes'), { recursive: true }); writeFileSync(join(clone, 'docs', 'normes', 'centres.md'), '# norme');
      writeFileSync(join(clone, 'cadence.yaml'), 'references:\n  run:\n    - mots: [centres de pression]\n      docs: [docs/normes/centres.md]\n');
      const b: Banc = { id, dir, secrets: join(r, 'secrets', id), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true', visible: false, taille: 'fonction', frais: false, reponses: false };
      return lancerBras(b, bras, clone, () => ({ stdout: session(id), code: 0 })).claude!.hooks!;
    };
    const e1 = etape('e1', 'Ajoute les centres de pression à la carte.'), e2 = etape('e2', 'Renomme le bouton.');
    expect(Object.keys(e1.hooks)).toEqual([`${MATCHER} lecture-obligatoire.mjs (réglages du bras)`]); // mode complet
    expect(Object.keys(e2.hooks)).toEqual([`${MATCHER} lecture-obligatoire.mjs --recherche (réglages du bras)`]); // mode léger
    expect(hooksIncomplets('séquence s1', { A: [releve(1, {}), releve(1, {})], 'cadence-run': [e1, e2] })).toEqual([]);
  });
  const hookBras = (commande: string): Hook => ({ source: 'réglages du bras', evenement: 'PreToolUse', matcher: 'Read', commande });
  const complet1 = hookBras('node "/v2/hooks/lecture-obligatoire.mjs" || exit 2'), leger = hookBras('node "/v2/hooks/lecture-obligatoire.mjs" --recherche || exit 2');
  const NC = 'PreToolUse[Read] lecture-obligatoire.mjs (réglages du bras)', NL = 'PreToolUse[Read] lecture-obligatoire.mjs --recherche (réglages du bras)';
  const sessions = (aiguille: boolean, declares: Hook[][], stdouts: string[]) => stdouts.reduce((c, x, i) => compterHooks(c, declares[i], x), releveVide(aiguille));
  it('les mêmes deux sessions d\'un bras NON aiguillé restent invalides : tous ses bancs reçoivent les mêmes réglages', () => {
    expect(hooksIncomplets('séquence s1', { A: [sessions(false, [[complet1], [leger]], [session('a'), session('b')])] })).toEqual([
      `${INSTRUMENT}séquence s1, bras A : hook ${NL} chargé dans 1 session(s) sur 2`, `${INSTRUMENT}séquence s1, bras A : hook ${NC} chargé dans 1 session(s) sur 2`]); // ordre des noms de la fiche
    expect(hooksIncomplets('séquence s1', { 'cadence-run': [sessions(true, [[complet1], [leger]], [session('a'), session('b')])] })).toEqual([]); // aiguillé : valide
  });
  it('bras aiguillé : une session sans aucun hook de ses réglages (--settings illisible) est invalide, et son voisin redevient « chargé dans 1 sur 2 »', () => {
    expect(hooksIncomplets('séquence s1', { 'cadence-run': [sessions(true, [[complet1], []], [session('a'), session('b')])] })).toEqual([
      `${INSTRUMENT}séquence s1, bras cadence-run : aucun hook des réglages du bras dans 1 session(s) sur 2 (bras aiguillé : --settings illisible ou sans hook)`,
      `${INSTRUMENT}séquence s1, bras cadence-run : hook ${NC} chargé dans 1 session(s) sur 2`]);
  });
  it('bras aiguillé : un hook donné que sa session devait appeler et n\'a pas appelé est invalide ; l\'aiguillage n\'excuse pas un greffon absent d\'une session', () => {
    expect(hooksIncomplets('séquence s1', { 'cadence-run': [sessions(true, [[complet1], [leger]], [session('a', false), session('b')])] })).toEqual([
      `${INSTRUMENT}séquence s1, bras cadence-run : hook ${NC} appelé dans 0 session(s) sur les 1 qui le devaient`]);
    const greffon = { ...releve(2, { 'SessionStart x (greffon cadence)': 1 }), aiguillees: 2 };
    expect(hooksIncomplets('banc 1', { 'cadence-run': [greffon] })).toEqual([`${INSTRUMENT}banc 1, bras cadence-run : hook SessionStart x (greffon cadence) chargé dans 1 session(s) sur 2`]);
    expect(hooksIncomplets('banc 1', { 'cadence-run': [{ ...releve(2, { [NC]: 1 }), aiguillees: 2 }] })).toEqual([]); // même compte, hook des réglages du bras : valide
    expect(hooksIncomplets('banc 1', { 'cadence-run': [{ ...releve(2, { [NC]: 1 }) }] })[0]).toMatch(/chargé dans 1 session\(s\) sur 2/); // relevé d'avant L1183, sans `aiguillees`
  });
  it('le pré-vol dit « instrument invalide » (pas « rouge systémique ») et met les lignes de l\'instrument d\'abord', async () => {
    const io = ioTest();
    const cause = await prevol([COURT], io, { court: async () => ['banc 1-a, bras A en échec : x', `${INSTRUMENT}banc 1, bras cadence-run : hook h chargé dans 1 session(s) sur 3`], sequence: async () => [] });
    expect(cause).toBe(`instrument invalide, pré-vol rouge (banc 1) : ${INSTRUMENT}banc 1, bras cadence-run : hook h chargé dans 1 session(s) sur 3`);
    expect(io.erreurs[0]).toMatch(/^ROUGE — instrument invalide \(pré-vol, banc 1\) : les bras ne sont pas mesurés tels que publiés, banc complet arrêté avant toute mesure : instrument invalide — banc 1/);
    const io2 = ioTest();
    expect(await prevol([COURT], io2, { court: async () => ['banc 1-a, bras A en échec : x'], sequence: async () => [] })).toBe('pré-vol rouge (banc 1) : banc 1-a, bras A en échec : x');
    expect(io2.erreurs[0]).toMatch(/^ROUGE — pré-vol, banc 1 : rouge systémique/);
  });
});

describe('relecture aveugle hors d\'atteinte (L1184, D-87)', () => {
  it('perdue dès que la moitié des bancs de base est acquise à la référence (toutes leurs répétitions) ; une répétition partagée ne compte pas', () => {
    const s = suiviRelecture(['1-a', '1-a', '3-b', '3-b', '7-c', '7-c'], 'A');
    s.noter('1-a', 'A'); expect(s.perdu()).toBe(false); // une répétition sur deux
    s.noter('1-a', 'A'); expect(s.pourRef()).toBe(1); expect(s.perdu()).toBe(false); // 1 sur 3 : le candidat peut encore gagner 3 et 7
    s.noter('3-b', 'A'); s.noter('3-b', 'egal'); expect(s.perdu()).toBe(false); // 3-b partagé : avis « égal » au verdict
    s.noter('7-c', 'A'); s.noter('7-c', 'A'); expect(s.perdu()).toBe(true); // 2 sur 3
  });
  it('deux bancs, un acquis à la référence : perdu (1 × 2 n\'est pas > 2) ; un banc non jugé (undefined) ne compte pas pour elle', () => {
    const s = suiviRelecture(['1-a', '3-b'], 'A');
    s.noter('1-a', undefined); expect(s.perdu()).toBe(false);
    s.noter('3-b', 'A'); expect(s.perdu()).toBe(true);
  });
  it('perdu ne revient jamais : une réponse tardive (banc parti avant) qui préfère le candidat ne rouvre pas le passage', () => {
    const s = suiviRelecture(['1-a', '3-b', '7-c'], 'A');
    s.noter('1-a', 'A'); s.noter('3-b', 'A'); expect(s.perdu()).toBe(true);
    s.noter('7-c', 'cadence-run'); expect(s.perdu()).toBe(true);
    s.noter('1-a', 'cadence-run'); expect(s.perdu()).toBe(true); // réponse en double d'un banc déjà acquis : il reste acquis (toutes ses répétitions notées)
  });

  // Passage réel, bras et juges simulés : le juge aveugle préfère le livrable du bras A (son brief le marque), dans les deux ordres.
  const commit = (cwd: string) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-am', 'bras'], { cwd });
  const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
  function racine(): string {
    const r = dossierTemp('relecture-l1184-');
    bancsDuCourt(r);
    for (const id of ['1-a', '3-b', '7-c']) writeFileSync(join(r, 'bancs', id, 'demande.md'), 'd');
    for (const b of ['A', 'C']) writeFileSync(join(r, `brief-${b}.md`), `BRAS-${b} {{DEMANDE}}`);
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief-A.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief-C.md')}\n`);
    return r;
  }
  const jouees: string[] = [];
  const exec: Executeur = (args, o) => {
    const p = args[args.indexOf('-p') + 1], m = /dans (\S+\.json)/.exec(p);
    if (m) {
      const qui = (k: string) => (existsSync(join(o.cwd, k, 'qui.txt')) ? readFileSync(join(o.cwd, k, 'qui.txt'), 'utf8') : '');
      writeFileSync(m[1], JSON.stringify(m[1].endsWith('meca.json') ? { X: meca, Y: meca, remplaces: [] }
        : { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: qui('X') === 'A' ? 'X' : 'Y', ui: 'na', raisons: '' }));
    } else if (!args.includes('--resume')) {
      const b = /BRAS-(\w+)/.exec(p)?.[1] ?? '?';
      writeFileSync(join(o.cwd, 'qui.txt'), b); execFileSync('git', ['add', 'qui.txt'], { cwd: o.cwd }); commit(o.cwd);
      jouees.push(`${o.cwd.split('/').slice(-2)[0]}/${b}`);
    }
    return { stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} }), code: 0 };
  };
  const prep = (_b: unknown, cible: string) => {
    mkdirSync(cible, { recursive: true });
    execFileSync('bash', ['-c', 'git init -q -b main && touch qui.txt && git add . && git -c user.email=t@t -c user.name=t commit -q -m base'], { cwd: cible });
    return { testsBase: 0 };
  };
  const jouer = async (auBout: boolean) => {
    const r = racine(), sortie: string[] = []; jouees.length = 0;
    const v = await passage({ racine: r, ref: 'A', cand: 'C', hebdo: false, juge: 'opus', horloge: horlogeAPas('2026-11-22T10:00:00Z', 60_000), exec, prep: prep as never,
      maintenant: new Date('2026-11-22T10:00:00Z'), empreinte: 'e1', home: r, out: (x) => sortie.push(x), auBout });
    return { r, v, sortie, jouees: [...jouees] };
  };
  it('passage avec juges : deux bancs sur trois préfèrent A, le troisième n\'est pas joué ; SAUTÉ le nomme ; verdict rouge ; ligne d\'historique', async () => {
    const { r, v, sortie, jouees: j } = await jouer(false);
    expect(j.map((x) => x.split('/')[0]).filter((x, i, a) => a.indexOf(x) === i)).toEqual(['1-a', '3-b']);
    expect(sortie.find((x) => x.startsWith('SAUTÉ — '))).toBe('SAUTÉ — relecture aveugle hors d\'atteinte (2 banc(s) de base sur 3 préfèrent A ; il en faut moins de la moitié), '
      + 'passage arrêté, verdict rouge (--jusquau-bout pour tout jouer) : bancs non joués : 7-c');
    expect(v.vert).toBe(false);
    expect(v.criteres.find((c) => c.nom === 'relecture aveugle')?.ok).toBe(false); // le verdict du sous-ensemble joué rougit sur le même critère
    const hist = readFileSync(join(r, 'historique.jsonl'), 'utf8').split('\n');
    expect(JSON.parse(hist[0])).toMatchObject({ bancs: ['1-a', '3-b'], sautes: ['7-c'], vert: false });
    // revue du 16-12, majeur 2 : ce court arrêté est un rouge du court pour la garde, l'alerte part (statut, verifier-publication, release, tour)
    const s = statut(hist, new Date('2026-11-22T12:00:00Z'), 'e1', { C: 'opus' });
    expect(s.alerte).toMatch(/^banc complet rouge le 2026-11-22 sur l'empreinte e1 \(banc court : relecture aveugle\)/);
    expect(s.a_rejouer).toEqual(['court']);
  }, 60_000);
  it('--jusquau-bout : les trois bancs se jouent, aucune ligne SAUTÉ', async () => {
    const { r, sortie, jouees: j } = await jouer(true);
    expect(new Set(j.map((x) => x.split('/')[0]))).toEqual(new Set(['1-a', '3-b', '7-c']));
    expect(sortie.some((x) => x.startsWith('SAUTÉ'))).toBe(false);
    expect(JSON.parse(readFileSync(join(r, 'historique.jsonl'), 'utf8').trim())).not.toHaveProperty('sautes'); // tout est joué : aucun banc sauté à dire
  }, 60_000);

  // Revue du 16-12, majeur 2 : la garde (verdict.ts) lit le court visé. La mesure de la revue : la même ligne rouge avec 1, 3, 7, puis avec 1 et 3 seulement.
  const MODELES = { 'cadence-run': 'opus' }, T = new Date('2026-12-01T12:00:00Z'), rouge = { vert: false, rouges: ['relecture aveugle'] };
  const vu = (...h: string[]) => { const x = statut(h, T, 'e1', MODELES); return { alerte: x.alerte, a_rejouer: x.a_rejouer }; };
  const ALERTE = 'banc complet rouge le 2026-11-30 sur l\'empreinte e1 (banc court : relecture aveugle)';
  it('garde : un court arrêté (bancs 1 et 3 joués, 7 sauté) lève la même alerte que le court rouge entier ; sans banc sauté, 1 et 3 ne sont pas un court', () => {
    expect(vu(l(rouge))).toEqual({ alerte: ALERTE, a_rejouer: ['court'] });
    expect(vu(l({ ...rouge, bancs: ['1-a', '3-b'], sautes: ['7-c'] }))).toEqual({ alerte: ALERTE, a_rejouer: ['court'] });
    expect(vu(l({ ...rouge, bancs: ['1-a#1', '1-a#2'], sautes: ['3-b', '7-c'] })).a_rejouer).toEqual(['court']); // répétitions, deux bancs sautés
    expect(vu(l({ ...rouge, bancs: ['1-a', '3-b'] }))).toEqual({ alerte: undefined, a_rejouer: [] }); // bench lancer --bancs 1,3 : pas le court
    expect(vu(l({ ...rouge, bancs: ['1-a', '3-b'], sautes: ['8-d'] }))).toEqual({ alerte: undefined, a_rejouer: [] }); // lancer --bancs 1,3,8 arrêté : pas le court
    for (const o of [{ niveau: 'mecanique' }, { eclair_ok: false }]) expect(vu(l({ ...rouge, bancs: ['1-a', '3-b'], sautes: ['7-c'], ...o })).a_rejouer, JSON.stringify(o)).toEqual([]);
    for (const sautes of [5, '7-c', [7], null]) expect(vu(l({ ...rouge, bancs: ['1-a', '3-b'], sautes })).a_rejouer, JSON.stringify(sautes)).toEqual([]); // champ illisible : ni plantage ni alerte
  });
  it('garde : l\'alerte d\'un court arrêté tombe sur un court entier vert écrit après lui, jamais sur une ligne verte à banc sauté ni sur un vert d\'avant', () => {
    const arrete = l({ ...rouge, bancs: ['1-a', '3-b'], sautes: ['7-c'] });
    expect(vu(arrete, l({ date: '2026-12-01T10:00:00Z' })).a_rejouer).toEqual([]);
    expect(vu(l({ date: '2026-11-29T10:00:00Z' }), arrete).a_rejouer).toEqual(['court']);
    expect(vu(arrete, l({ date: '2026-12-01T10:00:00Z', bancs: ['1-a', '3-b'], sautes: ['7-c'] })).a_rejouer).toEqual(['court']); // un vert qui n'a pas joué le banc 7 ne lève rien
  });
  it('garde : la publication reste refusée après un court arrêté, et une ligne verte à banc sauté ne vaut pas un court vert', () => {
    const court = (...h: string[]) => resteAJouer(h, 'e1', MODELES, []).court;
    expect(court(l())).toBe(false); // court entier vert : rien à rejouer
    expect(court(l(), l({ ...rouge, bancs: ['1-a', '3-b'], sautes: ['7-c'] }))).toBe(true);
    expect(court(l({ bancs: ['1-a', '3-b'], sautes: ['7-c'] }))).toBe(true);
  });
});

describe('bench complet borné : devis, refus avant toute session, plafond en route (L1184)', () => {
  const VERT_ECLAIR = eclair({ date: '2026-12-01T09:00:00Z' });
  const racine = (hist: string[], ...ids: string[]) => {
    const r = dossierTemp('complet-l1184-');
    bancsDuCourt(r);
    for (const id of ids) sequenceSansSortie(r, id);
    writeFileSync(join(r, 'bras.yaml'), 'A:\n  modele: opus\n  brief: b\ncadence-run:\n  modele: opus\n  brief: b\n');
    writeFileSync(join(r, 'historique.jsonl'), hist.length ? `${hist.join('\n')}\n` : '');
    rapportCourt(r, '2026-11-30T10:00:00Z', 15); rapportSequence(r, 'r-s1', 's1', 1, 10); // court ~15 $, séquence s1 ~10 $ × 2 répétitions
    return r;
  };
  const passes = [l({ vert: false }), seq('s1', { vert: false })]; // mesurés, rouges : à rejouer
  const libre: Forfait = { epuise: false, ligne: 'forfait hebdo : 40 %' }, plein: Forfait = { epuise: true, ligne: 'forfait hebdo : 100 %' };
  const deps = (o: { forfait?: () => Forfait; externe?: number | null; court?: (r: string) => void; sequence?: (r: string, id: string) => void } = {}) => {
    const appels: string[] = [];
    const rigueur: Rigueur = { externe: () => o.externe ?? 0, coeurs: () => 8, forfait: o.forfait ?? (() => libre) };
    return { appels, d: (r: string) => ({
      bench: async (a: string[]) => { appels.push(a.join(' ')); if (a[0] === 'court') o.court?.(r); return 0; },
      sequence: async (a: string[]) => { appels.push(a[0]); o.sequence?.(r, a[0]); return 0; },
      bruit: async () => 0, empreinte: () => 'e1', rigueur,
      prevol: async (p: string[]) => { appels.push(`prevol ${p.join(',')}`); return null; },
    }) };
  };
  it('--devis : la ligne DEVIS et le forfait, aucune session, 0', async () => {
    const r = racine([...passes, VERT_ECLAIR], 's1'), f = deps(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet(['--devis'], io, f.d(r))).toBe(0);
    expect(f.appels).toEqual([]);
    expect(io.sortie.find((x) => x.startsWith('DEVIS'))).toMatch(/^DEVIS — banc complet : ~35 \$ .*plafond 53 \$ \(1,5 × le devis/);
    expect(io.sortie).toContain('banc complet : forfait hebdo : 40 %');
  });
  it('forfait épuisé sans --budget : refus (2), rien lancé, cause dans complet-refus.txt ; avec --budget : le banc part', async () => {
    const r = racine([...passes, VERT_ECLAIR], 's1'), f = deps({ forfait: () => plein }), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet([], io, f.d(r))).toBe(2);
    expect(f.appels).toEqual([]);
    expect(io.erreurs.join('\n')).toMatch(/forfait hebdo : 100 %, épuisé.*--budget <\$> pour accepter de payer/);
    expect(readFileSync(join(r, 'complet-refus.txt'), 'utf8')).toMatch(/épuisé/);
    const g = deps({ forfait: () => plein });
    expect(await complet(['--budget', '100'], ioTest({ BENCH_ROOT: r, HOME: r }), g.d(r))).toBe(0);
    expect(g.appels.filter((x) => !x.startsWith('prevol'))).toEqual(['court --candidat cadence-run --reference A', 's1', 'statut']);
  });
  it('devis au-dessus de --budget, --budget invalide, pas d\'éclair vert : refus (2) avant toute session', async () => {
    for (const [args, hist, motif] of [[['--budget', '20'], [...passes, VERT_ECLAIR], /le devis \(~35 \$.*dépasse --budget 20 \$/], [['--budget', 'x'], [...passes, VERT_ECLAIR], /--budget attend un montant/],
      [[], [...passes, VERT_ECLAIR, eclair({ eclair_ok: false })], /dernier banc éclair .* est rouge/], [[], passes, /aucun banc éclair/]] as const) {
      const r = racine([...hist], 's1'), f = deps(), io = ioTest({ BENCH_ROOT: r, HOME: r });
      expect(await complet([...args], io, f.d(r)), String(motif)).toBe(2);
      expect(f.appels).toEqual([]);
      expect(io.erreurs.join('\n')).toMatch(motif);
    }
  });
  it('instrument invalide (charge externe, secrets du court) : ROUGE — instrument invalide en minutes, premier rouge daté, rien lancé', async () => {
    const r = racine([...passes, VERT_ECLAIR], 's1'), f = deps({ externe: 6 }), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet([], io, f.d(r))).toBe(2);
    expect(f.appels).toEqual([]);
    expect(io.erreurs.join('\n')).toMatch(/^ROUGE — instrument invalide — banc complet arrêté avant toute session : charge externe 6,00 au-dessus du seuil 4/m);
    expect(JSON.parse(readFileSync(join(r, FICHIER_DELAIS), 'utf8').trim())).toMatchObject({ cause: expect.stringMatching(/^instrument invalide — charge externe/), minutes: 0 });
    const r2 = racine([...passes, VERT_ECLAIR], 's1'), g = deps(), io2 = ioTest({ BENCH_ROOT: r2, HOME: r2 });
    execFileSync('rm', [join(r2, 'secrets', '7-c', 'mesure.md')]);
    expect(await complet([], io2, g.d(r2))).toBe(2);
    expect(io2.erreurs.join('\n')).toMatch(/instrument invalide.*7-c.*mesure\.md absent/);
  });
  it('les secrets du court ne sont pas exigés quand le court est repris vert (seule une séquence se joue)', async () => {
    const r = racine([seq('s1', { vert: false }), VERT_ECLAIR], 's1'), f = deps(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    execFileSync('rm', [join(r, 'secrets', '7-c', 'mesure.md')]);
    const a = avantLancement({ args: [], io, racine: r, hist: [], ordre: ['s1'], emp: 'e1', repetitions: 2, r: f.d(r).rigueur });
    expect('code' in a ? a : 'borne').toEqual({ code: 2 }); // sans historique : pas d'éclair
    const b = avantLancement({ args: [], io, racine: r, hist: [VERT_ECLAIR], ordre: ['s1'], emp: 'e1', repetitions: 2, r: f.d(r).rigueur });
    expect('avant' in b).toBe(true);
  });
  it('plafond en route : le court a coûté plus que son devis, la séquence n\'part pas ; ARRÊT et SAUTÉ, 1, premier rouge daté', async () => {
    const r = racine([...passes, VERT_ECLAIR], 's1');
    const f = deps({ court: (x) => { rapportCourt(x, '2026-11-09T10:00:00Z', 40); appendFileSync(join(x, 'historique.jsonl'), `${l({ date: '2026-11-09T10:00:00Z' })}\n`); } });
    const io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet([], io, f.d(r))).toBe(1);
    expect(f.appels.filter((x) => !x.startsWith('prevol'))).toEqual(['court --candidat cadence-run --reference A', 'statut']); // s1 jamais lancée
    expect(io.erreurs.join('\n')).toMatch(/ARRÊT — banc complet arrêté avant la séquence s1 : plafond 53 \$ \(1,5 × le devis.*\) : ~40 \$ dépensés, la séquence s1 en coûterait ~20 \$/);
    expect(io.sortie.join('\n')).toMatch(/SAUTÉ — banc complet arrêté, banc complet borné \(plafond 53 \$.*\) : séquence non jouée : s1/);
    expect(JSON.parse(readFileSync(join(r, FICHIER_DELAIS), 'utf8').trim())).toMatchObject({ cause: expect.stringMatching(/^banc arrêté, plafond 53 \$/) });
  });
  it('--jusquau-bout ne passe pas le plafond ; il est transmis au court (sinon le court s\'arrête sur la relecture perdue)', async () => {
    const r = racine([...passes, VERT_ECLAIR], 's1');
    const f = deps({ court: (x) => { rapportCourt(x, '2026-11-09T10:00:00Z', 40); appendFileSync(join(x, 'historique.jsonl'), `${l({ date: '2026-11-09T10:00:00Z' })}\n`); } });
    expect(await complet(['--jusquau-bout'], ioTest({ BENCH_ROOT: r, HOME: r }), f.d(r))).toBe(1);
    expect(f.appels.filter((x) => !x.startsWith('prevol'))).toEqual(['court --candidat cadence-run --reference A --jusquau-bout', 'statut']);
  });
  it('forfait épuisé en route sans --budget : arrêt avant la partie suivante ; avec --budget, le banc continue', async () => {
    const r = racine([...passes, VERT_ECLAIR], 's1');
    let lectures = 0; const f = deps({ forfait: () => (++lectures > 2 ? plein : libre) }); // départ, avant le court : libre ; avant s1 : épuisé
    const io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet([], io, f.d(r))).toBe(1);
    expect(f.appels.filter((x) => !x.startsWith('prevol'))).toEqual(['court --candidat cadence-run --reference A', 'statut']);
    expect(io.erreurs.join('\n')).toMatch(/ARRÊT — banc complet arrêté avant la séquence s1 : forfait épuisé pendant le banc : forfait hebdo : 100 %/);
    lectures = 0; const g = deps({ forfait: () => (++lectures > 2 ? plein : libre) });
    expect(await complet(['--budget', '100'], ioTest({ BENCH_ROOT: r, HOME: r }), g.d(r))).toBe(0);
  });
  it('une partie jamais mesurée compte au prix de la plus chère : devis 15 + 20 + 20 (s2 inconnue) au-dessus de --budget 50, refus ; 55 l\'accepte', async () => {
    const h = [...passes, seq('s2', { vert: false, run: 'r-sans-rapport' }), VERT_ECLAIR];
    const r = racine(h, 's1', 's2'), f = deps(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet(['--budget', '50'], io, f.d(r))).toBe(2);
    expect(f.appels).toEqual([]);
    expect(io.erreurs.join('\n')).toMatch(/le devis \(~55 \$, parties jamais mesurées au prix de la plus chère\) dépasse --budget 50 \$/);
    expect(io.sortie.find((x) => x.startsWith('DEVIS'))).toMatch(/plus 1 partie\(s\) jamais mesurée\(s\).*séquence s2 jamais mesurée/);
    const g = deps();
    expect(await complet(['--budget', '55'], ioTest({ BENCH_ROOT: r, HOME: r }), g.d(r))).toBe(0);
    expect(g.appels.filter((x) => !x.startsWith('prevol'))).toEqual(['court --candidat cadence-run --reference A', 's1', 's2', 'statut']);
  });
  it('plafond en route : s2 inconnue, plafond 60 $ : court 25 $ et s1 22 $ dépensés, s2 (au prix de s1, 20) ne part pas', async () => {
    const r = racine([...passes, seq('s2', { vert: false, run: 'r-sans-rapport' }), VERT_ECLAIR], 's1', 's2');
    const f = deps({
      court: (x) => { rapportCourt(x, '2026-11-09T10:00:00Z', 25); appendFileSync(join(x, 'historique.jsonl'), `${l({ date: '2026-11-09T10:00:00Z' })}\n`); },
      sequence: (x, id) => { rapportSequence(x, 'r-neuf', id, 1, 22); appendFileSync(join(x, 'historique.jsonl'), `${seq(id, { run: 'r-neuf', repetitions: 1 })}\n`); },
    });
    const io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet(['--budget', '60'], io, f.d(r))).toBe(1); // devis : 15 + 20 + 20 (s2 au prix de s1) = 55 ≤ 60
    expect(f.appels.filter((x) => !x.startsWith('prevol'))).toEqual(['court --candidat cadence-run --reference A', 's1', 'statut']);
    expect(io.erreurs.join('\n')).toMatch(/avant la séquence s2 : plafond 60 \$ \(--budget\) : ~47 \$ dépensés, la séquence s2 en coûterait ~20 \$/);
  });
});

describe('revue du 16-12, mineurs : aide, usage et --devis (L1184)', () => {
  const aide = async () => { const io = ioTest(); await run(['help'], io); return io.sortie.join('\n'); };
  it('l\'aide de cadence2 montre chaque option de l\'usage du banc complet, --budget et --devis compris', async () => {
    const a = await aide(), options = USAGE_COMPLET.match(/--[a-z-]+/g) ?? [];
    expect(options).toEqual(expect.arrayContaining(['--budget', '--devis', '--sequences', '--juge', '--tout', '--jusquau-bout']));
    const ligne = a.split('\n').find((x) => x.includes('bench complet '))!;
    for (const o of options) expect(ligne, o).toContain(o);
    expect(ligne).toContain(USAGE_COMPLET.replace('usage : ', ''));
  });
  it('l\'aide, l\'usage de bench et la doc disent que court, hebdo, eclair et lancer s\'arrêtent aussi sur la relecture perdue, sauf --jusquau-bout', async () => {
    expect((await aide()).split('\n').find((x) => x.includes('bench court|hebdo'))).toMatch(/\[--jusquau-bout\].*avec juges \(court, hebdo, eclair, lancer\).*relecture aveugle est perdue, sauf --jusquau-bout/);
    const io = ioTest({ BENCH_ROOT: dossierTemp('usage-l1184-') });
    expect(await run(['bench', 'inconnu'], io)).toBe(2);
    expect(io.erreurs.join('\n')).toMatch(/\[--jusquau-bout : court, hebdo, eclair et lancer s'arrêtent sinon dès que la relecture aveugle est perdue\]/);
    const doc = readFileSync(join(import.meta.dirname, '..', '..', 'docs', 'v2', 'banc.md'), 'utf8');
    expect(doc).toMatch(/`bench hebdo`, `bench eclair` et `bench lancer` s'arrêtent de même/);
  });

  const racine = (hist: string[]) => {
    const r = dossierTemp('devis-revue-l1184-');
    bancsDuCourt(r); sequenceSansSortie(r, 's1');
    writeFileSync(join(r, 'bras.yaml'), 'A:\n  modele: opus\n  brief: b\ncadence-run:\n  modele: opus\n  brief: b\n');
    writeFileSync(join(r, 'historique.jsonl'), `${hist.join('\n')}\n`);
    rapportCourt(r, '2026-11-30T10:00:00Z', 15); rapportSequence(r, 'r-s1', 's1', 1, 10);
    return r;
  };
  const deps = (perime: string | null) => {
    const appels: string[] = [];
    const construction: Construction = { repo: '/depot', perime: () => perime, nonCommite: () => { appels.push('nonCommite'); return null; },
      construire: () => { appels.push('construire'); return null; }, relancer: async () => { appels.push('relancer'); return 7; } };
    return { appels, d: { bench: async (a: string[]) => { appels.push(a.join(' ')); return 0; }, sequence: async (a: string[]) => { appels.push(a[0]); return 0; }, bruit: async () => 0,
      empreinte: () => 'e1', construction, rigueur: { externe: () => 0, coeurs: () => 8, forfait: () => ({ epuise: false, ligne: 'forfait hebdo : 40 %' }) } } };
  };
  const rouges = [l({ vert: false }), seq('s1', { vert: false }), eclair({ date: '2026-12-01T09:00:00Z' })];
  it('--devis sur un dist périmé : rien n\'est construit ni relancé, le devis sort, 0 ; sans --devis, la construction part', async () => {
    const r = racine(rouges), f = deps('v2/dist périmé : lancer npm run build'), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet(['--devis'], io, f.d)).toBe(0);
    expect(f.appels).toEqual([]);
    expect(io.sortie).toContain('banc complet : v2/dist périmé ; --devis ne construit rien, le banc devra construire v2 avant de mesurer');
    expect(io.sortie.find((x) => x.startsWith('DEVIS'))).toMatch(/^DEVIS — banc complet : ~35 \$/);
    const g = deps('v2/dist périmé : lancer npm run build');
    expect(await complet([], ioTest({ BENCH_ROOT: r, HOME: r }), g.d)).toBe(7); // le code de la relance
    expect(g.appels).toEqual(['nonCommite', 'construire', 'relancer']);
    const h = deps(null), io3 = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet(['--devis'], io3, h.d)).toBe(0);
    expect(io3.sortie.some((x) => x.includes('ne construit rien'))).toBe(false); // dist à jour : rien à dire
  });
  it('--devis quand il n\'y a rien à rejouer : 0 $ dit, puis le devis de --tout, aucune commande ; sans --devis, statut et garde comme avant', async () => {
    const verts = [l(), seq('s1'), seq('s1', { repetition: 2 }), eclair({ date: '2026-12-01T09:00:00Z' })];
    const r = racine(verts), f = deps(null), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet(['--devis'], io, f.d)).toBe(0);
    expect(f.appels).toEqual([]);
    const i = io.sortie.indexOf('DEVIS — banc complet : 0 $, aucune session ne partirait (rien à rejouer) ; le devis de --tout :');
    expect(i).toBeGreaterThan(-1);
    expect(io.sortie.slice(i + 1).find((x) => x.startsWith('DEVIS'))).toMatch(/^DEVIS — banc complet : ~35 \$ .*court ~15 \$.*séquence s1 ~20 \$/);
    const g = deps(null);
    expect(await complet([], ioTest({ BENCH_ROOT: r, HOME: r }), g.d)).toBe(0);
    expect(g.appels).toEqual(['statut', 'verifier-publication']);
  });
});
