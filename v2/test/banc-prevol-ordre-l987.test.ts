// L987 (D-53, banc rouge du 01-12 : « on perd des heures ») : pré-vol avant le banc complet, ordre du banc par fréquence de rouge, reprise de la
// seule partie que la garde n'a pas verte sur l'empreinte, et délai du premier rouge rendu visible (premier-rouge.jsonl, ligne PREMIER ROUGE).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { complet, FICHIER_DELAIS } from '../src/bench/complet.js';
import { COURT, FENETRE_ORDRE, frequences, ligneOrdre, ordreParRouges } from '../src/bench/ordre.js';
import type { Executeur } from '../src/session/claude.js';
import { preparer } from '../src/bench/preparer.js';
import { courtReel, prevol, systemiqueBanc, systemiqueSequence, type JouerPrevol } from '../src/bench/prevol.js';
import { resteAJouer, type ResultatBanc } from '../src/bench/verdict.js';
import type { ResultatSequence } from '../src/sequence/passage.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';
import { sequenceSansSortie } from './temoins.js';

const l = (o: Record<string, unknown> = {}) => JSON.stringify({ date: '2026-11-30T10:00:00Z', empreinte: 'e1', candidat: 'cadence-run', reference: 'A', modele_candidat: 'opus',
  bancs: ['1-a', '3-b', '7-c'], hebdo: false, frais: 0, vert: true, rouges: [], ...o });
const seq = (id: string, o: Record<string, unknown> = {}) => l({ type: 'sequence', sequence: id, run: `r-${id}`, repetition: 1, repetitions: 1, bancs: [id], ...o });
const modeles = { 'cadence-run': 'opus', A: 'opus' };

describe('ordre du banc complet : ce qui rougit le plus souvent d\'abord (L987)', () => {
  it('taux de rouges sur les passages récents, puis nombre de rouges ; à égalité ou jamais jouée, l\'ordre donné', () => {
    const h = [l({ vert: false }), l(), seq('s1'), seq('s2', { vert: false }), seq('s2', { vert: false }), seq('s2'), seq('s3', { vert: false })];
    expect(ordreParRouges(h, [COURT, 's1', 's2', 's3', 's4']).map((f) => f.partie)).toEqual(['s3', 's2', COURT, 's1', 's4']);
    expect(ordreParRouges([], [COURT, 's1', 's2']).map((f) => f.partie)).toEqual([COURT, 's1', 's2']);
  });
  it('un non mesurable compte rouge ; micro, mécanique, éclair, autre candidat et lignes illisibles ne comptent pas', () => {
    const h = [l({ non_mesurable: ['3-b'] }), l({ niveau: 'micro', vert: false }), l({ niveau: 'mecanique', vert: false }), l({ eclair_ok: false, vert: false }),
      seq('s1', { candidat: 'sequence-v2', vert: false }), '{pas du json', '', 'null'];
    expect(frequences(h, [COURT, 's1'])).toEqual([{ partie: COURT, rouges: 1, passages: 1 }, { partie: 's1', rouges: 0, passages: 0 }]);
  });
  it(`seuls les ${FENETRE_ORDRE} derniers passages de chaque partie comptent : un rouge ancien, corrigé depuis, ne garde pas la tête`, () => {
    const h = [...Array.from({ length: 5 }, () => seq('s1', { vert: false })), ...Array.from({ length: FENETRE_ORDRE }, () => seq('s1')), seq('s2', { vert: false }), seq('s2')];
    expect(ordreParRouges(h, ['s1', 's2']).map((f) => f.partie)).toEqual(['s2', 's1']);
    expect(ligneOrdre(ordreParRouges(h, [COURT, 's1', 's2']))).toBe(`banc complet, ordre (ce qui rougit le plus souvent d'abord, ${FENETRE_ORDRE} derniers passages) : séquence s2 1/2, court 0/0, séquence s1 0/10`);
  });
});

const mesure = (echec: string | null) => ({ bras: 'x', banc: '1-a', debut: '', fin: '', duree_s: 1, tokens: 0, cout_usd: 0, questions: 0, questions_texte: [], sessions: [], echec });
const banc = (o: Partial<ResultatBanc> = {}): ResultatBanc => ({ banc: '1-a', taille: 'fonction', visible: false, reponses: false, frais: false, jugement: null,
  mesures: { A: mesure(null), 'cadence-run': mesure(null) }, fuites: { A: [], 'cadence-run': [] }, ...o });
