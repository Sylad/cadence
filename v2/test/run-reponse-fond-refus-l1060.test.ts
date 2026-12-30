import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, fichierVerrou, type Etat } from '../src/run/run.js';
import { debutProcessus } from '../src/verrou.js';
import { commite, depot, fauxClaude, poserTranscript, sortieProcessus } from './run-outils.js';
import { dossierTemp } from './temp.js';

// L1060 (revue de L1058, 04-12) : « cadence run --reponse <id> "…" --fond » sur un run intégré, clos ou refusé au lancement (L1057) répondait
// « repris en arrière-plan », code 0, et le refus n'allait qu'au journal. L'état est lu avant de se détacher : refus au premier plan, code 1, l'état dit,
// aucun journal ouvert, rien de détaché. Mesure : 0 « repris » pour un run qui ne reprend pas.
const FOND = join(import.meta.dirname, 'fond');

/** Le fichier d'état du seul run de `repo`. */
const fichierEtat = (repo: string) => { const d = join(dirname(repo), '.cadence-run'); return join(d, readdirSync(d).find((f) => f.endsWith('.json'))!); };

/** Un run intégré (la session commite, la porte passe). */
function runIntegre(): { repo: string; e: Etat } {
  const repo = depot();
  const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')]), out: () => {}, attendre: null });
  expect(e.etat).toBe('integre');
  return { repo, e };
}

/** Un run tué pendant sa première session : l'état du lancement (en-cours) reste sur disque, son worktree aussi, aucun processus ne le tient. */
function runInterrompu(): { repo: string; e: Etat } {
  const repo = depot();
  let photo = '';
  executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([() => { photo = fichierEtat(repo); copyFileSync(photo, `${photo}.vu`); }]), out: () => {}, attendre: null });
  copyFileSync(`${photo}.vu`, photo);
  poserTranscript(JSON.parse(readFileSync(photo, 'utf8')) as Etat); // L1307
  return { repo, e: JSON.parse(readFileSync(photo, 'utf8')) as Etat };
}

const modifier = (e: Etat, m: Partial<Etat> & Record<string, unknown>) => writeFileSync(e.fichier, JSON.stringify({ ...JSON.parse(readFileSync(e.fichier, 'utf8')), ...m }, null, 1));

/** `cadence run --reponse <id> reprends --fond` dans un vrai processus ; un claude qui échoue s'il était appelé (rien ne doit partir). */
const reprendreAuFond = (repo: string, id: string) => new Promise<{ sortie: string; err: string; code: number | null }>((fini) => {
  const bin = dossierTemp('reponse-fond-refus-bin-');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude appelé" >&2; exit 3\n', { mode: 0o755 });
  const p = spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', '--reponse', id, 'reprends', '--fond'],
    { cwd: repo, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  void sortieProcessus(p).then(({ sortie, err, code }) => fini({ sortie, err, code })); // L1048 : sur 'close', pas 'exit'
});

/** Le refus attendu : code 1, l'état dit en erreur, 0 « repris », aucun journal ouvert, l'état du run inchangé. */
async function refuse(repo: string, e: Etat, motif: RegExp): Promise<void> {
  const avant = readFileSync(e.fichier, 'utf8');
  const r = await reprendreAuFond(repo, e.id), tout = r.sortie + r.err;
  expect(r.code, tout).toBe(1);
  expect(r.err, tout).toMatch(motif);
  expect(tout).not.toMatch(/repris en arrière-plan/);
  expect(existsSync(join(dirname(repo), '.cadence-run', `fond-${e.id}.log`)), tout).toBe(false);
  expect(readFileSync(e.fichier, 'utf8')).toBe(avant);
}

describe('cadence run --reponse … --fond refuse au premier plan un run qui ne reprendrait pas (L1060)', { timeout: 60_000 }, () => {
  it('un run intégré : « déjà intégré », code 1', async () => {
    const { repo, e } = runIntegre();
    await refuse(repo, e, new RegExp(`${e.id} est déjà intégré : rien à reprendre, aucune reprise lancée`));
  });

  it('un run clos (--clore) : « clos » avec sa date, code 1', async () => {
    const { repo, e } = runInterrompu();
    modifier(e, { etat: 'porte-rouge', clos: { date: '2026-12-03T10:00:00.000Z', cible: 'x', tete: 'y', integre: false, archives: [] } });
    await refuse(repo, e, new RegExp(`${e.id} est clos \\(--clore\\) le 2026-12-03 : .*aucune reprise lancée`));
  });

  it('un run refusé au lancement (L1057, environnement périmé) : « n\'a lancé aucune session », code 1', async () => {
    const { repo, e } = runInterrompu();
    modifier(e, { etat: 'environnement-perime', perime_au_lancement: true, cout_usd: 0 });
    await refuse(repo, e, new RegExp(`${e.id} n'a lancé aucune session \\(environnement périmé au lancement, L1057\\) : rien à reprendre`));
  });

  it('un run rendu environnement-perime à la porte et toujours périmé : relu au premier plan, refusé, code 1', async () => {
    const { repo, e } = runInterrompu();
    writeFileSync(join(e.worktree, '.nvmrc'), '1\n'); // aucun Node 1 : périmé avant tout npm ci
    modifier(e, { etat: 'environnement-perime' });
    const r = await reprendreAuFond(repo, e.id), tout = r.sortie + r.err;
    expect(r.code, tout).toBe(1);
    expect(r.err).toMatch(/environnement toujours périmé : aucune session lancée/);
    expect(r.err).toContain(`puis : cadence run --reponse ${e.id} 'reprends' --fond`); // L1061 : citée pour le shell, --fond gardé
    expect(tout).not.toMatch(/repris en arrière-plan|claude appelé/);
    expect(existsSync(join(dirname(repo), '.cadence-run', `fond-${e.id}.log`))).toBe(false);
  });

  for (const [role, motif] of [
    ['session', (id: string, pid: number) => new RegExp(`une session de ${id} tourne déjà \\(processus ${pid}\\) : aucune reprise lancée ; attends sa fin, ou kill ${pid}`)],
    ['attente', (id: string, pid: number) => new RegExp(`le processus ${pid} attend la remise à zéro du quota de ${id} .*aucune reprise lancée ; pour reprendre maintenant : kill ${pid}`)],
  ] as const) {
    it(`un run tenu par un processus vivant (${role}) : refusé, le processus dit, code 1, le porteur intact`, async () => {
      const { repo, e } = runInterrompu();
      const porteur = spawn('sleep', ['60']), pid = porteur.pid!;
      try {
        const verrou = JSON.stringify({ pid, start: debutProcessus(pid), role, depuis: new Date().toISOString() });
        writeFileSync(fichierVerrou(e.fichier), verrou);
        await refuse(repo, e, motif(e.id, pid));
        expect(readFileSync(fichierVerrou(e.fichier), 'utf8')).toBe(verrou);
        expect(porteur.exitCode).toBeNull();
      } finally { porteur.kill(); }
    });
  }
});
