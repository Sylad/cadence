// L840 : un cadence run d'adoption de cadence analyse ne s'arrête plus sur une question. Vécu du 25-11 : 5 runs d'adoption sur 6 ont vu `cadence analyse
// --init` et même `--help` refusées (deny `Bash(cadence:*)` posé sur toute session de run). Testé dans une session de run factice : la commande passe par
// les deux gardes que Claude Code applique (les motifs de --disallowedTools, puis les hooks PreToolUse des réglages), comme dans une vraie session.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun } from '../src/run/run.js';
import { analyseCitee, DOC_ANALYSE, leverPourCadence } from '../../scripts/commandes-du-brief.mjs';
import { relierDocAnalyse } from '../../scripts/reponse-revue.mjs';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
type Hook = { matcher?: string; hooks: { command: string }[] };
const prompt = (a: Appel) => a.args[a.args.indexOf('-p') + 1];
const interdits = (a: string[]) => a[a.indexOf('--disallowedTools') + 1].split(',');
const preToolUse = (a: string[]) => (JSON.parse(readFileSync(a[a.indexOf('--settings') + 1], 'utf8')) as { hooks?: { PreToolUse?: Hook[] } }).hooks?.PreToolUse ?? [];

/** Ce que Claude Code ferait d'un appel Bash dans la session lancée avec `args` : refusé par un motif `Bash(<préfixe>:*)` de --disallowedTools, ou par un
 * hook PreToolUse dont le matcher vise Bash et qui sort en code 2 ; permis sinon. */
function verdict(args: string[], cwd: string, command: string, env: NodeJS.ProcessEnv = process.env): string {
  const motif = interdits(args).map((x) => /^Bash\((.*):\*\)$/.exec(x)?.[1]).find((p) => p && (command === p || command.startsWith(`${p} `)));
  if (motif) return `refusé (motif ${motif})`;
  for (const h of preToolUse(args).filter((x) => !x.matcher || new RegExp(`^(?:${x.matcher})$`).test('Bash'))) {
    for (const { command: c } of h.hooks) {
      const r = spawnSync('bash', ['-c', c], { cwd, env, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8' });
      if (r.status === 2) return `refusé (hook) ${r.stderr}`;
    }
  }
  return 'permis';
}
function avec(repo: string, fichiers: Record<string, string>): string {
  for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(repo, f, '..'), { recursive: true }); writeFileSync(join(repo, f), t); }
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'fichiers');
  return repo;
}
const PERMISES = ['cadence analyse --init', 'cadence analyse --help', 'cadence analyse', 'cadence analyse --contre main', 'cadence analyse --init --outil eslint --contre main',
  'npx cadence analyse --init', 'cadence analyse --contre main 2>&1 > analyse.txt', 'cadence analyse --init && git add -A', 'cadence analyse --init &>/dev/null',
  'cadence analyse 2>&1 --init | tail', 'cadence analyse >&2 --contre main', 'cadence analyse &> log.txt --init'];
/** Revue r1 (M1) : une redirection avant l'option (`2>&1`, `>&2`, `&>`, `&>>`, `2>&-`, `<&`, `>|`) ne cache pas --ecrire ni --migrer, ni ne coupe la commande. */
const REDIRIGEES = ['cadence analyse 2>&1 --ecrire', 'cadence analyse >&2 --migrer --contre main', 'cadence analyse &>/dev/null --ecrire', 'cadence analyse &>>log --ecrire',
  'cadence analyse &> /dev/null --ecrire', 'cadence analyse 2>&- --ecrire', 'cadence analyse 0<&3 --migrer', 'cadence analyse >| f --ecrire',
  'cadence analyse 2>&1 >&2 --migrer --contre main', 'cadence analyse {fd}>&2 --ecrire', '>f cadence deliver', '2>&1 cadence analyse --ecrire'];
const REFUSEES = ['cadence deliver', 'cadence deliver --dry-run', 'cadence analyse --ecrire', 'cadence analyse --migrer --contre main', 'cadence analyse --init --init',
  'cadence analyse --contre', 'cadence analyse --contre main --frobnicate', 'cadence run --liste', 'cadence spec L1 on', 'cadence spec check docs/specs/a/fiche.yaml',
  'raf done L1', 'cadence', 'cadence --version', 'cadence analyse --init; cadence deliver', 'npx cadence verify --gate', ...REDIRIGEES];

