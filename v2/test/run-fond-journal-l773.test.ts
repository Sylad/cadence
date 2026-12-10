import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { purger } from '../src/run/purger.js';
import { executerRun, nouvelIdRun, occupantRun, type Etat } from '../src/run/run.js';
import { attendre, depot, etats, fauxClaude, git, sortieProcessus } from './run-outils.js';
import { dossierTemp } from './temp.js';

// L773 (issue #64 du compte pro) : deux `cadence run --fond` lancés dans la même seconde depuis le même dépôt écrivaient dans le même journal
// `fond-<AAAAMMJJHHMMSS>.log` et y mêlaient leurs lignes. Le journal porte désormais l'id du run : `fond-<id>.log`.
const FOND = join(import.meta.dirname, 'fond');
const PLAFOND = 60_000;

/** Faux claude : commite un fichier propre à son worktree et rend l'id de --session-id. Les deux runs s'intègrent ensemble : le verrou d'intégration
 * du dépôt les sérialise (L865, qui retire l'attente du second ajoutée ici par L773 et rouge sous charge, L774). */
function fauxClaudeUnique(): string {
  const bin = join(dossierTemp('fond-l773-bin-'), 'claude');
  writeFileSync(bin, `#!/bin/bash
sid=; prec=; for a in "$@"; do [ "$prec" = --session-id ] && sid=$a; prec=$a; done
f="fait-$(basename "$PWD").txt"; echo ok > "$f"; git add -A; git -c user.email=t@t -c user.name=t commit -qm "ajoute $f"
printf '{"session_id":"%s","total_cost_usd":0,"result":"=== FINI ===\\\\nfini","subtype":"success"}' "$sid"
`);
  chmodSync(bin, 0o755);
  return dirname(bin);
}

/** Lance un `cadence run --fond` dans un vrai processus, son horloge figée à `maintenant` (test/fond/cadence.mjs) ; rend sa sortie entière, tubes fermés (L1048 : pas sur 'exit'). */
const lancer = async (repo: string, bin: string, demande: string, maintenant: string) => {
  const { sortie, err } = await sortieProcessus(spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', demande, '--fond'],
    { cwd: repo, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CADENCE_TEST_MAINTENANT: maintenant } }));
  return sortie + err;
};

describe('un journal par run --fond, nommé d\'après l\'id du run (L773, issue #64)', { timeout: 4 * PLAFOND }, () => {
  it('deux runs --fond lancés dans la même seconde : deux journaux distincts, chacun cité par son run, retrouvés par --liste et --purger', async () => {
    const bin = fauxClaudeUnique();
    // Les deux lancements tombent dans la même seconde, le cas de l'issue : leur horloge est figée à la même heure. L1048 : cinq essais à l'heure réelle
    // ne suffisaient plus sous une charge de 100 sur 20 cœurs (deux démarrages de node à plus d'une seconde d'écart).
    const repo = depot('ls fait-*'), maintenant = new Date().toISOString();
    const sorties = await Promise.all([lancer(repo, bin, 'Crée le premier', maintenant), lancer(repo, bin, 'Crée le second', maintenant)]);
    const lances = sorties.map((s) => { const m = /cadence run (\S+) lancé en arrière-plan ; journal : (\S+) ;/.exec(s); expect(m, s).toBeTruthy(); return { id: m![1], journal: m![2] }; });
    expect(lances[0].id.slice(0, 14)).toBe(lances[1].id.slice(0, 14)); // même seconde
    expect(lances[0].id).not.toBe(lances[1].id);
    for (const l of lances) expect(basename(l.journal)).toBe(`fond-${l.id}.log`);

    // L1048 : un état final écrit ne dit pas que le run a fini ; son processus relâche le verrou `<run>.verrou` après (executerRun, finally). Sous charge,
    // --purger passait dans cet intervalle (« processus … tient son verrou »). On attend donc la fin réelle : état final ET aucun processus vivant sur le verrou.
    const finis = await attendre(() => {
      const x = etats(repo);
      return x.length === 2 && x.every((e) => e.etat !== 'en-cours' && !occupantRun(e.fichier)) ? x : undefined;
    }, PLAFOND, 'les deux runs n\'ont pas fini (état en cours ou verrou encore tenu par un processus vivant)');
    for (const l of lances) {
      const e = finis.find((x) => x.id === l.id)!;
      expect(e, `aucun état pour ${l.id}`).toBeTruthy();
      expect(e.journal).toBe(l.journal);
      expect(e.etat, e.detail).toBe('integre');
      const autre = lances.find((x) => x !== l)!, texte = readFileSync(l.journal, 'utf8');
      expect(texte).toContain(`cadence run ${l.id} : integre`); // sa propre ligne de fin
      // rien de l'autre run : ni ses lignes, ni son worktree ; L865 : le nommer (attente de son verrou d'intégration, rebase sur son fichier) est permis
      expect(texte).not.toContain(`cadence run ${autre.id}`);
      expect(texte).not.toContain(`.cadence-run/projet-${autre.id}`);
    }
    const journaux = readdirSync(join(dirname(repo), '.cadence-run')).filter((f) => f.startsWith('fond-'));
    expect(journaux.sort()).toEqual(lances.map((l) => `fond-${l.id}.log`).sort());

    const sortie: string[] = [], io = { cwd: repo, env: {}, now: () => new Date(), out: (x: string) => sortie.push(x), err: (x: string) => sortie.push(x) };
    expect(await cmdRun(['--liste'], io)).toBe(0);
    for (const l of lances) expect(sortie.join('\n')).toMatch(new RegExp(`^${l.id}  integre`, 'm'));

    // --purger retire chaque journal avec son run, et lui seul
    const l: string[] = [];
    purger(git(repo, 'rev-parse', '--show-toplevel'), join(dirname(repo), '.cadence-run'), { dryRun: true, out: (x) => l.push(x), maintenant: () => new Date(Date.now() + 30 * 86_400_000) });
    for (const x of lances) {
      const ligne = l.find((y) => y.includes(x.id))!;
      expect(ligne, l.join('\n')).toContain(`fond-${x.id}.log`);
      expect(ligne).not.toContain(`fond-${lances.find((y) => y !== x)!.id}.log`);
    }
    expect(existsSync(lances[0].journal) && existsSync(lances[1].journal)).toBe(true); // --dry-run ne retire rien
  });
});

