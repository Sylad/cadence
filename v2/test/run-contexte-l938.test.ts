// L938 (D-45, piste 3) : le contexte d'un run mesuré (passes[].jetons.contexte, scripts/contexte-runs.mjs) et borné (sortie Bash, compactage, correction
// dans une session neuve avec un résumé), et la ligne de fin qui relaie un détail long par fichier.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contexteDeSession } from '../../scripts/contexte-session.mjs';
import { mesurer, rendre, sorte } from '../../scripts/contexte-runs.mjs';
import { lireSessionRun } from '../../scripts/regeneration.mjs';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { fichierDetail, relaiDuDetail } from '../src/run/relais.js';
import { reglagesRun } from '../src/socle.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const j = (o: unknown) => JSON.stringify(o);
const appel = (id: string, contexte: number, outils: { id: string; name: string; input: object }[] = [], parent: string | null = null) =>
  j({ type: 'assistant', parent_tool_use_id: parent, message: { id, content: outils.map((o) => ({ type: 'tool_use', ...o })),
    usage: { input_tokens: 10, cache_read_input_tokens: contexte - 110, cache_creation_input_tokens: 100, output_tokens: 50 } } });
const resultat = (id: string, texte: string, parent: string | null = null) =>
  j({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: texte }] }] } });
const valeur = (a: string[], k: string) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
const prompt = (a: string[]) => a[a.indexOf('-p') + 1];
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;

describe('L938 : le contexte de chaque appel, et ce qui l\'a fait grossir', () => {
  it('un appel par message du fil principal (sous-agents à part), moyen, max, au-delà de 200k, compactages, sources et plus gros résultats', () => {
    const flux = [
      appel('m1', 30_000, [{ id: 't1', name: 'Bash', input: { command: 'npx vitest run' } }]),
      appel('m1', 30_000), // le même message, un second bloc : compté une fois
      resultat('t1', 'x'.repeat(9000)),
      appel('m2', 150_000, [{ id: 't2', name: 'Read', input: { file_path: '/w/src/a.ts' } }, { id: 't3', name: 'Read', input: { file_path: '/w/b.md', offset: 10, limit: 20 } }]),
      resultat('t2', 'y'.repeat(4000)), resultat('t3', 'z'.repeat(500)),
      appel('s1', 900_000, [{ id: 't4', name: 'Bash', input: { command: 'ls' } }], 'tache'), resultat('t4', 'w'.repeat(99_999), 'tache'), // un sous-agent : pas le fil
      j({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 150_000 } }),
      appel('m3', 240_000, [{ id: 't5', name: 'Bash', input: { command: 'git status' } }]), resultat('t5', 'ok'),
    ].join('\n');
    expect(contexteDeSession(flux)).toEqual({ appels: 3, moyen: 140_000, max: 240_000, au_dela_200k: 1, compactages: 1,
      sources: { 'porte (tests, build)': 9000, 'lecture entière': 4000, 'lecture partielle': 500, bash: 2 },
      plus_gros: [{ source: 'porte (tests, build)', quoi: 'npx vitest run', caracteres: 9000 }, { source: 'lecture entière', quoi: '/w/src/a.ts', caracteres: 4000 },
        { source: 'lecture partielle', quoi: '/w/b.md', caracteres: 500 }] });
    expect(contexteDeSession('pas du json\n')).toBeUndefined(); // aucun appel chiffré : inconnu, jamais 0
  });

  it('scripts/contexte-runs.mjs : par sorte de passe et au total, moyenne pondérée par les appels, passes d\'avant L938 non mesurées', () => {
    const c = (appels: number, moyen: number, max: number, au: number) => ({ appels, moyen, max, au_dela_200k: au, compactages: 0, sources: { bash: appels }, plus_gros: [] });
    const etats = [
      { etat: 'integre', cout_usd: 3, passes: [{ quoi: 'travail', jetons: { contexte: c(10, 100_000, 180_000, 0) } }, { quoi: 'correction 1 (porte rouge)', jetons: { contexte: c(10, 40_000, 60_000, 0) } }] },
      { etat: 'porte-rouge', cout_usd: 9, passes: [{ quoi: 'travail', jetons: { contexte: c(30, 200_000, 260_000, 6) } }, { quoi: 'correction 2 (porte rouge)' }] },
    ];
    const r = mesurer(etats);
    expect(sorte('correction 12 (porte rouge)')).toBe('correction (porte rouge)');
    expect(r).toMatchObject({ runs: 2, integres: 1, cout_moyen_integre: 3, total: { passes: 3, non_mesurees: 1, appels: 50, moyen: 148_000, max: 260_000, au_dela_200k: 6, sources: { bash: 50 } } });
    expect(r.parSorte['travail']).toMatchObject({ passes: 2, appels: 40, moyen: 175_000 });
    expect(r.parSorte['correction (porte rouge)']).toMatchObject({ passes: 1, non_mesurees: 1, moyen: 40_000 });
    const t = rendre(r, '/runs');
    expect(t).toContain('| **total** | 3 | 1 | 50 | 148k | 260k | 12 % | 0 |');
    expect(t).toContain('coût moyen d\'un run intégré : 3.00 $');
  });
});