describe('L840 : cadence analyse permise dans la session d un run, et seulement elle', () => {
  it('session de run factice : cadence analyse --init (et --help, sans option, --contre) permise, cadence deliver et le reste refusés', () => {
    const vus: Record<string, string> = {};
    const fait = commite('fait.txt');
    const e = executerRun({ repo: depot(), demande: 'Crée fait.txt', exec: fauxClaude([(cwd, args) => {
      for (const c of [...PERMISES, ...REFUSEES]) vus[c] = verdict(args, cwd, c);
      fait(cwd);
    }]), out: () => {} });
    expect(e.etat).toBe('integre');
    for (const c of PERMISES) expect(vus[c], c).toBe('permis');
    for (const c of REFUSEES) expect(vus[c], c).toMatch(/^refusé/);
    expect(vus['cadence deliver']).toBe('refusé (motif cadence deliver)');
    expect(vus['cadence analyse --ecrire']).toContain('les seules commandes cadence permises sont `cadence analyse` (sans option, --init, --contre <ref>');
    expect(vus['cadence spec check docs/specs/a/fiche.yaml']).toBe('refusé (motif cadence spec)'); // sans fiche nommée au brief, spec reste interdite
    for (const c of REDIRIGEES.filter((x) => x.includes('analyse'))) expect(vus[c], c).toMatch(/^refusé \(hook\)/);
  });

  it('reprise par --reponse : la session reprise garde la même règle', () => {
    const repo = depot(), appels: Appel[] = [];
    const vus: string[] = [];
    const exec = fauxClaude([(cwd) => writeFileSync(`${cwd}.question.md`, 'Laquelle ?'), (cwd, args) => {
      vus.push(verdict(args, cwd, 'cadence analyse --init'), verdict(args, cwd, 'cadence deliver')); commite('fait.txt')(cwd);
    }], appels);
    const e = executerRun({ repo, demande: 'x', exec, out: () => {} });
    expect(repondreRun(e.id, repo, 'la première', { exec, out: () => {} }).etat).toBe('integre');
    expect(vus[0]).toBe('permis');
    expect(vus[1]).toMatch(/^refusé/);
  });

  // L1389 : la copie c85c1b6f4a99 est celle que la mise en service du 01-01, 14 h 07, a effacée (note du lot L1389 au plan).
  it('reprise après des mises en service qui ont effacé la copie du lancement : la session peut écrire, une fois la doc de la copie actuelle lue (L1389)', () => {
    const repo = depot(), appels: Appel[] = [], dit: string[] = [], partie = join(dirname(DOC_ANALYSE), '..', '..', 'c85c1b6f4a99', 'docs', 'analyse.md');
    const refus: string[] = [], transcript = join(dossierTemp('l1389-'), 's.jsonl');
    const exec = fauxClaude([(cwd) => writeFileSync(`${cwd}.question.md`, 'Laquelle ?'), (cwd, args, env) => {
      const ecrire = () => preToolUse(args).filter((x) => x.hooks[0].command.includes('lecture-obligatoire')).map((h) => spawnSync('bash', ['-c', h.hooks[0].command], { cwd,
        env: { ...process.env, ...env }, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(cwd, 'x.txt') }, cwd, transcript_path: transcript }) }).stderr).join('');
      const lu = (f: string) => [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: f } }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }].map((l) => JSON.stringify(l)).join('\n');
      writeFileSync(transcript, '');
      refus.push(ecrire());
      writeFileSync(transcript, `${lu(DOC_ANALYSE)}\n`);
      refus.push(ecrire());
      commite('fait.txt')(cwd);
    }], appels);
    const e = executerRun({ repo, demande: 'Adopte cadence analyse', exec, out: () => {} });
    expect(e.etat).toBe('attente');
    expect(e.doc_analyse).toBe(DOC_ANALYSE);
    writeFileSync(e.fichier, readFileSync(e.fichier, 'utf8').replaceAll(DOC_ANALYSE, partie)); // l'état tel que l'ancienne copie l'a écrit
    expect(repondreRun(e.id, repo, 'la première', { exec, out: (l) => dit.push(l) }).etat).toBe('integre');
    expect(JSON.parse(appels[1].env.CADENCE_PIECES!)).toEqual([DOC_ANALYSE]);
    expect(refus[0]).toContain(`Lis d'abord en entier`);
    expect(refus[0]).toContain(DOC_ANALYSE);
    expect(refus[1]).toBe('');
    expect(dit.join('\n')).toContain(`la copie de cadence du lancement n'est plus là (${dirname(dirname(partie))})`);
  });

  it('relierDocAnalyse : la doc est reconnue au champ `doc_analyse` de l état, et aux places connues de cadence pour un état d avant (L1389)', () => {
    const racine = dossierTemp('copies-'), neuve = join(racine, 'releases', '815a0f88e000', 'docs', 'analyse.md');
    mkdirSync(dirname(neuve), { recursive: true }); writeFileSync(neuve, '# Static analysis\n');
    type E = Parameters<typeof relierDocAnalyse>[0];
    const etat = (pieces: string[], plus = {}): E => ({ id: 'r1', etat: 'attente', worktree: '/w', mode: 'complet', pieces, pieces_octets: Object.fromEntries(pieces.map((p) => [p, 1])), ...plus });
    const relier = (e: E) => { const dit: string[] = []; relierDocAnalyse(e, (l) => dit.push(l), neuve); return dit.join('\n'); };
    // les trois places où cadence vit : copie en service, copie portée sur une autre machine, npm global sous nvm
    const places = ['releases/c85c1b6f4a99', 'porte/c85c1b6f4a99/node_modules/@sylad/cadence', '.nvm/versions/node/v22.23.5/lib/node_modules/@sylad/cadence'].map((d) => join(racine, d, 'docs', 'analyse.md'));
    for (const p of places) {
      const e = etat(['/perdu/spec.md', p]);
      expect(relier(e), p).toContain(dirname(dirname(p)));
      expect(e.pieces).toEqual(['/perdu/spec.md', neuve]);
      expect(e.pieces_octets).toEqual({ '/perdu/spec.md': 1, [neuve]: 18 });
      expect(relier(e), 'une seule fois').toBe('');
    }
    const note = join(racine, 'ailleurs', 'docs', 'analyse.md'), e = etat([note], { doc_analyse: note });
    expect(relier(e)).toContain(join(racine, 'ailleurs'));
    expect(e).toMatchObject({ pieces: [neuve], doc_analyse: neuve });
    // la pièce d'un projet, disparue elle aussi, n'est pas à cadence : même voisine du dépôt de cadence, même à côté du champ
    const projet = join(racine, 'releases', 'jobmail', 'docs', 'analyse.md');
    for (const x of [etat([projet]), etat([projet], { doc_analyse: neuve }), etat([neuve]), etat([join(racine, 'releases/c85c1b6f4a99/docs/perf.md')]), etat([`${places[0]}.bak`])]) {
      const avant = [...x.pieces!];
      expect(relier(x), avant[0]).toBe('');
      expect(x.pieces).toEqual(avant);
    }
    expect(relier({ id: 'r2', etat: 'attente', worktree: '/w' })).toBe(''); // état d'un run léger, sans pièces
  });

  it('avec des fiches nommées au brief : spec check et analyse permises ensemble, le brief dit les deux exceptions', () => {
    // le dépôt déclare analyse: (brief qui la nomme, sans pièce) : une pièce jointe ferait refuser toute écriture avant sa lecture (test suivant)
    const repo = avec(depot(), { 'docs/specs/accueil/fiche.yaml': 'ecran: {}\n', 'cadence.yaml': 'porte:\n  test: test -f fait.txt\nanalyse:\n  - { name: x, command: "true", format: tsc }\n' });
    const vus: Record<string, string> = {}, appels: Appel[] = [];
    executerRun({ repo, demande: 'Corrige le libellé', sansPorte: true, exec: fauxClaude([(cwd, args) => {
      for (const c of ['cadence analyse --init', 'cadence spec check docs/specs/accueil/fiche.yaml', 'cadence spec L1 on', 'cadence deliver']) vus[c] = verdict(args, cwd, c);
      commite('fait.txt')(cwd);
    }], appels), out: () => {} });
    expect(vus['cadence analyse --init']).toBe('permis');
    expect(vus['cadence spec check docs/specs/accueil/fiche.yaml']).toBe('permis');
    expect(vus['cadence spec L1 on']).toMatch(/^refusé \(hook\)/);
    expect(vus['cadence deliver']).toMatch(/^refusé/);
    expect(prompt(appels[0])).toContain("N'utilise ni `raf` ni `cadence` (seules exceptions : `cadence spec check`, nommée dans les vérifications plus haut ; "
      + '`cadence analyse` (sans option, `--init`, `--contre <ref>`, `--outil <nom>`, `--help`), nommée plus haut)');
  });

  it('la demande cite cadence analyse, la clé analyse: ou l analyse statique : docs/analyse.md jointe comme pièce (mode complet), nommée dans le brief', () => {
    for (const demande of ['Adopte l analyse statique du dépôt', 'Lance cadence analyse et commite la base', 'Déclare la clé analyse: de cadence.yaml']) {
      const appels: Appel[] = [];
      const e = executerRun({ repo: depot(), demande, exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
      expect(e.pieces, demande).toContain(DOC_ANALYSE);
      expect(e.mode, demande).toBe('complet');
      expect(JSON.parse(appels[0].env.CADENCE_PIECES!), demande).toContain(DOC_ANALYSE); // le hook lecture-obligatoire l'exige avant toute écriture
      const p = prompt(appels[0]);
      expect(p).toContain(`Pièce jointe : ${DOC_ANALYSE} (la documentation de cadence analyse), à lire en entier avant d'écrire.`);
      expect(p).toContain('`cadence analyse` (sans option, `--init`, `--contre <ref>`, `--outil <nom>`, `--help`) est permise dans cette session');
      expect(p.indexOf('Pièce jointe')).toBeLessThan(p.indexOf('\n---\n'));
    }
    // mode complet (pièce jointe) : les hooks du bras (lecture-obligatoire, avec l'environnement de la session) et cadence-permise laissent passer --init
    let avant = '';
    executerRun({ repo: depot(), demande: 'Adopte cadence analyse', exec: fauxClaude([(cwd, args, env) => { avant = verdict(args, cwd, 'cadence analyse --init', env); commite('fait.txt')(cwd); }]), out: () => {} });
    expect(avant).toBe('permis');
    expect(readFileSync(DOC_ANALYSE, 'utf8')).toMatch(/^# Static analysis per technology/); // la pièce existe, publiée avec le paquet (files de package.json)
  });

  it('le lot du plan cite cadence analyse (titre ou note) : la pièce est jointe sans mot de la demande ; un identifiant de demande ne suffit pas (revue r1, M2)', () => {
    const plan = 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: "Adopter cadence analyse dans ce projet (D-31)"\n    status: todo\n'
      + '  - id: L2\n    title: Autre\n    status: todo\n    notes:\n      - { date: 2026-11-24, text: "lot d adoption : cadence analyse" }\n  - id: L3\n    title: Analyse du besoin\n    status: todo\n'
      + '  - id: L4\n    title: "Adoption (D-31)"\n    status: todo\n';
    for (const [i, [lot, jointe]] of ([['L1', true], ['L2', true], ['L3', false], ['L4', false]] as const).entries()) {
      const repo = avec(depot(), { '.cadence/raf.yaml': plan }), appels: Appel[] = [];
      const e = executerRun({ id: `20261125090000-${200 + i}`, repo, demande: 'Fais le lot', lot, exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
      expect(e.pieces.includes(DOC_ANALYSE), lot).toBe(jointe);
    }
  });

  it('ni demande ni lot qui la cite : pas de pièce ; un dépôt qui déclare analyse: nomme la commande sans pièce ; sinon brief inchangé', () => {
    const appels: Appel[] = [];
    const e = executerRun({ repo: depot(), demande: 'Crée fait.txt et fais l analyse du besoin', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
    expect(e.pieces).toEqual([]);
    expect(e.mode).toBe('leger');
    expect(prompt(appels[0])).toContain("N'utilise ni `raf` ni `cadence`. Ignore");
    expect(prompt(appels[0])).not.toContain('Analyse statique');
    const declare = avec(depot(), { 'cadence.yaml': 'porte:\n  test: test -f fait.txt\nanalyse:\n  - { name: x, command: "true", format: tsc }\n' }), a2: Appel[] = [];
    const e2 = executerRun({ repo: declare, demande: 'Crée fait.txt', sansPorte: true, exec: fauxClaude([commite('fait.txt')], a2), out: () => {} });
    expect(e2.pieces).toEqual([]);
    expect(prompt(a2[0])).toContain('Analyse statique : `cadence analyse`');
    expect(prompt(a2[0])).not.toContain('Pièce jointe');
    expect(prompt(a2[0])).toContain("N'utilise ni `raf` ni `cadence` (seule exception : `cadence analyse`");
  });

  it('analyseCitee et leverPourCadence : mots cités, faux amis écartés', () => {
    const repo = depot();
    for (const d of ['cadence analyse', 'CADENCE ANALYSE --init', 'la clé analyse: du cadence.yaml', 'Analyse statique ESLint'])
      expect(analyseCitee(repo, d), d).toBe(true);
    for (const d of ['analyse du besoin', 'D-31', 'demande d-31 du registre', 'Adopte (D-31)', 'Analyse les logs', 'cadence spec check']) expect(analyseCitee(repo, d), d).toBe(false);
    expect(leverPourCadence("N'utilise ni `raf` ni `cadence`.")).toBe("N'utilise ni `raf` ni `cadence`.");
  });
});
