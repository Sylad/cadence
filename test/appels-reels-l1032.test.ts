import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { citeeTextuellement, commandesDe, main, releverDossier, rendre } from '../scripts/appels-reels.mjs';
import { tempDir } from './helpers.js';

/** La première commande cadence/raf qu'un texte bash lance, ou null. */
const commandeDe = (segment: string): string | null => commandesDe(segment)[0] ?? null;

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

  it('substitutions $(…) et `…` jouées, même entre guillemets ; $((…)) n est pas une commande ; entre apostrophes, echo n en joue aucune', () => {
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

  // Revue r2 (corrections-L1032-r2.md) : dans le doute, le relevé compte. Plus aucune branche sautée (Codex 1 et 6, Claude 3) : un surcompte est
  // sans risque, un faux zéro ferait retirer une commande utilisée.
  it('aucune branche sautée : true || X, false && X et un groupe après false && comptent X', () => {
    expect(commandesDe('true </dev/null/introuvable || raf export')).toEqual(['raf export']);
    expect(commandesDe('true || raf did L5')).toEqual(['raf did']);
    expect(commandesDe(': || raf did L5')).toEqual(['raf did']);
    expect(commandesDe('false &&\n raf did L5')).toEqual(['raf did']);
    expect(commandesDe('true ||\n raf did L5')).toEqual(['raf did']);
    expect(commandesDe('false && { echo ignoré; raf export; }')).toEqual(['raf export']);
    expect(commandesDe('false && raf did L5 || raf now')).toEqual(['raf did', 'raf now']);
    expect(commandesDe('raf check || raf did L5')).toEqual(['raf check', 'raf did']);
  });

  it('substitutions jouées où qu elles soient : calcul, heredoc non cité, cible de redirection, <<< ; un heredoc cité n en joue aucune', () => {
    expect(commandesDe('echo $(( $(raf export --number) + 1 ))')).toEqual(['raf export']);
    expect(commandesDe('echo $(( `raf export --number` + 1 ))')).toEqual(['raf export']);
    expect(commandesDe('(( n = $(raf list | wc -l) )) ; raf now')).toEqual(['raf list', 'raf now']);
    expect(commandesDe('cat <<EOF\ntotal : $(raf export)\nEOF')).toEqual(['raf export']);
    expect(commandesDe('cat <<-EOF\n\tx `raf gantt`\n\tEOF\nraf now')).toEqual(['raf gantt', 'raf now']);
    expect(commandesDe("cat <<'EOF'\n$(raf export)\nEOF")).toEqual([]);
    expect(commandesDe('cat <<\\EOF\n$(raf export)\nEOF')).toEqual([]);
    expect(commandesDe('cat <<EOF\n\\$(raf export)\nEOF')).toEqual([]);
    expect(commandesDe('cat <"$(raf export)"')).toEqual(['raf export']);
    expect(commandesDe('echo x > "$(raf now)" 2>> `raf list`')).toEqual(['raf now', 'raf list']);
    expect(commandesDe('cat <<< "$(raf now)"')).toEqual(['raf now']);
    expect(commandesDe('raf note L1 "$(cat <<EOF\n$(raf show L2)\nEOF\n)"')).toEqual(['raf show', 'raf note']);
  });

  it('calcul : << n y ouvre pas de heredoc (la suite est lue) ; $(( qui ne finit pas par )) est un sous-shell', () => {
    expect(commandesDe('echo $((1 << 2))\nraf now\n2\nraf list')).toEqual(['raf now', 'raf list']);
    expect(commandesDe('((x<<1)); raf now\n1\nraf list')).toEqual(['raf now', 'raf list']);
    expect(commandesDe('for ((i=0;i<3;i++)); do raf show L$i; done')).toEqual(['raf show']);
    expect(commandesDe('echo $((raf list) | wc -l)')).toEqual(['raf list']);
    expect(commandesDe('((raf check) && (raf now))')).toEqual(['raf check', 'raf now']);
  });

  it('heredoc jamais fermé : dans le doute, sa suite est lue comme des commandes', () => {
    expect(commandesDe('cat <<EOF\nraf now')).toEqual(['raf now']);
    expect(commandesDe('cat <<EOF\ntexte\nEOF\nraf now')).toEqual(['raf now']);
    expect(commandesDe('x=$(cat <<EOF) ; raf check\ncorps raf add\nEOF\nraf now')).toEqual(['raf check', 'raf now']);
  });

  it('lanceurs des deux relectures : time -p, watch, ssh, flock, find -exec, parallel, eval, setsid, exec', () => {
    expect(commandesDe('time -p raf now')).toEqual(['raf now']);
    expect(commandesDe('time raf list')).toEqual(['raf list']);
    expect(commandesDe('watch -n 5 raf now')).toEqual(['raf now']);
    expect(commandesDe("watch 'raf now | head'")).toEqual(['raf now']);
    expect(commandesDe("ssh dark-blue 'cd x && cadence run L1'")).toEqual(['cadence run']);
    expect(commandesDe('ssh -p 2222 -i ~/.ssh/cle sylad@dark-blue cadence lead tour')).toEqual(['cadence lead tour']);
    expect(commandesDe('ssh dark-blue')).toEqual([]);
    expect(commandesDe('flock /tmp/verrou raf now')).toEqual(['raf now']);
    expect(commandesDe("flock -n -w 5 /tmp/verrou -c 'raf check && raf now'")).toEqual(['raf check', 'raf now']);
    expect(commandesDe('find docs/specs -name fiche.yaml -exec cadence spec check {} \;')).toEqual(['cadence spec check']);
    expect(commandesDe('find . -name "*.md" -exec grep -l raf {} + -execdir timeout 5 raf check \;')).toEqual(['raf check']);
    expect(commandesDe('find . -name raf')).toEqual([]);
    expect(commandesDe("parallel -j 4 'raf show {}' ::: L1 L2")).toEqual(['raf show']);
    expect(commandesDe('parallel --colsep , raf show {1} ::: L1')).toEqual(['raf show']);
    expect(commandesDe('eval "raf now"')).toEqual(['raf now']);
    expect(commandesDe('eval raf list')).toEqual(['raf list']);
    expect(commandesDe('setsid -f nohup raf now')).toEqual(['raf now']);
    expect(commandesDe('exec -a x cadence run L1')).toEqual(['cadence run']);
    expect(commandesDe('command -v raf')).toEqual([]);
    expect(commandesDe('command raf now')).toEqual(['raf now']);
  });

  it('doute, chaîne de commande : lue chez une commande inconnue (bash -c, su -c, tmux), jamais chez une commande de texte ni chez cadence ou raf', () => {
    expect(commandesDe("bash -lc 'raf now && raf inconnue'")).toEqual(['raf now', 'raf inconnue']);
    expect(commandesDe('sh -c raf')).toEqual(['raf']);
    expect(commandesDe("su - sylad -c 'cadence lead tour'")).toEqual(['cadence lead tour']);
    expect(commandesDe("tmux new-session -d 'cadence run L1 --fond'")).toEqual(['cadence run']);
    expect(commandesDe("tmux new-session -d 'cadence inconnue'")).toEqual([]);
    expect(commandesDe('git commit -m "raf add y"')).toEqual([]);
    expect(commandesDe('grep -rn "cadence run" docs | head')).toEqual([]);
    expect(commandesDe('npx vitest run -t "raf add refuse"')).toEqual([]);
    expect(commandesDe('raf note L1 "cadence run échoue"')).toEqual(['raf note']);
    expect(commandesDe('cd "/x/mon cadence"')).toEqual([]);
  });

  it('doute, entrée d un shell : heredoc ou <<< lu comme un script ; chez cat ou git, du texte', () => {
    expect(commandesDe("bash <<'EOF'\nraf now\nraf inconnue\nEOF")).toEqual(['raf now', 'raf inconnue']);
    expect(commandesDe('ssh dark-blue <<EOF\ncadence run L1\nEOF')).toEqual(['cadence run']);
    expect(commandesDe('sudo -u sylad bash -s <<EOF\nraf check\nEOF')).toEqual(['raf check']);
    expect(commandesDe('bash <<< "raf list"')).toEqual(['raf list']);
    expect(commandesDe("cat > script.sh <<'EOF'\nraf now\nEOF")).toEqual([]);
    expect(commandesDe("python3 - <<'EOF'\nraf = 1\nEOF")).toEqual([]);
    expect(commandesDe("node --input-type=module <<'EOF'\nraf('add')\nEOF")).toEqual([]);
    expect(commandesDe("timeout 60 <<'EOF'\nraf now\nEOF")).toEqual(['raf now']);
    expect(commandesDe('raf note L1 --stdin <<EOF\nraf done L2\nEOF')).toEqual(['raf note']);
  });

  it('doute, variables : valeur lisible, variable seule en commande (affectée plus tôt, ou nommée cadence / raf), lanceur inconnu, CLI par son fichier', () => {
    expect(commandesDe('CMD="cadence run L1"')).toEqual(['cadence run']);
    expect(commandesDe('msg="rien à lancer"; echo "$msg"')).toEqual([]);
    expect(commandesDe('RAF=./bin/raf.js; $RAF add x')).toEqual(['raf add']);
    expect(commandesDe('export C="node /x/bin/cadence.js"; ${C} lead tour')).toEqual(['cadence lead tour']);
    expect(commandesDe('"$CADENCE" spec check f')).toEqual(['cadence spec check']);
    expect(commandesDe('timeout 60 $RAF_BIN done L1')).toEqual(['raf done']);
    expect(commandesDe('$RAFALE now ; $AUTRE spec check f')).toEqual([]);
    expect(commandesDe('docker exec conteneur raf now')).toEqual(['raf now']);
    expect(commandesDe('docker exec conteneur cadence raf list')).toEqual(['cadence raf', 'raf list']);
    expect(commandesDe('cd cadence && ls bin/raf.js docs && rm -rf cadence')).toEqual([]);
    expect(commandesDe('node dist/cli.js spec check f')).toEqual(['cadence spec check']);
    expect(commandesDe('npx vite-node src/cli.ts lead tour')).toEqual(['cadence lead tour']);
    expect(commandesDe('node dist/cli.js inconnue')).toEqual([]);
    expect(commandesDe('node dist/autre.js spec check f')).toEqual([]);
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

  // Revue r2 (constat 1 Claude) : `cadence raf` est une commande documentée ; qui tape `cadence raf export` l'appelle, elle et `raf export`.
  it('alias : cadence raf X compte cadence raf ET raf X ; cadence raf utilisée ne reste pas parmi les jamais appelées', () => {
    expect(commandesDe('cadence raf export')).toEqual(['cadence raf', 'raf export']);
    expect(commandesDe('npx cadence raf hook pre-push')).toEqual(['cadence raf', 'raf hook pre-push']);
    expect(commandesDe('cadence raf')).toEqual(['cadence raf', 'raf']);
    expect(commandeDe('cadence rafale')).toBe('cadence rafale');
    const d = tempDir();
    mkdirSync(join(d, 'p'));
    writeFileSync(join(d, 'p', 's.jsonl'), bash('cadence raf export'));
    const avec = rendre({ perso: releverDossier(d) });
    expect(avec).toContain('| `cadence raf` | 1 | 1 | 1 | 1 | 2026-12-01 | oui | analysé |');
    expect(avec).toContain('| `raf export` | 1 | 1 | 1 | 1 | 2026-12-01 | oui | analysé |');
    expect(/jamais appelées \(\d+\) : (.*)/.exec(avec)![1]).not.toMatch(/`cadence raf`|`raf export`/);
    // Revue r3 (filet textuel) : `raf export` cite le mot raf, dernier mot de `cadence raf` : comptée, « textuel » ; `cadence lead tour` ne le cite pas.
    writeFileSync(join(d, 'p', 's.jsonl'), bash('raf export'));
    const sans = rendre({ perso: releverDossier(d) });
    expect(sans).toContain('| `cadence raf` | 1 | 1 | 1 | 1 | 2026-12-01 | oui | textuel |');
    expect(/jamais appelées \(\d+\) : (.*)/.exec(sans)![1]).not.toContain('`cadence raf`');
    writeFileSync(join(d, 'p', 's.jsonl'), bash('cadence lead tour'));
    expect(/jamais appelées \(\d+\) : (.*)/.exec(rendre({ perso: releverDossier(d) }))![1]).toContain('`cadence raf`');
  });

  it('jamais appelées : une commande dont une sous-commande documentée est appelée n y figure pas', () => {
    const d = tempDir();
    mkdirSync(join(d, 'p'));
    writeFileSync(join(d, 'p', 's.jsonl'), bash('cadence spec check f'));
    const jamais = /jamais appelées \(\d+\) : (.*)/.exec(rendre({ perso: releverDossier(d) }))![1].split(', ');
    expect(jamais).not.toContain('`cadence spec`');
    expect(jamais).not.toContain('`cadence spec check`');
    expect(jamais).toContain('`cadence spec qa`');
    // Revue r3 : le filet compte `cadence news check` et `raf news check` (la commande cite cadence et check), donc `cadence news` n'y est plus.
    expect(jamais).toContain('`cadence vitesse`');
  });

  // Revue r3 (corrections-L1032-r3.md, constats 1 à 4 Codex et 3 exemples Claude) : un filet textuel sous la lecture bash. Chaque forme que la
  // lecture ne suit pas laisse sa commande hors des « jamais appelées », comptée « textuel ».
  const jamaisDe = (md: string) => /jamais appelées \(\d+\) : (.*)/.exec(md)![1].split(', ');
  const releveDe = (...commandes: string[]) => {
    const d = tempDir();
    mkdirSync(join(d, 'p'));
    writeFileSync(join(d, 'p', 's.jsonl'), commandes.map((c, i) => bash(c, `s${i}`)).join('\n'));
    return releverDossier(d);
  };
  const FORMES: [string, string][] = [
    ['raf --json export', 'raf export'],
    ['RAF=raf; false && RAF=echo; "$RAF" export', 'raf export'],
    ['bash <<EOF\n# $(raf export)\nEOF', 'raf export'],
    ['echo "$(case x in x) ;; esac; raf export)"', 'raf export'],
    ['$(which raf) now', 'raf now'],
    ['function f { raf now; }', 'raf now'],
    ['X=$(which raf); $X now', 'raf now'],
  ];

  it.each(FORMES)('filet textuel : %s — %s n est pas « jamais appelée », comptée « textuel »', (forme, commande) => {
    const r = releveDe(forme);
    expect(r[commande]).toEqual({ appels: 1, sessions: 1, projets: 1, dernier: '2026-12-01T10:00:00Z', textuel: true });
    const md = rendre({ perso: r });
    expect(jamaisDe(md)).not.toContain(`\`${commande}\``);
    expect(md).toContain(`| \`${commande}\` | 1 | 1 | 1 | 1 | 2026-12-01 | oui | textuel |`);
  });

  it('filet textuel : mots entiers seulement, outil exigé ; une commande analysée (ou sa sous-commande) n y passe pas', () => {
    for (const ligne of ['rafale export', 'raf exporter', 'echo export', 'RAF export', 'cadence exportation'])
      expect(citeeTextuellement(ligne, 'raf export'), ligne).toBe(false);
    for (const ligne of ['raf --json export', 'bin/raf.js export', 'cadence x export', 'raf hook --pre-push'])
      expect(citeeTextuellement(ligne, ligne.includes('pre-push') ? 'raf hook pre-push' : 'raf export'), ligne).toBe(true);
    const sans = rendre({ perso: releveDe('rafale export', 'raf exporter', 'echo export') });
    expect(jamaisDe(sans)).toContain('`raf export`');
    expect(sans).not.toContain('| `raf export` |');
    // `raf now` analysée : comptée une fois, « analysé » ; `cadence spec` a sa sous-commande appelée : pas de ligne textuelle pour elle.
    const r = releveDe('raf now', 'cadence spec check f');
    expect(r['raf now']).toEqual({ appels: 1, sessions: 1, projets: 1, dernier: '2026-12-01T10:00:00Z' });
    expect(r['cadence spec']).toBeUndefined();
    expect(r['cadence spec qa']).toBeUndefined();
    // Analysée dans un compte, textuelle dans l'autre : « analysé ».
    const md = rendre({ perso: releveDe('raf export'), pro: releveDe('raf --json export') });
    expect(md).toContain('| `raf export` | 2 | 1 | 1 | 2 | 2 | 2026-12-01 | oui | analysé |');
    // Une ligne textuelle, même plus appelée, vient après les analysées.
    const tri = rendre({ perso: releveDe('raf now', 'raf --json export', 'raf --json export') });
    expect(tri.indexOf('| `raf now` |')).toBeLessThan(tri.indexOf('| `raf export` | 2 |'));
  });

  it('heredoc dans une substitution entre guillemets : son corps ne compte pas, la suite oui', () => {
    expect(commandesDe('git commit -m "$(cat <<\'EOF\'\nfeat(L1): raf add\nraf done L1\nEOF\n)" && raf now')).toEqual(['raf now']);
    expect(commandesDe('cat <<-FIN\n\traf add x\n\tFIN\nraf list')).toEqual(['raf list']);
    expect(commandesDe('cat <<<"raf add x" ; raf check')).toEqual(['raf check']);
  });

  it('règle de conception : écrite en tête des deux scripts et de la doc de mesure, qui liste ce qui reste hors du relevé', () => {
    const lire = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');
    for (const f of ['scripts/appels-reels.mjs', 'scripts/appels-reels-bash.mjs']) {
      const tete = lire(f).split('\n').slice(0, 6).join('\n');
      expect(tete, f).toMatch(/RÈGLE DE CONCEPTION : dans le doute, le relevé COMPTE\. Un surcompte est sans risque ; un faux zéro ferait retirer une commande utilisée\./);
    }
    const doc = lire('docs/mesures/golden-master-l1032.md');
    expect(doc.split('\n').slice(0, 4).join(' ')).toMatch(/dans le doute, le relevé COMPTE\.\*\* Un surcompte est sans risque ; un faux zéro ferait retirer une commande utilisée/);
    const hors = doc.slice(doc.indexOf('**Ce qui reste volontairement hors du relevé.**'), doc.indexOf('**Mesure.**'));
    for (const forme of ['terminal', 'hook', 'npm run', '| bash', '$BIN spec check', 'alias', 'python -c']) expect(hors, forme).toContain(forme);
    expect(doc).not.toMatch(/bash ne lance pas X, il n'est pas compté/);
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
    expect(md).toContain('| `raf add` | 5 | 4 | 1 | 4 | 3 | 2026-12-02 | oui | analysé |');
    expect(md).toContain('| `cadence lead tour` | 1 | 0 | 1 | 1 | 1 | 2026-12-01 | oui | analysé |');
    expect(md.indexOf('`raf add`')).toBeLessThan(md.indexOf('`cadence lead tour`'));
    expect(md).toMatch(/jamais appelées \(\d+\) : .*`raf did`/);
    expect(md).not.toMatch(/jamais appelées.*`raf add`/);
  });

  // Revue r4 (corrections-L1032-r4.md, constat 1 Claude) : de vrais `cadence orchestrate` lancés par l'outil Monitor étaient ignorés. Le champ
  // `command` de tout tool_use est lu, quel que soit l'outil ; un tool_use sans ce champ (Read, son chemin) ne compte rien.
  it('tool_use non-Bash : la commande vue seulement sous Monitor compte, analysée et par le filet ; un chemin de Read ne compte pas', () => {
    const outil = (name: string, input: Record<string, unknown>, sessionId = 's1') =>
      JSON.stringify({ type: 'assistant', sessionId, timestamp: '2026-12-01T10:00:00Z', message: { content: [{ type: 'tool_use', name, input }] } });
    const d = tempDir();
    mkdirSync(join(d, 'p'));
    writeFileSync(join(d, 'p', 's.jsonl'), [
      outil('Monitor', { command: 'until raf now; do sleep 5; done', description: 'x' }),
      outil('Monitor', { command: 'raf --json export' }, 's2'),
      outil('Read', { file_path: '/x/raf gantt' }),
      outil('Grep', { pattern: 'raf did' }),
    ].join('\n'));
    const r = releverDossier(d);
    expect(r['raf now']).toEqual({ appels: 1, sessions: 1, projets: 1, dernier: '2026-12-01T10:00:00Z' });
    expect(r['raf export']).toEqual({ appels: 1, sessions: 1, projets: 1, dernier: '2026-12-01T10:00:00Z', textuel: true });
    expect(r['raf gantt']).toBeUndefined();
    expect(r['raf did']).toBeUndefined();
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
