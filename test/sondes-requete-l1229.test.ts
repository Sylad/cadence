// L1229 (suite de L1220, issue #85 du compte pro, défaut Codex rejoué vrai) : une page connectée dont la requête contient « login » sans router
// vers la connexion (`?view=login-history`, `?page=login-logs`, `?login-success`) était prise pour une redirection vers la connexion : alerte
// « session expirée » et code 3 à tort. Seule une vraie route de connexion (la valeur d'une clé de routage, ou la clé seule, est le mot lui-même,
// `?action=login`, `?task=user.login`, `?login`) déclenche l'alerte ; un mot composé (`login-history`) ne la déclenche qu'avec un paramètre de
// retour explicite (`?action=login-form&redirect=%2Fapp`) ou un champ de mot de passe.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classerOuverture, codeSortie, nonMesures, type Rapport } from '../scripts/sondes-interaction.mjs';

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


// Revue de ef42cad (second avis Codex rejoué vrai, puis les deux mineurs de la revue), chaque scénario de la revue en test.
describe('L1229 — revue de ef42cad', () => {
  const u = 'https://h/index.php';

  // Codex 1 (majeur) : session expirée, portail qui renvoie vers `?page=login/index.php` et demande l'adresse d'abord (pas de mot de passe)
  it('majeur 1 : un segment de vue final se lit sans son extension (login/index.php, login/index.html)', () => {
    // la preuve de la revue, mot pour mot : les trois valeurs
    expect(['login/index', 'login/index.php', 'login/index.html'].map((p) => classerOuverture(u, `${u}?page=${p}`)))
      .toEqual(['connexion', 'connexion', 'connexion']);
    for (const q of ['?page=login/index.php', '?page=login/index.html', '?page=login/default.aspx', '?page=login/main.jsp', '?r=site/login/index.php',
      '?page=login.php/index', '?page=login/index.php/', '?page=login%2Findex.php%3Flang%3Dfr', '?page=LOGIN/INDEX.PHP', '?page=user-login/form.xhtml',
      '?page=login/page/index.php', '?task=user.login.form', '?task=login.index', '?page=auth/login.index.php'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'connexion', 3]);
    // l'autre sens : la vue finale ôtée, ce qui reste doit être la route ; une vue seule, ou sous un autre mot, n'en est pas une
    for (const q of ['?page=login/history.php', '?page=history/index.php', '?page=login-history/index.php', '?page=index.php', '?page=/index.php',
      '?page=login/index.php/history', '?view=login.history', '?task=login.history.index', '?page=index/form.php', '?page=login/index.txt',
      '?page=login/indexes.php'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'meme', 0]);
  });

  // Codex 2 (majeur) : commandes sondées, session expirée, `?action=login-required&returnUrl=%3Fpage%3Dorders` (retour relatif, une requête)
  it('majeur 2 : un retour explicite relatif (?page=orders) compte comme l\'absolu', () => {
    // la preuve de la revue : le même retour écrit en entier puis en relatif, depuis la page des commandes
    for (const r of ['index.php?page=orders', '?page=orders'])
      expect([r, classerOuverture(`${u}?page=orders`, `${u}?action=login-required&returnUrl=${encodeURIComponent(r)}`)]).toEqual([r, 'connexion']);
    // la règle du retour relatif, sur un mot qui ne route pas seul (`login-required` route seul, voir mineur 1) : elle tombe si on retire `?…`
    for (const v of ['%3Fpage%3Dorders', '%3Fa', '%20%3Fpage%3Dorders', '%2Fapp%3Fpage%3D2'])
      expect([v, classe(`?view=login-history&next=${v}`)]).toEqual([v, 'connexion']);
    for (const v of ['%3F', 'page%3Dorders', 'orders', '%23top', ''])
      expect([v, classe(`?view=login-history&next=${v}`)]).toEqual([v, 'meme']);
    // le retour relatif seul, sans mot de connexion, ne dit rien
    expect(classe('?returnUrl=%3Fpage%3Dorders')).toBe('meme');
    // un retour déjà porté par la demandée, relatif aussi, ne compte pas
    expect(classerOuverture(`${u}?returnUrl=%3Fpage%3Dorders`, `${u}?returnUrl=%3Fpage%3Dorders&view=login-history`)).toBe('meme');
    // même clé, autre valeur : c'est une paire nouvelle
    expect(classerOuverture(`${u}?returnUrl=%3Fpage%3Dorders`, `${u}?returnUrl=%3Fpage%3Dcart&view=login-history`)).toBe('connexion');
  });

  // Mineur 1 : `index.php?login-required&redirect=dashboard`, sans mot de passe, sortait en code 3 avant le lot et en code 0 après
  it('mineur 1 : sous une clé qui ne se lit que comme un retour, un nom de vue compte (redirect=dashboard, returnTo=home)', () => {
    // la preuve de la revue
    for (const q of ['?login-required&redirect=dashboard', '?action=login-required&returnTo=home'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'connexion', 3]);
    // la règle du nom de vue, sur un mot qui ne route pas seul
    for (const k of ['redirect', 'redir', 'return', 'returnTo', 'return_url', 'goto', 'destination', 'dest', 'came_from', 'after_login', 'next_url',
      'back_to', 'continue_uri', 'forwardPath', 'success_url', 'RedirectTo'])
      expect([k, classe(`?view=login-history&${k}=dashboard`)]).toEqual([k, 'connexion']);
    // une clé qui pagine aussi demande une adresse : le nom ne suffit pas, l'adresse oui
    for (const k of ['next', 'back', 'continue', 'forward', 'nextPage', 'next_link', 'callback', 'service', 'from_page']) {
      expect([k, classe(`?view=login-history&${k}=dashboard`)]).toEqual([k, 'meme']);
      expect([k, classe(`?view=login-history&${k}=%2Fdashboard`)]).toEqual([k, 'connexion']);
    }
    // un nombre ou un drapeau ne nomme rien, même sous `redirect` ; une valeur qui en contient un seulement, si
    for (const v of ['', '%20', '1', '0', '-1', '2.5', '1,5', 'true', 'false', 'yes', 'no', 'on', 'off', 'null', 'TRUE'])
      expect([v, classe(`?view=login-history&redirect=${v}`)]).toEqual([v, 'meme']);
    for (const v of ['dashboard', 'home', 'page2', 'trueblood', 'aW5kZXgucGhw', 'on-call', '2fa'])
      expect([v, classe(`?view=login-history&redirect=${v}`)]).toEqual([v, 'connexion']);
    // une clé qui n'est pas de retour ne compte pas, même avec un nom ou une adresse
    for (const k of ['redirected', 'returned', 'tab', 'goto_x', 'url', 'path', 'to'])
      expect([k, classe(`?view=login-history&${k}=dashboard`), classe(`?view=login-history&${k}=%2Fapp`)]).toEqual([k, 'meme', 'meme']);
    // le retour nommé seul, ou à côté d'un mot qui ne fait que nommer la connexion hors clé de routage, ne suffit pas
    for (const q of ['?redirect=dashboard', '?from=login&redirect=dashboard', '?login=success&returnTo=home', '?view=history&redirect=dashboard'])
      expect([q, classe(q)]).toEqual([q, 'meme']);
  });

  it('mineur 1 : « login-required » est une route à lui seul, sans retour (le portail qui renvoie une session expirée)', () => {
    for (const q of ['?login-required', '?action=login-required', '?action=login_required', '?view=signin-needed', '?page=user-login-required',
      '?action=login-prompt', '?page=auth/login-required.php', '?action=loginrequired'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'connexion', 3]);
    // le suffixe de demande ne fait pas une route d'un autre mot, ni devant le mot
    for (const q of ['?action=password-required', '?view=required', '?page=required-login-history', '?msg=login-required', '?login-required=0',
      '?action=login-requirements', '?page=login-required-history'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'meme', 0]);
  });

  // Mineur 2 : la doc et la carte disaient « au plus un préfixe » quand le motif accepte une suite de préfixes et de suffixes
  it('mineur 2 : une suite de préfixes de portail et de suffixes de vue est une route, et la doc le dit', () => {
    // la preuve de la revue
    for (const q of ['?page=site-admin-user-login', '?view=login-login']) expect([q, classe(q)]).toEqual([q, 'connexion']);
    for (const q of ['?page=my-account-login-form-page', '?page=siteadminuserlogin', '?page=portal_user_sso_login_step2'])
      expect([q, classe(q)]).toEqual([q, 'connexion']);
    // la suite ne contient que des préfixes connus devant et des suffixes connus derrière
    for (const q of ['?page=site-admin-user-login-history', '?page=site-history-login', '?page=login-user', '?page=login-form-logs'])
      expect([q, classe(q)]).toEqual([q, 'meme']);
    const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'sondes-interaction.md'), 'utf8');
    const carte = readFileSync(join(import.meta.dirname, '..', '.cadence', 'carte.md'), 'utf8');
    expect(doc).not.toMatch(/at most a\s+portal\s+prefix/);
    expect(doc).toContain('site-admin-user-login');
    expect(doc).toMatch(/any\s+number\s+of\s+portal\s+prefixes/);
    expect(carte).not.toMatch(/au plus un préfixe de portail/);
    expect(carte).toContain('site-admin-user-login');
  });

  it('le mot de passe ne rend jamais « même page » une adresse qui l\'est sans (requêtes de la revue)', () => {
    const qs = ['', '?page=login/index.php', '?action=login-required', '?view=login-history&returnUrl=%3Fpage%3Dorders', '?view=login-history&redirect=dashboard',
      '?view=login-history&redirect=1', '?view=login-history&next=dashboard', '?page=site-admin-user-login', '?page=orders', '?redirect=dashboard'];
    for (const qa of qs) for (const qb of qs) {
      if (classerOuverture(u + qa, u + qb, true) === 'meme') expect(classerOuverture(u + qa, u + qb, false), `${qa} → ${qb}`).toBe('meme');
    }
  });

  it('la même requête dans la route de fragment suit les mêmes règles', () => {
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?page=login/index.php')).toBe('connexion');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?view=login-history&returnUrl=%3Fpage%3Dorders')).toBe('connexion');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?view=login-history&redirect=dashboard')).toBe('connexion');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?view=login-history&redirect=1')).toBe('meme');
  });
});

