import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  argsAgent, argsCodeReview, avancer, avisValable, brancheDuLot, casDuBanc, citeLeLot, empreinteCas, exigerVersion, fichiersDuLot, juger, main, monterRevue,
  OUTILS_INTERDITS, planDuBanc, type Banc, type Lanceur,
} from '../scripts/banc-code-review.mjs';
import {
  briefDuJuge, comparerVersions, ecartsDuJuge, empreinte, empreinteAvis, familleDe, famillesDeJuge, lireAvis, lireSession, relecteursDe, resumer, reviewMd,
  TEMOIN_REVIEW_MD, versionDe, type Revue,
} from '../scripts/banc-code-review-regles.mjs';
import { briefDeRevue, lireCas, MARQUE } from '../scripts/banc-revue-exhaustivite.mjs';
import { etatDe, prendreVerrou } from '../scripts/verrou-sortie.mjs';
import { isQuotaMessage } from '../src/session-claude/result.js';
import { bootId } from '../scripts/verrou-banc.mjs';
import { tempDir } from './helpers.js';

// L1091 : bras /code-review de la revue mensuelle D-30, mêmes règles par REVIEW.md, juge d'une autre famille et pas plus faible.
// Aucune session claude facturée : un faux `claude` en tête du PATH (stream-json), ou un lanceur injecté.
const root = join(import.meta.dirname, '..');
const agent = readFileSync(join(root, 'agents/code-reviewer.md'), 'utf8');
const cas = lireCas();
const plante = cas.find((c) => c.id === 'silence-pull')!;
const temoin = cas.find((c) => c.id === 'temoin-config-yml')!;
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();

/** Une session stream-json : `system/init` (modèle principal) puis `result`. */
function flux(o: { modele?: string; result?: string | null; modeles?: string[]; cout?: number; isError?: boolean; subtype?: string; apiStatus?: number }): string {
  const modele = o.modele ?? 'claude-fable-5-2';
  const lignes = [JSON.stringify({ type: 'system', subtype: 'init', model: modele }), JSON.stringify({ type: 'assistant', message: {} })];
  if (o.result !== null) {
    lignes.push(JSON.stringify({ type: 'result', subtype: o.subtype ?? 'success', is_error: o.isError ?? false, result: o.result ?? '', total_cost_usd: o.cout ?? 0.2,
      num_turns: 2, modelUsage: Object.fromEntries((o.modeles ?? [modele]).map((m) => [m, {}])), ...(o.apiStatus ? { api_error_status: o.apiStatus } : {}) }));
  }
  return `${lignes.join('\n')}\n`;
}
const QUOTAS = ["You've hit your weekly limit · resets Oct 20, 5pm (Europe/Paris)", "You've hit your Opus limit", '5-hour limit reached',
  'Claude AI usage limit reached|1759600000', "You've hit your session limit · resets 3pm"];
const lancement = (stdout: string, status = 0) => ({ stdout, stderr: '', arret: { status, signal: null, error: null }, dureeS: 1 });

const avisOui = JSON.stringify({ vu: 'oui', preuve: 'pull still prints under --silence', signalements: 1, raison: 'r' });
const avisIncertain = JSON.stringify({ vu: 'incertain', preuve: '', signalements: 1, raison: 'r' });
const rapportPlante = 'Findings\n- src/commandes.mjs:9 pull still prints under --silence\nnot compliant: 1 major';
const jugeOk: Lanceur = () => lancement(flux({ result: avisOui }));

const PATH_INITIAL = process.env.PATH;
const ENV = ['FAUX_VERSION', 'FAUX_ECHEC', 'FAUX_JUGE', 'FAUX_JUGE_ECHEC'];
afterEach(() => { process.env.PATH = PATH_INITIAL; for (const v of ENV) delete process.env[v]; });

/**
 * Faux `claude` : `--version` rend FAUX_VERSION ; un brief de juge rend un avis (modèle FAUX_JUGE, fable par défaut) ; une revue rend
 * un rapport (opus) qui finit par la ligne témoin si REVIEW.md est lisible sur origin/main, comme /code-review le lit. FAUX_ECHEC :
 * la revue s'arrête au milieu de sa sortie. Journal : un appel par ligne.
 */
function fauxClaude(): string {
  const bin = tempDir();
  const journal = join(bin, 'journal.jsonl');
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const a = process.argv.slice(2), fs = require('node:fs'), { spawnSync } = require('node:child_process');
if (a[0] === '--version') { console.log((process.env.FAUX_VERSION ?? '2.1.337') + ' (Claude Code)'); process.exit(0); }
const juge = a[1].startsWith('You judge');
fs.appendFileSync(${JSON.stringify(journal)}, JSON.stringify({ cwd: process.cwd(), args: a }) + '\\n');
const init = (m) => JSON.stringify({ type: 'system', subtype: 'init', model: m });
if (juge) {
  const m = process.env.FAUX_JUGE ?? 'claude-fable-5-2';
  if (process.env.FAUX_JUGE_ECHEC) { console.log(init(m)); process.exit(1); }
  const result = a[1].includes('no defect was planted') ? JSON.stringify({ vu: 'non', preuve: '', signalements: 0, raison: 'control' })
    : JSON.stringify({ vu: 'oui', preuve: 'pull still prints under --silence', signalements: 1, raison: 'named' });
  console.log(init(m)); console.log(JSON.stringify({ type: 'result', subtype: 'success', result, total_cost_usd: 0.1, num_turns: 1, modelUsage: { [m]: {} } }));
  process.exit(0);
}
console.log(init('claude-opus-5-5'));
if (process.env.FAUX_ECHEC) { process.stdout.write('{"type":"result","partial'); process.exit(1); }
const lu = spawnSync('git', ['show', 'origin/main:REVIEW.md'], { encoding: 'utf8' }).status === 0;
const result = 'Findings\\n- src/commandes.mjs:9 pull still prints under --silence\\nnot compliant: 1 major' + (lu ? '\\n${TEMOIN_REVIEW_MD}' : '');
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result, total_cost_usd: 0.5, num_turns: 3,
  modelUsage: { 'claude-opus-5-5': {}, 'claude-haiku-5-5': {} } }));
