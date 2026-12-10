import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readGardes } from '../src/gardes/gardes-config.js';
import { gitRepo, tempDir } from './helpers.js';

// L922/t5 (H6) : la consigne de compactage ; L922/t6 (L8, L9) : le modèle des agents de lecture.
async function hook(name: string, input: Record<string, unknown>, cwd: string) {
  const out: string[] = [];
  await run(['claude-hook', name], { cwd, env: { CADENCE_HOME: tempDir() }, out: (l) => out.push(l), err: () => {}, now: () => new Date(2026, 11, 10, 14, 7),
    stdin: () => JSON.stringify({ cwd, ...input }) });
  return out.join('\n');
}

describe('L922/t5 — garde compactage', () => {
  it('donne la consigne fixe, les runs non finis des projets du dossier et les demandes ouvertes, en texte brut', async () => {
    const lead = tempDir();
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [app]\n');
    const app = gitRepo(lead);
    mkdirSync(join(app, '.cadence'));
    writeFileSync(join(app, '.cadence', 'raf.yaml'), 'project: app\nlots: []\n'); // un projet du dossier : il a son plan
    const runs = join(lead, '.cadence-run');
    mkdirSync(runs);
    const etat = (id: string, e: Record<string, unknown>) => writeFileSync(join(runs, `app-${id}.json`), JSON.stringify({ id, repo: app, demande: `demande ${id}`, ...e }));
    etat('1', { etat: 'attente', lot: 'L4' });
    etat('2', { etat: 'integre' });
    etat('3', { etat: 'porte-rouge', clos: { date: '2026-12-01' } });
    etat('4', { etat: 'quota' });
    writeFileSync(join(runs, 'autre-5.json'), JSON.stringify({ id: '5', repo: '/ailleurs/autre', etat: 'attente', demande: 'hors du dossier' }));
    mkdirSync(join(lead, '.cadence', 'demandes'), { recursive: true });
    writeFileSync(join(lead, '.cadence', 'demandes', 'D-2.json'), JSON.stringify({ id: 'D-2', etat: 'ouverte', texte: 'refaire la carte' }));
    writeFileSync(join(lead, '.cadence', 'demandes', 'D-10.json'), JSON.stringify({ id: 'D-10', etat: 'ouverte', texte: 'garder les gardes' }));
    writeFileSync(join(lead, '.cadence', 'demandes', 'D-3.json'), JSON.stringify({ id: 'D-3', etat: 'livrée', texte: 'déjà fait' }));
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [app]\ngardes:\n  compactage: on\n');
    const t = await hook('compactage', { hook_event_name: 'PreCompact', trigger: 'auto' }, lead);
    expect(t).toMatch(/^Consigne de compactage \(cadence\)/);
    expect(t).toMatch(/travail lancé en fond/);
    expect(t).toMatch(/question posée à l'humain/);
    expect(t).toContain('État relevé à 14:07 :');
    expect(t).toMatch(/run \S+ 1 \(L4\) : attente — demande 1/);
    expect(t).toMatch(/run \S+ 4 : quota/);
    expect(t).not.toMatch(/ 2 : integre| 3 : porte-rouge|hors du dossier/);
    expect(t.indexOf('D-2 :')).toBeLessThan(t.indexOf('D-10 :'));
    expect(t).not.toMatch(/D-3/);
    expect(() => JSON.parse(t)).toThrow(); // texte brut : PreCompact ajoute la sortie aux consignes du résumé
  });

  it('dit « aucun » quand rien n\'est en cours, et se tait sous gardes.compactage: off', async () => {
    const dir = tempDir();
    expect(await hook('compactage', { hook_event_name: 'PreCompact' }, dir)).toBe(''); // opt-in (revue L922/t13) : sans clé gardes:, rien
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  compactage: on\n');
    const t = await hook('compactage', { hook_event_name: 'PreCompact' }, dir);
    expect(t).toMatch(/- aucun run non fini\n- aucune demande ouverte$/);
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  compactage: off\n');
    expect(await hook('compactage', { hook_event_name: 'PreCompact' }, dir)).toBe('');
  });
});

describe('L922/t6 — garde modele-agent', () => {
  const agent = (input: Record<string, unknown>) => ({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: input });

  it('pose haiku sur un Explore lancé sans modèle, sonnet sur un Plan, garde le reste de l\'entrée', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  modeleAgents: on\n');
    const o = JSON.parse(await hook('modele-agent', agent({ subagent_type: 'Explore', prompt: 'trouve X', description: 'cherche' }), dir)).hookSpecificOutput;
    expect(o).toEqual({ hookEventName: 'PreToolUse', updatedInput: { subagent_type: 'Explore', prompt: 'trouve X', description: 'cherche', model: 'haiku' } });
    expect(JSON.parse(await hook('modele-agent', agent({ subagent_type: 'Plan', prompt: 'p' }), dir)).hookSpecificOutput.updatedInput.model).toBe('sonnet');
  });

  it('revue L922/t13 : ne répond jamais allow (une règle ask ou deny de l\'utilisateur reste maîtresse), ni rien sans gardes.modeleAgents', async () => {
    const dir = tempDir();
    expect(await hook('modele-agent', agent({ subagent_type: 'Explore', prompt: 'p' }), dir)).toBe(''); // sans clé gardes: : le modèle de l'appel reste
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  modeleAgents: { Explore: haiku, Plan: sonnet }\n');
    for (const type of ['Explore', 'Plan']) {
      const sortie = await hook('modele-agent', agent({ subagent_type: type, prompt: 'p' }), dir);
      expect(sortie).not.toMatch(/permissionDecision|allow/);
      expect(JSON.parse(sortie).hookSpecificOutput.updatedInput.subagent_type).toBe(type);
    }
  });

  it('ne touche ni un appel qui donne son modèle, ni un agent qui peut coder, ni un appel sans type', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  modeleAgents: on\n');
    expect(await hook('modele-agent', agent({ subagent_type: 'Explore', model: 'opus', prompt: 'p' }), dir)).toBe('');
    expect(await hook('modele-agent', agent({ subagent_type: 'general-purpose', prompt: 'p' }), dir)).toBe('');
    expect(await hook('modele-agent', agent({ prompt: 'p' }), dir)).toBe('');
  });

  it('suit la table gardes.modeleAgents, s\'éteint par off, refuse un modèle inconnu', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  modeleAgents: { general-purpose: sonnet }\n');
    expect(JSON.parse(await hook('modele-agent', agent({ subagent_type: 'general-purpose', prompt: 'p' }), dir)).hookSpecificOutput.updatedInput.model).toBe('sonnet');
    expect(await hook('modele-agent', agent({ subagent_type: 'Explore', prompt: 'p' }), dir)).toBe(''); // la table remplace celle par défaut
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  modeleAgents: off\n');
    expect(await hook('modele-agent', agent({ subagent_type: 'Explore', prompt: 'p' }), dir)).toBe('');
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  modeleAgents: { Explore: gpt }\n');
    expect(() => readGardes(join(dir, 'cadence.yaml'))).toThrow(/gardes\.modeleAgents\.Explore/);
    expect(() => readGardes(join(dir, 'cadence.yaml').replace('cadence.yaml', 'x.yaml'))).not.toThrow();
  });

  it('readGardes refuse une garde inconnue et une valeur qui n\'est ni on ni off', () => {
    const dir = tempDir();
    const f = join(dir, 'cadence.yaml');
    writeFileSync(f, 'gardes:\n  rien: on\n');
    expect(() => readGardes(f)).toThrow(/gardes\.rien inconnu/);
    writeFileSync(f, 'gardes:\n  heure: peut-être\n');
    expect(() => readGardes(f)).toThrow(/gardes\.heure doit être « on » ou « off »/);
    writeFileSync(f, 'gardes:\n  heure: off\n  arret: on\n');
    expect([...readGardes(f).on]).toEqual(['arret']);
    expect(readGardes(join(dir, 'absent.yaml')).on.size).toBe(0); // revue L922/t13 : sans clé gardes:, aucune garde active
  });

  it('qa-reviewer, agent mécanique, déclare model: sonnet (L8)', () => {
    expect(readFileSync('agents/qa-reviewer.md', 'utf8').split('---')[1]).toMatch(/\nmodel: sonnet\n/);
  });
});
