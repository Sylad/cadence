// L1009 : cadence run --relire — un relecteur sans contexte paraphrase la demande et liste les décisions laissées à celui qui code, avant tout run.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { decisionsDe, promptRelecture } from '../../scripts/relecture-brief.mjs';
import type { Executeur } from '../src/session/claude.js';
import { depot, git } from './run-outils.js';

const REPONSE = `## Paraphrase
Il faut ajouter un export CSV de la liste des vols.

## Décisions
1. Séparateur : virgule ou point-virgule.
2) Colonnes : toutes, ou celles affichées.
3. Nom du fichier : fixe ou daté.`;

type Appel = { args: string[]; cwd: string; env: NodeJS.ProcessEnv };
const fauxRelecteur = (appels: Appel[], resultat = REPONSE, o: { echec?: boolean } = {}): Executeur => (args, x) => {
  appels.push({ args, cwd: x.cwd, env: x.env });
  return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0.51, result: resultat, subtype: o.echec ? 'error_during_execution' : 'success', is_error: !!o.echec }), code: o.echec ? 1 : 0 };
};
async function lancer(repo: string, a: string[], exec: Executeur, env: NodeJS.ProcessEnv = {}) {
  const sortie: string[] = [], erreurs: string[] = [];
  const code = await cmdRun(a, { cwd: repo, env, now: () => new Date(), out: (l) => sortie.push(l), err: (l) => erreurs.push(l) }, exec);
  return { code, sortie, erreurs };
}
const option = (args: string[], o: string) => args[args.indexOf(o) + 1];

describe('cadence run --relire (L1009)', () => {
  it('rend la paraphrase et les décisions, compte les décisions, sans créer de worktree, de branche ni d\'état', async () => {
    const repo = depot(), appels: Appel[] = [];
    const { code, sortie } = await lancer(repo, ['--relire', 'Ajoute un export CSV des vols'], fauxRelecteur(appels));
    expect(code).toBe(0);
    expect(sortie[0]).toBe(REPONSE);
    expect(sortie.at(-1)).toMatch(/^relecture du brief \(opus, sans contexte\) : 3 décision\(s\) laissée\(s\) à celui qui code · \d+ s · 0\.51 \$ — précise-les/);
    expect(appels).toHaveLength(1);
    expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
    const runs = join(dirname(repo), '.cadence-run');
    expect(existsSync(runs) ? readdirSync(runs) : []).toEqual([]);
  });

  it('isole le relecteur : dossier vide hors du dépôt (retiré après), ni réglages ni CLAUDE.md, aucun outil sans pièce, aucun lien à la session lanceuse', async () => {
    const repo = depot(), appels: Appel[] = [];
    writeFileSync(join(repo, 'CLAUDE.md'), 'Règle secrète du projet');
    await lancer(repo, ['--relire', 'Ajoute un export', '--modele', 'fable'], fauxRelecteur(appels), { CLAUDE_CODE_SESSION_ID: 'hote', AUTRE: 'x' });
    const { args, cwd, env } = appels[0]!;
    expect(cwd.startsWith(repo)).toBe(false);
    expect(existsSync(cwd)).toBe(false);
    expect(option(args, '--setting-sources')).toBe('');
    expect(option(args, '--tools')).toBe('');
    expect(option(args, '--model')).toBe('fable');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--disable-slash-commands');
    expect(args).not.toContain('--resume');
    expect(option(args, '-p')).not.toContain('Règle secrète');
    expect(env).toEqual({ AUTRE: 'x' });
  });

  it('donne au relecteur l\'entrée du lot au plan (sans les clés de suivi) et les pièces à lire avec Read', async () => {
    const repo = depot(), appels: Appel[] = [];
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), `lots:\n  - id: L12\n    title: Export CSV des vols\n    status: todo\n    estimate: 0.5\n    notes:\n      - { date: 2026-12-02, text: "séparateur du tableur de Sylvain" }\n`);
    writeFileSync(join(repo, 'norme.md'), '# norme');
    await lancer(repo, ['--relire', 'Lot L12', '--lot', 'L12', '--piece', 'norme.md'], fauxRelecteur(appels));
    const { args } = appels[0]!, prompt = option(args, '-p');
    expect(prompt).toContain('Export CSV des vols');
    expect(prompt).toContain('séparateur du tableur de Sylvain');
    expect(prompt).not.toMatch(/status|estimate/);
    expect(prompt).toContain(`- ${join(repo, 'norme.md')}`);
    expect(option(args, '--tools')).toBe('Read');
  });

  it('un lot absent du plan est dit au relecteur ; une pièce introuvable est refusée avant tout appel', async () => {
    const repo = depot(), appels: Appel[] = [];
    await lancer(repo, ['--relire', 'Lot L99', '--lot', 'L99'], fauxRelecteur(appels));
    expect(option(appels[0]!.args, '-p')).toContain('absent du plan du dépôt');
    const r = await lancer(repo, ['--relire', 'x', '--piece', 'manque.md'], fauxRelecteur(appels));
    expect(r.code).toBe(1);
    expect(appels).toHaveLength(1);
  });

  it('« aucune » décision : 0, sans invitation à préciser ; une session en échec : code 1 et la cause', async () => {
    const repo = depot(), appels: Appel[] = [];
    const ok = await lancer(repo, ['--relire', 'Renomme fait.txt en fini.txt'], fauxRelecteur(appels, '## Paraphrase\nRenommer un fichier.\n\n## Décisions\naucune'));
    expect(ok.code).toBe(0);
    expect(ok.sortie.at(-1)).toMatch(/: 0 décision\(s\) laissée\(s\) à celui qui code · \d+ s · 0\.51 \$$/);
    const ko = await lancer(repo, ['--relire', 'x'], fauxRelecteur(appels, 'surcharge', { echec: true }));
    expect(ko.code).toBe(1);
    expect(ko.erreurs.join('\n')).toMatch(/^relecture du brief : échec \(.*surcharge/);
  });

  it('decisionsDe ne compte que les lignes numérotées de la section Décisions ; le prompt demande les deux sections', () => {
    expect(decisionsDe('## Paraphrase\n1. pas une décision\n## Decisions\n1. a\n- b\n2) c')).toEqual(['1. a', '2) c']);
    expect(decisionsDe('rien')).toEqual([]);
    expect(promptRelecture('x')).toMatch(/## Paraphrase[\s\S]*## Décisions/);
  });
});