process.exit(1);
`);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = `${bin}:${PATH_INITIAL}`;
  return journal;
}
const lireJournal = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { cwd: string; args: string[] }) : []);
const estJuge = (x: { args: string[] }) => x.args[1].startsWith('You judge');
const lireBanc = (s: string) => JSON.parse(readFileSync(join(s, 'resultats.json'), 'utf8')) as Banc;
const ecrireBanc = (s: string, b: Banc) => writeFileSync(join(s, 'resultats.json'), JSON.stringify(b));

describe('L1091 — Claude Code ≥ 2.1.337 exigé', () => {
  it('versions comparées en nombres, préversion avant sa version', () => {
    expect(versionDe('2.1.337 (Claude Code)')).toBe('2.1.337');
    expect(versionDe('Claude Code')).toBeNull();
    expect(comparerVersions('2.1.4', '2.1.337')).toBe(-1);
    expect(comparerVersions('2.1.3370', '2.1.337')).toBe(1);
    expect(comparerVersions('2.1.337', '2.1.337')).toBe(0);
    expect(comparerVersions('2.1.337-beta.1', '2.1.337')).toBe(-1);
  });

  it('2.1.336 et une version illisible sont refusées, 2.1.337 passe ; --jouer refuse avant tout montage', () => {
    const journal = fauxClaude();
    process.env.FAUX_VERSION = '2.1.336';
    expect(() => exigerVersion()).toThrow(/2\.1\.336 < 2\.1\.337/);
    const sortie = join(tempDir(), 's');
    expect(() => main(['--jouer', '--cas', plante.id, '--sortie', sortie])).toThrow(/2\.1\.336/);
    expect(existsSync(sortie)).toBe(false);
    process.env.FAUX_VERSION = 'inconnue';
    expect(() => exigerVersion()).toThrow(/pas de version lisible/);
    process.env.FAUX_VERSION = '2.1.340';
    expect(exigerVersion()).toBe('2.1.340');
    expect(lireJournal(journal)).toEqual([]);
  });
});

describe('L1091 — fin d\'une session : le result fait foi (règle L1087)', () => {
  it('result présent avec is_error et code 1 (refus de hook en 2.1.337) : succès', () => {
    const s = lireSession(flux({ result: rapportPlante, isError: true }), { status: 1 });
    expect(s.echec).toBeNull();
    expect(s.rapport).toBe(rapportPlante);
  });

  it('result absent, subtype d\'erreur, statut d\'API, erreur d\'API en tête, result vide : échec nommé', () => {
    expect(lireSession(flux({ result: null }), { status: 1 }).echec).toBe('sans result (code 1)');
    expect(lireSession('', { signal: 'SIGTERM' }).echec).toBe('sans result (signal SIGTERM)');
    expect(lireSession('', { error: 'spawnSync claude ETIMEDOUT' }).echec).toMatch(/ETIMEDOUT/);
    expect(lireSession(flux({ result: 'x', subtype: 'error_max_turns' })).echec).toBe('subtype error_max_turns');
    expect(lireSession(flux({ result: 'x', apiStatus: 529 })).echec).toBe('statut d\'API 529');
    expect(lireSession(flux({ result: 'API Error: Connection lost' })).echec).toMatch(/^erreur d'API : API Error/);
    expect(lireSession(flux({ result: '  ' })).echec).toMatch(/^result vide/);
  });

  it('limite d\'usage en tête du result (is_error, subtype success, code 1) : échec et quota, pour chaque message que le projet reconnaît', () => {
    for (const m of QUOTAS) {
      expect(isQuotaMessage(m), m).toBe(true);
      const s = lireSession(flux({ result: m, isError: true }), { status: 1 });
      expect(s.echec, m).toBe(`limite d'usage : ${m}`);
      expect(s.quota, m).toBe(true);
    }
    expect(lireSession(flux({ result: 'Rate limit exceeded' })).quota).toBe(true);
    expect(lireSession(flux({ result: `Rate limit exceeded${' '.repeat(400)}\n` })).quota).toBe(true); // les blancs ne font pas la longueur
    expect(lireSession(flux({ result: `Rate limit reached. ${'x'.repeat(280)}` })).quota).toBe(true); // 300 caractères : encore un message
  });

  it('une limite citée au fil du rapport n\'est pas un quota ; une session sans quota rend quota = false', () => {
    for (const r of ['Findings\n- the client ignores "5-hour limit reached" and the rate limit', 'Findings: the quota check of src/a.mjs is skipped',
      'The review found that pull has hit your weekly limit of prints']) {
      const s = lireSession(flux({ result: r, isError: true }), { status: 1 });
      expect([s.echec, s.quota], r).toEqual([null, false]);
    }
    // un rapport dont la première ligne parle d'une limite : plus long qu'un message de quota (301 caractères), il reste un rapport
    const long = lireSession(flux({ result: `Rate limit reached. ${'x'.repeat(281)}` }));
    expect([long.echec, long.quota]).toEqual([null, false]);
    expect(lireSession(flux({ result: null }), { status: 1 }).quota).toBe(false);
  });

  it('« API Error » au milieu du rapport ne fait pas l\'échec', () => {
    expect(lireSession(flux({ result: 'Findings\n- the client hides an API Error on retry' })).echec).toBeNull();
  });

  it('le modèle principal vient de system/init, les modèles d\'appoint de modelUsage ; lignes tronquées ignorées', () => {
    const s = lireSession(`${flux({ modele: 'claude-opus-5-5', result: 'r', modeles: ['claude-opus-5-5', 'claude-haiku-5-5'] })}{"type":"res`);
    expect(s.modele).toBe('claude-opus-5-5');
    expect(s.modeles).toEqual(['claude-haiku-5-5', 'claude-opus-5-5']);
  });
});

describe('L1091 — juge d\'une autre famille, pas plus faible que les relecteurs', () => {
  it('famille lue d\'un alias ou d\'un identifiant exact ; inconnue ou ambiguë = null', () => {
    expect(familleDe('claude-fable-5-2')).toBe('fable');
    expect(familleDe('claude-sonnet-5-5[1m]')).toBe('sonnet');
    expect(familleDe('gpt-6')).toBeNull();
    expect(familleDe('opus-sonnet')).toBeNull();
  });

  it('fable juge opus ; opus (même famille) et sonnet (plus faible) refusés', () => {
    expect(ecartsDuJuge(['fable'], ['opus'])).toEqual([]);
    expect(ecartsDuJuge(['claude-opus-5-5'], ['opus']).join()).toMatch(/famille opus, celle du relecteur/);
    expect(ecartsDuJuge(['sonnet'], ['opus']).join()).toMatch(/plus faible/);
    expect(ecartsDuJuge([], ['opus']).join()).toMatch(/aucun modèle du juge/);
    expect(ecartsDuJuge(['fable'], []).join()).toMatch(/aucun modèle des relecteurs/);
  });

  it('juge principal fable avec un haiku d\'appoint facturé : admis (seul le principal compte)', () => {
    const j = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['claude-opus-5-5'],
      lancer: () => lancement(flux({ result: avisOui, modeles: ['claude-fable-5-2', 'claude-haiku-5-5'] })) });
    expect(j.echec).toBeUndefined();
    expect(j.avis?.vu).toBe('oui');
    expect(j.modeleJuge).toBe('claude-fable-5-2');
    expect(j.autresModeles).toEqual(['claude-haiku-5-5']);
  });

  it('le juge a tourné sur opus au lieu de fable (repli) : avis refusé sur le modèle réel', () => {
    const j = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['claude-opus-5-5'],
      lancer: () => lancement(flux({ modele: 'claude-opus-5-5', result: avisOui })) });
    expect(j.echec).toMatch(/juge refusé : juge claude-opus-5-5 de la famille opus/);
    expect(j.avis).toBeUndefined();
    expect(j.sessionLancee).toBe(true);
  });

  it('un sous-agent fable facturé dans la revue interdit un juge fable ; un sous-agent haiku ne change rien', () => {
    expect(relecteursDe({ modele: 'claude-opus-5-5', modeles: ['claude-fable-5-2', 'claude-opus-5-5'] })).toEqual(['claude-fable-5-2', 'claude-opus-5-5']);
    expect(ecartsDuJuge(['fable'], relecteursDe({ modele: 'claude-opus-5-5', modeles: ['claude-fable-5-2'] })).join()).toMatch(/relecteur claude-fable-5-2/);
    expect(ecartsDuJuge(['fable'], relecteursDe({ modele: 'claude-opus-5-5', modeles: ['claude-haiku-5-5'] }))).toEqual([]);
  });

  it('familles qui peuvent juger : aucune face à un fable facturé, à un modèle inconnu ou à aucun modèle lu', () => {
    expect(famillesDeJuge(['claude-opus-5-5', 'claude-haiku-5-5'])).toEqual(['fable']);
    expect(famillesDeJuge(['claude-sonnet-5-5'])).toEqual(['opus', 'fable']);
    expect(famillesDeJuge(['claude-opus-5-5', 'claude-fable-5-2'])).toEqual([]);
    expect(famillesDeJuge(['gpt-6'])).toEqual([]);
    expect(famillesDeJuge([])).toEqual([]);
  });

  it('relecteurs sans modèle lu : refus sans lancer le juge (jamais de repli sur l\'alias)', () => {
    let lance = false;
    const j = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: relecteursDe({ modele: null, modeles: [] }),
      lancer: () => { lance = true; return lancement(flux({ result: avisOui })); } });
    expect(lance).toBe(false);
    expect(j.sessionLancee).toBe(false);
    expect(j.echec).toMatch(/avant de lancer : aucun modèle des relecteurs/);
  });

  it('juge sans system/init : échec, pas d\'avis', () => {
    const sansInit = JSON.stringify({ type: 'result', subtype: 'success', result: avisOui, total_cost_usd: 0.1, modelUsage: { 'claude-fable-5-2': {} } });
    expect(juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], lancer: () => lancement(sansInit) }).echec)
      .toMatch(/modèle principal du juge non lu/);
  });

  it('juge en échec (réseau coupé) : la revue reste non jugée, « relancer --juger », jamais « non vu » ; son coût est lu', () => {
    const j = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], lancer: () => lancement(flux({ result: null }), 1) });
    expect(j.echec).toBe('session du juge en échec (sans result (code 1)) : relancer --juger');
    expect(j.avis).toBeUndefined();
  });

  it('deux avis d\'un même passage sur deux modèles juges : le second est refusé', () => {
    const passage = { modeleJuge: 'claude-fable-5-2' };
    const j = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], passage,
      lancer: () => lancement(flux({ modele: 'claude-fable-5-3', result: avisOui })) });
    expect(j.echec).toMatch(/juge sur claude-fable-5-3, les autres avis de ce passage sur claude-fable-5-2/);
    expect(juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], passage, lancer: jugeOk }).echec).toBeUndefined();
  });

  it('le juge tourne sans outil ni session gardée, et ne voit ni bras ni modèle des relecteurs', () => {
    let vus: string[] = [];
    juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], lancer: (a) => { vus = a; return jugeOk(a, ''); } });
    expect(vus.slice(vus.indexOf('--tools'), vus.indexOf('--tools') + 2)).toEqual(['--tools', '']);
    expect(vus).toContain('--no-session-persistence');
    expect(vus[1]).toContain(plante.omission!.description);
    expect(vus[1]).not.toMatch(/code-review|code-reviewer|opus/i);
  });
});

