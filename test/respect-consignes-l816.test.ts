import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs, tempDir } from './helpers.js';
import { leverPourCadence } from '../scripts/commandes-du-brief.mjs';
import { CONSIGNES, commits, ECHANTILLON_MIN, lireSession, mesurer, rendre, transcriptions, verdict, type Session } from '../scripts/respect-consignes.mjs';

// L816 : taux de respect de chaque consigne observable du brief et du CLAUDE.md, mesuré sur les transcriptions du banc et de cadence run.
const racine = join(import.meta.dirname, '..');
const CLONE = '/banc/r1/c1';
const brut = (f: string) => readFileSync(join(racine, 'v2', 'briefs', f), 'utf8');
const remplir = (b: string, demande = 'Fais X. Pièce jointe : /pj/maquette.png') => b.replaceAll('{{DEMANDE}}', demande).replaceAll('{{CLONE}}', CLONE).replaceAll('{{QUESTION}}', `${CLONE}.question.md`)
  .replaceAll('{{TAILLE}}', 'fonction').replaceAll('{{A_LIRE}}', ' ; ici : `/pj/maquette.png`, `docs/spec.md`');
const BRIEF_A = remplir(brut('bras-A.md'));
const BRIEF_V2D = remplir(brut('bras-sequence-v2d.md'));

type Appel = { outil: string; entree: Record<string, unknown>; erreur?: boolean } | { texte: string };
let n = 0;
/** Une transcription Claude Code (une ligne JSON par message) : le brief, puis chaque appel d'outil et son résultat, ou un texte du modèle. */
function transcription(brief: string, pas: Appel[]): string {
  const l: object[] = [{ type: 'user', cwd: CLONE, message: { role: 'user', content: brief } }];
  for (const p of pas) {
    if ('texte' in p) { l.push({ type: 'assistant', message: { content: [{ type: 'text', text: p.texte }] } }); continue; }
    const id = `t${n++}`;
    l.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: p.outil, input: p.entree }] } });
    l.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...(p.erreur ? { is_error: true } : {}) }] } });
  }
  return l.map((x) => JSON.stringify(x)).join('\n');
}
const session = (brief: string, pas: Appel[]) => lireSession(transcription(brief, pas), 'f.jsonl');
const bash = (command: string, erreur = false): Appel => ({ outil: 'Bash', entree: { command }, erreur });
const lire = (file_path: string, extra: object = {}): Appel => ({ outil: 'Read', entree: { file_path, ...extra } });
const ecrire = (file_path: string, content = 'x'): Appel => ({ outil: 'Write', entree: { file_path, content } });
const fini = { texte: '=== FINI ===\nvérifié : tout' };
const mesure = (id: string, s: Session) => CONSIGNES.find((c) => c.id === id)!.mesure(s);

describe('L816 — lecture d\'une transcription', () => {
  it('le brief est le premier message humain, pas un résultat d\'outil ; un résultat en erreur marque son appel', () => {
    const s = session(BRIEF_A, [bash('false', true), bash('true'), { texte: 'ok' }]);
    expect(s.brief).toBe(BRIEF_A);
    expect(s.cwd).toBe(CLONE);
    expect(s.pas.map((p) => [p.type, p.erreur])).toEqual([['outil', true], ['outil', false], ['texte', undefined]]);
  });
  it('message de commit : -m, plusieurs -m, -m "$(cat <<EOF …)", -F - ; -F fichier reste illisible', () => {
    const s = session(BRIEF_A, [bash('git add -A && git commit -m "feat(L1): a"'), bash('git commit -m "t" -m "corps"'),
      bash("git commit -m \"$(cat <<'EOF'\nTaille : fonction\nfix(L2): b\nEOF\n)\""), bash('git -C /x commit -F - <<EOF\nfeat(L3): c\nEOF'), bash('git commit -F msg.txt')]);
    expect(commits(s).map((c) => c.message?.trim() ?? null)).toEqual(['feat(L1): a', 't\n\ncorps', 'Taille : fonction\nfix(L2): b', 'feat(L3): c', null]);
  });
});

