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

  // Revue r1 (corrections-L1032.md : constat 2 Claude, constats 1 et 2 Codex) : découpe fidèle à bash, de gauche à droite.
  it('textes cités lus de gauche à droite : une apostrophe entre guillemets, des guillemets entre apostrophes', () => {
    expect(commandesDe("raf note L1 \"l'essai\" && raf done L1 && git commit -m 'fin'")).toEqual(['raf note', 'raf done']);
    expect(commandesDe("git commit -m 'il dit \"raf add\"' && raf now")).toEqual(['raf now']);
    expect(commandesDe("echo $'l\\'a' ; raf list")).toEqual(['raf list']);
    expect(commandesDe('echo "a \\" raf add" ; raf check')).toEqual(['raf check']);
    expect(commandesDe("echo l\\'a ; raf gantt")).toEqual(['raf gantt']);
  });

  it('substitutions $(…) et `…` jouées, même entre guillemets ; $((…)) n est pas une commande', () => {
    expect(commandesDe('echo "$(raf did L5)"')).toEqual(['raf did']);
    expect(commandesDe('echo "x $(echo "$(raf show L1)")"')).toEqual(['raf show']);
    expect(commandesDe('n=`raf list --json`')).toEqual(['raf list']);
    expect(commandesDe('echo "`raf now`"')).toEqual(['raf now']);
    expect(commandesDe('echo $((1 + 2)) ; raf check')).toEqual(['raf check']);
    expect(commandesDe("echo '$(raf did L5)'")).toEqual([]);
  });

  it('commentaires : # en début de mot coupe jusqu à la fin de la ligne ; ailleurs il reste un caractère', () => {
    expect(commandesDe('raf list # diagnostic ; raf did L5')).toEqual(['raf list']);
    expect(commandesDe('# raf did L5\nraf now')).toEqual(['raf now']);
    expect(commandesDe('echo a#b ; raf check')).toEqual(['raf check']);
    expect(commandesDe('echo "# x" ; raf gantt')).toEqual(['raf gantt']);
  });

  it('séparateurs : && || ; | |& & saut de ligne ( ) ; une redirection 2>&1 ou &> ne coupe pas', () => {
    expect(commandesDe('raf list & raf now')).toEqual(['raf list', 'raf now']);
    expect(commandesDe('raf list |& raf now')).toEqual(['raf list', 'raf now']);
    expect(commandesDe('(cd x && raf now)')).toEqual(['raf now']);
    expect(commandesDe('(raf list; raf check) | head')).toEqual(['raf list', 'raf check']);
    expect(commandesDe('raf list 2>&1 | tail -3 ; raf now &>/dev/null')).toEqual(['raf list', 'raf now']);
    expect(commandesDe('>/tmp/x raf events')).toEqual(['raf events']);
    expect(commandesDe('{ raf list; raf now; } > f')).toEqual(['raf list', 'raf now']);
  });

  it('court-circuit : true || X et false && X ne lancent pas X ; X || Y compte les deux', () => {
    expect(commandesDe('true || raf did L5')).toEqual([]);
    expect(commandesDe(': || raf did L5')).toEqual([]);
    expect(commandesDe('false && raf did L5 || raf now')).toEqual(['raf now']);
    expect(commandesDe('true || raf did L5 && raf now')).toEqual(['raf now']);
    expect(commandesDe('raf check || raf did L5')).toEqual(['raf check', 'raf did']);
    expect(commandesDe('true && raf did L5')).toEqual(['raf did']);
  });

  it('mots-clés et préfixes : do then if elif else while until ! { ; timeout N, xargs, sudo, env, nice, nohup, bash -c', () => {
    expect(commandesDe('for l in L1; do raf done $l; done')).toEqual(['raf done']);
    expect(commandesDe('if raf check; then raf now; elif raf list; then :; else raf gantt; fi')).toEqual(['raf check', 'raf now', 'raf list', 'raf gantt']);
    expect(commandesDe('while ! raf check; do sleep 1; done')).toEqual(['raf check']);
    expect(commandesDe('timeout 60 cadence run L1')).toEqual(['cadence run']);
    expect(commandesDe('timeout -k 5 --signal=KILL 60s raf now')).toEqual(['raf now']);
    expect(commandesDe('ls | xargs -n1 -I{} raf done {}')).toEqual(['raf done']);
    expect(commandesDe('xargs -P 4 -n 1 raf show < ids')).toEqual(['raf show']);
    expect(commandesDe('sudo -u sylad raf now')).toEqual(['raf now']);
    expect(commandesDe('env -u X A=1 nice -n 5 nohup raf list')).toEqual(['raf list']);
    expect(commandesDe("bash -c 'raf now && raf check'")).toEqual(['raf now', 'raf check']);
    expect(commandesDe('for n in a b; do timeout 900 node $M/pkg/bin/cadence.js ref analyse $M/docs-lus/$n.pdf > /tmp/$n.txt 2>&1; done'))
      .toEqual(['cadence ref analyse']);
    expect(commandesDe('node --import=/x/h.mjs -r y /p/bin/cadence.js vitesse --url http://x')).toEqual(['cadence vitesse']);
    expect(commandesDe('timeout 60')).toEqual([]);
  });

  it('alias : cadence raf X compte comme raf X (bin/cadence.js), cadence raf seul comme raf', () => {
    expect(commandesDe('cadence raf export')).toEqual(['raf export']);
    expect(commandesDe('npx cadence raf hook pre-push')).toEqual(['raf hook pre-push']);
    expect(commandesDe('cadence raf')).toEqual(['raf']);
    expect(commandeDe('cadence rafale')).toBe('cadence rafale');
  });

  it('heredoc dans une substitution entre guillemets : son corps ne compte pas, la suite oui', () => {
    expect(commandesDe('git commit -m "$(cat <<\'EOF\'\nfeat(L1): raf add\nraf done L1\nEOF\n)" && raf now')).toEqual(['raf now']);
    expect(commandesDe('cat <<-FIN\n\traf add x\n\tFIN\nraf list')).toEqual(['raf list']);
    expect(commandesDe('cat <<<"raf add x" ; raf check')).toEqual(['raf check']);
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
