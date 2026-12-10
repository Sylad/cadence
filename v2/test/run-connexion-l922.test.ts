// L922/t11 (S4) : cadence run vérifie la connexion de Claude Code avant d'ouvrir la session. Une connexion perdue rend le run en état « connexion »,
// sans worktree, sans branche, sans session, 0 $, avec le geste ; un CLI absent ou une sortie non reconnue ne bloquent jamais un run.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { etatListe } from '../src/run/clore.js';
import { verifierConnexion, connexionActive } from '../../scripts/connexion-run.mjs';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const deconnecte = () => ({ ok: false as const, raison: '« claude auth status » : Not logged in · Please run /login' });
/** Un dépôt dont le cadence.yaml demande la vérification (opt-in, revue L922/t13), commité. */
function depotVerifie(valeur = 'on'): string {
  const repo = depot();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\ngardes:\n  connexion: ${valeur}\n`);
  git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', valeur);
  return repo;
}

describe('L922/t11 — la vérification de la connexion', () => {
  it('reconnaît un CLI déconnecté (texte ou JSON), laisse passer un CLI connecté, absent ou à la sortie inconnue', () => {
    const lancer = (code: number, sortie: string) => () => ({ code, sortie });
    expect(verifierConnexion({ lancer: lancer(1, 'Not logged in. Please run /login') })).toMatchObject({ ok: false, raison: expect.stringMatching(/Not logged in/) });
    expect(verifierConnexion({ lancer: lancer(0, '{"loggedIn": false}') })).toMatchObject({ ok: false });
    expect(verifierConnexion({ lancer: lancer(1, 'OAuth token has expired') })).toMatchObject({ ok: false });
    expect(verifierConnexion({ lancer: lancer(0, '{"loggedIn": true, "authMethod": "claude.ai"}') })).toEqual({ ok: true });
    expect(verifierConnexion({ lancer: lancer(127, 'sh: claude: not found') })).toEqual({ ok: true, note: expect.stringMatching(/non vérifiée .* sort en 127/) });
    expect(verifierConnexion({ lancer: lancer(1, 'error: unknown command auth') })).toEqual({ ok: true, note: expect.stringMatching(/non vérifiée/) });
  });

  it('retient une réussite 6 h, jamais un échec', () => {
    const cache = join(dossierTemp('cnx-'), 'connexion.json');
    let n = 0;
    const lancer = (sortie: string, code = 0) => () => { n++; return { code, sortie }; };
    expect(verifierConnexion({ cache, maintenant: 0, lancer: lancer('ok') }).ok).toBe(true);
    expect(verifierConnexion({ cache, maintenant: 5 * 3600_000, lancer: lancer('Not logged in', 1) }).ok).toBe(true);
    expect(n).toBe(1);
    expect(verifierConnexion({ cache, maintenant: 7 * 3600_000, lancer: lancer('Not logged in', 1) }).ok).toBe(false);
    expect(n).toBe(2);
    expect(verifierConnexion({ cache, maintenant: 7 * 3600_000 + 1, lancer: lancer('Not logged in', 1) }).ok).toBe(false);
    expect(n).toBe(3);
  });

  it('revue L922/t13 : opt-in, seule gardes.connexion: on l\'allume ; un projet sans clé gardes: suit son dossier de lead', () => {
    const repo = depot();
    expect(connexionActive(repo)).toBe(false); // un cadence.yaml sans clé gardes:
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\ngardes:\n  connexion: off\n');
    expect(connexionActive(repo)).toBe(false);
    writeFileSync(join(repo, 'cadence.yaml'), 'gardes:\n  heure: on\n');
    expect(connexionActive(repo)).toBe(false);
    writeFileSync(join(repo, 'cadence.yaml'), 'gardes: { connexion: on }\n');
    expect(connexionActive(repo)).toBe(true);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: x\ngardes:\n  processus: on\n  connexion: on\n');
    expect(connexionActive(repo)).toBe(true);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: x\n');
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'priority: [projet]\ngardes:\n  connexion: on\n');
    expect(connexionActive(repo)).toBe(true);
  });
});

describe('L922/t11 — cadence run rendu pour la connexion', () => {
  it('connexion perdue : état « connexion », ni worktree ni branche ni session, 0 $, le geste dit ; --reponse refusé', () => {
    const repo = depotVerifie();
    const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const o = io();
    const e = executerRun({ repo, demande: 'ajoute fait.txt', exec: fauxClaude([commite('fait.txt')], appels), connexion: deconnecte, out: o.out });
    expect(e.etat).toBe('connexion');
    expect(appels).toHaveLength(0);
    expect(existsSync(e.worktree)).toBe(false);
    expect(git(repo, 'branch', '--list', `cadence/run-${e.id}`)).toBe('');
    expect(e.cout_usd).toBe(0);
    expect(o.l.join('\n')).toMatch(new RegExp(`cadence run ${e.id} : connexion · 0 s · 0\\.00 \\$\\nconnexion de Claude Code perdue : « claude auth status » : Not logged in .* se reconnecter`));
    const sauve = JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
    expect(sauve.etat).toBe('connexion');
    expect(dirname(e.fichier)).toBe(join(dirname(repo), '.cadence-run'));
    expect(() => repondreRun(e.id, repo, 'reprends', { out: () => {} })).toThrow(/n'a lancé aucune session \(connexion de Claude Code perdue/);
    expect(etatListe(sauve)).toEqual({ etat: expect.stringMatching(/^connexion \(L922 : aucune session lancée, ni worktree ni branche ; se reconnecter/) });
  });

  it('connexion là : le run part comme avant ; sans gardes.connexion: on (clé absente ou off), la vérification n\'est pas jouée', () => {
    const repo = depotVerifie();
    const ok = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), connexion: () => ({ ok: true }), out: () => {} });
    expect(ok.etat).toBe('integre');
    for (const eteint of [depot(), depotVerifie('off')]) {
      let jouee = false;
      const e = executerRun({ repo: eteint, demande: 'x', exec: fauxClaude([commite('fait.txt')]), connexion: () => { jouee = true; return deconnecte(); }, out: () => {} });
      expect(jouee).toBe(false);
      expect(e.etat).toBe('integre');
    }
  });

  it('un CLI qu\'on ne sait pas lire : le run part, la note le dit', () => {
    const repo = depotVerifie();
    const o = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), connexion: () => ({ ok: true, note: 'connexion non vérifiée (« claude auth status » sort en 1)' }), out: o.out });
    expect(e.etat).toBe('integre');
    expect(o.l).toContain('cadence run : connexion non vérifiée (« claude auth status » sort en 1)');
  });
});
