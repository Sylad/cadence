// L1075 : « bench statut » compare chaque unité installée du minuteur à celle de v2/systeme/ (vécu du 05-12 : le dépôt jouait « bench cible »,
// l'unité installée encore « bench complet », sans que rien ne le dise). Aucun sudo : le dossier d'installation vient de CADENCE_UNITES_SYSTEMD.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bench } from '../src/bench/cli.js';
import { ENV_UNITES, lignesUnites } from '../src/bench/unites.js';
import { tourBancLines } from '../../src/lead/bench-tour.js';
import { dossierTemp } from './temp.js';

const SERVICE = '[Unit]\nDescription=banc\n\n[Service]\nExecStart=/usr/bin/cadence2 bench cible\n';
const TIMER = '[Timer]\nOnCalendar=Sat *-*-* 10:00:00\n';

/** Un dépôt avec v2/systeme/ (service, timer, installeur) et un dossier d'installation vide. */
function depot(): { repo: string; dest: string; env: NodeJS.ProcessEnv } {
  const repo = dossierTemp('unites-'), dest = join(repo, 'etc');
  mkdirSync(join(repo, 'v2', 'systeme'), { recursive: true }); mkdirSync(dest);
  writeFileSync(join(repo, 'v2', 'systeme', 'cadence-banc.service'), SERVICE);
  writeFileSync(join(repo, 'v2', 'systeme', 'cadence-banc.timer'), TIMER);
  writeFileSync(join(repo, 'v2', 'systeme', 'installer.sh'), '#!/usr/bin/env bash\n');
  return { repo, dest, env: { [ENV_UNITES]: dest } };
}
const installer = (repo: string) => `bash ${join(repo, 'v2', 'systeme', 'installer.sh')}`;

describe('bench statut : unités du minuteur installées contre v2/systeme/ (L1075)', () => {
  it('identiques : aucune ligne', () => {
    const { repo, dest, env } = depot();
    for (const f of ['cadence-banc.service', 'cadence-banc.timer']) copyFileSync(join(repo, 'v2', 'systeme', f), join(dest, f));
    expect(lignesUnites(repo, env)).toEqual([]);
  });

  it('différente : une ligne ⚠ qui nomme le fichier, la première ligne qui diffère et la commande d\'installation', () => {
    const { repo, dest, env } = depot();
    writeFileSync(join(dest, 'cadence-banc.service'), SERVICE.replace('bench cible', 'bench complet'));
    copyFileSync(join(repo, 'v2', 'systeme', 'cadence-banc.timer'), join(dest, 'cadence-banc.timer'));
    expect(lignesUnites(repo, env)).toEqual([
      `⚠ minuteur du banc : ${join(dest, 'cadence-banc.service')} diffère de v2/systeme/cadence-banc.service dès la ligne 5 (installé « ExecStart=/usr/bin/cadence2 bench complet », dépôt « ExecStart=/usr/bin/cadence2 bench cible ») ; réinstaller : ${installer(repo)}`,
    ]);
  });

  it('différente par une ligne en plus : la ligne manquante se dit « fin du fichier »', () => {
    const { repo, dest, env } = depot();
    copyFileSync(join(repo, 'v2', 'systeme', 'cadence-banc.service'), join(dest, 'cadence-banc.service'));
    writeFileSync(join(dest, 'cadence-banc.timer'), `${TIMER}Persistent=true\n`);
    expect(lignesUnites(repo, env)).toEqual([
      `⚠ minuteur du banc : ${join(dest, 'cadence-banc.timer')} diffère de v2/systeme/cadence-banc.timer dès la ligne 3 (installé « Persistent=true », dépôt fin du fichier) ; réinstaller : ${installer(repo)}`,
    ]);
  });

  it('absente : une ligne d\'info, sans ⚠ (le hook de démarrage ne garde que les ⚠)', () => {
    const { repo, dest, env } = depot();
    copyFileSync(join(repo, 'v2', 'systeme', 'cadence-banc.timer'), join(dest, 'cadence-banc.timer'));
    expect(lignesUnites(repo, env)).toEqual([`ℹ minuteur du banc non installé (${join(dest, 'cadence-banc.service')} absent) ; pour l'installer : ${installer(repo)}`]);
  });

  it('bench statut écrit la ligne ⚠, et le tour du lead la reprend', async () => {
    const { repo, dest, env } = depot();
    writeFileSync(join(dest, 'cadence-banc.service'), SERVICE.replace('bench cible', 'bench complet'));
    writeFileSync(join(dest, 'cadence-banc.timer'), TIMER);
    const r = dossierTemp('unites-banc-'), sortie: string[] = [];
    const rc = await bench(['statut'], { cwd: r, env: { ...env, BENCH_ROOT: r, HOME: r }, now: () => new Date('2026-12-07T10:00:00Z'), out: (x) => sortie.push(x), err: (x) => sortie.push(x) }, repo);
    expect(rc).toBe(0);
    const avert = sortie.filter((l) => l.includes('minuteur du banc'));
    expect(avert).toHaveLength(1);
    expect(avert[0]).toMatch(/^⚠ minuteur du banc : .*cadence-banc\.service diffère .* dès la ligne 5 .*réinstaller : bash .*installer\.sh$/);
    mkdirSync(join(repo, 'v2', 'bin'), { recursive: true }); mkdirSync(join(repo, 'v2', 'dist'), { recursive: true });
    writeFileSync(join(repo, 'v2', 'bin', 'cadence2.js'), ''); writeFileSync(join(repo, 'v2', 'dist', 'cli.js'), '');
    expect(tourBancLines([repo], {}, () => ({ code: 0, sortie: sortie.join('\n') })).some((l) => l.includes('minuteur du banc') && l.includes('diffère'))).toBe(true);
  });

  it('les unités du dépôt sont bien celles que copie l\'installeur, vers le dossier par défaut', () => {
    const sh = readFileSync(join(import.meta.dirname, '..', 'systeme', 'installer.sh'), 'utf8');
    expect(sh).toContain('cp "$D/cadence-banc.service" "$D/cadence-banc.timer" /etc/systemd/system/');
  });
});
