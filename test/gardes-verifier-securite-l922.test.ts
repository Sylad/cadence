import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { verifierGardes } from '../src/gardes/verifier.js';
import { commandesAudit, lireAudit, readSecurite, tourSecuriteLines, type Lanceur } from '../src/gardes/securite.js';
import { gitRepo, tempDir } from './helpers.js';

// L922/t9 (S6) : la vérification des gardes installées ; L922/t10 (L16) : les failles des dépendances ; L922/t11 (S4) : la ligne de connexion du tour.
function machine(settings: string | null, avecCadence = true) {
  const cfg = tempDir();
  if (settings !== null) writeFileSync(join(cfg, 'settings.json'), settings);
  const bin = tempDir();
  if (avecCadence) {
    writeFileSync(join(bin, 'cadence'), '#!/bin/sh\n');
    chmodSync(join(bin, 'cadence'), 0o755);
  }
  return { CLAUDE_CONFIG_DIR: cfg, PATH: bin, CADENCE_HOME: tempDir() };
}
const SAIN = JSON.stringify({ enabledPlugins: { 'cadence@cadence': true }, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '300000', CADENCE_MAX_SESSIONS: '5' } });
const niveaux = (dir: string, env: NodeJS.ProcessEnv) => verifierGardes(dir, env).filter((c) => c.niveau === 'warn').map((c) => c.texte);

describe('L922/t9 — cadence init --verifier', () => {
  it('une machine saine : aucun ⚠, code 0 ; les gardes éteintes se lisent', async () => {
    const dir = tempDir();
    const env = machine(SAIN);
    expect(verifierGardes(dir, env)).toContainEqual({ niveau: 'info', texte: 'gardes : aucune active (aucune clé gardes: avec « on » dans cadence.yaml)' });
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  processus: on\n  arret: on\n  heure: off\n  compactage: on\n  modeleAgents: on\n  connexion: on\n');
    expect(niveaux(dir, env)).toEqual([]);
    const out: string[] = [];
    const { initCadence } = await import('../src/cli.js');
    expect(await initCadence(['--verifier'], { cwd: dir, env, out: (l) => out.push(l), err: () => {}, now: () => new Date() })).toBe(0);
    expect(out).toContain('✓ greffon cadence activé (cadence@cadence)');
    expect(out).toContain('· gardes : processus on · arret on · heure off · compactage on · modeleAgents on · connexion on');
    expect(out.some((l) => l.startsWith('· proposé'))).toBe(false);
  });

  it('un settings.json tronqué, un greffon coupé, cadence absent du PATH : un ⚠ chacun, code 1', async () => {
    const dir = tempDir();
    expect(niveaux(dir, machine('{"enabledPlugins": {"cadence@cad'))).toEqual([
      expect.stringMatching(/réglages de Claude Code illisibles : .*settings\.json \(32 octets, tronqué \?\)/),
      expect.stringMatching(/greffon cadence activé dans aucun réglage/),
    ]);
    expect(niveaux(dir, machine(JSON.stringify({ enabledPlugins: { 'cadence@cadence': false } })))).toEqual([expect.stringMatching(/activé dans aucun réglage/)]);
    expect(niveaux(dir, machine(null))).toEqual([expect.stringMatching(/activé dans aucun réglage/)]);
    expect(niveaux(dir, machine(SAIN, false))).toEqual([expect.stringMatching(/cadence absent du PATH/)]);
    const out: string[] = [];
    const { initCadence } = await import('../src/cli.js');
    const vide = machine('{}');
    expect(await initCadence(['--verifier'], { cwd: dir, env: vide, out: (l) => out.push(l), err: () => {}, now: () => new Date() })).toBe(1);
    expect(out.filter((l) => l.startsWith('⚠'))).toHaveLength(1);
    // l'env proposé (H10, H11) se dit sans compter comme un défaut
    expect(out).toContain(`· proposé : « "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "300000" » dans l'env de ${join(vide.CLAUDE_CONFIG_DIR, 'settings.json')}`);
  });
});

