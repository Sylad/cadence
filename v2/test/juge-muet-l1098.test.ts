import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { horlogeAPas, passage } from '../src/bench/cli.js';
import { echecDuJuge, juger } from '../src/bench/juges.js';
import type { Executeur } from '../src/session/claude.js';
import { dossierTemp } from './temp.js';

// L1098 : banc complet du 07-12 (empreinte 805373743aac) rouge sur « tous les bancs jugés » (1/3) : les juges des bancs 1 et 7 n'ont rien rendu,
// et resultat.json n'en disait pas la raison (jugement: null, rien d'autre). Sous Claude Code 2.1.337, une session -p peut finir en is_error
// (code non nul) sur une action non contrôlée alors que le juge a écrit son JSON (veille #79) : l'ancien demander() ne lisait alors même pas le fichier.

const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
const avis = { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: '' };
const jsonDu = (f: string) => (f.endsWith('meca.json') ? { X: meca, Y: meca, remplaces: [] } : avis);

function decor(visible = false): { b: Banc; clones: Record<string, string>; dirEval: string } {
  const r = dossierTemp('juge-muet-');
  const dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'demande.md'), 'd');
  const secrets = join(r, 'secrets', '1-t'); mkdirSync(secrets, { recursive: true }); writeFileSync(join(secrets, 'mesure.md'), 'm');
  const A = join(r, 'runs', 'A'); mkdirSync(A, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: A });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: A });
  const cand = join(r, 'runs', 'cand'); execFileSync('git', ['clone', '-q', A, cand]);
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: A, encoding: 'utf8' }).trim();
  return { b: { id: '1-t', dir, secrets, projet: 't', source: '/s', base, install: 'true', tests: 'true', visible, taille: 'retouche', frais: false, reponses: false },
    clones: { A, cand }, dirEval: join(r, 'runs', 'eval') };
}
const fichier = (args: string[]) => /dans (\S+\.json)/.exec(args[args.indexOf('-p') + 1])?.[1];

