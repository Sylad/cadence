import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { lancerBras, type Mesure } from '../src/bench/bras.js';
import { echecReseau } from '../src/bench/bilan.js';
import { ecartsEnvironnement, enteteEnvironnement, environnement, ligneComparaison, type Environnement } from '../src/bench/environnement.js';
import { argsVanilla } from '../src/bench/vanilla.js';
import { supplementBras } from '../src/bench/temoin.js';
import type { DefBras, Executeur } from '../src/session/claude.js';
import {
  ajouterHooks, compterHooks, echecDuTravail, ecritParLeModele, fenetreDesArgs, hooksDuBras, ligneHooks, lignesEnvironnement, lireSortie, nomHook, refusVersion,
  releveVide, versionAuMoins, type Hook, type ReleveHooks,
} from '../../scripts/environnement-banc.mjs';
import { dossierTemp } from './temp.js';

// L1087 (veille #79) : l'environnement Claude Code du banc fixé — fenêtre de compactage posée par le --settings de chaque bras, Claude Code ≥ 2.1.337,
// hooks de cadence relevés session par session, code de sortie de claude -p jamais pris pour le résultat. Revues de 349026c et de fa4a14d9 : chaque constat
// a son cas ici.

// Revue de fa4a14d9 (M1) : aucun test de ce fichier ne lit les réglages de la machine qui lance la suite — ni ~/.claude (HOME jetable, vide), ni
// CLAUDE_CONFIG_DIR, ni les réglages administrés (/etc/claude-code). Un test qui veut des réglages les pose dans un HOME à lui.
let ADMIN = '';
beforeEach(() => {
  ADMIN = dossierTemp('l1087-admin-');
  vi.stubEnv('HOME', dossierTemp('l1087-home-')); vi.stubEnv('CLAUDE_CONFIG_DIR', undefined); vi.stubEnv('CADENCE_BANC_REGLAGES_ADMINISTRES', ADMIN);
});
afterEach(() => { vi.unstubAllEnvs(); });

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const BRIEF_A = join(BRIEFS, 'bras-A.md'), BRIEF_V = join(BRIEFS, 'bras-vanilla.md'), CLAUDE_MD = join(BRIEFS, 'claude-md-vanilla.md');
const W = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW';

function bancTest(): { b: Banc; clone: string } {
  const r = dossierTemp('l1087-');
  const dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'demande.md'), 'Ajoute un séparateur.');
  const clone = join(r, 'runs', 'x', '1-t', 'A'); mkdirSync(clone, { recursive: true });
  return { b: { id: '1-t', dir, secrets: join(r, 'secrets', '1-t'), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true', visible: false,
    taille: 'retouche', frais: false, reponses: false }, clone };
}
/** Un HOME jetable dont ~/.claude/settings.json porte `reglages` (la machine du banc, Big-Blue : env CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000). */
function home(reglages?: object): string {
  const h = dossierTemp('l1087-home-');
  if (reglages) { mkdirSync(join(h, '.claude')); writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify(reglages)); }
  return h;
}
const assistant = (texte: string, model = 'claude-opus-5-5', id = `m-${texte.length}`, parent?: string) =>
  JSON.stringify({ type: 'assistant', ...(parent ? { parent_tool_use_id: parent } : {}), message: { id, model, content: [{ type: 'text', text: texte }] } });
const result = (r: Record<string, unknown>) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', total_cost_usd: 0.1, modelUsage: {}, ...r });
const flux = (...l: string[]) => l.join('\n');
const QUOTA = 'You\'ve hit your Opus limit · resets 3pm (Europe/Paris)';
const RAPPORT = '=== FINI ===\nfait, commité.';

describe('la version : Claude Code ≥ 2.1.337 exigé avant toute session', () => {
  it('composante par composante, jamais dans l\'ordre des caractères ; une version illisible ne suffit jamais', () => {
    for (const v of ['2.1.337', '2.1.338', '2.1.1000', '2.2.0', '3.0.0', '10.0.0']) expect(versionAuMoins(v), v).toBe(true);
    for (const v of ['2.1.336', '2.1.99', '2.0.999', '1.9.400', 'inconnue', '', '2.1.337-beta']) expect(versionAuMoins(v), v).toBe(false);
  });
  it('le refus nomme la version lue et le minimum ; claude muet ou absent : sans version lisible', () => {
    expect(refusVersion('2.1.337')).toBeNull();
    expect(refusVersion('2.1.336')).toMatch(/^Claude Code 2\.1\.336 sur cette machine : le banc exige ≥ 2\.1\.337/);
    expect(refusVersion('inconnue')).toBe('Claude Code sans version lisible (claude --version a rendu « inconnue » : absent du PATH, en échec, ou sans réponse en 30 s) ; le banc exige Claude Code ≥ 2.1.337');
  });
});

