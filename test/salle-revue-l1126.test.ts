// L1126, revue 77674431 : une adresse mal encodée n'arrête pas le serveur de la salle ; un run fini sans intégration ne montre pas « Intégré ✓ » ;
// « Intégré » n'est jamais coché avant que le run soit intégré ; une résolution de conflit reste dans l'étape où le run se trouve.
import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { existsSync, globSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chaineDuRun, runDeEtat, type EtatBrut } from '../src/salle/salle-etapes.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { trouverSalle } from '../src/salle/salle-config.js';
import { etapeDeSujet } from '../scripts/etapes-du-run.mjs';
import { tempDir } from './helpers.js';
import { etatRun, projet } from './salle-helpers.js';

const MAINTENANT = new Date();
const avant = (min: number) => new Date(MAINTENANT.getTime() - min * 60_000).toISOString();
const etat = (o: Partial<EtatBrut> = {}): EtatBrut => ({ id: 'r', repo: '/x/projet', lot: 'L1', etat: 'en-cours', debut: avant(30), ...o });
const signaux = { vivant: true, dernier: MAINTENANT.toISOString(), maintenant: MAINTENANT, bloqueApresMin: 20, machine: 'm' };
const chaine = (e: EtatBrut) => runDeEtat(e, signaux)!.etapes.map((x) => [x.nom, x.etat]);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });

/** Une requête brute (le chemin part tel quel, sans normalisation de fetch) : le code rendu, ou l'erreur de connexion. */
const brut = (url: string, chemin: string) => new Promise<number | string>((ok) => {
  const u = new URL(url);
  request({ host: u.hostname, port: u.port, path: chemin }, (r) => { r.resume(); ok(r.statusCode ?? 0); }).on('error', (x) => ok(x.message)).end();
});

describe('L1126 revue (1) : une adresse mal encodée ne fait pas tomber le serveur', () => {
  it('GET /%E0 : 404 ; le serveur répond encore ensuite, et un fichier de la page bien encodé est toujours servi', async () => {
    const d = realpathSync(tempDir());
    const s = serveurSalle({ config: trouverSalle([d]), dossiers: [d], projets: [], env: process.env });
    const url = await s.ecouter(0);
    fermer.push(s.fermer);
    expect(await brut(url, '/%E0')).toBe(404);
    expect(await brut(url, '/%E0%A4%A')).toBe(404);
    expect(await brut(url, '/vue')).toBe(200);
    expect(await brut(url, '/salle%2Ecss')).toBe(200); // un échappement valide reste décodé
  });
});

describe('L1126 revue (2) : un run non intégré ne s’affiche jamais intégré', () => {
  const notees = [{ nom: 'session', depuis: avant(25) }, { nom: 'porte', depuis: avant(10) }, { nom: 'fin', depuis: avant(5) }];

  it('fini-sans-integration : pas d’étape « Intégré » ; un run intégré garde « Intégré ✓ »', () => {
    const sans = runDeEtat(etat({ etat: 'fini-sans-integration', sans_integration: true, etapes: notees }), signaux)!;
    expect(sans.statut).toBe('fini');
    expect(sans.etapes.map((x) => [x.nom, x.etat])).toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'fait']]);
    expect(sans.etape).toBe('Porte');
    const integre = [...notees.slice(0, 2), { nom: 'integration', depuis: avant(8) }, notees[2]!];
    expect(chaine(etat({ etat: 'integre', integre: 'abc1234', etapes: integre }))).toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'fait'], ['Intégré', 'fait']]);
  });

  it('en vol avec --sans-integration : la chaîne s’arrête à la porte ; sans l’option, « Intégré » est à venir', () => {
    const vol = [{ nom: 'session', depuis: avant(5) }];
    expect(chaine(etat({ sans_integration: true, etapes: vol }))).toEqual([['Lancé', 'fait'], ['Session', 'actif'], ['Porte', 'avenir']]);
    expect(chaine(etat({ etapes: vol }))).toEqual([['Lancé', 'fait'], ['Session', 'actif'], ['Porte', 'avenir'], ['Intégré', 'avenir']]);
  });

  it('porte rejouée après une intégration refusée (la cible a avancé) : « Intégré » redevient à venir, pas coché', () => {
    const etapes = [{ nom: 'session', depuis: avant(25) }, { nom: 'porte', depuis: avant(20) }, { nom: 'integration', depuis: avant(15) }, { nom: 'porte', depuis: avant(10) }];
    expect(chaineDuRun(etat({ etapes }), 'vol').etapes.map((x) => [x.nom, x.etat])).toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'actif'], ['Intégré', 'avenir']]);
    // une revue déjà passée, porte rejouée sur ses corrections : la revue reste cochée
    const revue = [...etapes.slice(0, 2), { nom: 'revue', depuis: avant(12) }, { nom: 'porte', depuis: avant(10) }];
    expect(chaineDuRun(etat({ etapes: revue, boucle: {} }), 'vol').etapes.map((x) => [x.nom, x.etat]))
      .toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'actif'], ['Revue', 'fait'], ['Intégré', 'avenir']]);
  });
});

