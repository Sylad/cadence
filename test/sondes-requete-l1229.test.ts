// L1229 (suite de L1220, issue #85 du compte pro, défaut Codex rejoué vrai) : une page connectée dont la requête contient « login » sans router
// vers la connexion (`?view=login-history`, `?page=login-logs`, `?login-success`) était prise pour une redirection vers la connexion : alerte
// « session expirée » et code 3 à tort. Seule une vraie route de connexion (la valeur d'une clé de routage, ou la clé seule, est le mot lui-même,
// `?action=login`, `?task=user.login`, `?login`) déclenche l'alerte ; un mot composé (`login-history`) ne la déclenche qu'avec un paramètre de
// retour explicite (`?action=login-form&redirect=%2Fapp`) ou un champ de mot de passe.
import { describe, expect, it } from 'vitest';
import { classerOuverture, codeSortie, type Rapport } from '../scripts/sondes-interaction.mjs';

const code = (k: string) => codeSortie({ session: {}, repos: [], parcours: [], controles: [{ nom: 'Filtre', mesure: { sautMax: 0 } }],
  redirections: k === 'meme' ? [] : [{ connexion: k === 'connexion' }] } as unknown as Rapport);
const classe = (q: string, mdp = false) => classerOuverture('https://h/index.php', `https://h/index.php${q}`, mdp);

describe('L1229 — classerOuverture : « login » dans la requête n\'est pas une route de connexion', () => {
  it('les 5 URL : trois pages connectées (code 0), la route de L1220 (code 3), le succès de L1217 (code 0)', () => {
    const cas: [string, string, number][] = [
      ['?view=login-history', 'meme', 0],
      ['?page=login-logs', 'meme', 0],
      ['?login-success', 'meme', 0],
      ['?action=login', 'connexion', 3],
      ['?login=success', 'meme', 0],
    ];
    for (const [q, attendu, c] of cas) expect([q, classe(q), code(classe(q))]).toEqual([q, attendu, c]);
  });

  it('un mot composé ou dérivé, sous une clé de routage ou seul, reste la même page', () => {
    for (const q of ['?view=login_history', '?page=loginlogs', '?action=login-audit', '?tab=login-history', '?mode=sso-settings',
      '?module=auth-logs', '?view=login.history', '?page=login/history', '?signin-history', '?login_success=1', '?login-success=', '?auth-ok',
      '?view=login%2Dhistory', '?r=admin/login-logs', '?page=oauth2-clients'])
      expect(classe(q), q).toBe('meme');
  });

  it('une vraie route de connexion reste une connexion : le mot entier, ou le dernier segment d\'un chemin, extension ôtée', () => {
    for (const q of ['?action=login', '?view=LOGIN', '?task=user.login', '?r=site/login', '?page=login.php', '?page=/login/', '?act=sso',
      '?action=log-in', '?module=Login', '?page=signin', '?_task=login', '?option=com_users&view=login', '?login', '?signin=',
      '?mode=oauth2', '?do=authorize', '?page=se-connecter'])
      expect(classe(q), q).toBe('connexion');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?view=login-history')).toBe('meme');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?view=login')).toBe('connexion');
  });

  it('un mot composé avec un paramètre de retour explicite (redirect, returnUrl, next…) est une connexion', () => {
    for (const q of ['?action=login-form&redirect=%2Findex.php', '?view=login_page&returnUrl=%2Fapp', '?login-required&next=%2Fapp',
      '?page=signin-step1&ReturnTo=x', '?action=login-form&redirect_uri=https%3A%2F%2Fh%2F'])
      expect(classe(q), q).toBe('connexion');
    // le retour seul, ou à côté d'un mot qui ne route pas, ne suffit pas
    for (const q of ['?redirect=%2Flogin', '?next=%2Fapp', '?from=login&next=%2Fapp', '?login=success&redirect=%2Fapp', '?view=history&next=%2Fapp'])
      expect(classe(q), q).toBe('meme');
    // un retour déjà porté par la demandée ne compte pas
    expect(classerOuverture('https://h/index.php?next=%2Fapp', 'https://h/index.php?next=%2Fapp&view=login-history')).toBe('meme');
  });

  it('avec un champ de mot de passe, une requête qui nomme la connexion reste une connexion', () => {
    for (const q of ['?view=login-history', '?login-success', '?page=login-logs']) expect(classe(q, true), q).toBe('connexion');
  });

  it('le mot de passe ne rend jamais « même page » une adresse qui l\'est sans', () => {
    const qs = ['', '?view=login-history', '?login-success', '?action=login', '?action=login-form&next=%2F', '?next=%2F', '?view=login-history&next=%2F'];
    for (const qa of qs) for (const qb of qs) {
      const a = `https://h/index.php${qa}`;
      const b = `https://h/index.php${qb}`;
      if (classerOuverture(a, b, true) === 'meme') expect(classerOuverture(a, b, false), `${a} → ${b}`).toBe('meme');
    }
  });
});