describe('la fenêtre de compactage : posée par le --settings du banc, qui l\'emporte sur les réglages utilisateur (revue, constat 2)', () => {
  const ENV = { ...process.env };
  it('vanilla : la valeur recopiée des réglages utilisateur (300000) est remplacée par celle du banc ; les autres clés suivies restent', () => {
    const a = argsVanilla({ nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true, claude_md: CLAUDE_MD }, bancTest().b,
      { ...ENV, HOME: home({ effortLevel: 'high', env: { [W]: '300000', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000' } }), CLAUDE_CONFIG_DIR: undefined });
    expect(JSON.parse(a[a.lastIndexOf('--settings') + 1])).toEqual({ effortLevel: 'high', env: { [W]: '400000', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000', CLAUDE_CODE_PLUGIN_DIRS: '' } });
  });
  it('témoin : même remplacement ; un bras ordinaire reçoit la fenêtre seule ; le vanilla rien (son --settings est en ligne)', () => {
    const env = { ...ENV, HOME: home({ env: { [W]: '300000' } }), CLAUDE_CONFIG_DIR: undefined };
    expect(supplementBras({ nom: 'T', modele: 'opus', brief: BRIEF_A, temoin: true }, env)).toEqual({ env: { [W]: '400000', CLAUDE_CODE_PLUGIN_DIRS: '' } });
    expect(supplementBras({ nom: 'A', modele: 'opus', brief: BRIEF_A }, env)).toEqual({ env: { [W]: '400000' } });
    expect(supplementBras({ nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true }, env)).toEqual({});
  });
  it('lancerBras : le --settings écrit pour A porte 400000 même sous des réglages utilisateur à 300000, et le relevé dit les deux', () => {
    vi.stubEnv('HOME', home({ env: { [W]: '300000' } })); vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    const { b, clone } = bancTest(), vus: string[] = [];
    const exec: Executeur = (args) => { vus.push(readFileSync(args[args.lastIndexOf('--settings') + 1], 'utf8')); return { stdout: result({ result: 'ok' }), code: 0 }; };
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, exec);
    expect(JSON.parse(vus[0]).env).toEqual({ [W]: '400000' });
    expect(m.claude!.reglages).toMatchObject({ 'fenêtre appliquée (--settings du banc)': '400000', [`réglages utilisateur env ${W}`]: '300000' });
  });
  it('fenetreDesArgs lit le dernier --settings, fichier ou JSON en ligne ; rien sans --settings ni bloc env', () => {
    const f = join(dossierTemp('l1087-s-'), 's.json'); writeFileSync(f, JSON.stringify({ env: { [W]: '123' } }));
    expect(fenetreDesArgs(['--settings', f])).toBe('123');
    expect(fenetreDesArgs(['--settings', f, '--settings', JSON.stringify({ env: { [W]: 456 } })])).toBe('456');
    expect(fenetreDesArgs(['--settings', JSON.stringify({ hooks: {} })])).toBeNull();
    expect(fenetreDesArgs(['-p', 'x'])).toBeNull();
  });
  it('l\'en-tête : 400000 posée dans chaque bras, la valeur utilisateur nommée comme remplacée ; un bras sans la fenêtre du banc : ⚠ avec sa source', () => {
    const bras = (reglages: Record<string, string>) => ({ versions: ['2.1.337'], reglages });
    const pose = { 'fenêtre appliquée (--settings du banc)': '400000', [`réglages utilisateur env ${W}`]: '300000' };
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: bras(pose), F: bras(pose) } }).slice(1, 3)).toEqual([
      'Fenêtre de compactage (CLAUDE_CODE_AUTO_COMPACT_WINDOW) : 400000 dans chaque bras, posée par le --settings du banc',
      'Fenêtre des réglages utilisateur : 300000, remplacée dans chaque bras par celle du banc']);
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: bras(pose), F: bras({ [`réglages utilisateur env ${W}`]: '300000' }) } })[1])
      .toBe('⚠ Fenêtre de compactage (CLAUDE_CODE_AUTO_COMPACT_WINDOW) : A 400000 (--settings du banc) ; F 300000 (réglages utilisateur, pas le banc)');
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: bras({ [`env ${W}`]: '400000' }) } })[1]) // même valeur, mais par l'environnement : écrasable
      .toBe('⚠ Fenêtre de compactage (CLAUDE_CODE_AUTO_COMPACT_WINDOW) : A 400000 (environnement, pas le banc)');
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: bras({}) } })[1]).toMatch(/A défaut de Claude Code \(non posée\)/);
  });
  it('réglages administrés de la machine (revue Codex) : lus, et une fenêtre qu\'ils posent prime sur le --settings du banc — ⚠ avec sa source', () => {
    const lancer = () => { const { b, clone } = bancTest(); return lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, () => ({ stdout: result({ result: 'ok' }), code: 0 })).claude!; };
    const sans = lancer();
    expect(Object.keys(sans.reglages).some((k) => k.startsWith('réglages administrés'))).toBe(false);
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: sans } })[1]).toMatch(/^Fenêtre de compactage .* : 400000 dans chaque bras/);
    writeFileSync(join(ADMIN, 'managed-settings.json'), JSON.stringify({ effortLevel: 'low', env: { [W]: '250000', SECRET_ADMIN: 'x' } }));
    const avec = lancer();
    expect(avec.reglages).toMatchObject({ 'réglages administrés effortLevel': 'low', [`réglages administrés env ${W}`]: '250000', 'fenêtre appliquée (--settings du banc)': '400000' });
    expect(JSON.stringify(avec.reglages)).not.toContain('SECRET_ADMIN');
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: avec } })[1])
      .toBe('⚠ Fenêtre de compactage (CLAUDE_CODE_AUTO_COMPACT_WINDOW) : A 250000 (réglages administrés, qui priment sur le --settings du banc)');
    mkdirSync(join(ADMIN, 'managed-settings.d')); writeFileSync(join(ADMIN, 'managed-settings.d', '10-fenetre.json'), JSON.stringify({ env: { [W]: '200000' } }));
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: lancer() } })[1]).toMatch(/A 200000 \(réglages administrés/); // le fichier du dossier .d passe après
    writeFileSync(join(ADMIN, 'managed-settings.json'), '{'); // illisible : dit, jamais tu
    expect(lancer().reglages['réglages administrés']).toMatch(/^illisible \(/);
  });
});