describe('L938 : les bornes du socle (run.session.bashOutputMax, compactWindow)', () => {
  it('posées par défaut dans la clé env des réglages ; false les retire ; une valeur hors borne est refusée en nommant la clé', () => {
    const wt = dossierTemp('wt-');
    expect((reglagesRun(wt).env as Record<string, string>)).toMatchObject({ BASH_MAX_OUTPUT_LENGTH: '15000', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '160000' });
    writeFileSync(join(wt, 'cadence.yaml'), 'run:\n  session:\n    bashOutputMax: false\n    compactWindow: 120000\n');
    const env = reglagesRun(wt).env as Record<string, string>;
    expect(env.BASH_MAX_OUTPUT_LENGTH).toBeUndefined();
    expect(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('120000');
    expect(() => lireSessionRun({ session: { compactWindow: 1000 } }, 'f')).toThrow('f : run.session.compactWindow : un entier ≥ 50000, ou false');
    expect(() => lireSessionRun({ session: { bashOutputMax: '20k' } }, 'f')).toThrow('f : run.session.bashOutputMax : un entier ≥ 1000, ou false');
    expect(() => lireSessionRun({ session: { freshFix: 'oui' } }, 'f')).toThrow('f : run.session.freshFix : true ou false attendu');
  });
});

describe('L938 : la correction d\'un run léger dans une session neuve, avec un résumé du travail', () => {
  it('porte rouge : session neuve (--session-id, sans --resume), le brief léger, la sortie de la porte, les commits et le rapport du travail ; le rapport reste', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const e = executerRun({ repo, demande: 'Crée fait.txt', lot: 'L9', exec: fauxClaude([commite('autre.txt'), commite('fait.txt')], appels), out: () => {} });
    expect(e.etat).toBe('integre');
    const [travail, correction] = [appels[0].args, appels[1].args];
    expect(correction).not.toContain('--resume');
    expect(valeur(correction, '--session-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(valeur(correction, '--session-id')).not.toBe(valeur(travail, '--session-id'));
    const p = prompt(correction);
    expect(p).toMatch(/^Passe de correction \(session neuve\) : le travail résumé plus bas est déjà fait et commité sur la branche cadence\/run-/);
    expect(p).toContain('La porte complète est rouge :\n$ test -f fait.txt');
    expect(p).toContain('Lot du plan : L9.');
    expect(p).toMatch(/Commits du run depuis [0-9a-f]{7} :\n[0-9a-f]+ ajoute autre.txt/);
    expect(p).toMatch(/Fichiers touchés :\n autre.txt \| 1 \+/);
    expect(p).toContain('Rapport de la session du travail :\nfini');
    expect(p).toContain(`Tu travailles dans le dépôt ${e.worktree}, et seulement là.`); // le brief du run léger, ses règles comprises
    expect(p).toContain('=== FINI ===');
    expect(relire(e)).toMatchObject({ rapport: 'fini', passes: [{ quoi: 'travail' }, { quoi: 'correction 1 (porte rouge)' }], corrections: [{ verte: true }] });
  });

  it('une réponse du lead à la porte rouge reprend la session de la correction ; la ligne de fin relaie un détail long par fichier', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], { l, out } = io();
    const bavard = (cwd: string) => { writeFileSync(join(cwd, 'long.txt'), 'x'); git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'long'); };
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "seq 1 400 && test -f fait.txt"\n');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'porte bavarde');
    const exec = fauxClaude([bavard, commite('b.txt'), commite('fait.txt')], appels);
    const e1 = executerRun({ repo, demande: 'x', exec, out });
    expect(e1.etat).toBe('porte-rouge');
    const fin = l.find((x) => x.startsWith(`cadence run ${e1.id} : porte-rouge`))!;
    expect(fin).toContain(`… détail entier (`);
    expect(fin).toContain(fichierDetail(e1.fichier));
    expect(fin).not.toContain('\n399\n'); // le milieu de la sortie n'entre pas dans la ligne lue par le lead
    expect(readFileSync(fichierDetail(e1.fichier), 'utf8')).toBe(`${relire(e1).detail}\n`); // le fichier porte le détail entier de l'état
    expect(repondreRun(e1.id, repo, 'corrige', { exec, out: () => {} }).etat).toBe('integre');
    expect(valeur(appels[2].args, '--resume')).toBe('s2'); // la session de la correction, pas celle du travail
  });

  it('relaiDuDetail : un détail court reste entier, sans fichier ; vide, rien', () => {
    const f = join(dossierTemp('relais-'), 'p-1.json');
    expect(relaiDuDetail({ detail: 'porte rouge : une ligne', fichier: f })).toBe('\nporte rouge : une ligne');
    expect(relaiDuDetail({ detail: '', fichier: f })).toBe('');
    expect(existsSync(fichierDetail(f))).toBe(false);
  });
});