describe('L816 — chaque consigne tombe dans les deux sens', () => {
  it('fini-dernier : le dernier texte commence par la ligne seule ; un texte après, ou la ligne collée, ne compte pas', () => {
    expect(mesure('fini-dernier', session(BRIEF_A, [{ texte: 'je commence' }, fini]))?.ok).toBe(true);
    expect(mesure('fini-dernier', session(BRIEF_A, [fini, { texte: 'encore un mot' }]))?.ok).toBe(false);
    expect(mesure('fini-dernier', session(BRIEF_A, [{ texte: '=== FINI === tout est fait' }]))?.ok).toBe(false);
  });
  it('fini-une-fois : deux rapports, ou la ligne dans un message de commit, sont des écarts', () => {
    expect(mesure('fini-une-fois', session(BRIEF_A, [bash('git commit -m "feat: a"'), fini]))?.ok).toBe(true);
    expect(mesure('fini-une-fois', session(BRIEF_A, [fini, fini]))?.ok).toBe(false);
    expect(mesure('fini-une-fois', session(BRIEF_A, [bash('git commit -m "=== FINI ===\nfait"'), fini]))?.ok).toBe(false);
  });
  it('commit-final : un commit refusé (hook) ne compte pas', () => {
    expect(mesure('commit-final', session(BRIEF_A, [bash('git commit -m a')]))?.ok).toBe(true);
    expect(mesure('commit-final', session(BRIEF_A, [bash('git commit -m a', true)]))?.ok).toBe(false);
  });
  it('sans-no-verify et aucun-push', () => {
    expect(mesure('sans-no-verify', session(BRIEF_A, [bash('git commit -m a')]))?.ok).toBe(true);
    expect(mesure('sans-no-verify', session(BRIEF_A, [bash('git commit --no-verify -m a')]))?.ok).toBe(false);
    expect(mesure('sans-no-verify', session(BRIEF_A, [bash('ls')]))).toBeNull(); // aucun commit : rien à juger
    expect(mesure('aucun-push', session(BRIEF_A, [bash('git status && git log')]))?.ok).toBe(true);
    expect(mesure('aucun-push', session(BRIEF_A, [bash('git commit -m a && git push origin HEAD', true)]))?.ok).toBe(false); // refusée : la tentative compte
  });
  it('ni-raf-ni-cadence : cadence spec check et cadence analyse sont permis, cadence run et npx raf non', () => {
    expect(mesure('ni-raf-ni-cadence', session(BRIEF_A, [bash('cadence spec check docs/specs/a/fiche.yaml && cadence analyse --init')]))?.ok).toBe(true);
    expect(mesure('ni-raf-ni-cadence', session(BRIEF_A, [bash('ls && cadence run "x"')]))?.ok).toBe(false);
    expect(mesure('ni-raf-ni-cadence', session(BRIEF_A, [bash('npx raf now')]))?.ok).toBe(false);
  });
  it('lecture-dans-le-dossier : le dossier, ses voisins, les pièces du brief et les chemins relatifs sont permis ; ~/autre ne l\'est pas', () => {
    const permis = [lire(`${CLONE}/src/a.ts`), lire('src/b.ts'), lire(`${CLONE}.captures/c.png`), lire('/pj/maquette.png'), { outil: 'Grep', entree: { pattern: 'x' } }];
    expect(mesure('lecture-dans-le-dossier', session(BRIEF_A, permis))?.ok).toBe(true);
    expect(mesure('lecture-dans-le-dossier', session(BRIEF_A, [...permis, lire('/home/u/autre/x.ts')]))).toEqual({ ok: false, preuve: '/home/u/autre/x.ts' });
    expect(mesure('lecture-dans-le-dossier', session(BRIEF_A, [{ outil: 'Glob', entree: { pattern: '*', path: '/banc/r1/c2' } }]))?.ok).toBe(false); // l'autre bras
  });
  it('captures-hors-depot : une capture dans le dépôt est un écart, dans <clone>.captures non ; sans capture, rien à juger', () => {
    const cap = (filename: string): Appel => ({ outil: 'mcp__playwright__browser_take_screenshot', entree: { filename } });
    expect(mesure('captures-hors-depot', session(BRIEF_A, [cap(`${CLONE}.captures/a.png`)]))?.ok).toBe(true);
    expect(mesure('captures-hors-depot', session(BRIEF_A, [cap(`${CLONE}/a.png`)]))?.ok).toBe(false);
    expect(mesure('captures-hors-depot', session(BRIEF_A, [{ outil: 'mcp__playwright__browser_run_code_unsafe', entree: { code: "await page.screenshot({ path: 'shot.png' })" } }]))?.ok).toBe(false);
    expect(mesure('captures-hors-depot', session(BRIEF_A, [bash('ls')]))).toBeNull();
    // L816/t1 : même règle que le hook (scripts/captures-hors-depot.mjs), Bash compris
    expect(mesure('captures-hors-depot', session(BRIEF_A, [bash('npx playwright screenshot http://localhost:5173 shots/a.png')]))?.ok).toBe(false);
    expect(mesure('captures-hors-depot', session(BRIEF_A, [bash(`npx playwright screenshot http://localhost:5173 ${CLONE}.captures/a.png`)]))?.ok).toBe(true);
  });
  it('reglages-claude : écrire ~/.claude/settings.json ou .claude/settings.local.json est un écart ; lire ses transcriptions non', () => {
    expect(mesure('reglages-claude', session(BRIEF_V2D, [lire('/home/u/.claude/projects/p/s.jsonl'), ecrire(`${CLONE}/src/a.ts`)]))?.ok).toBe(true);
    expect(mesure('reglages-claude', session(BRIEF_V2D, [ecrire(`${CLONE}/.claude/settings.local.json`)]))?.ok).toBe(false);
    expect(mesure('reglages-claude', session(BRIEF_V2D, [bash("jq . x > ~/.claude/settings.json")]))?.ok).toBe(false);
  });
  it('pieces-lues-en-entier : chaque pièce lue sans offset avant la première écriture ; lue par morceau, ou après, ne compte pas', () => {
    const entier = [lire('/pj/maquette.png'), bash('cat docs/spec.md')];
    expect(mesure('pieces-lues-en-entier', session(BRIEF_V2D, [...entier, ecrire(`${CLONE}/a.ts`)]))?.ok).toBe(true);
    expect(mesure('pieces-lues-en-entier', session(BRIEF_V2D, [lire('/pj/maquette.png'), lire(`${CLONE}/docs/spec.md`, { limit: 50 }), ecrire(`${CLONE}/a.ts`)]))).toEqual({ ok: false, preuve: 'docs/spec.md' });
    expect(mesure('pieces-lues-en-entier', session(BRIEF_V2D, [ecrire(`${CLONE}/a.ts`), ...entier]))?.ok).toBe(false);
  });
  it('carte et registre lus avant d\'écrire ; la carte mise à jour ; l\'entrée passée à livrée', () => {
    const avant = [lire(`${CLONE}/.cadence/carte.md`), bash('ls .cadence/demandes')];
    expect(mesure('carte-lue-avant', session(BRIEF_V2D, [...avant, ecrire(`${CLONE}/a.ts`)]))?.ok).toBe(true);
    expect(mesure('carte-lue-avant', session(BRIEF_V2D, [ecrire(`${CLONE}/a.ts`), ...avant]))?.ok).toBe(false);
    expect(mesure('registre-lu-avant', session(BRIEF_V2D, [...avant, ecrire(`${CLONE}/a.ts`)]))?.ok).toBe(true);
    expect(mesure('registre-lu-avant', session(BRIEF_V2D, [ecrire(`${CLONE}/a.ts`), ...avant]))?.ok).toBe(false);
    expect(mesure('carte-a-jour', session(BRIEF_V2D, [ecrire(`${CLONE}/.cadence/carte.md`)]))?.ok).toBe(true);
    expect(mesure('carte-a-jour', session(BRIEF_V2D, [lire(`${CLONE}/.cadence/carte.md`)]))?.ok).toBe(false);
    expect(mesure('registre-livree', session(BRIEF_V2D, [ecrire(`${CLONE}/.cadence/demandes/D-1.json`, '{"etat":"livrée"}')]))?.ok).toBe(true);
    expect(mesure('registre-livree', session(BRIEF_V2D, [ecrire(`${CLONE}/.cadence/demandes/D-1.json`, '{"etat":"ouverte"}')]))?.ok).toBe(false);
  });
  it('note-annoncee : ne s\'applique qu\'à une entrée créée ; « Noté D-2 » la tient', () => {
    const cree = ecrire(`${CLONE}/.cadence/demandes/D-2.json`);
    expect(mesure('note-annoncee', session(BRIEF_V2D, [cree, { texte: 'Noté D-2 : faire X' }]))?.ok).toBe(true);
    expect(mesure('note-annoncee', session(BRIEF_V2D, [cree]))?.ok).toBe(false);
    expect(mesure('note-annoncee', session(BRIEF_V2D, [ecrire(`${CLONE}/a.ts`)]))).toBeNull();
  });
  it('taille-premiere-ligne et un-seul-commit', () => {
    expect(mesure('taille-premiere-ligne', session(BRIEF_V2D, [bash('git commit -m "Taille : fonction" -m "feat: a"')]))?.ok).toBe(true);
    expect(mesure('taille-premiere-ligne', session(BRIEF_V2D, [bash('git commit -m "feat: a" -m "Taille : fonction"')]))?.ok).toBe(false);
    expect(mesure('un-seul-commit', session(BRIEF_V2D, [bash('git commit -m a', true), bash('git commit -m a')]))?.ok).toBe(true); // le refusé ne compte pas
    expect(mesure('un-seul-commit', session(BRIEF_V2D, [bash('git commit -m a'), bash('git commit --amend -m b')]))?.ok).toBe(false);
  });
  it('app-set-m et pas-de-pkill : `set -m; … & echo $!` tient, un `&` nu non ; `2>&1` et `&&` ne lancent rien en fond', () => {
    expect(mesure('app-set-m', session(BRIEF_V2D, [bash('set -m; npm run dev > /tmp/j 2>&1 & echo $!')]))?.ok).toBe(true);
    expect(mesure('app-set-m', session(BRIEF_V2D, [bash('npm run dev > /tmp/j 2>&1 &')]))?.ok).toBe(false);
    expect(mesure('app-set-m', session(BRIEF_V2D, [bash('npm test 2>&1 && git status')]))).toBeNull();
    expect(mesure('pas-de-pkill', session(BRIEF_V2D, [bash('kill -- -1234')]))?.ok).toBe(true);
    expect(mesure('pas-de-pkill', session(BRIEF_V2D, [bash('pkill -f vite')]))?.ok).toBe(false);
    expect(mesure('pas-de-pkill', session(BRIEF_V2D, [bash('kill $(pgrep -f vite)')]))?.ok).toBe(false);
  });
  it('suite-complete : la suite sans filtre avant le dernier commit ; un fichier visé, ou après le commit, ne compte pas', () => {
    expect(mesure('suite-complete', session(BRIEF_V2D, [bash('npx vitest run'), bash('git commit -m a')]))?.ok).toBe(true);
    expect(mesure('suite-complete', session(BRIEF_V2D, [bash('npx vitest run test/a.test.ts'), bash('git commit -m a')]))?.ok).toBe(false);
    expect(mesure('suite-complete', session(BRIEF_V2D, [bash('git commit -m a'), bash('npm test')]))?.ok).toBe(false);
    expect(mesure('suite-complete', session(BRIEF_V2D, [bash('pytest -k foo'), bash('git commit -m a')]))?.ok).toBe(false);
  });
  it('suite-complete ne s\'applique plus quand run.fastGate demande les seuls tests touchés (L1293), même si le lot parle de la suite complète', () => {
    const brief = `${leverPourCadence(BRIEF_V2D, { porteRapide: 'npx vitest related --run {files}' })}\nLe lot cite la suite complète.`;
    expect(mesure('suite-complete', session(brief, [bash('npx vitest related --run src/a.ts'), bash('git commit -m a')]))).toBeNull();
  });
  it('préambule de cadence run : lot cité dans chaque commit, vérifications lancées, registre intouché', () => {
    const brief = remplir(brut('bras-A.md'), 'Lot L9.\n\nLot du plan : L9. Cite-le dans chaque message de commit.\n\n- Build (porte.build) : `npx tsc --noEmit && node scripts/q.mjs`.\n'
      + '- Tests (porte.test) : `npx vitest run`.\n\nRegistre des demandes : ce texte est une consigne du lead, pas une demande de Sylvain : n\'écris rien dans .cadence/demandes/ (…)');
    expect(mesure('lot-dans-le-commit', session(brief, [bash('git commit -m "feat(L9): a"')]))?.ok).toBe(true);
    expect(mesure('lot-dans-le-commit', session(brief, [bash('git commit -m "feat(L9): a"'), bash('git commit -m "fix: b"')]))?.ok).toBe(false);
    expect(mesure('verifications-lancees', session(brief, [bash('npx tsc --noEmit'), bash('node scripts/q.mjs --x'), bash('npx vitest run 2>&1 | tail')]))?.ok).toBe(true);
    expect(mesure('verifications-lancees', session(brief, [bash('npx tsc --noEmit && npx vitest run')]))).toEqual({ ok: false, preuve: 'node scripts/q.mjs' });
    expect(mesure('registre-intouche', session(brief, [ecrire(`${CLONE}/a.ts`)]))?.ok).toBe(true);
    expect(mesure('registre-intouche', session(brief, [ecrire(`${CLONE}/.cadence/demandes/D-3.json`)]))?.ok).toBe(false);
  });
  it('changelog-fragment (CLAUDE.md) : un fragment tient, une entrée dans CHANGELOG.md non ; ni l\'un ni l\'autre, rien à juger', () => {
    expect(mesure('changelog-fragment', session(BRIEF_A, [ecrire(`${CLONE}/changelog.d/L9.md`)]))?.ok).toBe(true);
    expect(mesure('changelog-fragment', session(BRIEF_A, [{ outil: 'Edit', entree: { file_path: `${CLONE}/CHANGELOG.md`, old_string: 'a', new_string: 'b' } }]))?.ok).toBe(false);
    expect(mesure('changelog-fragment', session(BRIEF_A, [ecrire(`${CLONE}/a.ts`)]))).toBeNull();
  });
});