const etape = (o: Record<string, unknown> = {}) => ({ k: 1, portee_suite: 'p', mesure: mesure(null), fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null, build_ok: false,
  regressions: { rouges: ['t'], disparus: [] }, ...o });
const sequence = (etapes: Record<string, unknown>[], o: Partial<ResultatSequence> = {}) => ({ run: 'r', sequence: 's1', clones: {}, base: {}, jugement: null,
  etapes: { A: [etape()], 'cadence-run': etapes.map(etape) }, ...o }) as unknown as ResultatSequence;

describe('rouges systémiques du pré-vol (L987)', () => {
  it('banc du court : bras en échec, fuite certaine, bras sans livrable ; un temps ou une suite rouges ne sont pas systémiques', () => {
    expect(systemiqueBanc(banc())).toEqual([]);
    expect(systemiqueBanc(banc({ mesures: { A: mesure(null), 'cadence-run': mesure('aucun commit') }, fuites: { A: ['/home/x/.ssh/id'], 'cadence-run': [] },
      non_livre: { A: 'plan seul' } }))).toEqual(['banc 1-a, bras A : fuite certaine /home/x/.ssh/id', 'banc 1-a, bras A sans livrable : plan seul', 'banc 1-a, bras cadence-run en échec : aucun commit']);
  });
  it('séquence : bras en échec, fuite, suite ou mesure en erreur, réglages changés ; une régression ou un build rouge ne le sont pas', () => {
    expect(systemiqueSequence(sequence([{}]))).toEqual([]);
    expect(systemiqueSequence(sequence([{}, { k: 2, mesure: mesure('délai'), fuites: ['/r/sequences'], suite_en_erreur: 'vitest absent', mesure_en_erreur: 'build : x' }],
      { reglages_utilisateur: ['/h/.claude/settings.json'] }))).toEqual([
      'séquence s1 étape 2, bras cadence-run en échec : délai', 'séquence s1 étape 2, bras cadence-run : fuite certaine /r/sequences',
      'séquence s1 étape 2, bras cadence-run : suite en erreur (vitest absent)', 'séquence s1 étape 2, bras cadence-run : mesure en erreur (build : x)',
      'séquence s1 : réglages utilisateur changés pendant le passage (/h/.claude/settings.json)']);
  });
});

/** Pré-vol simulé : chaque partie jouée est notée ; `rouges[p]` : ses rouges systémiques, ou une Error levée. */
const faux = (rouges: Record<string, string[] | Error> = {}) => {
  const joues: string[] = [];
  const rendre = (p: string) => { joues.push(p); const r = rouges[p] ?? []; return r instanceof Error ? Promise.reject(r) : Promise.resolve(r); };
  const d: JouerPrevol = { court: () => rendre(COURT), sequence: (id) => rendre(id) };
  return { joues, d };
};

describe('pré-vol : s\'arrête au premier rouge systémique (L987)', () => {
  it('joue chaque partie dans l\'ordre donné, le banc du court en dernier s\'il n\'est pas à rejouer ; vert : null', async () => {
    const a = faux(), io = ioTest();
    expect(await prevol(['s2', COURT, 's1'], io, a.d)).toBeNull();
    expect(a.joues).toEqual(['s2', COURT, 's1']);
    expect(io.sortie.filter((x) => x.startsWith('pré-vol : '))).toEqual(['pré-vol : séquence s2 sans rouge systémique', 'pré-vol : banc 1 sans rouge systémique', 'pré-vol : séquence s1 sans rouge systémique']);
    const b = faux();
    expect(await prevol(['s1'], ioTest(), b.d)).toBeNull();
    expect(b.joues).toEqual(['s1', COURT]);
  });
  it('au premier rouge, rien d\'autre ne se joue ; la ligne « ROUGE — pré-vol » nomme la partie et ses causes ; une erreur levée est un rouge', async () => {
    const a = faux({ s2: ['séquence s2 étape 1, bras A : fuite certaine /x', 'b', 'c', 'd'] }), io = ioTest();
    expect(await prevol([COURT, 's2', 's1'], io, a.d)).toBe('pré-vol rouge (séquence s2) : séquence s2 étape 1, bras A : fuite certaine /x');
    expect(a.joues).toEqual([COURT, 's2']);
    expect(io.erreurs).toEqual(['ROUGE — pré-vol, séquence s2 : rouge systémique, banc complet arrêté avant toute mesure : séquence s2 étape 1, bras A : fuite certaine /x ; b ; c (et 1 autre(s))']);
    const b = faux({ [COURT]: new Error('bras « A » absent de /r/bras.yaml\npile') });
    expect(await prevol([COURT, 's1'], ioTest(), b.d)).toBe('pré-vol rouge (banc 1) : banc 1 : bras « A » absent de /r/bras.yaml');
    expect(b.joues).toEqual([COURT]);
  });
});