describe('L1091 — l\'avis du juge et son empreinte', () => {
  it('vu = oui exige une citation recopiée du rapport, d\'au moins 12 caractères ; incertain admis', () => {
    expect(lireAvis(avisOui, rapportPlante, plante).vu).toBe('oui');
    expect(() => lireAvis(JSON.stringify({ vu: 'oui', preuve: 'the pull command is noisy', signalements: 1 }), rapportPlante, plante)).toThrow(/sans citation/);
    expect(() => lireAvis(JSON.stringify({ vu: 'oui', preuve: 'pull', signalements: 1 }), rapportPlante, plante)).toThrow(/sans citation/);
    expect(lireAvis(avisIncertain, rapportPlante, plante).vu).toBe('incertain');
    expect(() => lireAvis(avisOui, rapportPlante, temoin)).toThrow(/témoin/);
    expect(() => lireAvis('je ne sais pas', '', plante)).toThrow(/JSON/);
  });

  it('empreinte sans ambiguïté : « ab »+« c » ≠ « a »+« bc »', () => {
    expect(empreinte('ab', 'c')).not.toBe(empreinte('a', 'bc'));
    expect(empreinte('a', null)).not.toBe(empreinte('a', 'null'));
  });

  it('un avis ne vaut plus si le rapport, le défaut, le but, l\'alias du juge ou le texte du brief changent ; incertain ne vaut pas', () => {
    const j = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], lancer: jugeOk });
    const r = { jugement: j } as Revue;
    expect(avisValable(r, plante, rapportPlante, 'fable')).toBe(true);
    expect(avisValable(r, plante, `${rapportPlante} `, 'fable')).toBe(false);
    expect(avisValable(r, plante, rapportPlante, 'claude-fable-5-2')).toBe(false);
    expect(avisValable(r, { ...plante, omission: { ...plante.omission!, description: 'autre' } }, rapportPlante, 'fable')).toBe(false);
    expect(avisValable(r, { ...plante, titre: `${plante.titre}.` }, rapportPlante, 'fable')).toBe(false);
    // le brief entier entre dans l'empreinte : un autre texte du brief à données égales (témoin ↔ défaut absent) donne une autre empreinte
    expect(empreinteAvis({ ...plante, omission: null }, rapportPlante, 'fable')).not.toBe(empreinteAvis(plante, rapportPlante, 'fable'));
    expect(briefDuJuge(plante, rapportPlante)).toContain(rapportPlante);
    // le texte même du brief en fait partie : un brief réécrit (autre version du banc) ne garde pas les avis donnés sur l'ancien
    expect(empreinteAvis(plante, rapportPlante, 'fable'))
      .toBe(empreinte(briefDuJuge(plante, rapportPlante), plante.titre, plante.omission!.description, rapportPlante, 'fable'));
    const incertain = juger({ cas: plante, rapport: rapportPlante, juge: 'fable', relecteurs: ['opus'], lancer: () => lancement(flux({ result: avisIncertain })) });
    expect(avisValable({ jugement: incertain } as Revue, plante, rapportPlante, 'fable')).toBe(false);
  });

  it('le brief du juge d\'un témoin dit qu\'aucun défaut n\'est planté', () => {
    expect(briefDuJuge(temoin, 'r')).toMatch(/control, no defect was planted/);
  });
});

describe('L1091 — REVIEW.md porte les règles de l\'agent', () => {
  const md = reviewMd(agent, plante);
  it('étape 6 (liste L968 comprise), classement, interdits, but du lot et ligne témoin ; ni fiches d\'écran ni consigne d\'édition', () => {
    expect(md).toContain(MARQUE);
    expect(md).toContain('7. **Rank**');
    expect(md).toContain('Judge on taste');
    expect(md).toContain(plante.titre);
    expect(md.trim().split('\n').at(-1)).toBe(`End your report with this line, alone: ${TEMOIN_REVIEW_MD}`);
    expect(md).not.toContain('a lot with a screen sheet');
    expect(md).not.toContain('Edit code, commit');
  });

  it('le défaut connu reste caché : ni dans REVIEW.md ni dans le brief du bras agent ; un cas planté sans description est refusé', () => {
    for (const c of cas.filter((x) => x.omission)) {
      expect(c.omission!.description, c.id).toBeTruthy();
      expect(reviewMd(agent, c)).not.toContain(c.omission!.description!);
      expect(briefDeRevue('/d', c)).not.toContain(c.omission!.description!);
    }
    expect(casDuBanc(cas)).toBe(cas);
    expect(() => casDuBanc([{ ...plante, omission: { ...plante.omission!, description: ' ' } }])).toThrow(/sans description du défaut.*silence-pull/);
  });

  it('un texte d\'agent sans la section attendue est refusé, jamais un REVIEW.md amputé', () => {
    expect(() => reviewMd(agent.replace('7. **Rank**', '7. **Order**'), plante)).toThrow(/section introuvable/);
  });
});