describe('juge muet (L1098)', () => {
  it('un JSON valide compte même si la session finit en is_error, code 1 (Claude Code 2.1.337) : banc jugé, sans relance', () => {
    const { b, clones, dirEval } = decor(true); const appels: string[][] = [];
    const exec: Executeur = (args) => {
      appels.push(args); writeFileSync(fichier(args)!, JSON.stringify(jsonDu(fichier(args)!)));
      return { stdout: JSON.stringify({ type: 'result', session_id: 's', is_error: true, result: 'action non contrôlée' }), code: 1 };
    };
    const j = juger(b, clones, dirEval, 'opus', exec, () => 0.2);
    expect(j).not.toBeNull();
    expect(j!.prefere).toBe('egal');
    expect(appels.filter((a) => a.includes('--resume'))).toEqual([]);
    expect(echecDuJuge(dirEval)).toEqual({});
  });

  it('juge mécanique qui n\'écrit rien : null, et la raison nomme la passe, l\'erreur, l\'état de la session et ses ids', () => {
    const { b, clones, dirEval } = decor(); let n = 0;
    const exec: Executeur = () => ({ stdout: JSON.stringify({ type: 'result', session_id: `j${++n}`, is_error: true }), code: 1 });
    expect(juger(b, clones, dirEval, 'opus', exec, () => 0.2)).toBeNull();
    expect(echecDuJuge(dirEval)).toEqual({ jugement_echec: 'juge mécanique : fichier absent ou JSON illisible ; session en échec (is_error, code 1) ; sessions j1, j2' });
  });

  it('juge aveugle muet sur un banc avec écran : la raison dit l\'ordre et le délai dépassé', () => {
    const { b, clones, dirEval } = decor(true);
    const exec: Executeur = (args) => {
      const f = fichier(args);
      if (f?.endsWith('meca.json')) { writeFileSync(f, JSON.stringify(jsonDu(f))); return { stdout: JSON.stringify({ type: 'result', session_id: 'm' }), code: 0 }; }
      return { stdout: '', code: 1, erreur: 'SIGTERM', delaiMs: 3_600_000 };
    };
    expect(juger(b, clones, dirEval, 'opus', exec, () => 0.2)).toBeNull();
    expect(echecDuJuge(dirEval).jugement_echec).toBe('juge aveugle ordre-1 : fichier absent ou JSON illisible ; session en échec (code 1, SIGTERM, délai 3600 s dépassé, sans result) ; sessions ?');
  });

  it('un JSON invalide reste refusé même si la session a réussi : relance, puis la raison du validateur', () => {
    const { b, clones, dirEval } = decor(); let n = 0;
    const exec: Executeur = (args) => { writeFileSync(fichier(args) ?? join(dirEval, 'meca', 'meca.json'), '{}'); return { stdout: JSON.stringify({ type: 'result', session_id: `j${++n}` }), code: 0 }; };
    expect(juger(b, clones, dirEval, 'opus', exec, () => 0.2)).toBeNull();
    expect(echecDuJuge(dirEval).jugement_echec).toMatch(/^juge mécanique : X manquant ; Y manquant ; remplaces n'est pas une liste de textes ; sessions j1, j2$/);
  });

  /** Un passage du banc 1-a (avec écran) ; `juge` répond à chaque session de juge (`f` : son fichier JSON). */
  async function passageJuge(juge: (f: string) => void) {
    const r = dossierTemp('juge-muet-passage-');
    mkdirSync(join(r, 'bancs', '1-a'), { recursive: true }); mkdirSync(join(r, 'secrets', '1-a'), { recursive: true });
    writeFileSync(join(r, 'bancs', '1-a', 'banc.yaml'), 'projet: p\nsource: /s\nbase: HEAD\ninstall: "true"\ntests: "true"\ntaille: fonction\nvisible: true\n');
    writeFileSync(join(r, 'bancs', '1-a', 'demande.md'), 'd'); writeFileSync(join(r, 'secrets', '1-a', 'mesure.md'), 'm');
    const brief = join(import.meta.dirname, '..', 'briefs', 'bras-A.md');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${brief}\nC:\n  modele: opus\n  brief: ${brief}\n`);
    const exec: Executeur = (args, o) => {
      const f = fichier(args);
      if (!f && existsSync(join(o.cwd, '.git'))) execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'bras'], { cwd: o.cwd });
      if (f) juge(f);
      return { stdout: JSON.stringify({ type: 'result', session_id: f ? 'juge' : 'bras', total_cost_usd: 0, modelUsage: {} }), code: 0 };
    };
    const prep = (_b: unknown, cible: string) => {
      mkdirSync(cible, { recursive: true });
      execFileSync('bash', ['-c', 'git init -q -b main && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m base'], { cwd: cible });
      return { testsBase: 0 };
    };
    const v = await passage({ racine: r, numeros: ['1'], ref: 'A', cand: 'C', hebdo: false, juge: 'opus', horloge: horlogeAPas('2026-11-08T10:00:00Z', 60_000), exec, prep: prep as never,
      maintenant: new Date('2026-11-08T10:00:00Z'), empreinte: 'e1', home: r, out: () => {} });
    return { v, res: JSON.parse(readFileSync(join(r, 'runs', '2026-11-08-1100-e1', '1-a', 'resultat.json'), 'utf8')), md: readFileSync(join(r, 'rapports', '2026-11-08-1100-e1.md'), 'utf8') };
  }

  it('au passage : resultat.json et le rapport disent pourquoi un banc n\'est pas jugé', async () => {
    const { v, res, md } = await passageJuge((f) => { if (f.endsWith('meca.json')) writeFileSync(f, JSON.stringify(jsonDu(f))); });
    expect(v.vert).toBe(false);
    expect(res.jugement).toBeNull();
    expect(res.jugement_echec).toBe('juge aveugle ordre-1 : fichier absent ou JSON illisible ; sessions juge, juge');
    expect(md).toContain('## Bancs non jugés\n\n- 1-a : juge aveugle ordre-1 : fichier absent ou JSON illisible ; sessions juge, juge');
  });

  it('revue r1 (docs/v2/banc.md) : une exception levée pendant les juges écrit aussi sa raison, au résultat et au rapport', async () => {
    const { v, res, md } = await passageJuge((f) => {
      if (f.endsWith('meca.json')) writeFileSync(f, JSON.stringify(jsonDu(f)));
      else throw new Error('ENOSPC: no space left on device');
    });
    expect(v.vert).toBe(false);
    expect(res.jugement).toBeNull();
    expect(res.jugement_echec).toBe('exception pendant les juges : ENOSPC: no space left on device');
    expect(md).toContain('## Bancs non jugés\n\n- 1-a : exception pendant les juges : ENOSPC: no space left on device');
  });
});