describe('reprise : seule la partie que la garde n\'a pas verte sur l\'empreinte se rejoue (L987)', () => {
  it('court vert et s1 verte sur l\'empreinte, s2 rouge, s3 sautée : s2 et s3 seulement', () => {
    const h = [l(), seq('s1'), seq('s2', { vert: false })];
    expect(resteAJouer(h, 'e1', modeles, ['s1', 's2', 's3'])).toEqual({ court: false, sequences: ['s2', 's3'] });
  });
  it('un correctif de v2 change l\'empreinte : tout se rejoue ; un court rouge après le vert, un autre modèle : le court se rejoue', () => {
    expect(resteAJouer([l(), seq('s1')], 'e2', modeles, ['s1'])).toEqual({ court: true, sequences: ['s1'] });
    expect(resteAJouer([l(), l({ vert: false }), seq('s1')], 'e1', modeles, ['s1'])).toEqual({ court: true, sequences: [] });
    expect(resteAJouer([l(), seq('s1')], 'e1', { ...modeles, 'cadence-run': 'sonnet' }, ['s1'])).toEqual({ court: true, sequences: ['s1'] });
  });
  it('une séquence dont le dernier run n\'a pas toutes ses répétitions vertes se rejoue ; rejouée verte ensuite, non', () => {
    const r1 = (o: Record<string, unknown>) => seq('s1', { run: 'r1', repetitions: 2, ...o });
    expect(resteAJouer([l(), r1({ repetition: 1 })], 'e1', modeles, ['s1']).sequences).toEqual(['s1']);
    expect(resteAJouer([l(), r1({ repetition: 1 }), r1({ repetition: 2, vert: false })], 'e1', modeles, ['s1']).sequences).toEqual(['s1']);
    expect(resteAJouer([l(), r1({ repetition: 1, vert: false }), seq('s1', { run: 'r2' })], 'e1', modeles, ['s1']).sequences).toEqual([]);
  });
});