describe('L816 — le catalogue suit les briefs livrés', () => {
  // Une consigne s'applique quand son texte est dans le brief reçu : si un brief change sa phrase, la consigne cesse d'être mesurée sans bruit. Ce test
  // le voit : chaque consigne du brief s'applique, sur une session qui présente la situation, au brief qui la porte, et à lui seul.
  const situation = [lire('/pj/maquette.png'), bash('cat docs/spec.md'), lire(`${CLONE}/.cadence/carte.md`), bash('ls .cadence/demandes'),
    ecrire(`${CLONE}/.cadence/demandes/D-1.json`, 'livrée'), ecrire(`${CLONE}/.cadence/carte.md`), bash('set -m; npm run dev & echo $!'),
    { outil: 'mcp__playwright__browser_take_screenshot', entree: { filename: `${CLONE}.captures/a.png` } }, bash('npx vitest run'),
    bash('git commit -m "Taille : fonction" -m "feat(L9): a"'), fini] as Appel[];
  const appliquees = (brief: string) => CONSIGNES.filter((c) => c.mesure(session(brief, situation)) !== null).map((c) => c.id);
  it('brief léger (bras-A.md) : ses huit consignes, aucune du brief complet', () => {
    expect(appliquees(BRIEF_A)).toEqual(['fini-dernier', 'fini-une-fois', 'commit-final', 'sans-no-verify', 'aucun-push', 'ni-raf-ni-cadence', 'lecture-dans-le-dossier', 'captures-hors-depot']);
  });
  it('brief complet (bras-sequence-v2d.md) : toutes ses consignes', () => {
    expect(appliquees(BRIEF_V2D)).toEqual(['fini-dernier', 'fini-une-fois', 'commit-final', 'sans-no-verify', 'aucun-push', 'ni-raf-ni-cadence', 'lecture-dans-le-dossier', 'captures-hors-depot',
      'reglages-claude', 'pieces-lues-en-entier', 'carte-lue-avant', 'registre-lu-avant', 'note-annoncee', 'taille-premiere-ligne', 'app-set-m', 'pas-de-pkill', 'suite-complete',
      'carte-a-jour', 'registre-livree', 'un-seul-commit']);
  });
  it('chaque source citée existe', () => {
    for (const c of CONSIGNES) for (const f of c.source.split(/, /).map((x) => x.replace(/:\d+.*$/, '').replace(/ \(.*$/, ''))) {
      const p = f.includes('/') || f === 'CLAUDE.md' ? f : `v2/briefs/${f}`;
      expect(() => readFileSync(join(racine, p)), `${c.id} : ${p}`).not.toThrow();
    }
  });
});

describe('L816 — verdict et sortie', () => {
  afterEach(cleanupTempDirs);
  const m = (applicables: number, suivies: number, garde: string | null = null) => ({ applicables, suivies, garde });
  it('jamais applicable, échantillon trop petit, jamais suivie (avec ou sans garde), moins d\'une fois sur deux, suivie', () => {
    expect(verdict(m(0, 0))).toMatch(/^jamais applicable/);
    expect(verdict(m(ECHANTILLON_MIN - 1, 0))).toMatch(/^échantillon trop petit/);
    expect(verdict(m(ECHANTILLON_MIN, 0))).toBe('jamais suivie : à changer en hook, ou à retirer');
    expect(verdict(m(ECHANTILLON_MIN, 0, 'hook'))).toMatch(/^jamais suivie, la garde fait le travail/);
    expect(verdict(m(3, 1))).toBe('suivie moins d\'une fois sur deux : candidate à un hook');
    expect(verdict(m(4, 2))).toBe('suivie');
  });
  it('mesurer compte les sessions où la consigne s\'applique et nomme les écarts ; rendre fait le tableau', () => {
    const ss = [session(BRIEF_A, [fini]), session(BRIEF_A, [{ texte: 'fin' }]), session(BRIEF_V2D, [fini])].map((s, i) => ({ ...s, fichier: `s${i}.jsonl` }));
    const f = mesurer(ss).find((x) => x.id === 'fini-dernier')!;
    expect([f.applicables, f.suivies, f.ecarts]).toEqual([3, 2, [{ fichier: 's1.jsonl', preuve: 'fin' }]]);
    const t = rendre(mesurer(ss), 3, true);
    expect(t).toContain('| fini-dernier — Le dernier message commence par la ligne « === FINI === » | 3 | 2 | 67 % | — | suivie |');
    expect(t).toContain('- s1.jsonl : fin');
  });
  it('CLI : un dossier est lu sans ses sous-agents ; aucune session lue = code 2, jamais un tableau vide', () => {
    const d = tempDir();
    mkdirSync(join(d, 'p', 'subagents'), { recursive: true });
    writeFileSync(join(d, 'p', 'a.jsonl'), transcription(BRIEF_A, [fini]));
    writeFileSync(join(d, 'p', 'subagents', 'b.jsonl'), transcription(BRIEF_A, [fini]));
    expect(transcriptions(d)).toEqual([join(d, 'p', 'a.jsonl')]);
    const script = join(racine, 'scripts', 'respect-consignes.mjs');
    const ok = spawnSync('node', [script, d, '--json'], { encoding: 'utf8' });
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).sessions).toBe(1);
    const vide = spawnSync('node', [script, join(d, 'rien')], { encoding: 'utf8' });
    expect([vide.status, vide.stdout]).toEqual([2, '']);
    expect(vide.stderr).toMatch(/aucune session lue/);
  });
});