// Reste avant intégration, écrit par le lead au plan (.cadence/raf.yaml, lot L1229, note du 2026-12-31) : « ?page=connexion-client,
// ?page=login-2fa et ?page=staff-login doivent alerter (rejoué « meme » sur 9a8b139f9) ». Les trois adresses sont celles de cette note.
describe('L1229 — reste du 31-12 : connexion-client, login-2fa, staff-login alertent', () => {
  const u = 'https://h/index.php';
  // en dur et non relues dans le plan à chaque passage : un lot fini quitte .cadence/raf.yaml pour .cadence/archive/ (relecture, défaut 1)
  const duPlan = ['?page=connexion-client', '?page=login-2fa', '?page=staff-login'];

  it('la preuve du plan : les trois adresses de la note sont des connexions (alerte, code 3), sans champ de mot de passe', () => {
    for (const q of duPlan) expect([q, classe(q), code(classe(q))]).toEqual([q, 'connexion', 3]);
  });

  it('le rapport dit « session expirée » et sort en code 3 pour chacune, pas pour ?view=login-history', () => {
    const rapport = (q: string) => ({ url: u, ouvertures: 1, session: {}, repos: [], parcours: [], controles: [{ nom: 'Filtre', mesure: { sautMax: 0 } }],
      redirections: classe(q) === 'meme' ? [] : [{ demandee: u, vers: u + q, fois: 1, connexion: classe(q) === 'connexion' }] }) as unknown as Rapport;
    for (const q of duPlan) {
      expect(codeSortie(rapport(q)), q).toBe(3);
      expect(nonMesures(rapport(q)).join('\n'), q).toMatch(/une page de connexion — session de --storage-state refusée ou expirée/);
    }
    expect([codeSortie(rapport('?view=login-history')), nonMesures(rapport('?view=login-history'))]).toEqual([0, []]);
  });

  it('formes voisines : autres écritures des trois routes (casse, séparateur, chemin, extension, clé seule, fragment)', () => {
    for (const q of ['?page=Connexion-Client', '?page=connexion_client', '?page=connexionclient', '?r=site/connexion-client', '?page=connexion-client.php',
      '?connexion-client', '?page=connexion-membre', '?page=connexion-utilisateur', '?page=se-connecter-client', '?page=connexion-client-form',
      '?page=LOGIN-2FA', '?page=login_2fa', '?page=login2fa', '?page=login-mfa', '?page=login-otp', '?page=signin-2fa', '?page=login-2fa.php',
      '?login-2fa', '?page=user-login-2fa', '?page=login-two-factor', '?page=login-2fa/index.php',
      '?page=Staff-Login', '?page=staff_login', '?page=stafflogin', '?page=staff-signin', '?page=employee-login', '?page=partner-login',
      '?staff-login', '?page=staff-login.php', '?page=staff-login-form', '?task=staff.login'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'connexion', 3]);
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?page=connexion-client')).toBe('connexion');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?page=login-2fa')).toBe('connexion');
    expect(classerOuverture('https://h/#/app', 'https://h/#/app?page=staff-login')).toBe('connexion');
  });

  it('formes voisines qui ne routent pas : un autre mot à côté, un pluriel de liste, le mot ailleurs que dans une route', () => {
    for (const q of ['?page=connexion-clients', '?page=connexion-client-historique', '?page=historique-connexion-client', '?page=connexions-client',
      '?page=client-connexion-logs', '?page=oauth2-clients', '?page=login-user', '?page=login-client', '?page=sso-admin', '?page=client',
      '?page=login-2fa-settings', '?page=login-2fa-history', '?page=2fa', '?page=2fa-settings', '?page=login-2factor-logs', '?page=login-20',
      '?page=staff-login-history', '?page=staff', '?page=staff-logins', '?page=staff-list', '?page=login-staff', '?page=staffing-login-logs',
      '?msg=staff-login', '?tab=login-2fa', '?from=connexion-client', '?staff-login=1'])
      expect([q, classe(q), code(classe(q))]).toEqual([q, 'meme', 0]);
  });

  it('la paire déjà portée par la page demandée ne compte pas (la page sondée est elle-même ?page=staff-login)', () => {
    for (const q of duPlan) {
      expect(classerOuverture(u + q, u + q)).toBe('meme');
      expect(classerOuverture(u + q, `${u + q}&lang=fr`)).toBe('meme');
      expect(classerOuverture(`${u}?page=orders`, u + q)).toBe('connexion');
    }
  });

  it('le mot de passe ne rend jamais « même page » une adresse qui l\'est sans (requêtes du reste)', () => {
    const qs = ['', ...duPlan, '?page=connexion-clients', '?page=login-2fa-settings', '?page=staff-login-history', '?page=orders'];
    for (const qa of qs) for (const qb of qs) {
      if (classerOuverture(u + qa, u + qb, true) === 'meme') expect(classerOuverture(u + qa, u + qb, false), `${qa} → ${qb}`).toBe('meme');
    }
  });

  it('la doc et la carte nomment les trois routes', () => {
    const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'sondes-interaction.md'), 'utf8');
    const carte = readFileSync(join(import.meta.dirname, '..', '.cadence', 'carte.md'), 'utf8');
    for (const q of duPlan) {
      expect(doc, q).toContain(q.slice('?page='.length));
      expect(carte, q).toContain(q.slice('?page='.length));
    }
  });

  // Relecture du 31-12 (sous-agent neuf, sur 52267b0c3), chaque défaut avec sa preuve.
  it('relecture, défaut 1 : ce fichier ne relit pas le plan, d\'où un lot fini est retiré à l\'archivage', () => {
    const source = readFileSync(join(import.meta.dirname, 'sondes-requete-l1229.test.ts'), 'utf8');
    expect(source).not.toMatch(/'\.cadence', 'raf\.yaml'/);
    expect(duPlan).toHaveLength(3);
  });

  it('relecture, défaut 2 : l\'ordre inverse, l\'étape de vérification, le public français voisin et d\'autres personnels alertent', () => {
    // la preuve de la relecture, mot pour mot : les 13 valeurs rendaient « meme »
    for (const p of ['2fa-login', 'otp-login', 'mfa-login', 'login-verify', 'login-2fa-verify', 'login-two-factor-auth', 'connexion-partenaire',
      'connexion-professionnel', 'connexion-staff', 'connexion-etudiant', 'connexion-espace-client', 'team-login', 'vendor-login'])
      expect([p, classe(`?page=${p}`), code(classe(`?page=${p}`))]).toEqual([p, 'connexion', 3]);
    for (const q of ['?page=connexion-%C3%A9tudiant', '?page=login-verification', '?page=totp_signin', '?page=supplier-login', '?page=connexion-pro'])
      expect([q, classe(q)]).toEqual([q, 'connexion']);
    // les voisins qui ne sont pas la connexion
    for (const q of ['?page=connexion-profil', '?page=connexion-partenaires', '?page=connexion-espace', '?page=espace-client', '?page=team',
      '?page=login-verify-logs', '?page=verify', '?page=2fa-login-history', '?page=teams-login-logs', '?page=vendor-list'])
      expect([q, classe(q)]).toEqual([q, 'meme']);
  });

  it('relecture, défaut 3 : connexion-admin suit sso-admin et login-admin ; une étape après auth, sso ou oauth2 est un réglage', () => {
    // la preuve de la relecture : connexion, meme, meme, connexion, connexion
    expect(['connexion-admin', 'sso-admin', 'login-admin', 'auth-totp', 'auth-2fa'].map((p) => classe(`?page=${p}`)))
      .toEqual(['meme', 'meme', 'meme', 'meme', 'meme']);
    for (const q of ['?page=sso-mfa', '?page=oauth2-otp', '?page=2fa-auth', '?page=authorize-2fa', '?page=se-connecter-admin'])
      expect([q, classe(q)]).toEqual([q, 'meme']);
    // l'étape reste une route après un mot de saisie, même précédé d'un autre mot de connexion
    for (const q of ['?page=sso-login-2fa', '?page=auth/login-2fa', '?page=admin-login-otp']) expect([q, classe(q)]).toEqual([q, 'connexion']);
  });

  it('relecture, défauts 4 et 5 : la doc dit « the same page » ; le commentaire de routeConnexion n\'a plus de ligne collée', () => {
    const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'sondes-interaction.md'), 'utf8');
    const code = readFileSync(join(import.meta.dirname, '..', 'scripts', 'sondes-rapport.mjs'), 'utf8');
    expect(doc).not.toMatch(/stay\s+another\s+page/);
    expect(doc).toMatch(/`oauth2-clients`, which\s+stay\s+the\s+same\s+page/);
    expect(code).not.toMatch(/restent une autre page/);
    // une ligne de commentaire ne porte pas un second « * » de début de ligne en son milieu
    expect(code.split('\n').filter((l) => /^ \* .*\. \* [A-Z]/.test(l))).toEqual([]);
  });
});