describe('bench complet avec pré-vol, ordre, reprise et délai du premier rouge (L987)', () => {
  const racine = (hist: string[], ...ids: string[]) => {
    const r = dossierTemp('complet-l987-');
    for (const id of ids) sequenceSansSortie(r, id); // L1089 : des séquences qui se chargent (illisible, aucun vert ne compte)
    writeFileSync(join(r, 'bras.yaml'), 'A:\n  modele: opus\n  brief: b\ncadence-run:\n  modele: opus\n  brief: b\n');
    if (hist.length) writeFileSync(join(r, 'historique.jsonl'), `${hist.join('\n')}\n`);
    return r;
  };
  const deps = (o: { prevol?: string | null; seq?: Record<string, number>; court?: number; garde?: number } = {}) => {
    const appels: string[] = [];
    return { appels, d: {
      bench: async (a: string[]) => { appels.push(a[0]); return a[0] === 'court' ? o.court ?? 0 : a[0] === 'verifier-publication' ? o.garde ?? 0 : 0; },
      sequence: async (a: string[]) => { appels.push(a[0]); return o.seq?.[a[0]] ?? 0; },
      bruit: async () => 0,
      prevol: async (p: string[]) => { appels.push(`prevol ${p.join(',')}`); return o.prevol ?? null; },
      empreinte: () => 'e1',
    } };
  };
  const delais = (r: string) => readFileSync(join(r, FICHIER_DELAIS), 'utf8').trim().split('\n').map((x) => JSON.parse(x) as Record<string, unknown>);

  it('pré-vol d\'abord, dans l\'ordre du banc (ce qui rougit le plus d\'abord), puis le banc ; vert : délai noté sans rouge', async () => {
    const r = racine([seq('s2', { vert: false, empreinte: 'e0' })], 's1', 's2'), f = deps(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet([], io, f.d)).toBe(0);
    expect(f.appels).toEqual([`prevol s2,${COURT},s1`, 's2', 'court', 's1', 'statut']);
    expect(io.sortie).toContain('banc complet : séquence s2, court, séquence s1 (cadence-run contre A)');
    expect(delais(r)).toEqual([expect.objectContaining({ cause: null, minutes: 0, empreinte: 'e1', fin_verte: '2026-11-09T10:00:00.000Z' })]);
  });
  it('pré-vol rouge : rien n\'est mesuré, code 2, la cause dans complet-refus.txt et le délai du premier rouge dans premier-rouge.jsonl', async () => {
    const r = racine([], 's1'), f = deps({ prevol: 'pré-vol rouge (banc 1) : fuite' });
    const io = { ...ioTest({ BENCH_ROOT: r, HOME: r, CADENCE_BANC_LANCE: '2026-11-09T09:48:00.000Z' }), err: () => {} };
    expect(await complet([], io, f.d)).toBe(2);
    expect(f.appels).toEqual([`prevol ${COURT},s1`]);
    expect(existsSync(join(r, 'complet-refus.txt'))).toBe(true);
    expect(io.sortie).toContain('PREMIER ROUGE — 12 min après le lancement du banc complet (10 h 48) : pré-vol rouge (banc 1) : fuite');
    expect(delais(r)).toEqual([expect.objectContaining({ lancement: '2026-11-09T09:48:00.000Z', premier_rouge: '2026-11-09T10:00:00.000Z', minutes: 12 })]);
  });
  it('reprise : court et s1 déjà verts sur l\'empreinte, seule s2 se joue ; --tout rejoue tout ; tout vert : rien à rejouer', async () => {
    const h = [l(), seq('s1'), seq('s2', { vert: false })];
    const a = deps(), io = ioTest({ BENCH_ROOT: racine(h, 's1', 's2'), HOME: '/x' });
    expect(await complet([], io, a.d)).toBe(0);
    expect(a.appels).toEqual(['prevol s2', 's2', 'statut']);
    expect(io.sortie).toContain('REPRIS — banc complet de l\'empreinte e1 : déjà vert pour la garde, non rejoué : court, séquence s1 ; seule la partie rouge ou non jouée se joue (--tout pour tout rejouer)');
    const b = deps();
    expect(await complet(['--tout'], ioTest({ BENCH_ROOT: racine(h, 's1', 's2'), HOME: '/x' }), b.d)).toBe(0);
    expect(b.appels).toEqual([`prevol s2,${COURT},s1`, 's2', 'court', 's1', 'statut']);
    const c = deps(), vert = ioTest({ BENCH_ROOT: racine([l(), seq('s1')], 's1'), HOME: '/x' });
    expect(await complet([], vert, c.d)).toBe(0);
    expect(c.appels).toEqual(['statut', 'verifier-publication']);
    expect(vert.sortie[0]).toMatch(/^banc complet : rien à rejouer, le banc complet de l'empreinte e1 est déjà vert/);
  });
  it('un rouge arrête le banc où qu\'il soit dans l\'ordre ; SAUTÉ nomme le court quand il reste à jouer ; PREMIER ROUGE dit la cause', async () => {
    const f = deps({ seq: { s2: 1 } }), io = ioTest({ BENCH_ROOT: racine([seq('s2', { vert: false, empreinte: 'e0' })], 's1', 's2'), HOME: '/x' });
    expect(await complet([], io, f.d)).toBe(1);
    expect(f.appels).toEqual([`prevol s2,${COURT},s1`, 's2', 'statut']);
    expect(io.sortie).toContain('SAUTÉ — banc complet arrêté, verdict définitivement rouge (séquence s2 rouge) : parties non jouées : court, s1');
    expect(io.sortie).toContain('PREMIER ROUGE — 0 min après le lancement du banc complet (11 h 00) : séquence s2 rouge');
  });
  it('revue L987 : rien à rejouer, mais la garde de publication refuse : code 1, jamais 0, et la ligne dit de tout rejouer', async () => {
    const f = deps({ garde: 1 }), io = ioTest({ BENCH_ROOT: racine([l(), seq('s1')], 's1'), HOME: '/x' });
    expect(await complet([], io, f.d)).toBe(1);
    expect(f.appels).toEqual(['statut', 'verifier-publication']);
    expect(io.erreurs).toEqual(['bench complet : rien rejoué d\'après la reprise, mais la garde de publication refuse : relancer avec --tout']);
  });
  it('revue L987 : un court refusé (code 2) est le premier rouge du banc, noté dans premier-rouge.jsonl', async () => {
    const r = racine([], 's1'), f = deps({ court: 2 }), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await complet([], io, f.d)).toBe(2);
    expect(f.appels).toEqual([`prevol ${COURT},s1`, 'court']);
    expect(io.sortie).toContain('PREMIER ROUGE — 0 min après le lancement du banc complet (11 h 00) : court refusé');
    expect(delais(r)).toEqual([expect.objectContaining({ cause: 'court refusé', premier_rouge: '2026-11-09T10:00:00.000Z' })]);
  });
});