describe('l\'id du run (L773)', () => {
  it('deux processus dans la même seconde ont deux ids', () => {
    const t = new Date('2026-11-18T08:33:29.123Z');
    expect(nouvelIdRun(100, t)).toBe('20261118083329-100');
    expect(nouvelIdRun(100, t)).not.toBe(nouvelIdRun(101, t));
  });

  it('executerRun prend l\'id que le lanceur --fond a choisi, et refuse un id mal formé avant de créer quoi que ce soit', () => {
    const repo = depot(), exec = fauxClaude([(cwd) => { writeFileSync(join(cwd, 'fait.txt'), 'ok'); git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'fait'); }]);
    const e: Etat = executerRun({ id: '20261118083329-4242', repo, demande: 'Crée fait.txt', exec, out: () => {}, attendre: null });
    expect(e.id).toBe('20261118083329-4242');
    expect(basename(e.fichier)).toBe('projet-20261118083329-4242.json');
    expect(e.etat).toBe('integre');
    const repo2 = depot();
    expect(() => executerRun({ id: '../x', repo: repo2, demande: 'Crée fait.txt', exec, out: () => {}, attendre: null })).toThrow(/id de run mal formé/);
    expect(existsSync(join(dirname(repo2), '.cadence-run'))).toBe(false);
  });
});

describe('la sortie d\'un lancement est lue entière (L1048, second avis de la revue)', { timeout: PLAFOND }, () => {
  // Le scénario de la revue : la ligne d'annonce arrive dans le tube après la fin du processus. Un sous-shell qui garde stdout et stderr l'écrit quand
  // le fichier `go` paraît, et le test ne crée `go` qu'une fois 'exit' reçu : l'ordre ne dépend d'aucun délai (revue du 10-12 : une marge de 300 ms
  // laissait l'annonce arriver avant 'exit' dès que la boucle d'événements était suspendue, et le test rougissait sans défaut). Sans `go`, le sous-shell
  // s'arrête seul au bout de 30 s.
  const ANNONCE = /cadence run (\S+) lancé en arrière-plan ; journal : (\S+) ;/;
  const tardif = (go: string) => spawn('sh', ['-c',
    '(i=0; until [ -f "$0" ] || [ $i -ge 600 ]; do sleep 0.05; i=$((i+1)); done; echo "cadence run 20261210120000-1 lancé en arrière-plan ; journal : j ;"; echo tard >&2) & exit 0', go]);
  const go = () => join(dossierTemp('l1048-go-'), 'go');
  /** Le scénario du second avis : la boucle d'événements suspendue 700 ms juste après le lancement (charge), fin du processus et données traitées ensemble. */
  const suspendre = (ms: number) => { for (const fin = Date.now() + ms; Date.now() < fin;); };

  for (const [nom, ms] of [['sans charge', 0], ['boucle d\'événements suspendue 700 ms (scénario de la revue)', 700]] as const) {
    it(`lue sur exit, l'annonce tardive manque ; elle est là à la fermeture des tubes — ${nom}`, async () => {
      const g = go(), p = tardif(g);
      let s = ''; p.stdout.on('data', (d) => { s += d; });
      const ferme = new Promise<void>((fini) => p.on('close', () => fini()));
      const surExit = new Promise<string>((fini) => p.on('exit', () => fini(s)));
      suspendre(ms);
      expect(await surExit).toBe(''); // rien n'a pu être écrit : `go` n'existe pas encore
      writeFileSync(g, '');
      await ferme;
      expect(s).toMatch(ANNONCE);
    });
    it(`sortieProcessus attend la fermeture des tubes : annonce et erreur tardives sont là, avec le code — ${nom}`, async () => {
      const g = go(), p = tardif(g);
      p.on('exit', () => writeFileSync(g, '')); // l'annonce n'est écrite qu'après la fin du processus
      const attendu = sortieProcessus(p);
      suspendre(ms);
      const r = await attendu;
      expect(r.sortie).toMatch(ANNONCE);
      expect(r.err).toBe('tard\n');
      expect(r.code).toBe(0);
    });
  }
});