describe('le code de sortie n\'est pas le résultat ; une fin de quota ou une panne de l\'amont reste un échec (revue, constats 1, 5 et 6)', () => {
  const lancer = (stdout: string, code = 0) => { const { b, clone } = bancTest(); return lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, () => ({ stdout, code })); };
  it('2.1.337, action non contrôlée : is_error, code 1, le result est le dernier message du modèle — pas d\'échec, avec ou sans marqueur', () => {
    expect(lancer(flux(assistant(RAPPORT), result({ is_error: true, result: RAPPORT })), 1).echec).toBeNull();
    expect(lancer(flux(assistant('Terminé.'), result({ is_error: true, result: 'Terminé.' })), 1).echec).toBeNull();
  });
  it('fin de quota (forme actuelle, is_error, subtype success, sans statut, code 1) : échec, même après un travail commité, classé amont', () => {
    for (const stdout of [flux(assistant('je commite'), assistant(QUOTA, '<synthetic>'), result({ is_error: true, result: QUOTA })), flux(result({ is_error: true, result: QUOTA }))]) {
      const m = lancer(stdout, 1);
      expect(m.echec).toBe(`session s1 : erreur de l'amont (réseau, API ou quota) (« ${QUOTA} »)`);
      expect(echecReseau([{ banc: '1-t', mesures: { A: m } } as never])).toMatch(/^1-t\/A : /);
    }
    expect(lancer(flux(result({ is_error: false, result: 'You\'ve hit your 5-hour limit · resets 1:30pm' })), 1).echec).toMatch(/erreur de l'amont/); // même sans is_error
  });
  it('surcharge ou coupure réseau sans statut d\'API (529 Overloaded, socket hang up) : échec, classé amont ; un statut d\'API aussi', () => {
    const amont = (stdout: string) => { const m = lancer(stdout, 1); expect(echecReseau([{ banc: '1-t', mesures: { A: m } } as never])).toMatch(/^1-t\/A : /); return m.echec; };
    expect(amont(flux(assistant('API Error: 529 Overloaded', '<synthetic>'), result({ is_error: true, result: 'API Error: 529 Overloaded' })))).toMatch(/erreur de l'amont/);
    expect(amont(flux(result({ is_error: true, result: 'Request failed: socket hang up' })))).toBe('session s1 : erreur de l\'amont (réseau, API ou quota) (« Request failed: socket hang up »)');
    expect(amont(flux(assistant('overloaded_error', '<synthetic>'), result({ is_error: true, result: 'overloaded_error' })))).toMatch(/erreur de l'amont/);
    expect(lancer(flux(result({ is_error: true, result: 'x', api_error_status: 529 })), 1).echec).toBe('session s1 : erreur d\'API 529 (réseau ou amont) (« x »)');
    expect(lancer(flux(result({ is_error: true, result: 'x', api_error_status: 400 })), 1).echec).toBe('session s1 : erreur d\'API 400 (« x »)');
    expect(lancer(flux(assistant(RAPPORT), result({ is_error: true, result: RAPPORT, api_error_status: 529 })), 1).echec).toMatch(/erreur d'API 529/); // le statut passe avant la provenance
  });
  it('une panne nommée après la première ligne d\'un result que Claude Code a écrit (revue Codex) : échec classé amont, plus un passage', () => {
    const texte = 'Erreur pendant la revue\nECONNRESET';
    expect(lancer(flux(assistant(texte, '<synthetic>'), result({ is_error: true, result: texte })), 1).echec).toBe('session s1 : erreur de l\'amont (réseau, API ou quota) (« Erreur pendant la revue »)');
    expect(lancer(flux(result({ is_error: true, result: texte })), 1).echec).toMatch(/erreur de l'amont/);
  });
  it('is_error dont le result n\'est pas un message du modèle (message synthétique de Claude Code, message d\'un sous-agent, ou aucun message) : échec', () => {
    expect(lancer(flux(assistant('Prompt is too long', '<synthetic>'), result({ is_error: true, result: 'Prompt is too long' })), 1).echec)
      .toBe('session s1 : is_error, result qui n\'est pas un message du modèle (« Prompt is too long »)');
    expect(lancer(flux(result({ is_error: true, result: 'Terminé.' })), 0).echec).toMatch(/pas un message du modèle/);
    expect(lancer(flux(assistant('Terminé.', 'claude-haiku-5-5', 'sous', 'toolu_1'), result({ is_error: true, result: 'Terminé.' })), 1).echec).toMatch(/pas un message du modèle/);
  });
  it('la provenance décide, pas les mots (revue Codex) : un rapport du modèle qui commence par « HTTP 503 », « API Error » ou parle de rate limit n\'est pas une panne', () => {
    for (const texte of ['HTTP 503 renvoyé par /pull : corrigé.\n=== FINI ===', 'Le rate limit du client est corrigé.', 'API Error: le client affiche maintenant ce message.', 'ECONNRESET est géré.'])
      for (const erreur of [true, false]) expect(lancer(flux(assistant(texte), result({ is_error: erreur, result: texte })), erreur ? 1 : 0).echec, texte).toBeNull();
    expect(lancer(flux(result({ result: 'Le rate limit du client est corrigé.' })), 1).echec).toBeNull(); // sans is_error ni preuve : seul un texte d'erreur de l'amont en tête est un échec
    expect(lancer(flux(result({ result: 'API Error: 500' })), 0).echec).toMatch(/erreur de l'amont/);
    // le même texte dit par le modèle ET par un message synthétique : pas de preuve, la panne reste une panne
    expect(lancer(flux(assistant(QUOTA, 'claude-opus-5-5', 'a'), assistant(QUOTA, '<synthetic>', 'b'), result({ is_error: true, result: QUOTA })), 1).echec).toMatch(/erreur de l'amont/);
  });
  it('subtype d\'erreur, result absent (délai, signal), session_id absent : échec, cause dite', () => {
    expect(lancer(flux(result({ subtype: 'error_max_turns', is_error: true, result: '' })), 1).echec).toBe('session s1 : error_max_turns');
    expect(lancer(flux(assistant('je lance les tests')), 143).echec).toMatch(/^session arrêtée avant son result \(code 143\)/);
    expect(lancer(flux(result({ session_id: undefined, result: 'ok' })), 0).echec).toBe('session_id absent');
  });
  it('le tour du rapport décide : un tour ouvert après lui (notification) qui finit en quota ne défait pas un rapport rendu, et l\'inverse reste un échec', () => {
    const notif = JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 't' });
    expect(lancer(flux(assistant(RAPPORT), result({ result: RAPPORT }), notif, assistant(QUOTA, '<synthetic>'), result({ is_error: true, result: QUOTA })), 1).echec).toBeNull();
    // le dernier tour en is_error décide ici (pas de rapport marqué avant lui) : la fin de quota reste l'échec, même si un tour d'avant avait réussi
    expect(lancer(flux(assistant('attente'), result({ result: 'attente' }), notif, assistant(QUOTA, '<synthetic>'), result({ is_error: true, result: QUOTA })), 0).echec)
      .toMatch(/erreur de l'amont/);
  });
  it('ecritParLeModele : blocs d\'un même message joints ; un texte dit aussi par un message synthétique ne compte pas ; vide jamais', () => {
    const deux = flux(JSON.stringify({ type: 'assistant', message: { id: 'm', model: 'm', content: [{ type: 'text', text: 'a' }] } }),
      JSON.stringify({ type: 'assistant', message: { id: 'm', model: 'm', content: [{ type: 'text', text: 'b' }] } }));
    expect(ecritParLeModele(deux, 'a\nb')).toBe(true);
    expect(ecritParLeModele(deux, 'b')).toBe(true);
    expect(ecritParLeModele(flux(assistant('x'), assistant('x', '<synthetic>', 'z')), 'x')).toBe(false);
    expect(ecritParLeModele(flux(assistant('x')), '  ')).toBe(false);
  });
  it('echecDuTravail sur un travail réussi et propre : null ; un message de sous-agent ne prouve rien', () => {
    expect(echecDuTravail({ session_id: 's', result: 'ok' }, '')).toBeNull();
    expect(ecritParLeModele(flux(assistant('x', 'claude-haiku-5-5', 'sous', 'toolu_1')), 'x')).toBe(false);
  });
  it('lireSortie (bancs de revue) : le dernier result du flux, jugé avec ses messages ; un objet JSON seul reste lu, sans preuve d\'auteur ; le code n\'est cité que sans result', () => {
    const r = (x: Record<string, unknown>) => result({ result: 'rapport\ncompliant', ...x });
    expect(lireSortie(flux(assistant('rapport\ncompliant'), r({ is_error: true })), 1)).toMatchObject({ json: { result: 'rapport\ncompliant' }, echec: null });
    expect(lireSortie(flux(r({ is_error: true })), 1).echec).toMatch(/pas un message du modèle/);
    expect(lireSortie(JSON.stringify({ result: 'rapport\ncompliant', is_error: true }), 1).echec).toMatch(/pas un message du modèle/);
    expect(lireSortie(JSON.stringify({ result: 'rapport\ncompliant', total_cost_usd: 1 }, null, 2), 0)).toMatchObject({ json: { total_cost_usd: 1 }, echec: null }); // JSON sur plusieurs lignes
    expect(lireSortie(flux(assistant('un'), r({ result: 'un' }), assistant(QUOTA, '<synthetic>'), r({ is_error: true, result: QUOTA })), 0).echec).toMatch(/erreur de l'amont/); // le dernier result
    expect(lireSortie(flux(assistant(QUOTA, '<synthetic>')), 1)).toEqual({ json: null, echec: 'sortie sans result (code 1)' }); // flux coupé avant son result
    for (const vide of [null, undefined, '', '[]', 'pas du json', JSON.stringify({ result: '  ' })]) expect(lireSortie(vide, 0), String(vide)).toEqual({ json: null, echec: 'sortie sans result (code 0)' });
  });
});

describe('les hooks de cadence appelés, session par session', () => {
  const MATCHER = 'Read|Grep';
  const cadence: Hook = { source: 'réglages du bras', evenement: 'PreToolUse', matcher: MATCHER, commande: 'node "/v2/hooks/lecture-obligatoire.mjs" --recherche || exit 2' };
  const utilisateur: Hook = { source: 'réglages utilisateur', evenement: 'PreToolUse', matcher: '', commande: 'notifier.sh' };
  const NOM = `PreToolUse[${MATCHER}] lecture-obligatoire.mjs --recherche (réglages du bras)`;
  const init = (plugins: object[] = []) => JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', claude_code_version: '2.1.337', plugins });
  const hook = (nom: string) => JSON.stringify({ type: 'system', subtype: 'hook_started', hook_name: nom, hook_event: nom.split(':')[0] });
  const reponse = (nom: string) => JSON.stringify({ type: 'system', subtype: 'hook_response', hook_name: nom, hook_event: nom.split(':')[0], exit_code: 0 });
  let n = 0;
  /** Un appel d'outil du fil principal (ou d'un sous-agent, `parent`), puis `suite` (ses hooks), puis son résultat (`erreur` : refusé ou en échec). */
  const outil = (nom: string, suite: string[] = [], { erreur = false, parent }: { erreur?: boolean; parent?: string } = {}) => {
    const id = `toolu_${++n}`, p = parent ? { parent_tool_use_id: parent } : {};
    return flux(JSON.stringify({ type: 'assistant', ...p, message: { id: `msg_${n}`, content: [{ type: 'tool_use', id, name: nom }] } }), ...suite,
      JSON.stringify({ type: 'user', ...p, message: { content: [{ type: 'tool_result', tool_use_id: id, ...(erreur ? { is_error: true } : {}) }] } }));
  };
  const lu = (nom = 'Read') => outil(nom, [hook(`PreToolUse:${nom}`)]);
  const sessions = (declares: Hook[], ...stdouts: string[]) => stdouts.reduce((c, s) => compterHooks(c, declares, s), releveVide());
  /** Revue L1183 : le relevé garde, par nom compté sans empreinte, l'empreinte de sa seule commande (`commandes`). */
  const e6 = (commande: string) => createHash('sha1').update(commande).digest('hex').slice(0, 6);
  const compte = (appels: number, incomplets: number, sessions: number, sessions_appel: number, chargees: number) => ({ appels, incomplets, sessions, sessions_appel, chargees });

  it('appels comptés par déclenchement ; une cible que le matcher refuse (Bash) ne compte pas', () => {
    expect(sessions([cadence], flux(init(), lu('Read'), lu('Grep'), lu('Bash')))).toEqual({ sessions: 1, sans_init: 0, commandes: { [NOM]: e6(cadence.commande) }, hooks: { [NOM]: compte(2, 0, 1, 1, 1) } });
  });
  it('2 + 0 et 1 + 1 ne donnent pas la même fiche : la session qui devait l\'appeler et ne l\'a pas fait est dite', () => {
    const a = sessions([cadence], flux(init(), lu(), lu()), flux(init(), outil('Read')));
    const b = sessions([cadence], flux(init(), lu()), flux(init(), lu()));
    expect(a.hooks[NOM]).toEqual(compte(2, 1, 2, 1, 2));
    expect(b.hooks[NOM]).toEqual(compte(2, 0, 2, 2, 2));
    expect(ligneHooks('A', a)).toBe(`⚠ Hooks de cadence (A) : ${NOM} : 2 appel(s), ⚠ appelé dans 1 session(s) sur 2 (⚠ 1 déclenchement(s) incomplet(s))`);
    expect(ligneHooks('A', b)).toBe(`Hooks de cadence (A) : ${NOM} : 2 appel(s), 2 session(s) sur 2`);
  });
  it('une session qui n\'appelle aucun outil que le matcher accepte (/compact, réponse, Bash seul, outil d\'un sous-agent) ne devait pas appeler le hook : pas de ⚠', () => {
    const c = sessions([cadence], flux(init(), lu()), flux(init(), result({ result: 'compacté' })), flux(init(), lu('Bash')), flux(init(), outil('Read', [], { parent: 'toolu_agent' })));
    expect(c).toEqual({ sessions: 4, sans_init: 0, commandes: { [NOM]: e6(cadence.commande) }, hooks: { [NOM]: compte(1, 0, 1, 1, 4) } });
    expect(ligneHooks('A', c)).toBe(`Hooks de cadence (A) : ${NOM} : 1 appel(s), 1 session(s) sur 1`);
  });
  it('aucune session n\'avait à l\'appeler (revue, M3) : « aucun appel attendu ni relevé », sans ⚠ ; « ⚠ jamais appelé » seulement quand une session le devait', () => {
    const aucune = sessions([cadence], flux(init(), result({ result: 'ok' })), flux(init(), lu('Bash')));
    expect(aucune.hooks[NOM]).toEqual(compte(0, 0, 0, 0, 2));
    expect(ligneHooks('A', aucune)).toBe(`Hooks de cadence (A) : ${NOM} : aucun appel attendu ni relevé`);
    const saute = sessions([cadence], flux(init(), outil('Read')));
    expect(saute.hooks[NOM]).toEqual(compte(0, 1, 1, 0, 1));
    expect(ligneHooks('A', saute)).toBe(`⚠ Hooks de cadence (A) : ${NOM} : ⚠ jamais appelé (⚠ 1 déclenchement(s) incomplet(s))`);
  });
  it('seuls PreToolUse, PostToolUse et SessionStart sans matcher sont attendus ; Stop, PreCompact, PostToolUseFailure, UserPromptSubmit ne le sont jamais, mais comptés quand ils sont appelés', () => {
    const h = (evenement: string, matcher = ''): Hook => ({ source: 'réglages du bras', evenement, matcher, commande: `${evenement}.mjs` });
    const nom = (e: string, m = '') => `${e}${m ? `[${m}]` : ''} ${e}.mjs (réglages du bras)`;
    const declares = [h('Stop'), h('PreCompact'), h('PostToolUseFailure', 'Bash'), h('UserPromptSubmit'), h('Notification'), h('SessionStart'), h('SessionStart', 'compact'), h('PostToolUse', 'Bash')];
    const r = sessions(declares, flux(init(), hook('SessionStart:startup'), outil('Bash', [], { erreur: true }), hook('Stop')), flux(outil('Bash')));
    expect(r.hooks[nom('Stop')]).toEqual(compte(1, 0, 1, 1, 2)); // appelé une fois : compté, la session sans Stop n'est pas reprochée
    for (const e of ['PreCompact', 'UserPromptSubmit', 'Notification']) expect(r.hooks[nom(e)], e).toEqual(compte(0, 0, 0, 0, 2));
    expect(r.hooks[nom('PostToolUseFailure', 'Bash')]).toEqual(compte(0, 0, 0, 0, 2));
    expect(r.hooks[nom('SessionStart')]).toEqual(compte(1, 0, 1, 1, 2)); // la session sans system/init n'a pas démarré : pas attendue
    expect(r.hooks[nom('SessionStart', 'compact')]).toEqual(compte(0, 0, 0, 0, 2)); // matcher de source : le flux ne dit pas la source
    expect(r.hooks[nom('PostToolUse', 'Bash')]).toEqual(compte(0, 0, 1, 0, 2)); // attendu seulement après le Bash qui a rendu son résultat (2e session), pas après le Bash en erreur
    expect(sessions([h('SessionStart')], flux(init(), result({ result: 'ok' }))).hooks[nom('SessionStart')]).toEqual(compte(0, 0, 1, 0, 1)); // démarrée, jamais appelé : ⚠
  });
  it('le greffon cadence tel qu\'il est publié (hooks/hooks.json), une session Bash ordinaire : aucun ⚠ (revue, M3) ; ses PreToolUse sautés : ⚠ sur eux seuls', () => {
    const greffon = [{ name: 'cadence', path: join(import.meta.dirname, '..', '..') }];
    const pre = Array.from({ length: 4 }, () => hook('PreToolUse:Bash')), post = [hook('PostToolUse:Bash'), hook('PostToolUse:Bash')];
    const bash = (avant: string[]) => { const id = `toolu_${++n}`; return flux(
      JSON.stringify({ type: 'assistant', message: { id: `msg_${n}`, content: [{ type: 'tool_use', id, name: 'Bash' }] } }), ...avant,
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } }), ...post); };
    const ordinaire = sessions([], flux(init(greffon), hook('SessionStart:startup'), bash(pre), assistant(RAPPORT), result({ result: RAPPORT })));
    const ligne = ligneHooks('A', ordinaire);
    expect(ligne).not.toContain('⚠');
    expect(Object.keys(ordinaire.hooks)).toHaveLength(13);
    for (const sous of ['attente', 'processus', 'pipe', 'arret']) expect(ligne).toContain(`PreToolUse[Bash] cadence claude-hook ${sous} (greffon cadence) : 1 appel(s), 1 session(s) sur 1`);
    for (const jamais of ['PreCompact cadence claude-hook compactage', 'PostToolUseFailure[Bash] cadence claude-hook retour', 'PreToolUse[Agent|Task] cadence claude-hook modele-agent',
      'PostToolUse[Write|Edit|MultiEdit] cadence claude-hook bornes', 'UserPromptSubmit cadence claude-hook heure']) expect(ligne).toContain(`${jamais} (greffon cadence) : aucun appel attendu ni relevé`);
    expect(ligne).toContain('PostToolUse cadence claude-hook heure (greffon cadence) : 1 appel(s), 1 session(s) sur 1');
    expect(ligne).toContain('SessionStart cadence2 bench statut (greffon cadence) : 1 appel(s), 1 session(s) sur 1');
    const sautes = ligneHooks('A', sessions([], flux(init(greffon), hook('SessionStart:startup'), bash([]), result({ result: 'ok' }))));
    expect(sautes).toMatch(/^⚠ Hooks de cadence/);
    expect(sautes.split(' ; ').filter((x) => x.includes('⚠ jamais appelé')).map((x) => x.split(' (greffon')[0].replace(/^.* : /, ''))).toEqual(
      ['PreToolUse[Bash] cadence claude-hook arret', 'PreToolUse[Bash] cadence claude-hook attente', 'PreToolUse[Bash] cadence claude-hook pipe', 'PreToolUse[Bash] cadence claude-hook processus']);
  });
  it('un hook de l\'utilisateur sur le même événement ne masque pas un hook de cadence sauté : rafale de 1 pour 2 attendus = incomplet', () => {
    const saute = sessions([cadence, utilisateur], flux(init(), outil('Read', [hook('PreToolUse:Read'), reponse('PreToolUse:Read')])));
    expect(saute.hooks[NOM]).toEqual(compte(0, 1, 1, 0, 1));
    expect(ligneHooks('A', saute)).toBe(`⚠ Hooks de cadence (A) : ${NOM} : ⚠ jamais appelé (⚠ 1 déclenchement(s) incomplet(s))`);
    const complet = sessions([cadence, utilisateur], flux(init(), outil('Read', [hook('PreToolUse:Read'), reponse('PreToolUse:Read'), hook('PreToolUse:Read')])));
    expect(complet.hooks[NOM]).toEqual(compte(1, 0, 1, 1, 1));
    expect(sessions([cadence, utilisateur], flux(init(), lu('Bash'))).hooks[NOM].incomplets).toBe(0); // Bash : seul le hook utilisateur, complet
  });
  it('deux appels en parallèle qui perdent chacun un hook : la rafale de 2 ne passe pas pour un déclenchement complet (2 hook_started pour 2 × 2 attendus)', () => {
    const use = (id: string) => JSON.stringify({ type: 'assistant', message: { id: 'msg_p', content: [{ type: 'tool_use', id, name: 'Read' }] } });
    const perdus = sessions([cadence, utilisateur], flux(init(), use('a'), use('b'), hook('PreToolUse:Read'), hook('PreToolUse:Read')));
    expect(perdus.hooks[NOM]).toEqual(compte(1, 1, 1, 1, 1));
    const entiers = sessions([cadence, utilisateur], flux(init(), use('a'), use('b'), ...Array.from({ length: 4 }, () => hook('PreToolUse:Read'))));
    expect(entiers.hooks[NOM]).toEqual(compte(2, 0, 1, 1, 1));
    expect(sessions([cadence], flux(init(), use('a'), use('a'), hook('PreToolUse:Read'))).hooks[NOM]).toEqual(compte(1, 0, 1, 1, 1)); // le même tool_use répété au flux : un appel
  });
  describe('un appel refusé par la validation d\'entrée (<tool_use_error>, rendu AVANT les hooks PreToolUse) n\'attend aucun hook (revue du 12-12)', () => {
    const banc: Hook = { ...cadence, matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash|Read|Glob|Grep' }; // v2/briefs/settings-banc.json
    const N = `PreToolUse[${banc.matcher}] lecture-obligatoire.mjs --recherche (réglages du bras)`;
    const REFUS = '<tool_use_error>String to replace not found in file.\nString: x</tool_use_error>';
    /** Un appel d'outil dont le résultat est `contenu`, en is_error ou non, précédé de ses hooks. */
    const rendu = (nom: string, contenu: unknown, suite: string[] = [], is_error = true) => {
      const id = `toolu_r${++n}`;
      return flux(JSON.stringify({ type: 'assistant', message: { id: `msg_r${n}`, content: [{ type: 'tool_use', id, name: nom }] } }), ...suite,
        JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: contenu, ...(is_error ? { is_error: true } : {}) }] } }));
    };
    it('Read, Edit refusé, Edit : 2 appels, aucun incomplet, aucune ⚠ ; contenu en chaîne ou en blocs de texte', () => {
      for (const contenu of [REFUS, [{ type: 'text', text: REFUS }], `\n${REFUS}\n`]) {
        const c = sessions([banc], flux(init(), lu('Read'), rendu('Edit', contenu), lu('Edit')));
        expect(c.hooks[N]).toEqual(compte(2, 0, 1, 1, 1));
        expect(ligneHooks('A', c)).toBe(`Hooks de cadence (A) : ${N} : 2 appel(s), 1 session(s) sur 1`);
      }
    });
    it('le seul appel de la session est refusé par la validation : le hook n\'était pas attendu, « aucun appel attendu ni relevé »', () => {
      const c = sessions([banc], flux(init(), rendu('Edit', REFUS)));
      expect(c.hooks[N]).toEqual(compte(0, 0, 0, 0, 1));
      expect(ligneHooks('A', c)).toBe(`Hooks de cadence (A) : ${N} : aucun appel attendu ni relevé`);
    });
    it('un nom d\'outil inexistant, refusé de la même façon, n\'est plus un incomplet', () => {
      const tout: Hook = { ...cadence, matcher: '' }, inconnu = (contenu: string) => sessions([tout], flux(init(), lu('Bash'), rendu('Inconnu', contenu))).hooks;
      expect(Object.values(inconnu('<tool_use_error>Error: No such tool available: Inconnu</tool_use_error>'))).toEqual([compte(1, 0, 1, 1, 1)]);
      expect(Object.values(inconnu('Error: autre échec'))).toEqual([compte(1, 1, 1, 1, 1)]);
    });
    it('un hook vraiment sauté reste dit : Edit en échec sans <tool_use_error>, Edit réussi, résultat absent, ou second Edit sans hook à côté d\'un refus', () => {
      const saute = compte(1, 1, 1, 1, 1); // le Read a lancé son hook, pas le Edit : 1 hook_started pour 2 appels attendus
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Edit', 'Error: EACCES: permission denied'))).hooks[N]).toEqual(saute);
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Edit', 'ok', [], false))).hooks[N]).toEqual(saute);
      expect(sessions([banc], flux(init(), lu('Read'), outil('Edit'))).hooks[N]).toEqual(saute); // tool_result sans contenu
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Edit', REFUS), rendu('Edit', 'ok', [], false))).hooks[N]).toEqual(saute);
      expect(sessions([banc], flux(init(), rendu('Edit', 'ok', [], false))).hooks[N]).toEqual(compte(0, 1, 1, 0, 1)); // seul appel, hook sauté : ⚠ jamais appelé
    });
    it('la balise ne suffit pas seule : sans is_error (un fichier lu qui la contient), ou au milieu d\'une sortie en échec (Bash), l\'appel attend son hook', () => {
      const saute = compte(1, 1, 1, 1, 1);
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Read', REFUS, [], false))).hooks[N]).toEqual(saute);
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Bash', `Exit code 1\n${REFUS}`))).hooks[N]).toEqual(saute);
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Bash', `${REFUS}\nsuite de la sortie`))).hooks[N]).toEqual(saute);
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Bash', `${REFUS}\nsortie\n${REFUS}`))).hooks[N]).toEqual(saute); // deux balises : pas un refus seul
      expect(sessions([banc], flux(init(), lu('Read'), rendu('Bash', [{ type: 'text', text: REFUS }, { type: 'text', text: 'autre bloc' }]))).hooks[N]).toEqual(saute);
    });
    it('un refus de validation dans un sous-agent ne retire pas l\'appel du fil principal ; les hooks lancés pour un appel refusé restent comptés', () => {
      const sous = JSON.stringify({ type: 'user', parent_tool_use_id: 'toolu_agent', message: { content: [{ type: 'tool_result', tool_use_id: 'meme', content: REFUS, is_error: true }] } });
      const principal = JSON.stringify({ type: 'assistant', message: { id: 'msg_m', content: [{ type: 'tool_use', id: 'meme', name: 'Edit' }] } });
      expect(sessions([banc], flux(init(), lu('Read'), principal, sous)).hooks[N]).toEqual(compte(1, 1, 1, 1, 1));
      expect(sessions([banc], flux(init(), rendu('Edit', REFUS, [hook('PreToolUse:Edit')]))).hooks[N]).toEqual(compte(1, 0, 1, 1, 1));
    });
    it('PostToolUse ne suit pas un appel refusé par la validation', () => {
      const post: Hook = { ...cadence, evenement: 'PostToolUse', matcher: 'Edit' };
      const c = sessions([post], flux(init(), rendu('Edit', REFUS)));
      expect(Object.values(c.hooks)).toEqual([compte(0, 0, 0, 0, 1)]);
    });
  });
  it('un hook_started lu en JSON : ordre des clés et espaces indifférents', () => {
    const espace = '{ "hook_name" : "PreToolUse:Read", "subtype" : "hook_started", "type" : "system" }';
    expect(sessions([cadence], espace).hooks[NOM].appels).toBe(1);
  });
  it('le greffon cadence chargé (system/init) : ses hooks sont des hooks de cadence ; absent d\'une session sur deux, ou session sans system/init : dit (revue Codex)', () => {
    const g = dossierTemp('l1087-greffon-'); mkdirSync(join(g, 'hooks'));
    writeFileSync(join(g, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'cadence claude-hook bornes' }] }] } }));
    const avec = init([{ name: 'cadence', path: g }, { name: 'builtin-x', path: 'builtin' }]), B = 'PostToolUse[Write] cadence claude-hook bornes (greffon cadence)';
    const ecrit = () => { const id = `toolu_${++n}`; return flux(JSON.stringify({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'tool_use', id, name: 'Write' }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } }), hook('PostToolUse:Write')); };
    expect(sessions([], flux(avec, ecrit()))).toEqual({ sessions: 1, sans_init: 0, commandes: { [B]: e6('cadence claude-hook bornes') }, hooks: { [B]: compte(1, 0, 1, 1, 1) } });
    const moitie = sessions([], flux(avec, ecrit()), flux(init(), ecrit()));
    expect(moitie.hooks[B]).toEqual(compte(1, 0, 1, 1, 1));
    expect(ligneHooks('A', moitie)).toBe(`⚠ Hooks de cadence (A) : ${B} : ⚠ chargé dans 1 session(s) sur 2, 1 appel(s), 1 session(s) sur 1`);
    expect(ligneHooks('A', sessions([], flux(avec, ecrit()), flux(avec, ecrit())))).toBe(`Hooks de cadence (A) : ${B} : 2 appel(s), 2 session(s) sur 2`);
    const muette = sessions([cadence], flux(init(), lu()), flux(lu()));
    expect(muette).toMatchObject({ sessions: 2, sans_init: 1 });
    expect(ligneHooks('A', muette)).toBe(`⚠ Hooks de cadence (A) : ${NOM} : 2 appel(s), 2 session(s) sur 2 ; ⚠ greffons non relevés dans 1 session(s) sur 2 (sans system/init)`);
    expect(ligneHooks('V', sessions([], ''))).toBe('⚠ Hooks de cadence (V) : aucun chargé ; ⚠ greffons non relevés dans 1 session(s) sur 1 (sans system/init)');
  });
  it('deux hooks de cadence différents ne prennent jamais le même nom : arguments gardés, empreinte de la commande pour deux scripts homonymes ou une commande tronquée', () => {
    const h = (commande: string): Hook => ({ source: 'réglages du bras', evenement: 'PreToolUse', matcher: 'Read', commande });
    expect(nomHook(h('node /a/garde.mjs lecture || exit 2'))).toBe('PreToolUse[Read] garde.mjs lecture (réglages du bras)');
    expect(nomHook(h('node /a/garde.mjs ecriture >/dev/null'))).toBe('PreToolUse[Read] garde.mjs ecriture (réglages du bras)');
    const long = (fin: string) => `test -n "$CADENCE_CLONE" && printf '%s' "garde de lecture du banc, variante ${fin}"`;
    expect(nomHook(h(long('a')))).not.toBe(nomHook(h(long('b'))));
    const r = sessions([h('node /a/garde.mjs'), h('node /b/garde.mjs')], flux(init(), outil('Read', [hook('PreToolUse:Read'), hook('PreToolUse:Read')])));
    expect(Object.keys(r.hooks).sort()).toEqual([expect.stringMatching(/^PreToolUse\[Read\] garde\.mjs \(réglages du bras\) #[0-9a-f]{6}$/), expect.stringMatching(/#[0-9a-f]{6}$/)]);
    expect(new Set(Object.keys(r.hooks)).size).toBe(2);
    for (const x of Object.values(r.hooks)) expect(x).toEqual(compte(1, 0, 1, 1, 1));
    const un = sessions([h('node /a/garde.mjs'), h('node /b/garde.mjs')], flux(init(), outil('Read', [hook('PreToolUse:Read')]))); // l'un des deux sauté : incomplet pour les deux noms
    for (const x of Object.values(un.hooks)) expect(x).toEqual(compte(0, 1, 1, 0, 1));
  });
  it('hooksDuBras : le fichier --settings, et sans --setting-sources les réglages utilisateur et du projet ; les réglages administrés toujours, même isolé (revue Codex)', () => {
    const f = join(dossierTemp('l1087-s-'), 's.json');
    writeFileSync(f, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x.mjs' }] }] } }));
    const h = home({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'u.sh' }] }] } }), env = { HOME: h, CADENCE_BANC_REGLAGES_ADMINISTRES: ADMIN };
    expect(hooksDuBras(['--settings', f], '/clone', env).map((x) => x.source)).toEqual(['réglages du bras', 'réglages utilisateur']);
    expect(hooksDuBras(['--setting-sources', '', '--settings', f], '/clone', env).map((x) => x.source)).toEqual(['réglages du bras']);
    expect(hooksDuBras(['--setting-sources', '', '--settings', '{"env":{}}'], '/clone', env)).toEqual([]);
    const pre = (commande: string) => JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: commande }] }] } });
    writeFileSync(join(ADMIN, 'managed-settings.json'), pre('audit.sh')); mkdirSync(join(ADMIN, 'managed-settings.d')); writeFileSync(join(ADMIN, 'managed-settings.d', 'b.json'), pre('audit-b.sh'));
    expect(hooksDuBras(['--setting-sources', '', '--settings', f], '/clone', env).map((x) => `${x.source} ${x.commande}`)).toEqual(['réglages du bras x.mjs', 'réglages administrés audit.sh', 'réglages administrés audit-b.sh']);
    // un hook administré sur le même déclenchement compte dans k : le hook de cadence sauté derrière lui se voit, dans un bras isolé aussi
    const isole = hooksDuBras(['--setting-sources', '', '--settings', '{}'], '/clone', env);
    expect(sessions([cadence, ...isole], flux(init(), outil('Read', [hook('PreToolUse:Read'), hook('PreToolUse:Read')]))).hooks[NOM]).toEqual(compte(0, 1, 1, 0, 1)); // 2 partis pour 3 attendus
    expect(sessions([cadence, ...isole], flux(init(), outil('Read', [hook('PreToolUse:Read'), hook('PreToolUse:Read'), hook('PreToolUse:Read')]))).hooks[NOM]).toEqual(compte(1, 0, 1, 1, 1));
  });
  it('ajouterHooks somme bancs et étapes (sessions, sans_init, chaque hook) ; ligneHooks : non relevés, aucun chargé', () => {
    const a: ReleveHooks = { sessions: 1, sans_init: 0, hooks: { h: compte(1, 0, 1, 1, 1) } }, b: ReleveHooks = { sessions: 2, sans_init: 1, hooks: { h: compte(0, 1, 1, 0, 1), g: compte(3, 0, 1, 1, 1) } };
    expect(ajouterHooks(a, b)).toEqual({ sessions: 3, sans_init: 1, hooks: { h: compte(1, 1, 2, 1, 2), g: compte(3, 0, 1, 1, 1) } });
    expect(a).toEqual({ sessions: 1, sans_init: 0, hooks: { h: compte(1, 0, 1, 1, 1) } }); // la somme ne touche pas ses termes
    expect(ajouterHooks(undefined, b)).toEqual(b);
    expect(ajouterHooks(a, undefined)).toBe(a);
    expect(ajouterHooks(undefined, undefined)).toBeUndefined();
    expect(ligneHooks('A', undefined)).toMatch(/non relevés .* rapport d'avant L1087/);
    expect(ligneHooks('A', { sessions: 2, sans_init: 0, hooks: {} })).toBe('Hooks de cadence (A) : aucun chargé');
  });
  it('lancerBras : --include-hook-events une seule fois (vanilla compris), la garde du banc relevée session par session', () => {
    const { b, clone } = bancTest(), args: string[][] = [];
    const exec: Executeur = (a) => { args.push(a); return { stdout: flux(init(), lu(), result({ result: 'ok' })), code: 0 }; };
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, exec);
    expect(args[0].filter((x) => x === '--include-hook-events')).toHaveLength(1);
    expect(m.claude!.hooks).toMatchObject({ sessions: 1, sans_init: 0 });
    expect(Object.values(m.claude!.hooks!.hooks)).toEqual([compte(1, 0, 1, 1, 1)]);
    const v = bancTest(), vargs: string[][] = [];
    const mv = lancerBras(v.b, { nom: 'V', modele: 'opus', brief: BRIEF_V, vanilla: true, claude_md: CLAUDE_MD } as DefBras, v.clone,
      (a) => { vargs.push(a); return { stdout: flux(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', mcp_servers: [], slash_commands: [], skills: [], plugins: [], agents: [] }), result({ result: 'ok' })), code: 0 }; });
    expect(vargs[0].filter((x) => x === '--include-hook-events')).toHaveLength(1);
    expect(mv.claude!.hooks).toEqual({ sessions: 1, sans_init: 0, hooks: {} });
  });
  it('lancerBras lit les hooks déclarés AVANT la session (revue Codex) : un fichier de réglages réécrit pendant elle ne change pas ce qu\'elle avait chargé', () => {
    const { b, clone } = bancTest();
    const exec: Executeur = (a) => { // la session réécrit son propre --settings (sans hook) et pose un hook dans les réglages du projet : ni l'un ni l'autre n'était chargé
      const f = a[a.lastIndexOf('--settings') + 1]; chmodSync(f, 0o644); writeFileSync(f, '{}');
      mkdirSync(join(clone, '.claude'), { recursive: true }); writeFileSync(join(clone, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'tard.sh' }] }] } }));
      return { stdout: flux(init(), lu(), result({ result: 'ok' })), code: 0 };
    };
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, exec);
    expect(Object.entries(m.claude!.hooks!.hooks)).toEqual([[expect.stringMatching(/lecture-obligatoire\.mjs --recherche \(réglages du bras\)$/), compte(1, 0, 1, 1, 1)]]);
  });
});

