import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// L856 (revue r1, constat 2) : les vagues sont retirées en 3.0.0 ; une page qui décrit encore au présent `cadence orchestrate`,
// une clé `orchestrate.<clé>`, une page `docs/orchestrate*.md` supprimée ou un agent de vague retiré envoie le lecteur vers une
// commande qui répond code 2. Le test de check-links ne voit que les liens, pas les chemins en code ; celui-ci lit chaque phrase
// qui en cite un et exige qu'elle le place au passé (« until 3.0.0 », « removed », « former »…).
// docs/whats-new.md et CHANGELOG.md sont un historique : ils ne sont pas lus.
const root = join(import.meta.dirname, '..');

function pages(): string[] {
  const out: string[] = [];
  const walk = (dir: string, recurse: boolean) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory() && recurse) walk(p, true);
      else if (e.isFile() && e.name.endsWith('.md')) out.push(p);
    }
  };
  walk(join(root, 'docs'), false);
  walk(join(root, 'agents'), true);
  walk(join(root, 'skills'), true);
  for (const f of ['CLAUDE.md', 'README.md']) if (existsSync(join(root, f))) out.push(join(root, f));
  return out.filter((p) => !p.endsWith(join('docs', 'whats-new.md')));
}

/** Les unités lues : un paragraphe, une ligne de tableau ou un élément de liste, avec sa première ligne. */
function units(text: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let cur: { line: number; text: string } | null = null;
  text.split('\n').forEach((l, i) => {
    const starts = /^\s*$/.test(l) || /^\s*(\||[-*] |\d+\. |#)/.test(l);
    if (cur && starts) { out.push(cur); cur = null; }
    if (/^\s*$/.test(l)) return;
    if (cur) cur.text += ' ' + l;
    else cur = { line: i + 1, text: l };
  });
  if (cur) out.push(cur);
  return out;
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?|])\s+(?=[A-Z`*(\[|])/);
}

const docsDir = join(root, 'docs');
const PAST = /until 3\.0\.0|before 3\.0\.0|in 3\.0\.0|since 3\.0\.0|removed|retired|former|\bold\b|used to|left with|no longer|\bany ?more\b/i;

/** Ce qu'une phrase ne cite qu'au passé ; le nom renvoyé dit pourquoi. */
function citations(s: string): string[] {
  const found: string[] = [];
  if (/cadence orchestrate\b/.test(s)) found.push('cadence orchestrate');
  if (/\borchestrate --[a-z]/.test(s)) found.push('orchestrate --<option>');
  if (/`orchestrate`/.test(s)) found.push('`orchestrate`');
  // l'orchestrateur des vagues (« the orchestrator », « the orchestrated `ux` step ») ; `cadence suivant`, « minimal orchestrator », reste
  if (/(?<!minimal )\borchestrat(?:or|ed)\b/i.test(s)) found.push('orchestrator');
  // une vague qui agit (« a wave holds the repository », « the server the wave started ») ; ses journaux, encore lus, ne sont pas visés
  if (/\b(?:a|the) wave (?:holds|keeps|starts|started|launches|launched|runs|writes|plays|says|asks|hands|lays|renders)\b/i.test(s)) found.push('wave');
  // L979 r1 : la vague comme cadre ou acteur d'aujourd'hui (« ready in a wave », « wave or not », « cited everywhere (deliver, the wave) »)
  if (/\bin a wave\b|\bwave or not\b|,\s*(?:and |or )?(?:a|the) waves?\)/i.test(s)) found.push('wave');
  // `orchestrate.<clé>` : sauf dans une phrase qui parle du renommage en `porte` (l'ancien nom est encore lu, L855)
  if (/\borchestrate\.[a-zA-Z<]/.test(s) && !/\bporte\b|porte[.:]/.test(s)) found.push('orchestrate.<clé>');
  for (const m of s.matchAll(/(?:docs\/)?(orchestrate[\w-]*\.md)/g)) {
    if (!existsSync(join(docsDir, m[1]!))) found.push(m[0]);
  }
  for (const m of s.matchAll(/\b(precheck-reader|spec-writer|acceptance-writer|spec writer)\b/g)) {
    if (!existsSync(join(root, 'agents', `${m[1]!.replace(' ', '-')}.md`))) found.push(m[1]!);
  }
  return found;
}

function offenders(): string[] {
  const out: string[] = [];
  for (const p of pages()) {
    for (const u of units(readFileSync(p, 'utf8'))) {
      for (const s of sentences(u.text)) {
        const c = citations(s);
        if (c.length && !PAST.test(s)) out.push(`${relative(root, p)}:${u.line} ${c.join(', ')} — « ${s.slice(0, 160)} »`);
      }
    }
  }
  return out;
}

describe('pages sans vague au présent (L856)', () => {
  it('aucune page ne cite au présent une commande, une clé, une page ou un agent des vagues retirées', () => {
    expect(offenders()).toEqual([]);
  });

  it('le détecteur voit le présent et laisse passer le passé', () => {
    expect(citations('`cadence orchestrate` reads it.')).toEqual(['cadence orchestrate']);
    expect(citations('see `docs/orchestrate-cycle.md`')).toEqual(['docs/orchestrate-cycle.md']);
    expect(citations('`orchestrate.escalation.model` sets it')).toEqual(['orchestrate.<clé>']);
    expect(citations('`orchestrate.<key>` is skipped in a project that has `porte:`')).toEqual([]);
    expect(citations('like `precheck-reader`')).toEqual(['precheck-reader']);
    // L979 : « was », « were », « had » ne prouvent pas le passé (perf.md : « …declares `orchestrate.testReplay`…: they were neither counted »)
    const present = 'Only for a project that declares `orchestrate.testReplay`: they were neither counted nor corrected.';
    expect(citations(present).length > 0 && !PAST.test(present)).toBe(true);
    expect(citations('Used by `cadence ref analyse` and by the orchestrator, not by hand.')).toEqual(['orchestrator']);
    expect(citations('Without a `Report file:` line (the orchestrated `ux` step), …')).toEqual(['orchestrator']);
    expect(citations('`cadence suivant` is the minimal orchestrator')).toEqual([]);
    expect(citations('nothing moves: a wave holds the repository')).toEqual(['wave']);
    expect(citations('the Playwright MCP server the wave started')).toEqual(['wave']);
    expect(citations('a wave journal is read')).toEqual([]);
    // L979 r1 : les tournures que la liste de verbes ratait (revue r1, constat 3), au présent puis au passé
    for (const [present, past] of [
      ['a lot with an open gap does not end ready in a wave.', 'until 3.0.0 a lot with an open gap did not end ready in a wave.'],
      ['those in progress first (`doing`, or in a wave being implemented, reviewed or ready)', 'until 3.0.0 a lot in a wave took the wave\'s state'],
      ['the untracked symbolic links a wave lays in its worktree are not counted.', 'the waves laid some in their worktree until 3.0.0.'],
      ['so declare the file to have it cited everywhere (deliver, the wave).', 'a `pre-push` left by a wave of an older version is replaced.'],
      ['calls `raf hook pre-push` on every push, wave or not;', 'since no program commits in a wave any more.'],
      ['a wave renders every brief from the copy of the tool frozen when it is created', 'a wave rendered every brief from the copy of the tool frozen when it was created'],
    ]) {
      expect(citations(present).length > 0 && !PAST.test(present), present).toBe(true);
      expect(citations(past).length > 0 && !PAST.test(past), past).toBe(false);
    }
    // l'historique encore lu n'est pas visé : ses journaux, ses dossiers, la liste des sources d'une commande
    for (const s of ['reads, from the folder (default: the current one), the wave journals', 'measures how often a wave has to correct itself', 'the creation date of the wave, not the start of a lot']) {
      expect(citations(s), s).toEqual([]);
    }
    for (const s of ['Until 3.0.0 `cadence orchestrate` chained the steps.', 'The waves of `cadence orchestrate` were removed.']) {
      expect(citations(s).length > 0 && !PAST.test(s)).toBe(false);
    }
  });
});