describe('L1126 revue (4) : la résolution d’un conflit au rebase reste dans l’étape du run', () => {
  const conflit = 'résolution du conflit au rebase';
  it('après l’intégration : intégration ; avant toute porte : session ; après une fin notée : la dernière étape avant la fin', () => {
    expect(etapeDeSujet(conflit, { etapes: [{ nom: 'session', depuis: '' }, { nom: 'porte', depuis: '' }, { nom: 'integration', depuis: '' }] })).toBe('integration');
    expect(etapeDeSujet(conflit, { etapes: [{ nom: 'session', depuis: '' }] })).toBe('session');
    expect(etapeDeSujet(conflit, { etapes: [] })).toBe('session');
    expect(etapeDeSujet(conflit, {})).toBe('session');
    expect(etapeDeSujet(conflit, { etapes: [{ nom: 'porte', depuis: '' }, { nom: 'integration', depuis: '' }, { nom: 'fin', depuis: '' }] })).toBe('integration');
    // les autres sujets ne dépendent pas des étapes notées
    const apres = { etapes: [{ nom: 'integration', depuis: '' }] };
    expect([etapeDeSujet(undefined, apres), etapeDeSujet('correction après porte rouge', apres), etapeDeSujet('revue de la boucle', apres), etapeDeSujet('QA après livraison', apres)])
      .toEqual(['session', 'session', 'revue', 'qa']);
  });
});

/** Le Chrome sans tête de la machine (comme test/salle-l1126.test.ts) ; aucun : le test est sauté. */
const CHROME = process.env.CADENCE_CHROME ?? globSync(join(process.env.HOME ?? '', '.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell')).sort().at(-1);
const dom = (url: string, largeur: number): Promise<string> => new Promise((ok, ko) => {
  execFile(CHROME!, ['--headless', '--no-sandbox', '--hide-scrollbars', '--virtual-time-budget=4000', `--window-size=${largeur},1600`, '--dump-dom', url],
    { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 }, (e, out) => (e ? ko(e) : ok(out)));
});

describe.skipIf(!CHROME || !existsSync(CHROME))('L1126 revue (2) à l’écran : un run fini sans intégration n’a ni éclair ni magenta', () => {
  it('à 390 px : le run intégré garde ⚡ ; le run fini sans intégration a ✓ et la classe « sans » (gris)', async () => {
    const p = realpathSync(tempDir()), a = projet(p, 'api-clients');
    const fin = [{ nom: 'session', depuis: avant(40) }, { nom: 'porte', depuis: avant(20) }];
    etatRun(p, { id: 'i', repo: a, lot: 'T-1', etat: 'integre', integre: 'abc1234', debut: avant(60), etapes: [...fin, { nom: 'integration', depuis: avant(15) }, { nom: 'fin', depuis: avant(10) }] });
    etatRun(p, { id: 's', repo: a, lot: 'T-2', etat: 'fini-sans-integration', sans_integration: true, debut: avant(50), etapes: [...fin, { nom: 'fin', depuis: avant(12) }] });
    const s = serveurSalle({ config: trouverSalle([p]), dossiers: [p], projets: [a], env: process.env });
    const url = await s.ecouter(0);
    fermer.push(s.fermer);
    const html = await dom(`${url}?mesure`, 390); // ?mesure : la page ne garde pas le flux ouvert, Chrome rend le DOM
    const ligne = (id: string) => new RegExp(`<li class="([^"]*)" data-run="locale/${id}"[^>]*><span class="av"[^>]*>([^<]*)</span>`).exec(html)?.slice(1);
    expect(ligne('i')).toEqual([expect.not.stringContaining('sans'), '⚡']);
    expect(ligne('s')).toEqual([expect.stringMatching(/\blr fini sans\b/), '✓']);
    expect(ligne('i')![0]).toMatch(/\blr fini\b/);
  }, 90_000);
});