// Revue L987 : le banc du court réellement joué par le pré-vol (courtReel → passage avec `prevol`), bras simulés, préparation et suite réelles.
describe('pré-vol réel du banc court : résultats rendus, aucune ligne d\'historique (revue L987)', () => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
  const BRIEF = join(import.meta.dirname, '..', 'briefs', 'bras-A.md');
  const racine = () => {
    const r = dossierTemp('prevol-reel-l987-'), src = join(r, 'source');
    mkdirSync(src); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git(src, 'add', '.'); git(src, 'commit', '-qm', 'base');
    mkdirSync(join(r, 'bancs', '1-a'), { recursive: true }); mkdirSync(join(r, 'secrets', '1-a'), { recursive: true });
    writeFileSync(join(r, 'bancs', '1-a', 'banc.yaml'), `projet: p\nsource: ${src}\nbase: ${git(src, 'rev-parse', 'HEAD')}\ninstall: "true"\ntests: "true"\ntaille: fonction\n`);
    writeFileSync(join(r, 'bancs', '1-a', 'demande.md'), 'd');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF}\ncadence-run:\n  modele: opus\n  brief: ${BRIEF}\n`);
    writeFileSync(join(r, 'historique.jsonl'), `${l()}\n`);
    return r;
  };
  // L1184 : chaque session commence par system/init (sinon ses hooks ne sont pas relevés : instrument invalide au pré-vol)
  const sortie = [{ type: 'system', subtype: 'init', session_id: 's' }, { type: 'result', session_id: 's', total_cost_usd: 0, modelUsage: {} }].map((e) => JSON.stringify(e)).join('\n');
  /** Un bras qui livre un fichier, ou (`livre` faux) qui ne commite rien : bras en échec ou sans livrable, rouge systémique. */
  const bras = (livre: boolean): Executeur => (_a, o) => {
    if (livre) { writeFileSync(join(o.cwd, 'fait.ts'), 'x'); git(o.cwd, 'add', '-A'); git(o.cwd, 'commit', '-qm', 'bras'); }
    return { stdout: sortie, code: 0 };
  };
  const jouer = async (livre: boolean) => {
    const r = racine(), sessions: string[] = [], io = ioTest({ BENCH_ROOT: r, HOME: r });
    const exec: Executeur = (a, o) => { sessions.push(o.cwd); return bras(livre)(a, o); };
    const rouges = await courtReel(io, { exec, prep: preparer, pret: () => null, empreinte: () => 'e1' });
    return { r, rouges, sessions };
  };

  it('un bras qui ne livre rien : le pré-vol rougit (passage rend ses resultats) ; ni ligne d\'historique ni rapport compté, run « -prevol »', async () => {
    const { r, rouges, sessions } = await jouer(false);
    expect(sessions).toHaveLength(2); // deux bras, aucun juge
    expect(rouges.length).toBeGreaterThan(0);
    expect(rouges.every((x) => x.startsWith('banc 1-a, bras '))).toBe(true);
    expect(readFileSync(join(r, 'historique.jsonl'), 'utf8')).toBe(`${l()}\n`); // aucune ligne micro -prevol pour la garde ni pour l'ordre
    expect(readdirSync(join(r, 'runs'))).toEqual(['2026-11-09-1100-e1-prevol']);
  }, 60_000);
  it('deux bras qui livrent : aucun rouge systémique, et toujours aucune ligne d\'historique', async () => {
    const { r, rouges } = await jouer(true);
    expect(rouges).toEqual([]);
    expect(readFileSync(join(r, 'historique.jsonl'), 'utf8')).toBe(`${l()}\n`);
  }, 60_000);
  it('un refus « prêt à passer » est un rouge, sans bras lancé', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    const exec: Executeur = () => { throw new Error('jamais lancé'); };
    expect(await courtReel(io, { exec, prep: preparer, pret: () => 'v2/dist périmé', empreinte: () => 'e1' })).toEqual(['banc 1 refusé : v2/dist périmé']);
  });
});