describe('L922/t10 — failles des dépendances', () => {
  const audit = (critical: number, high: number) => JSON.stringify({ metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high, critical, total: 1 + high + critical } } });

  it('la clé securite: et la commande par défaut selon le gestionnaire de paquets', () => {
    const dir = tempDir();
    const f = join(dir, 'cadence.yaml');
    expect(readSecurite(f)).toEqual({ absente: true });
    expect(commandesAudit(dir, {})).toBeNull();
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
    expect(commandesAudit(dir, {})).toEqual({ toutes: 'pnpm audit --json', production: 'pnpm audit --json --prod' });
    writeFileSync(join(dir, 'package-lock.json'), '{}');
    expect(commandesAudit(dir, {})).toEqual({ toutes: 'npm audit --json', production: 'npm audit --json --omit=dev' });
    expect(commandesAudit(dir, { commande: 'mon-audit' })).toEqual({ toutes: 'mon-audit' });
    writeFileSync(f, 'securite: off\n');
    expect(readSecurite(f)).toEqual({ off: true });
    writeFileSync(f, 'securite: on\n');
    expect(readSecurite(f)).toEqual({});
    writeFileSync(f, 'securite:\n  jours: 0\n');
    expect(() => readSecurite(f)).toThrow(/securite\.jours/);
    writeFileSync(f, 'securite:\n  outil: npm\n');
    expect(() => readSecurite(f)).toThrow(/securite\.outil inconnu/);
    expect(lireAudit(audit(2, 3))).toEqual({ critique: 2, haute: 3 });
    expect(lireAudit('pas du json')).toBeNull();
  });

  it('relève chaque semaine, retient le relevé, dit les ⚠ et l\'âge d\'une critique de production', () => {
    const p = tempDir();
    writeFileSync(join(p, 'package-lock.json'), '{}');
    writeFileSync(join(p, 'cadence.yaml'), 'securite: on\n');
    const env = { CADENCE_HOME: tempDir() };
    const appels: string[] = [];
    const lanceur = (prod: string, toutes: string): Lanceur => (c) => { appels.push(c); return { sortie: c.includes('omit=dev') ? prod : toutes }; };
    const j1 = new Date('2026-12-01T09:00:00Z');
    const l1 = tourSecuriteLines([p], null, env, j1, lanceur(audit(1, 0), audit(1, 4)));
    expect(appels).toEqual(['npm audit --json', 'npm audit --json --omit=dev']);
    expect(l1).toEqual([expect.stringMatching(/^⚠ failles : \S+ · 1 critique, 4 haute \(production : 1 critique, 0 haute\) · critique en production depuis le 01-12 · relevé du 01-12 \(npm audit --json\)$/)]);
    // trois jours plus tard : pas de nouvel audit, le relevé retenu parle
    const l2 = tourSecuriteLines([p], null, env, new Date('2026-12-04T09:00:00Z'), lanceur(audit(0, 0), audit(0, 0)));
    expect(appels).toHaveLength(2);
    expect(l2).toEqual(l1);
    // huit jours plus tard : rejoué ; la critique est toujours là, son âge passe 7 jours
    const l3 = tourSecuriteLines([p], null, env, new Date('2026-12-09T09:00:00Z'), lanceur(audit(1, 0), audit(1, 0)));
    expect(appels).toHaveLength(4);
    expect(l3[0]).toMatch(/critique en production depuis le 01-12 \(8 j, au-delà de 7 j\)/);
    // tout corrigé : plus de ligne
    expect(tourSecuriteLines([p], null, env, new Date('2026-12-17T09:00:00Z'), lanceur(audit(0, 0), audit(0, 0)))).toEqual([]);
    expect(JSON.parse(readFileSync(join(env.CADENCE_HOME, 'securite.json'), 'utf8'))[p].toutes).toEqual({ critique: 0, haute: 0 });
  });

  it('un audit illisible le dit ; securite: off, aucun gestionnaire ou CADENCE_SECURITE=off : aucun audit', () => {
    const p = tempDir();
    writeFileSync(join(p, 'package-lock.json'), '{}');
    writeFileSync(join(p, 'cadence.yaml'), 'securite: on\n');
    const appels: string[] = [];
    const lanceur: Lanceur = (c) => { appels.push(c); return { sortie: 'npm ERR! network' }; };
    expect(tourSecuriteLines([p], null, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([expect.stringMatching(/relevé impossible \(npm audit --json : sortie non lue/)]);
    expect(tourSecuriteLines([p], null, { CADENCE_HOME: tempDir(), CADENCE_SECURITE: 'off' }, new Date(), lanceur)).toEqual([]);
    writeFileSync(join(p, 'cadence.yaml'), 'securite: off\n');
    expect(tourSecuriteLines([p], null, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([]);
    const sansGestionnaire = tempDir();
    writeFileSync(join(sansGestionnaire, 'cadence.yaml'), 'securite: on\n');
    expect(tourSecuriteLines([sansGestionnaire], null, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([]);
    expect(appels).toHaveLength(1);
  });

  it('revue L922/t13 : sans clé securite: au projet ni au dossier du lead, aucun audit (réseau) ; la clé du lead vaut pour ses projets, celle du projet prime', () => {
    const lead = tempDir();
    const p = join(lead, 'app');
    mkdirSync(p);
    writeFileSync(join(p, 'package-lock.json'), '{}');
    const appels: string[] = [];
    const lanceur: Lanceur = (c) => { appels.push(c); return { sortie: JSON.stringify({ metadata: { vulnerabilities: { high: 1, critical: 0 } } }) }; };
    expect(tourSecuriteLines([p], lead, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([]);
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [app]\n');
    expect(tourSecuriteLines([p], lead, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([]);
    expect(appels).toEqual([]); // ni clé au projet, ni clé au dossier du lead : rien ne part sur le réseau
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [app]\nsecurite:\n  commande: audit-du-lead\n');
    expect(tourSecuriteLines([p], lead, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([expect.stringMatching(/⚠ failles : app · 0 critique, 1 haute .*\(audit-du-lead\)/)]);
    writeFileSync(join(p, 'cadence.yaml'), 'securite: off\n');
    expect(tourSecuriteLines([p], lead, { CADENCE_HOME: tempDir() }, new Date(), lanceur)).toEqual([]);
    expect(appels).toEqual(['audit-du-lead']);
  });
});

describe('L922 — les lignes de lead tour : gardes débranchées, run rendu pour la connexion, failles, rythme', () => {
  it('un dossier où cadence init a posé les gardes voit chaque ⚠ au premier lead tour', async () => {
    const lead = tempDir();
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\ngardes:\n  processus: on\n');
    const app = gitRepo(lead);
    const raf = (...a: string[]) => run(a, { cwd: app, env: { RAF_TODAY: '2026-12-10' }, out: () => {}, err: () => {}, now: () => new Date('2026-12-10T10:00:00') });
    await raf('init', '--project', 'app', '--no-hook');
    writeFileSync(join(app, 'cadence.yaml'), 'securite:\n  commande: mon-audit\n');
    execFileSync('git', ['add', '.'], { cwd: app, stdio: 'ignore' });
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'plan'], { cwd: app, stdio: 'ignore' });
    const env = { ...machine('{"enabledPl'), RAF_TODAY: '2026-12-10' };
    const now = new Date(2026, 11, 10, 12, 0);
    writeFileSync(join(env.CADENCE_HOME, 'securite.json'), JSON.stringify({ [app]: { date: now.toISOString(), commande: 'mon-audit', toutes: { critique: 0, haute: 2 } } }));
    writeFileSync(join(env.CADENCE_HOME, 'hud-quota.json'), JSON.stringify({ window: 'seven_day', percent: 90, resetsAt: new Date(2026, 11, 12, 9).toISOString(), at: now.getTime() }));
    mkdirSync(join(lead, '.cadence-run'));
    writeFileSync(join(lead, '.cadence-run', 'depot-1.json'), JSON.stringify({ id: '20261210-1', repo: app, etat: 'connexion', demande: 'x' }));
    const out: string[] = [];
    await run(['lead', 'tour'], { cwd: lead, env, out: (l) => out.push(l), err: () => {}, now: () => now });
    const texte = out.join('\n');
    expect(texte).toMatch(/⚠ gardes : réglages de Claude Code illisibles .*\(cadence init --verifier\)/);
    expect(texte).toMatch(/⚠ gardes : greffon cadence activé dans aucun réglage/);
    expect(texte).toMatch(/⚠ connexion : run depot 20261210-1 rendu sans session, Claude Code déconnecté/);
    expect(texte).toMatch(/⚠ failles : depot · 0 critique, 2 haute · relevé du 10-12 \(mon-audit\)/);
    expect(texte).toMatch(/⚠ rythme du quota : 90 %/);
    // sans gardes: au dossier, la vérification ne parle pas
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\n');
    const sans: string[] = [];
    await run(['lead', 'tour'], { cwd: lead, env, out: (l) => sans.push(l), err: () => {}, now: () => now });
    expect(sans.join('\n')).not.toMatch(/⚠ gardes/);
  });
});