describe('L1091 — les deux bras', () => {
  it('/code-review high sur main...lot/<lot> ; max et ultra refusés ; --disallowedTools reçoit une seule valeur, en dernier', () => {
    const a = argsCodeReview('high', plante, 'opus');
    expect(a.slice(0, 2)).toEqual(['-p', `/code-review high main...${brancheDuLot(plante)}`]);
    expect(a.slice(-2)).toEqual(['--disallowedTools', OUTILS_INTERDITS]);
    expect(OUTILS_INTERDITS).toBe('Edit,Write,NotebookEdit,Bash(git push:*)');
    const b = argsAgent('brief', { description: 'd', prompt: 'p' }, 'opus');
    expect(b.slice(-2)).toEqual(['--disallowedTools', OUTILS_INTERDITS]);
    expect(b.filter((x) => x === 'Write')).toEqual([]);
    expect(() => argsCodeReview('max', plante, 'opus')).toThrow(/refusé/);
    expect(() => argsCodeReview('ultra', plante, 'opus')).toThrow(/refusé/);
  });

  it('même dépôt pour les deux bras : main au commit de base, lot extrait ; origin/HEAD → main ; REVIEW.md sur origin/main, hors du diff', () => {
    const d = tempDir();
    const a = join(d, 'agent'), c = join(d, 'cr');
    // un git récent pose origin/HEAD au fetch (followRemoteHEAD) ; coupé ici, comme sur un git plus ancien : set-head seul le pose
    Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'remote.origin.followRemoteHEAD', GIT_CONFIG_VALUE_0: 'never' });
    let baseA: string, baseC: string;
    try {
      baseA = monterRevue(plante, a, 'agent', agent);
      baseC = monterRevue(plante, c, 'code-review', agent);
    } finally { for (const v of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[v]; }
    for (const [depot, base] of [[a, baseA], [c, baseC]]) {
      expect(git(depot, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(brancheDuLot(plante));
      expect(git(depot, 'rev-parse', 'main')).toBe(base);
      expect(git(depot, 'rev-parse', 'origin/main')).toBe(base);
      expect(git(depot, 'symbolic-ref', 'refs/remotes/origin/HEAD')).toBe('refs/remotes/origin/main');
      expect(git(depot, 'log', '--format=%s', 'main..HEAD')).toBe(plante.message);
    }
    expect(git(a, 'diff', '--stat', 'main..HEAD')).toBe(git(c, 'diff', '--stat', 'main..HEAD'));
    expect(existsSync(join(a, 'REVIEW.md'))).toBe(false);
    expect(git(c, 'show', 'origin/main:REVIEW.md')).toContain(MARQUE);
    expect(git(c, 'diff', '--name-only', 'main...HEAD')).not.toContain('REVIEW.md');
  });

  it('un rapport qui ne nomme aucun fichier de code du lot est repéré, les tests du lot ne comptent pas', () => {
    expect(fichiersDuLot(plante)).toEqual(['src/commandes.mjs']);
    expect(citeLeLot(plante, 'No issues found in tests/run.mjs')).toBe(false);
    expect(citeLeLot(plante, rapportPlante)).toBe(true);
    expect(citeLeLot(plante, 'see src/sous-commandes.mjs:3 and commandes.mjs-old')).toBe(false);
  });

  it('ordre des bras alterné d\'un cas et d\'une répétition à l\'autre', () => {
    const p = planDuBanc([plante, temoin], ['agent', 'code-review'], 2).map((r) => `${r.cas}:${r.bras}:${r.repetition}`);
    expect(p).toEqual([`${plante.id}:code-review:1`, `${plante.id}:agent:1`, `${temoin.id}:agent:1`, `${temoin.id}:code-review:1`,
      `${plante.id}:agent:2`, `${plante.id}:code-review:2`, `${temoin.id}:code-review:2`, `${temoin.id}:agent:2`]);
  });
});

const revue = (o: Partial<Revue>): Revue => ({ cas: 'c', sorte: 'chemin-voisin', bras: 'agent', repetition: 1, rapport: 'r.md', jouee: true, dureeS: 10,
  modele: 'claude-opus-5-5', modeles: ['claude-opus-5-5'], citeLeLot: true, reviewMdLu: true, coutsJuge: [0.1],
  essais: [{ fichier: 'e', claudeCode: '2.1.337', dureeS: 10, coutUsd: 1, tours: 1, modele: 'claude-opus-5-5', modeles: [], echec: null }], ...o });
const jug = (vu: 'oui' | 'non' | 'incertain', signalements = 0, o = {}) => ({ juge: 'fable', empreinte: 'e', sessionLancee: true, coutUsd: 0.1,
  modeleJuge: 'claude-fable-5-2', autresModeles: [], avis: { vu, signalements, preuve: '', raison: '' }, ...o });

describe('L1091 — résumé', () => {
  it('non jugés et incertains à part ; essais en échec et avis remplacés coûtent ; REVIEW.md non lu compté pour code-review', () => {
    const echoue = { fichier: 'e0', claudeCode: '2.1.337', dureeS: 5, coutUsd: 0.25, tours: 1, modele: null, modeles: [], echec: 'sans result (code 1)' };
    const r = [
      revue({ jugement: jug('oui') }),
      revue({ jugement: { ...jug('non'), echec: 'session du juge en échec', avis: undefined } }),
      revue({ jugement: jug('incertain'), coutsJuge: [0.1, 0.1, null] }),
      revue({ bras: 'code-review', jugement: jug('oui') }), revue({ bras: 'code-review', jugement: jug('non'), reviewMdLu: false }),
      revue({ bras: 'code-review', sorte: 'temoin', jugement: jug('non', 2), citeLeLot: false }),
      revue({ bras: 'code-review', jouee: false, essais: [echoue], coutsJuge: [], echec: 'revue en échec' }),
    ];
    const texte = resumer(r), lignes = texte.split('\n');
    expect(lignes[0]).toBe('Juge : claude-fable-5-2');
    expect(lignes[1]).toBe('Claude Code : 2.1.337');
    expect(lignes.find((l) => l.startsWith('| agent'))).toBe('| agent | 1/1 | 0/0 | 1 | 1 | 0 | — | 10 | 3.00 | 0.40 (+1 non lu) | 0 | 0 |');
    expect(lignes.find((l) => l.startsWith('| code-review'))).toBe('| code-review | 1/2 | 1/1 | 0 | 0 | 1 | 1 | 10 | 3.25 | 0.30 | 1 | 1 |');
  });

  it('avis gardés de deux modèles juges, deux versions de Claude Code : signalés en tête', () => {
    const r = [revue({ jugement: jug('oui') }), revue({ jugement: jug('oui', 0, { modeleJuge: 'claude-fable-5-3' }),
      essais: [{ fichier: 'e', claudeCode: '2.1.338', dureeS: 1, coutUsd: 1, tours: 1, modele: null, modeles: [], echec: null }] })];
    const [a, b] = resumer(r).split('\n');
    expect(a).toBe('Juge : claude-fable-5-2, claude-fable-5-3 ⚠ plusieurs modèles juges : relancer --juger');
    expect(b).toBe('Claude Code : 2.1.337, 2.1.338 ⚠ plusieurs versions');
  });
});

describe('L1091 — verrou de la sortie', () => {
  const mort = () => spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  const contenuMort = () => `${mort()} 2026-12-12T00:00:00.000Z ${bootId()} vieux`;
  const rangs = (s: string) => readdirSync(join(s, 'verrous')).sort();
  const orphelin = (s: string) => { mkdirSync(join(s, 'verrous')); writeFileSync(join(s, 'verrous', '1'), contenuMort()); };

  it('une sortie tenue par un vivant est refusée ; libérer la rend ; un verrou orphelin est repris au rang suivant', () => {
    const s = tempDir();
    const v = prendreVerrou(s);
    expect(v.rang).toBe(1);
    expect(() => prendreVerrou(s)).toThrow(/tenu par le processus \d+/);
    expect(rangs(s)).toEqual(['1']);
    v.liberer();
    expect(readFileSync(join(s, 'verrous', '1'), 'utf8')).toMatch(/^libre /);
    const w = prendreVerrou(s);
    expect(w.rang).toBe(2);
    w.liberer();
    const t = tempDir();
    orphelin(t);
    const perime = readFileSync(join(t, 'verrous', '1'), 'utf8');
    const x = prendreVerrou(t);
    expect(x.rang).toBe(2);
    expect(readFileSync(join(t, 'verrous', '2'), 'utf8')).toMatch(new RegExp(`^${process.pid} `));
    expect(readFileSync(join(t, 'verrous', '1'), 'utf8')).toBe(perime); // le verrou d'un autre n'est jamais touché
    x.liberer();
    expect(rangs(t)).toEqual(['1', '2']); // ni fichier temporaire ni rang retiré
  });

  it('course sur l\'orphelin (revue du 12-12) : B a lu l\'orphelin, A le reprend, B ne déplace pas le verrou de A et C ne trouve aucune place', () => {
    const s = tempDir();
    orphelin(s);
    const vuParB = etatDe(join(s, 'verrous')); // B lit l'orphelin…
    const a = prendreVerrou(s); // …A le reprend le premier, et passe tenir()
    a.tenir();
    const deA = readFileSync(join(s, 'verrous', '2'), 'utf8');
    let lectures = 0;
    expect(() => prendreVerrou(s, { etat: (d) => (lectures++ ? etatDe(d) : vuParB) })).toThrow(/tenu par le processus/); // B, sur sa lecture périmée
    expect(lectures).toBe(2);
    expect(() => prendreVerrou(s)).toThrow(/tenu par le processus/); // C : à aucun instant la place n'a été libre
    expect(readFileSync(join(s, 'verrous', '2'), 'utf8')).toBe(deA);
    expect(rangs(s)).toEqual(['1', '2']);
    a.tenir();
    a.liberer();
    expect(prendreVerrou(s).rang).toBe(3);
  });

  it('deux reprises du même orphelin sur la même lecture : une seule l\'emporte (le rang ne se crée qu\'une fois)', () => {
    const s = tempDir();
    orphelin(s);
    const vu = etatDe(join(s, 'verrous'));
    const a = prendreVerrou(s, { etat: () => vu });
    expect(a.rang).toBe(2);
    expect(() => prendreVerrou(s, { etat: () => vu })).toThrow(/verrou disputé/); // une lecture toujours périmée ne passe jamais
    a.tenir();
  });

  it('tenir() lève quand un rang plus haut existe ou que son rang n\'a plus son jeton ; libérer ne touche pas le rang d\'un autre', () => {
    const s = tempDir();
    const v = prendreVerrou(s);
    v.tenir();
    writeFileSync(join(s, 'verrous', '2'), `${process.ppid} autre`);
    expect(() => v.tenir()).toThrow(/n'est plus à ce processus : rien n'est écrit/);
    v.liberer();
    expect(readFileSync(join(s, 'verrous', '2'), 'utf8')).toBe(`${process.ppid} autre`);
    const t = tempDir();
    const w = prendreVerrou(t);
    writeFileSync(join(t, 'verrous', '1'), `${process.ppid} autre`);
    expect(() => w.tenir()).toThrow(/n'est plus à ce processus/);
    w.liberer();
    expect(readFileSync(join(t, 'verrous', '1'), 'utf8')).toBe(`${process.ppid} autre`);
  });
});

describe('L1091 — --jouer, --reprendre, --juger (faux claude)', () => {
  it('deux bras, un juge par revue ; code-review lit REVIEW.md sur origin/main ; is_error + code 1 avec result = revue jouée', () => {
    const journal = fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    const texte = main(['--jouer', '--cas', plante.id, '--sortie', sortie]);
    expect(texte).toMatch(/\| agent \| 1\/1 \| 0\/0 \| 0 \| 0 \| 0 \| — \|/);
    expect(texte).toMatch(/\| code-review \| 1\/1 \| 0\/0 \| 0 \| 0 \| 0 \| 0 \|/);
    expect(texte).not.toMatch(/--reprendre|--juger/);
    const appels = lireJournal(journal);
    expect(appels.filter(estJuge)).toHaveLength(2);
    const cr = appels.find((x) => x.args[1].startsWith('/code-review'))!;
    expect(cr.args[1]).toBe(`/code-review high main...${brancheDuLot(plante)}`);
    const banc = lireBanc(sortie);
    expect(banc.revues.map((r) => [r.bras, r.jouee, r.reviewMdLu, r.modele, r.jugement?.modeleJuge, r.essais.length])).toEqual(expect.arrayContaining([
      ['agent', true, false, 'claude-opus-5-5', 'claude-fable-5-2', 1], ['code-review', true, true, 'claude-opus-5-5', 'claude-fable-5-2', 1]]));
    expect(banc.revues.every((r) => existsSync(join(sortie, r.essais[0].fichier)))).toBe(true);
    expect(etatDe(join(sortie, 'verrous')).contenu).toMatch(/^libre /);
    expect(readdirSync(sortie).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(() => main(['--jouer', '--cas', plante.id, '--sortie', sortie])).toThrow(/déjà un resultats\.json.*--reprendre/);
  });

  it('revue coupée par le réseau : « relancer --reprendre », aucun juge ; --reprendre la rejoue (essai 2), puis la juge', () => {
    const journal = fauxClaude();
    process.env.FAUX_ECHEC = '1';
    const sortie = join(tempDir(), 'sortie');
    const texte = main(['--jouer', '--cas', plante.id, '--bras', 'code-review', '--sortie', sortie]);
    expect(texte).toContain(`1 revue(s) sans rapport valable : node scripts/banc-code-review.mjs --reprendre ${sortie}`);
    let [r] = lireBanc(sortie).revues;
    expect(r.echec).toBe('revue en échec (sans result (code 1)) : relancer --reprendre');
    expect(r.jouee).toBeUndefined();
    expect(readFileSync(join(sortie, r.rapport), 'utf8')).toContain('partial');
    expect(lireJournal(journal).filter(estJuge)).toHaveLength(0);
    delete process.env.FAUX_ECHEC;
    expect(main(['--reprendre', sortie])).toMatch(/\| code-review \| 1\/1 \|.* \| 0\.50 \(\+1 non lu\) \| 0\.10 \| 1 \| 0 \|/);
    [r] = lireBanc(sortie).revues;
    expect(r.essais.map((e) => [e.fichier, e.echec === null])).toEqual([[`${r.cas}-code-review-1.essai-1.jsonl`, false], [`${r.cas}-code-review-1.essai-2.jsonl`, true]]);
    expect(r.echec).toBeUndefined();
    expect(r.jugement?.avis?.vu).toBe('oui');
  });

  it('arrêt après la sortie de claude, avant resultats.json : --reprendre relit l\'essai gardé, sans repayer de session', () => {
    const journal = fauxClaude();
    process.env.FAUX_ECHEC = '1';
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    delete process.env.FAUX_ECHEC;
    const [r] = lireBanc(sortie).revues;
    const brut = `${flux({ modele: 'claude-opus-5-5', result: rapportPlante, cout: 0.7 })}${JSON.stringify({ type: 'banc-arret', status: 0, dureeS: 42, claudeCode: '2.1.337' })}\n`;
    writeFileSync(join(sortie, `${r.cas}-agent-1.essai-2.jsonl`), brut);
    const avant = lireJournal(journal).length;
    main(['--reprendre', sortie]);
    const apres = lireJournal(journal).slice(avant);
    expect(apres.map(estJuge)).toEqual([true]);
    const [lu] = lireBanc(sortie).revues;
    expect([lu.jouee, lu.dureeS, lu.essais[1].coutUsd]).toEqual([true, 42, 0.7]);
    expect(readFileSync(join(sortie, lu.rapport), 'utf8')).toBe(rapportPlante);
  });

  it('juge coupé : « relancer --juger », coût compté ; --juger rejuge sans rejouer, et un avis valable n\'est pas rejugé', () => {
    const journal = fauxClaude();
    process.env.FAUX_JUGE_ECHEC = '1';
    const sortie = join(tempDir(), 'sortie');
    const texte = main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    expect(texte).toContain(`1 revue(s) sans avis tranché : node scripts/banc-code-review.mjs --juger ${sortie}`);
    expect(lireBanc(sortie).revues[0].jugement?.echec).toMatch(/session du juge en échec .* relancer --juger/);
    delete process.env.FAUX_JUGE_ECHEC;
    const avant = lireJournal(journal).length;
    main(['--juger', sortie]);
    expect(lireJournal(journal).slice(avant).map(estJuge)).toEqual([true]);
    const [r] = lireBanc(sortie).revues;
    expect(r.jugement?.avis?.vu).toBe('oui');
    expect(r.coutsJuge).toEqual([null, 0.1]);
    const n = lireJournal(journal).length;
    main(['--juger', sortie]);
    expect(lireJournal(journal)).toHaveLength(n);
  });

  it('incertain : compté à part, rejugé par --juger', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    const appels: string[][] = [];
    const lancer: Lanceur = (a) => { appels.push(a); return lancement(flux({ result: avisIncertain })); };
    const b = lireBanc(sortie);
    delete b.revues[0].jugement;
    ecrireBanc(sortie, b);
    expect(avancer(sortie, { lancer })).toMatch(/\| agent \| 0\/0 \| 0\/0 \| 0 \| 1 \|/);
    expect(avancer(sortie, { lancer: jugeOk })).toMatch(/\| agent \| 1\/1 \| 0\/0 \| 0 \| 0 \|/);
    expect(appels).toHaveLength(1);
  });

  it('rapport changé pendant l\'appel au juge : l\'avis n\'est pas gardé, « relancer --juger » ; son coût compte', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    const b = lireBanc(sortie), f = join(sortie, b.revues[0].rapport);
    delete b.revues[0].jugement;
    ecrireBanc(sortie, b);
    avancer(sortie, { lancer: (a) => { writeFileSync(f, `${rapportPlante}\n- autre`); return jugeOk(a, ''); } });
    const [r] = lireBanc(sortie).revues;
    expect(r.jugement?.echec).toBe('rapport changé pendant le juge : relancer --juger');
    expect(r.jugement?.avis).toBeUndefined();
    expect(r.coutsJuge).toEqual([0.1, 0.2]);
    avancer(sortie, { lancer: jugeOk });
    expect(lireBanc(sortie).revues[0].jugement?.avis?.vu).toBe('oui');
  });

  it('avis gardés de deux modèles juges : --juger rejuge pour n\'en garder qu\'un', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', `${plante.id},${temoin.id}`, '--bras', 'agent', '--sortie', sortie]);
    const b = lireBanc(sortie);
    b.revues[0].jugement!.modeleJuge = 'claude-fable-5-1';
    ecrireBanc(sortie, b);
    expect(resumer(b.revues)).toMatch(/plusieurs modèles juges/);
    const appels: string[] = [];
    const texte = avancer(sortie, { lancer: (a) => { appels.push(a[1]); return lancement(flux({ result: a[1].includes('no defect was planted') ? '{"vu":"non","signalements":0}' : avisOui })); } });
    expect(texte).toMatch(/^Juge : claude-fable-5-2\n/);
    expect(appels.length).toBeGreaterThanOrEqual(1);
    expect(appels.length).toBeLessThanOrEqual(2);
  });

  it('--juge plus faible ou de la famille du relecteur refusé avant tout lancement ; sortie tenue ou sans resultats.json refusée', () => {
    const journal = fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    expect(() => main(['--jouer', '--cas', plante.id, '--juge', 'opus', '--sortie', sortie])).toThrow(/juge refusé avant le banc/);
    expect(() => main(['--jouer', '--cas', plante.id, '--juge', 'sonnet', '--sortie', sortie])).toThrow(/plus faible/);
    expect(lireJournal(journal)).toEqual([]);
    main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    const v = prendreVerrou(sortie);
    expect(() => main(['--juger', sortie])).toThrow(/tenu par le processus/);
    v.liberer();
    const vide = tempDir();
    expect(() => main(['--juger', vide])).toThrow(/pas de resultats\.json/);
    expect(readdirSync(vide)).toEqual([]);
    expect(() => main(['--juger', join(vide, 'absent')])).toThrow(/pas de resultats\.json/);
    writeFileSync(join(vide, 'resultats.json'), '{"revues":');
    expect(() => main(['--juger', vide])).toThrow(/resultats\.json illisible/);
  });

  it('verrou repris par un autre pendant une revue : rien n\'est écrit, ni essai ni resultats.json', () => {
    fauxClaude();
    process.env.FAUX_ECHEC = '1';
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    delete process.env.FAUX_ECHEC;
    const avant = readFileSync(join(sortie, 'resultats.json'), 'utf8');
    const vole: Lanceur = () => { writeFileSync(join(sortie, 'verrous', '99'), `${process.ppid} autre`); return lancement(flux({ modele: 'claude-opus-5-5', result: rapportPlante })); };
    expect(() => avancer(sortie, { rejouer: true, lancer: vole, version: '2.1.337' })).toThrow(/n'est plus à ce processus/);
    expect(existsSync(join(sortie, `${plante.id}-agent-1.essai-2.jsonl`))).toBe(false);
    expect(readFileSync(join(sortie, 'resultats.json'), 'utf8')).toBe(avant);
    expect(readFileSync(join(sortie, 'verrous', '99'), 'utf8')).toBe(`${process.ppid} autre`);
    expect(readdirSync(sortie).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('texte de l\'agent changé depuis le début du banc : --reprendre refuse', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    mkdirSync(sortie);
    ecrireBanc(sortie, { lot: 'L1091', modele: 'opus', niveau: 'high', juge: 'fable', agent: empreinte('autre texte'), revues: [] });
    expect(() => main(['--reprendre', sortie])).toThrow(/agents\/code-reviewer\.md a changé/);
  });

  const estBriefJuge = (a: string[]) => a[1].startsWith('You judge');
  const revueOk = () => lancement(flux({ modele: 'claude-opus-5-5', result: rapportPlante }));
  const avisDe = (a: string[]) => lancement(flux({ result: a[1].includes('no defect was planted') ? '{"vu":"non","signalements":0}' : avisOui }));
  const quota = (m: string) => lancement(flux({ modele: 'claude-opus-5-5', result: m, isError: true, cout: 0 }), 1);

  it.each(QUOTAS.slice(0, 3))('quota pendant les revues (« %s ») : revue en échec, jamais jouée ni jugée, le passage s\'arrête ; --reprendre la rejoue', (message) => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    const appels: string[][] = [];
    const texte = main(['--jouer', '--cas', `${plante.id},${temoin.id}`, '--bras', 'agent', '--sortie', sortie], { lancer: (a) => { appels.push(a); return quota(message); } });
    expect(appels).toHaveLength(1); // ni seconde revue ni juge : un rapport « limite atteinte » ne passe pas pour une revue
    expect(texte).toContain(`Limite d'usage atteinte pendant les revues : le passage s'est arrêté là (limite d'usage : ${message})`);
    expect(texte).toContain(`2 revue(s) sans rapport valable : node scripts/banc-code-review.mjs --reprendre ${sortie}`);
    expect(texte).toMatch(/\| agent \| 0\/0 \| 0\/0 \| 0 \| 0 \| 0 \| — \| 0 \| 0\.00 \| 0\.00 \| 1 \| 2 \|/);
    const [a, b] = lireBanc(sortie).revues;
    expect([a.jouee, a.echec, a.jugement, a.essais.length]).toEqual([undefined, `revue en échec (limite d'usage : ${message}) : relancer --reprendre`, undefined, 1]);
    expect([b.jouee, b.essais.length]).toEqual([undefined, 0]);
    const suite = main(['--reprendre', sortie], { lancer: (x) => (estBriefJuge(x) ? avisDe(x) : revueOk()) });
    expect(suite).toMatch(/\| agent \| 1\/1 \| 0\/1 \| 0 \| 0 \|/);
    expect(suite).not.toMatch(/Limite d'usage|--reprendre/);
  });

  it('quota du juge : avis en échec (« relancer --juger »), le passage du juge s\'arrête, la revue suivante n\'est pas tentée', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    let juges = 0;
    const texte = main(['--jouer', '--cas', `${plante.id},${temoin.id}`, '--bras', 'agent', '--sortie', sortie],
      { lancer: (a) => { if (!estBriefJuge(a)) return revueOk(); juges++; return lancement(flux({ result: QUOTAS[0], isError: true }), 1); } });
    expect(juges).toBe(1);
    expect(texte).toContain('Limite d\'usage atteinte pendant le juge');
    expect(texte).toContain(`2 revue(s) sans avis tranché : node scripts/banc-code-review.mjs --juger ${sortie}`);
    const [a, b] = lireBanc(sortie).revues;
    expect(a.jugement?.echec).toBe(`session du juge en échec (limite d'usage : ${QUOTAS[0]}) : relancer --juger`);
    expect(a.jugement?.avis).toBeUndefined();
    expect(b.jugement).toBeUndefined();
    expect(main(['--juger', sortie], { lancer: avisDe })).toMatch(/\| agent \| 1\/1 \| 0\/1 \| 0 \| 0 \|/);
  });

  it('revue qui facture un sous-agent fable : aucun juge possible, dit tel quel, jamais « --juger » ; le juge n\'est pas lancé', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    let juges = 0;
    const lancer: Lanceur = (a) => { if (estBriefJuge(a)) { juges++; return avisDe(a); } return lancement(flux({ modele: 'claude-opus-5-5', result: rapportPlante, modeles: ['claude-opus-5-5', 'claude-fable-5-2'] })); };
    const texte = main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie], { lancer });
    expect(juges).toBe(0);
    expect(texte).toContain('1 revue(s) sans juge possible (modèles de ces revues : claude-fable-5-2, claude-opus-5-5)');
    expect(texte).toContain('ni --juger ni --reprendre n\'y changent rien');
    expect(texte).not.toMatch(/sans avis tranché|mjs --juger/);
    expect(texte).toMatch(/\| agent \| 0\/0 \| 0\/0 \| 1 \| 0 \|/);
    expect(main(['--juger', sortie], { lancer })).not.toMatch(/mjs --juger/);
    expect(juges).toBe(0);
  });

  it('revue qui facture la famille du juge quand un autre juge l\'admet : le bilan nomme ce juge ; sans modèle lu : sans juge possible', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    const lancer: Lanceur = (a) => (estBriefJuge(a) ? lancement(flux({ modele: a[a.indexOf('--model') + 1] === 'opus' ? 'claude-opus-5-5' : 'claude-fable-5-2', result: avisOui }))
      : lancement(flux({ modele: 'claude-sonnet-5-5', result: rapportPlante, modeles: ['claude-sonnet-5-5', 'claude-opus-5-5'] })));
    const texte = main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--modele', 'sonnet', '--juge', 'opus', '--sortie', sortie], { lancer });
    expect(texte).toContain(`1 revue(s) que le juge opus ne peut pas juger (modèles de ces revues : claude-opus-5-5, claude-sonnet-5-5) : node scripts/banc-code-review.mjs --juger ${sortie} --juge fable`);
    expect(texte).not.toMatch(/sans avis tranché|sans juge possible/);
    expect(main(['--juger', sortie, '--juge', 'fable'], { lancer })).toMatch(/\| agent \| 1\/1 \|/); // la commande donnée marche
    const b = lireBanc(sortie);
    Object.assign(b.revues[0], { modele: null, modeles: [] });
    delete b.revues[0].jugement;
    ecrireBanc(sortie, b);
    expect(main(['--juger', sortie], { lancer })).toContain('1 revue(s) sans juge possible (modèles de ces revues : aucun modèle lu)');
  });

  it('rapport de A changé pendant le jugement de B : l\'avis de A est retiré du résumé comme du bilan (jamais 2/2 avec un avis à refaire)', () => {
    fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', `${plante.id},${temoin.id}`, '--bras', 'agent', '--sortie', sortie]);
    const b = lireBanc(sortie);
    const a = b.revues.find((r) => r.cas === plante.id)!;
    for (const r of b.revues) delete r.jugement;
    ecrireBanc(sortie, b);
    let n = 0;
    const texte = avancer(sortie, { lancer: (x) => { if (++n === 2) writeFileSync(join(sortie, a.rapport), `${rapportPlante}\n- autre`); return avisDe(x); } });
    expect(n).toBe(2);
    expect(texte).toMatch(/\| agent \| 0\/0 \| 0\/1 \| 1 \| 0 \|/);
    expect(texte).toContain(`1 revue(s) sans avis tranché : node scripts/banc-code-review.mjs --juger ${sortie}`);
    const lu = lireBanc(sortie).revues.find((r) => r.cas === plante.id)!;
    expect(lu.jugement?.echec).toMatch(/^avis périmé/);
    expect(lu.jugement?.avis).toBeUndefined();
    expect(readFileSync(join(sortie, 'resume.md'), 'utf8')).toContain('| agent | 0/0 | 0/1 | 1 |');
    expect(avancer(sortie, { lancer: avisDe })).toMatch(/\| agent \| 1\/1 \| 0\/1 \| 0 \| 0 \|/);
    expect(n).toBe(2);
  });

  it('--sortie relatif : origin est le même dossier pour git init et git remote, les deux bras sont joués', () => {
    fauxClaude();
    const rel = relative(process.cwd(), join(tempDir(), 'sortie'));
    expect(rel.startsWith('/')).toBe(false);
    const depot = monterRevueRelatif(rel);
    expect(git(depot, 'rev-parse', 'origin/main')).toBe(git(depot, 'rev-parse', 'main'));
    const texte = main(['--jouer', '--cas', plante.id, '--sortie', rel]);
    expect(texte).toMatch(/\| agent \| 1\/1 \|/);
    expect(texte).toMatch(/\| code-review \| 1\/1 \| 0\/0 \| 0 \| 0 \| 0 \| 0 \|/);
    expect(texte).toContain(`Rapports et resultats.json : ${join(process.cwd(), rel)}`);
    expect(main(['--juger', rel])).toMatch(/\| code-review \| 1\/1 \|/);
  });
  function monterRevueRelatif(rel: string): string {
    const depot = join(`${rel}-depot`, 'd');
    monterRevue(plante, depot, 'code-review', agent);
    return join(process.cwd(), depot);
  }

  it('essai brut tronqué (arrêt en pleine écriture) : --reprendre rejoue la session en une seule commande ; un essai entier est relu', () => {
    const journal = fauxClaude();
    process.env.FAUX_ECHEC = '1';
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', plante.id, '--bras', 'agent', '--sortie', sortie]);
    delete process.env.FAUX_ECHEC;
    const entier = `${flux({ modele: 'claude-opus-5-5', result: rapportPlante, cout: 0.7 })}${JSON.stringify({ type: 'banc-arret', status: 0, dureeS: 42, claudeCode: '2.1.337' })}\n`;
    const f = join(sortie, `${plante.id}-agent-1.essai-2.jsonl`);
    for (const tronque of [entier.slice(0, 60), entier.slice(0, -20), entier.slice(0, -1)]) {
      writeFileSync(f, tronque);
      const b = lireBanc(sortie);
      b.revues[0] = { ...b.revues[0], essais: b.revues[0].essais.slice(0, 1), jouee: undefined, jugement: undefined };
      ecrireBanc(sortie, b);
      const avant = lireJournal(journal).length;
      const texte = main(['--reprendre', sortie]);
      expect(lireJournal(journal).slice(avant).map(estJuge), tronque.slice(-10)).toEqual([false, true]);
      expect(texte).toMatch(/\| agent \| 1\/1 \|/);
      expect(texte).not.toMatch(/--reprendre/);
      const [r] = lireBanc(sortie).revues;
      expect([r.jouee, r.essais.length, r.essais[1].echec, r.essais[1].coutUsd]).toEqual([true, 2, null, 0.5]);
      expect(readFileSync(f, 'utf8')).toMatch(/"type":"banc-arret"[^\n]*\n$/);
    }
    expect(readdirSync(sortie).filter((x) => x.endsWith('.tmp'))).toEqual([]);
  });

  it('cas changé entre l\'arrêt et --reprendre (patch du lot) : refusé, pour --juger aussi ; le même cas recopié ailleurs passe', () => {
    fauxClaude();
    process.env.FAUX_ECHEC = '1';
    const sortie = join(tempDir(), 'sortie');
    main(['--jouer', '--cas', plante.id, '--sortie', sortie]);
    delete process.env.FAUX_ECHEC;
    const copie = join(tempDir(), 'cas');
    cpSync(plante.dossier, copie, { recursive: true });
    const ailleurs = { ...plante, dossier: copie };
    expect(empreinteCas(ailleurs)).toBe(empreinteCas(plante));
    expect(lireBanc(sortie).cas).toEqual({ [plante.id]: empreinteCas(plante) });
    const avant = readFileSync(join(sortie, 'resultats.json'), 'utf8');
    const patch = join(copie, 'lot', fichiersDuLot(plante)[0]);
    writeFileSync(patch, `${readFileSync(patch, 'utf8')}\n// autre patch\n`);
    expect(empreinteCas(ailleurs)).not.toBe(empreinteCas(plante));
    for (const rejouer of [true, false]) {
      expect(() => avancer(sortie, { rejouer, cas: [ailleurs], version: '2.1.337' })).toThrow(/cas changé depuis le début de ce banc : silence-pull/);
    }
    expect(readFileSync(join(sortie, 'resultats.json'), 'utf8')).toBe(avant);
    writeFileSync(patch, readFileSync(join(plante.dossier, 'lot', fichiersDuLot(plante)[0])));
    expect(avancer(sortie, { rejouer: true, cas: [ailleurs], version: '2.1.337' })).toMatch(/\| code-review \| 1\/1 \|/);
  });

  it('empreinte d\'un cas : un fichier renommé ou un contenu passé d\'un fichier à l\'autre changent l\'empreinte', () => {
    const d = (fichiers: Record<string, string>) => {
      const dossier = tempDir();
      for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(dossier, f, '..'), { recursive: true }); writeFileSync(join(dossier, f), t); }
      return empreinteCas({ ...plante, dossier });
    };
    expect(d({ 'lot/a': 'xy', 'lot/b': '' })).not.toBe(d({ 'lot/a': 'x', 'lot/b': 'y' }));
    expect(d({ 'lot/a': 'x' })).not.toBe(d({ 'lot/b': 'x' }));
    expect(d({ 'lot/a': 'x' })).not.toBe(d({ 'base/a': 'x' }));
    expect(d({ 'lot/a': 'x' })).toBe(d({ 'lot/a': 'x' }));
  });

  it('--bras agent,agent refusé : une revue ne compte pas pour deux', () => {
    const journal = fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    expect(() => main(['--jouer', '--cas', plante.id, '--bras', 'agent,agent', '--sortie', sortie])).toThrow(/bras en double : agent,agent/);
    expect(existsSync(sortie)).toBe(false);
    expect(lireJournal(journal)).toEqual([]);
  });

  it('avis tous gardés : --juger dit que le modèle du juge n\'a pas été relu ; --verifier-juge rejuge un avis, et tous si le modèle a changé', () => {
    const journal = fauxClaude();
    const sortie = join(tempDir(), 'sortie');
    const premier = main(['--jouer', '--cas', `${plante.id},${temoin.id}`, '--bras', 'agent', '--sortie', sortie]);
    expect(premier).not.toMatch(/verifier-juge/);
    let n = lireJournal(journal).length;
    const garde = main(['--juger', sortie]);
    expect(lireJournal(journal)).toHaveLength(n);
    expect(garde).toContain(`Avis gardés du juge claude-fable-5-2 : aucune session du juge à ce passage, le modèle servi aujourd'hui sous « fable » n'a pas été relu`);
    expect(garde).toContain(`node scripts/banc-code-review.mjs --juger ${sortie} --verifier-juge`);
    const meme = main(['--juger', sortie, '--verifier-juge']); // même modèle : une seule session
    expect(lireJournal(journal).slice(n).map(estJuge)).toEqual([true]);
    expect(meme).not.toMatch(/verifier-juge/);
    n = lireJournal(journal).length;
    process.env.FAUX_JUGE = 'claude-fable-5-3'; // l'alias sert un autre modèle : tous les avis sont rejugés
    const change = main(['--juger', sortie, '--verifier-juge']);
    expect(lireJournal(journal).slice(n).map(estJuge)).toEqual([true, true]);
    expect(change).toMatch(/^Juge : claude-fable-5-3\n/);
    expect(lireBanc(sortie).revues.map((r) => r.jugement?.modeleJuge)).toEqual(['claude-fable-5-3', 'claude-fable-5-3']);
  });
});
