import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { attendre, etats, depot, fauxClaude, poserTranscript, sortieProcessus, vivant } from './run-outils.js';
import { dossierTemp } from './temp.js';

// L1058 (retour du compte pro du 03-12) : « cadence run --reponse <id> "…" --fond » restait au premier plan : la branche --reponse rendait avant de lire
// --fond, qui finissait collé au texte de la réponse (« reprends --fond »), et la reprise vivait et mourait avec la session lanceuse.
const FOND = join(import.meta.dirname, 'fond');
const RENDU_MS = 5000;

/** Un run tué pendant sa première session : l'état écrit au lancement (en-cours, id de session) reste, aucun processus ne tient le verrou. */
function runInterrompu(): { repo: string; e: Etat } {
  const repo = depot();
  let photo = '';
  const exec = fauxClaude([() => { const d = join(dirname(repo), '.cadence-run'); photo = join(d, readdirSync(d).find((f) => f.endsWith('.json'))!); copyFileSync(photo, `${photo}.vu`); }]);
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out: () => {}, attendre: null });
  copyFileSync(`${photo}.vu`, photo);
  poserTranscript(JSON.parse(readFileSync(photo, 'utf8')) as Etat); // L1307
  return { repo, e: JSON.parse(readFileSync(photo, 'utf8')) as Etat }; // l'état sur disque : celui du lancement, avec son id de session
}

/** Faux claude d'une session reprise : note son pid et ses arguments, attend le fichier go du test (30 s au plus), commite fait.txt, rend l'id de --resume. */
function fauxClaudeRepris(trace: string): string {
  const bin = join(dossierTemp('reponse-fond-bin-'), 'claude');
  writeFileSync(bin, `#!/bin/bash
sid=; prec=; for a in "$@"; do [ "$prec" = --resume ] && sid=$a; prec=$a; done
printf '%s\\n' "$@" > "${trace}/args"; echo $$ > "${trace}/claude.pid"
for i in $(seq 300); do [ -f "${trace}/go" ] && break; sleep 0.1; done
echo ok > fait.txt; git add -A; git -c user.email=t@t -c user.name=t commit -qm 'ajoute fait.txt'
printf '{"session_id":"%s","total_cost_usd":0,"result":"fini","subtype":"success"}' "$sid"
`);
  chmodSync(bin, 0o755);
  return dirname(bin);
}

/** Lance `cadence run <args>` dans un vrai processus ; rend sa sortie, son code et le temps qu'il a mis à rendre la main. */
const lancer = (repo: string, bin: string, args: string[]) => new Promise<{ sortie: string; code: number | null; ms: number }>((fini) => {
  const debut = Date.now();
  const p = spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', ...args], { cwd: repo, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  void sortieProcessus(p).then((r) => fini({ sortie: r.sortie + r.err, code: r.code, ms: Date.now() - debut })); // L1048 : sur 'close', pas 'exit'
});

describe.concurrent('cadence run --reponse … --fond détache toujours la reprise (L1058)', { timeout: 60_000 }, () => {
  for (const [nom, args] of [['--fond en dernier', (id: string) => ['--reponse', id, 'reprends', '--fond']], ['--fond en premier', (id: string) => ['--fond', '--reponse', id, 'reprends']]] as const) {
    it(`${nom} : la commande rend la main en moins de 5 s pendant que la session reprise tourne, la réponse sans « --fond », le run va au bout`, async () => {
      const { repo, e } = runInterrompu(), trace = dossierTemp('reponse-fond-trace-'), bin = fauxClaudeRepris(trace); // la session attend le fichier go du test (30 s au plus)
      const r = await lancer(repo, bin, args(e.id));
      expect(r.code, r.sortie).toBe(0);
      expect(r.ms, r.sortie).toBeLessThan(RENDU_MS);
      const m = /cadence run (\S+) repris en arrière-plan ; journal : (\S+) ;/.exec(r.sortie);
      expect(m, r.sortie).toBeTruthy();
      expect(m![1]).toBe(e.id);
      expect(m![2]).toBe(join(dirname(repo), '.cadence-run', `fond-${e.id}.log`));

      const pidClaude = await attendre(() => (existsSync(join(trace, 'claude.pid')) ? Number(readFileSync(join(trace, 'claude.pid'), 'utf8')) : undefined), 20_000, 'la session reprise n\'a pas démarré');
      expect(vivant(pidClaude)).toBe(true); // la session tourne encore : la main a été rendue avant sa fin
      const a = readFileSync(join(trace, 'args'), 'utf8').split('\n');
      expect(a).toEqual(expect.arrayContaining(['--resume', e.session]));
      expect(a[a.indexOf('-p') + 1]).toMatch(/Réponse de Sylvain : reprends$/); // « --fond » n'est pas collé au texte
      // 3e revue de L1061 : le run était interrompu ; la reprise --fond le dit à la session comme au premier plan (le run détaché lit l'état sous le
      // verrou repris à la reprise, pas pendant qu'elle le tient encore)
      expect(a[a.indexOf('-p') + 1]).toMatch(/^Ta session a été interrompue \(le processus du run est mort\) : reprends là où tu t'étais arrêté/);

      writeFileSync(join(trace, 'go'), '');
      const finale = await attendre(() => { const x = etats(repo).find((y) => y.id === e.id)!; return x.etat === 'en-cours' ? undefined : x; }, 30_000, 'le run repris n\'a pas fini');
      expect(finale.etat, finale.detail).toBe('integre');
      expect(finale.journal).toBe(m![2]); // --liste lit les causes d'arrêt de la reprise dans ce journal
      expect(readFileSync(m![2], 'utf8')).toContain(`cadence run ${e.id} : integre`);
    });
  }

  it('un run inconnu est refusé avant de se détacher : code 1, aucun journal', async () => {
    const { repo } = runInterrompu();
    const r = await lancer(repo, dossierTemp('reponse-fond-bin-'), ['--reponse', 'inconnu', 'reprends', '--fond']);
    expect(r.code, r.sortie).toBe(1);
    expect(r.sortie).toMatch(/run inconnu : inconnu/);
    expect(existsSync(join(dirname(repo), '.cadence-run', 'fond-inconnu.log'))).toBe(false);
  });
});