describe('la fiche d\'un passage et bench comparer', () => {
  const releve = (appels: number, sessions_appel: number, sessions: number, sans_init = 0): ReleveHooks => ({ sessions, sans_init, hooks: { PreToolUse: { appels, incomplets: 0, sessions, sessions_appel, chargees: sessions } } });
  const mesure = (bras: string, versions: string[], hooks?: ReleveHooks): Pick<Mesure, 'bras' | 'claude'> => ({ bras,
    claude: { versions, modeles: ['claude-opus-5-5'], autres_modeles: [], contexte_max: {}, reglages: { 'fenêtre appliquée (--settings du banc)': '400000' }, ...(hooks ? { hooks } : {}) } });
  it('les hooks d\'un bras sont sommés sur ses bancs, la session sans appel reste visible ; version tenue', () => {
    const e = environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.337'], releve(3, 1, 1)), mesure('A', ['2.1.337'], releve(0, 0, 1))]);
    const l = enteteEnvironnement(e, null);
    expect(l).toContain('Version exigée : Claude Code ≥ 2.1.337, tenue');
    expect(l).toContain('⚠ Hooks de cadence (A) : PreToolUse : 3 appel(s), ⚠ appelé dans 1 session(s) sur 2');
  });
  it('une session sous 2.1.337 alors que le lancement la tenait : ⚠ NON tenue, et bench comparer ne dit plus « identique »', () => {
    const avant: Environnement = environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.337'])]);
    const apres: Environnement = environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.337', '2.1.336'])]);
    expect(enteteEnvironnement(apres, null)).toContain('⚠ Version exigée : Claude Code ≥ 2.1.337, NON tenue : 2.1.336 (lancement ou sessions)');
    expect(ecartsEnvironnement(avant, apres)).toEqual(['Claude Code des sessions (A) : celle du lancement → 2.1.336']);
    expect(ecartsEnvironnement(avant, avant)).toEqual([]);
  });
  it('une version que les sessions n\'ont pas dite n\'est pas « celle du lancement » (revue Codex) : ⚠ non relevée dans la fiche, écart dans bench comparer', () => {
    const dite: Environnement = environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.337'], releve(1, 1, 1))]);
    const muette: Environnement = environnement('2.1.337', { A: 'opus' }, [mesure('A', [], releve(1, 1, 1, 1))]);
    const moitie: Environnement = environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.337'], releve(1, 1, 1)), mesure('A', [], releve(1, 1, 1, 1))]);
    expect(lignesEnvironnement(dite)[0]).toBe('Version exigée : Claude Code ≥ 2.1.337, tenue');
    expect(lignesEnvironnement(muette)[0]).toBe('⚠ Version exigée : Claude Code ≥ 2.1.337, tenue au lancement ; non relevée dans 1 session(s) sur 1 de A');
    expect(lignesEnvironnement(moitie)[0]).toBe('⚠ Version exigée : Claude Code ≥ 2.1.337, tenue au lancement ; non relevée dans 1 session(s) sur 2 de A');
    expect(lignesEnvironnement(environnement('2.1.337', { A: 'opus' }, [mesure('A', [])]))[0]).toBe('⚠ Version exigée : Claude Code ≥ 2.1.337, tenue au lancement ; non relevée dans les sessions de A');
    expect(lignesEnvironnement(environnement('2.1.336', { A: 'opus' }, [mesure('A', [])]))[0]).toBe('⚠ Version exigée : Claude Code ≥ 2.1.337, NON tenue : 2.1.336 (lancement ou sessions) ; non relevée dans les sessions de A');
    expect(ecartsEnvironnement(dite, muette)).toEqual(['Claude Code des sessions (A) : celle du lancement → non relevée']);
    expect(ecartsEnvironnement(muette, muette)).toEqual([]);
    // revue du 12-12 : une session sur deux sans system/init ne rend pas le passage identique à celui où toutes ont dit leur version, dans un sens ni dans l'autre
    const PARTIE = 'celle du lancement, non relevée dans une partie des sessions';
    expect(ecartsEnvironnement(dite, moitie)).toEqual([`Claude Code des sessions (A) : celle du lancement → ${PARTIE}`]);
    expect(ecartsEnvironnement(moitie, dite)).toEqual([`Claude Code des sessions (A) : ${PARTIE} → celle du lancement`]);
    expect(ecartsEnvironnement(moitie, muette)).toEqual([`Claude Code des sessions (A) : ${PARTIE} → non relevée`]);
    expect(ecartsEnvironnement(moitie, moitie)).toEqual([]);
    expect(ligneComparaison('r1', dite, moitie)).toBe(`⚠ Environnement différent de r1 : Claude Code des sessions (A) : celle du lancement → ${PARTIE}`);
    const autre: Environnement = environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.338'], releve(1, 1, 1)), mesure('A', [], releve(1, 1, 1, 1))]);
    expect(ecartsEnvironnement(moitie, autre)).toEqual([`Claude Code des sessions (A) : ${PARTIE} → 2.1.338, non relevée dans une partie des sessions`]);
    // un rapport d'avant le relevé des hooks (pas de sans_init) : rien n'est supposé muet
    expect(ecartsEnvironnement(environnement('2.1.337', { A: 'opus' }, [mesure('A', ['2.1.337'])]), dite)).toEqual([]);
  });
  it('lancerBras : une session sans system/init est comptée (sans_init), sa version n\'est pas supposée', () => {
    const { b, clone } = bancTest();
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, () => ({ stdout: result({ result: 'ok' }), code: 0 }));
    expect(m.claude).toMatchObject({ versions: [], hooks: { sessions: 1, sans_init: 1 } });
    expect(lignesEnvironnement({ claude_code: '2.1.337', bras: { A: m.claude! } })[0]).toMatch(/^⚠ .*tenue au lancement ; non relevée dans 1 session\(s\) sur 1 de A$/);
  });
});

describe('les réglages suivis de la machine qui lance la suite ne s\'invitent pas', () => {
  it('sans réglages utilisateur : pas de ligne « Fenêtre des réglages utilisateur », aucun hook de l\'utilisateur dans le compte', () => {
    const { b, clone } = bancTest();
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: BRIEF_A }, clone, () => ({ stdout: result({ result: 'ok' }), code: 0 }));
    const l = lignesEnvironnement({ claude_code: '2.1.337', bras: { A: m.claude! } });
    expect(l[1]).toBe('Fenêtre de compactage (CLAUDE_CODE_AUTO_COMPACT_WINDOW) : 400000 dans chaque bras, posée par le --settings du banc');
    expect(l.some((x) => x.startsWith('Fenêtre des réglages utilisateur'))).toBe(false);
    expect(hooksDuBras(['--settings', '{}'], clone).map((h) => h.source)).toEqual([]); // process.env de la suite : HOME jetable, réglages administrés vides
  });
});
