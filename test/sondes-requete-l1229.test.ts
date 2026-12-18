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
      '?page=signin-history&ReturnTo=%2Fx', '?action=login-form&redirect_uri=https%3A%2F%2Fh%2F'])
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
    const qs = ['', '?view=login-history', '?login-success', '?action=login', '?action=login-form&next=%2F', '?next=%2F', '?view=login-history&next=%2F',
      '?view=login-history&next=2', '?action=dologin', '?page=login.xhtml', '?route=%2Flogin%3Flang%3Dfr', '?view=login-history&backUrl=%2Fapp'];
    for (const qa of qs) for (const qb of qs) {
      const a = `https://h/index.php${qa}`;
      const b = `https://h/index.php${qb}`;
      if (classerOuverture(a, b, true) === 'meme') expect(classerOuverture(a, b, false), `${a} → ${b}`).toBe('meme');
    }
  });

  // Revue de dd1081d, second avis Codex, défaut 1 (majeur) : `?page=login.xhtml` et `?route=%2Flogin%3Flang%3Dfr` donnaient « même page »
  it('revue, défaut majeur 1 : toute extension de page web, et la requête ou l\'ancre d\'une valeur chemin, sont ôtées', () => {
    for (const q of ['?page=login.xhtml', '?page=login.jsp', '?page=login.jspx', '?page=login.jsf', '?page=login.faces', '?page=login.shtml',
      '?page=login.phtml', '?page=login.cfm', '?page=login.asp', '?page=login.ashx', '?page=login.py', '?page=login.php5', '?page=login.XHTML',
      '?route=%2Flogin', '?route=%2Flogin%3Flang%3Dfr', '?route=%2Flogin%23top', '?route=%2Flogin%3Bjsessionid%3Dabc', '?route=%2Flogin%2F%3Fx%3D1',
      '?r=https%3A%2F%2Fh%2Flogin%3Fnext%3D%252Fapp', '?login.xhtml'])
      expect([q, classe(q)]).toEqual([q, 'connexion']);
    // l'extension n'est ôtée que si c'en est une : un nom pointé qui ne finit pas par le mot, ou une requête qui le nomme seulement, restent la page
    for (const q of ['?view=login.history', '?page=login.logs', '?page=history.xhtml', '?route=%2Fhistory%3Ffrom%3Dlogin',
      '?route=%2Fapp%23login', '?page=login-history.xhtml', '?route=%2Flogin-logs%3Flang%3Dfr'])
      expect([q, classe(q)]).toEqual([q, 'meme']);
  });

  // Revue, second avis Codex, défaut 2 (majeur) : `returnUri`, `return_uri`, `backUrl` n'étaient pas des paramètres de retour
  it('revue, défaut majeur 2 : les clés de retour se lisent par famille (redirect, return, back, next, continue, goto…) et suffixe', () => {
    for (const k of ['returnUrl', 'returnUri', 'return_uri', 'backUrl', 'back', 'back_to', 'redirect_url', 'redirectUri', 'redir', 'ReturnPath',
      'continue_url', 'nextPage', 'goto_url', 'destination', 'dest', 'came_from', 'forward', 'forwardUrl', 'success_url', 'after_login', 'from_url',
      'return-to', 'RETURN_URI', '_returnUrl', 'callback_url', 'service'])
      expect([k, classe(`?view=login-history&${k}=%2Fapp`)]).toEqual([k, 'connexion']);
    // le scénario de la revue : `login-form`, route seule depuis le défaut mineur 1, l'est aussi avec son retour
    expect(classe('?action=login-form&return_uri=%2Fapp')).toBe('connexion');
    // une clé qui ne dit pas où revenir, même proche, ne compte pas
    for (const k of ['returned', 'backup', 'nextgen', 'url', 'sort', 'from', 'redirected', 'state', 'lang'])
      expect([k, classe(`?view=login-history&${k}=%2Fapp`)]).toEqual([k, 'meme']);
  });

  // Revue Claude, défaut 1 (mineur) : `?task=user_login`, `?page=account-login`, `?r=login/index` donnaient « même page »
  it('revue, défaut mineur 1 : le mot avec un préfixe de portail (user_, account-…) ou un suffixe de vue (-form, _page, /index) est une route', () => {
    for (const q of ['?task=user_login', '?page=account-login', '?r=login/index', '?r=site/login/index', '?view=login-form', '?view=login_page',
      '?action=dologin', '?page=userlogin', '?view=loginform', '?page=member-login-form', '?page=admin_login', '?task=users.login_form',
      '?page=signin-step1', '?page=login/default/', '?mode=sso_login', '?page=customer-signin.xhtml'])
      expect([q, classe(q)]).toEqual([q, 'connexion']);
    // un autre mot à côté (historique, journal, réglages, dernier…) n'est pas une route ; un préfixe en suffixe non plus (`sso-admin`)
    for (const q of ['?page=last-login', '?page=login-history', '?page=failed_logins', '?page=sso-admin', '?page=login/history', '?page=history/index',
      '?page=user-settings', '?page=loginlogs', '?page=form-login-logs', '?page=index', '?r=admin/login-logs', '?page=user_login_history'])
      expect([q, classe(q)]).toEqual([q, 'meme']);
  });

  // Revue Claude, défaut 2 (mineur) : `?view=login-history&next=2` donnait « connexion » (une pagination n'est pas un retour)
  it('revue, défaut mineur 2 : un paramètre de retour ne compte que si sa valeur est une adresse', () => {
    for (const v of ['2', '10', 'abc', 'eyJwYWdlIjoyfQ', 'true', '-1', '2.5'])
      expect([v, classe(`?view=login-history&next=${v}`)]).toEqual([v, 'meme']);
    for (const v of ['%2F', '%2Fapp', 'https%3A%2F%2Fh%2Fapp', 'app%2Fliste', 'index.php', 'index.php%3Fa%3D1', '.%2Fapp', '%2F%2Fh%2Fapp'])
      expect([v, classe(`?view=login-history&next=${v}`)]).toEqual([v, 'connexion']);
    // la même pagination ne rend pas « connexion » une vraie route (déjà une route seule)
    expect(classe('?action=login&next=2')).toBe('connexion');
  });
});

