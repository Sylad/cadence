import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandeDe, commandesDe, main, releverDossier, rendre } from '../scripts/appels-reels.mjs';
import { tempDir } from './helpers.js';

// L1032 : le relevé des appels réels de cadence et de raf dans les journaux des sessions Claude Code (docs/etudes/nettoyage-L1029.md §2.3, §3.2 a),
// joué par le lead sur sa machine (docs/mesures/golden-master-l1032.md). Journaux-fixtures de la forme réelle : une ligne JSON par message.
const bash = (command: string, sessionId = 's1', timestamp = '2026-12-01T10:00:00Z') =>
  JSON.stringify({ type: 'assistant', sessionId, timestamp, message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } });

describe('L1032 — relevé des appels réels', () => {
  it('commandeDe : outil, commande, sous-commande documentée seulement ; préfixes et chemins sautés', () => {
    expect(commandeDe('raf add "x" --estimate 1')).toBe('raf add');
    expect(commandeDe('cadence lead tour --json')).toBe('cadence lead tour');
    expect(commandeDe('cadence lead inconnue')).toBe('cadence lead');
    expect(commandeDe('RAF_TODAY=2026-12-01 npx cadence --version')).toBe('cadence --version');
    expect(commandeDe('node /x/bin/raf.js show L1')).toBe('raf show');
    expect(commandeDe('cadence')).toBe('cadence');
    expect(commandeDe('git commit -m x')).toBeNull();
    expect(commandeDe('rafraichir now')).toBeNull();
  });

  it('commandesDe : segments coupés ; textes cités et heredocs ne comptent pas', () => {
    expect(commandesDe('raf start L1 && cadence run "raf add dans le texte" --fond; raf now | head')).toEqual(['raf start', 'cadence run', 'raf now']);
    expect(commandesDe('git commit -m "$(cat <<\'EOF\'\nfeat(L1): raf add\nraf done L1\nEOF\n)"')).toEqual([]);
    expect(commandesDe("cat <<'EOF' > f\nraf add x\nEOF\nraf list")).toEqual(['raf list']);
    expect(commandesDe('echo $(raf list --json)')).toEqual(['raf list']);
    expect(commandesDe('git commit -m "fix: x\nraf add y" && git commit -m \'a\nraf done L1\'')).toEqual([]);
  });

  it('releverDossier et rendre : appels, sessions, projets, sous-agents, dernier appel, une colonne par compte, documentées jamais appelées', () => {
    const perso = tempDir();
    const pro = tempDir();
    mkdirSync(join(perso, 'projet-a', 's2', 'subagents'), { recursive: true });
    mkdirSync(join(perso, 'projet-b'));
    mkdirSync(join(pro, 'projet-c'));
    writeFileSync(join(perso, 'projet-a', 's1.jsonl'), [bash('raf add x'), 'pas du json', bash('raf add y', 's1', '2026-12-02T08:00:00Z'), JSON.stringify({ type: 'user' })].join('\n'));
    writeFileSync(join(perso, 'projet-a', 's2', 'subagents', 'agent-1.jsonl'), bash('raf add z', 's2'));
    writeFileSync(join(perso, 'projet-b', 's3.jsonl'), bash('raf add w', 's3'));
    writeFileSync(join(pro, 'projet-c', 's4.jsonl'), [bash('cadence lead tour', 's4'), bash('raf add v', 's4')].join('\n'));
    const r = releverDossier(perso);
    expect(r['raf add']).toEqual({ appels: 4, sessions: 3, projets: 2, dernier: '2026-12-02T08:00:00Z' });
    const md = rendre({ perso: r, pro: releverDossier(pro) });
    expect(md).toContain('| `raf add` | 5 | 4 | 1 | 4 | 3 | 2026-12-02 | oui |');
    expect(md).toContain('| `cadence lead tour` | 1 | 0 | 1 | 1 | 1 | 2026-12-01 | oui |');
    expect(md.indexOf('`raf add`')).toBeLessThan(md.indexOf('`cadence lead tour`'));
    expect(md).toMatch(/jamais appelées \(\d+\) : .*`raf did`/);
    expect(md).not.toMatch(/jamais appelées.*`raf add`/);
  });

  it('main : dossier introuvable ou option inconnue, code 2 ; --json lisible', () => {
    const err: string[] = [];
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
    expect(main([join(tempDir(), 'absent')], io)).toBe(2);
    expect(main(['--inconnue'], io)).toBe(2);
    expect(err.join('\n')).toMatch(/introuvable[\s\S]*option inconnue/);
    const d = tempDir();
    mkdirSync(join(d, 'p'));
    writeFileSync(join(d, 'p', 's.jsonl'), bash('raf now'));
    expect(main([d, '--json'], io)).toBe(0);
    expect(JSON.parse(out[0])[d]['raf now'].appels).toBe(1);
  });
});
