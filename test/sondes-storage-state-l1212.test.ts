// L1212 (issue #85, compte pro) : `cadence sondes <url>` ouvrait la page sans session ; derrière une passerelle à connexion, il mesurait la page de
// connexion. `--storage-state <fichier>` charge l'état Playwright d'un test de connexion dans le contexte du navigateur. Un petit serveur local
// redirige vers /login sans le cookie de session ; la page de l'app montre aussi une valeur du localStorage de l'état.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { classerOuverture, codeSortie, DEFAUTS, formater, lancerNavigateur, refusDuNavigateur, lireEtatSession, lireOptions, main, nonMesures, sonder, type Rapport } from '../scripts/sondes-interaction.mjs';
import { libelleSession } from '../scripts/sondes-options.mjs';
import { tempDir } from './helpers.js';
import { sousTempDir } from './sondes-tmp-l778.js';

const JETON = 'jeton-secret-85';
const RAPIDE = { ...DEFAUTS, charge: 200, repos: 300, attente: 300 };
const page = (titre: string, corps: string) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${titre}</title>
<style>body{font:14px sans-serif;margin:0;padding:16px} label{display:block;padding:6px 0}</style></head><body>${corps}</body></html>`;
const APP = page('App', `<h1>Tableau de bord</h1>
<label><input type="checkbox" id="filtre"> Filtre connecté</label>
<label><input type="checkbox" id="equipe"> <span id="nom">Équipe ?</span></label>
<label><input type="checkbox" id="sortir"> Se déconnecter</label>
<script>
  document.getElementById('nom').textContent = 'Équipe ' + (localStorage.getItem('equipe') ?? 'aucune');
  document.getElementById('sortir').addEventListener('change', () => fetch('/logout'));
</script>`);
const LOGIN = page('Connexion', '<h1>Connexion</h1><label><input type="checkbox"> Se souvenir de moi</label>');
// Revue L1212, défaut 1 : des pages qui réécrivent leur adresse au chargement (routeur, vue écrite dans l'URL) ne sont pas une page de connexion.
const reecrit = (titre: string, vers: string) => page(titre, `<label><input type="checkbox"> ${titre}</label><script>history.replaceState(null, '', ${JSON.stringify(vers)})</script>`);
const PUBLIQUES: Record<string, string> = {
  '/login': LOGIN,
  '/bienvenue': page('Bienvenue', '<label><input type="checkbox"> Rester connecté</label><input type="password" aria-label="Mot de passe">'),
  '/public': reecrit('Carte publique', '/public?vue=1#zoom'),
  '/accueil': reecrit('Accueil public', '/tableau-public'),
};
// pages derrière la session : sans cookie, 302 vers /login, sauf /espace qui renvoie vers /bienvenue (un mot de passe, aucun mot de connexion)
const PRIVEES: Record<string, string> = { '/vue': reecrit('Vue connectée', '/vue?vue=1#carte'), '/': reecrit('Racine connectée', '/tableau') };

let srv: Server;
let base = '';
let dossier = '';
const recu: string[] = [];

beforeAll(async () => {
  srv = createServer((req, res) => {
    const cookie = req.headers.cookie ?? '';
    recu.push(`${req.method} ${req.url} ${cookie.includes(`session=${JETON}`) ? 'connecté' : 'anonyme'}`);
    const chemin = (req.url ?? '/').split('?')[0];
    if (PUBLIQUES[chemin]) return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PUBLIQUES[chemin]);
    if (req.url === '/logout') return void res.writeHead(200, { 'set-cookie': 'session=; Path=/; Max-Age=0' }).end('ok');
    if (!cookie.includes(`session=${JETON}`)) return void res.writeHead(302, { location: chemin === '/espace' ? '/bienvenue' : '/login' }).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PRIVEES[chemin] ?? APP);
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  dossier = tempDir();
});
afterAll(async () => { await new Promise<void>((ok) => srv.close(() => ok())); });

const etat = (cookies: unknown[] = [{ name: 'session', value: JETON, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }]) => ({
  cookies, origins: [{ origin: base, localStorage: [{ name: 'equipe', value: 'Bleue' }] }],
});
const ecrire = (nom: string, contenu: unknown) => {
  const f = join(dossier, nom);
  writeFileSync(f, typeof contenu === 'string' ? contenu : JSON.stringify(contenu));
  return f;
};

describe('L1212 — lecture de --storage-state (sans navigateur)', () => {
  it('l\'option est lue ; vide, elle est refusée', () => {
    expect(lireOptions(['http://h/', '--storage-state', 'etat.json']).storageState).toBe('etat.json');
    expect(lireOptions(['http://h/']).storageState).toBeUndefined();
    expect(() => lireOptions(['http://h/', '--storage-state', ' '])).toThrow(/--storage-state : chemin du fichier d'état attendu/);
  });

  it('un état valide : l\'objet et un résumé sans aucune valeur, cookies expirés comptés', () => {
    const f = ecrire('ok.json', { cookies: [{ name: 's', value: JETON, domain: 'h', path: '/', expires: -1 }, { name: 'v', value: 'x', domain: 'h', path: '/', expires: 1000 }], origins: [] });
    const { etat: e, resume } = lireEtatSession('ok.json', f, 2_000_000);
    expect(e.cookies).toHaveLength(2);
    expect(resume).toEqual({ fichier: 'ok.json', cookies: 2, expires: 1, origines: 0 });
    expect(libelleSession(resume)).toBe('session chargée depuis ok.json (--storage-state) : 2 cookie(s) dont 1 expiré(s), ignoré(s) par le navigateur, 0 origine(s) avec localStorage');
    expect(JSON.stringify(resume)).not.toContain(JETON);
    // origins absent : accepté (Playwright n'en exige pas), rendu vide
    expect(lireEtatSession('c.json', ecrire('c.json', { cookies: [] })).etat.origins).toEqual([]);
    // un cookie qui expire à la seconde même n'est plus envoyé : expiré
    expect(lireEtatSession('b.json', ecrire('b.json', { cookies: [{ name: 'a', value: 'b', url: 'http://h/', expires: 5 }] }), 5000).resume.expires).toBe(1);
  });

  it.each([
    ['absent', () => join(dossier, 'nulle-part.json'), /fichier absent/],
    ['un dossier', () => { const d = join(dossier, 'un-dossier'); mkdirSync(d, { recursive: true }); return d; }, /c'est un dossier, pas un fichier/],
    ['vide', () => ecrire('vide.json', ''), /JSON illisible/],
    ['JSON cassé', () => ecrire('casse.json', '{"cookies": ['), /JSON illisible/],
    ['un tableau', () => ecrire('tableau.json', []), /pas un état de session Playwright, le fichier contient un tableau/],
    ['null', () => ecrire('null.json', 'null'), /le fichier contient null/],
    ['sans cookies', () => ecrire('sans.json', { origins: [] }), /« cookies » est absent/],
    ['cookies objet', () => ecrire('objet.json', { cookies: {} }), /« cookies » est object/],
    ['origins texte', () => ecrire('origins.json', { cookies: [], origins: 'x' }), /« origins » est string/],
    ['cookie sans domaine', () => ecrire('dom.json', { cookies: [{ name: 'a', value: 'b' }] }), /cookies\[0\] n'a pas de domain et path textes \(ou une url\)/],
    // revue L1212, défaut 2 : sans path, Playwright le refusait après le lancement du navigateur, sans nommer le fichier
    ['cookie sans path', () => ecrire('path.json', { cookies: [{ name: 's', value: 'v', domain: '127.0.0.1' }] }), /cookies\[0\] n'a pas de domain et path textes/],
    ['cookie sans domain', () => ecrire('path2.json', { cookies: [{ name: 's', value: 'v', path: '/' }] }), /cookies\[0\] n'a pas de domain et path textes/],
    ['cookie domain vide', () => ecrire('path3.json', { cookies: [{ name: 's', value: 'v', domain: '', path: '' }] }), /cookies\[0\] n'a pas de domain et path textes/],
    ['cookie url et domain', () => ecrire('url1.json', { cookies: [{ name: 's', value: 'v', url: 'http://h/', domain: 'h', path: '/' }] }), /cookies\[0\] a une url et un domain ou un path/],
    ['cookie url invalide', () => ecrire('url2.json', { cookies: [{ name: 's', value: 'v', url: 'pas une url' }] }), /cookies\[0\] a une url qui n'en est pas une/],
    ['cookie expires texte', () => ecrire('exp1.json', { cookies: [{ name: 's', value: 'v', url: 'http://h/', expires: 'demain' }] }), /cookies\[0\] a un expires autre que -1/],
    ['cookie expires infini', () => ecrire('exp2.json', '{"cookies":[{"name":"s","value":"v","url":"http://h/","expires":1e400}]}'), /cookies\[0\] a un expires autre que -1/],
    ['cookie expires 0', () => ecrire('exp3.json', { cookies: [{ name: 's', value: 'v', url: 'http://h/', expires: 0 }] }), /cookies\[0\] a un expires autre que -1/],
    ['cookie sameSite inconnu', () => ecrire('ss.json', { cookies: [{ name: 'a', value: 'b', url: 'http://h/' }, { name: 's', value: 'v', url: 'http://h/', sameSite: 'lax' }] }), /cookies\[1\] a un sameSite autre que Strict, Lax ou None/],
    ['origine qui n\'est pas une adresse', () => ecrire('or2.json', { cookies: [], origins: [{ origin: 'pas une origine', localStorage: [] }] }), /origins\[0\] n'a pas d'origin \(une adresse\)/],
    ['cookie sans valeur', () => ecrire('val.json', { cookies: [{ name: 'a', domain: 'h' }] }), /cookies\[0\]/],
    ['origine sans localStorage', () => ecrire('or.json', { cookies: [], origins: [{ origin: 'http://h' }] }), /origins\[0\] n'a pas d'origin/],
  ])('%s : refusé avec le fichier et la raison', (_nom, fichier, raison) => {
    const f = fichier();
    expect(() => lireEtatSession('donne.json', f)).toThrow(raison);
    expect(() => lireEtatSession('donne.json', f)).toThrow(/^--storage-state donne\.json : .*storageState\(\{ path \}\) de Playwright/);
  });

  it('un cookie complet passe : url seule, ou domain et path ; expires -1 ou positif ; sameSite Strict, Lax ou None', () => {
    const f = ecrire('bons.json', { cookies: [{ name: 'a', value: 'b', url: 'http://h/', expires: -1, sameSite: 'None' },
      { name: 'c', value: 'd', domain: '.h', path: '/', expires: 1.5, sameSite: 'Strict' }, { name: 'e', value: 'f', domain: 'h', path: '/x', sameSite: 'Lax' }] });
    expect(lireEtatSession('bons.json', f).resume.cookies).toBe(3);
  });

  it('second avis de la revue : un JSON cassé ne recopie jamais le texte du fichier (la valeur d\'un cookie) dans le message', () => {
    const cas: Array<[string, RegExp]> = [
      ['{"cookies":[{"name":"session","value":SECRET85,"domain":"localhost"}]}', /JSON illisible \(caractère inattendu, extrait non recopié\)/],
      ['{"cookies":[{"name":"s","value":"SECRET85",}]}', /JSON illisible \(ligne 1, colonne 44\)/],
      ['{\n  "cookies": [\n    {"name": "s", "value": "SECRET85"} x\n]}', /JSON illisible \(ligne 3, colonne 40\)/],
      ['{"cookies":[{"name":"s","value":"SECRET85"', /JSON illisible \(fin du texte inattendue\)/],
      ['   ', /JSON illisible \(texte vide\)/],
    ];
    for (const [texte, raison] of cas) {
      const f = ecrire('fuite.json', texte);
      let message = '';
      try { lireEtatSession('fuite.json', f); } catch (e) { message = (e as Error).message; }
      expect(message).toMatch(raison);
      expect(message).not.toContain('SECRET');
    }
  });

  it.skipIf(process.getuid?.() === 0)('illisible (droits) : refusé, sans parler de fichier absent', () => {
    const f = ecrire('ferme.json', { cookies: [] });
    chmodSync(f, 0o000);
    try {
      expect(() => lireEtatSession('ferme.json', f)).toThrow(/fichier illisible \(EACCES\)/);
    } finally {
      chmodSync(f, 0o600);
    }
  });

  it('cadence sondes : fichier absent ou illisible → message clair sur la sortie d\'erreur, code 2, aucun navigateur lancé', async () => {
    ecrire('casse2.json', '{');
    for (const [f, raison] of [['absent.json', /fichier absent/], ['casse2.json', /JSON illisible/]] as const) {
      const err: string[] = [];
      const out: string[] = [];
      // sans aucun Playwright trouvable : si la lecture n'arrêtait pas tout avant, l'erreur serait « aucun Playwright », pas celle du fichier
      const env = { HOME: dossier, CADENCE_PLAYWRIGHT: join(dossier, 'pas-de-playwright') };
      const code = await main([`${base}/app`, '--storage-state', f], { cwd: dossier, env, out: (l) => out.push(l), err: (l) => err.push(l) });
      expect(code).toBe(2);
      expect(out).toEqual([]);
      expect(err).toHaveLength(1);
      expect(err[0]).toMatch(new RegExp(`^sondes : --storage-state ${f.replace('.', '\\.')} : `));
      expect(err[0]).toMatch(raison);
    }
  });

  it('classerOuverture : même page malgré requête, ancre ou barre finale réécrites ; connexion au mot de l\'hôte, du chemin ou au mot de passe ; ailleurs sinon', () => {
    const app = 'http://h:1/app';
    // revue L1212, défaut 1 : l'app réécrit son adresse au chargement, c'est la même page
    for (const vers of ['http://h:1/app', 'http://h:1/app?vue=1', 'http://h:1/app#carte', 'http://h:1/app/', 'http://h:1/app?vue=1#x'])
      expect(classerOuverture(app, vers), vers).toBe('meme');
    expect(classerOuverture('http://h:1', 'http://h:1/')).toBe('meme');
    expect(classerOuverture('http://h:1/map?z=3', 'http://h:1/map?z=4&lat=2')).toBe('meme');
    // même chemin, une requête nouvelle qui nomme la connexion et un champ de mot de passe (portail à un seul fichier) ; pas si la demandée la
    // portait déjà ; sans le mot de passe, la requête qui ne fait que la nommer ne dit rien (L1217 : `?login=success` d'une page connectée ;
    // L1220 : `?action=login` route vers elle, et compte sans mot de passe)
    expect(classerOuverture('http://h:1/index.php', 'http://h:1/index.php?action=login', true)).toBe('connexion');
    expect(classerOuverture('http://h:1/index.php?action=login', 'http://h:1/index.php?action=login&x=1', true)).toBe('meme');
    // un autre chemin : mot de connexion dans le chemin ou l'hôte, ou un champ de mot de passe
    for (const vers of ['http://h:1/login', 'http://h:1/login?next=/app', 'http://h:1/u/login', 'http://h:1/auth/realms/x', 'http://h:1/oauth2/authorize',
      'https://sso.exemple.fr/', 'https://login.microsoftonline.com/common', 'https://idp.exemple.fr/realms/r/protocol/openid-connect/auth', 'http://h:1/connexion', 'http://h:1/sign-in'])
      expect(classerOuverture(app, vers), vers).toBe('connexion');
    expect(classerOuverture(app, 'http://h:1/bienvenue', true)).toBe('connexion');
    // un autre chemin sans signe : le routeur (`/` → `/tableau`), des mots voisins qui ne sont pas la connexion
    for (const vers of ['http://h:1/tableau', 'http://h:1/author/12', 'http://h:1/connexions', 'http://h:1/blog/loginsight', 'http://h:2/app', 'https://h:1/app'])
      expect(classerOuverture(app, vers), vers).toBe('ailleurs');
    expect(classerOuverture(app, 'http://h:1/tableau', false)).toBe('ailleurs');
    // le mot de passe ne compte pas sur la page demandée elle-même (un formulaire de changement de mot de passe)
    expect(classerOuverture(app, 'http://h:1/app?vue=1', true)).toBe('meme');
  });

  it('rapport : une page ouverte ailleurs sans signe de connexion est une note, jamais « derrière une connexion », jamais une passe partielle', () => {
    const mesure = { sautMax: 0, sautFinal: 0, defilement: [], regions: null };
    const r: Rapport = { url: `${base}/`, largeur: 1440, hauteur: 900, seuil: 1, date: 'd', repos: [], ecrituresBloquees: 0, parcours: [],
      controles: [{ id: '1', nom: 'x', role: 'bascule', liste: false, mesure, constats: [] }], ouvertures: 1, redirections: [{ vers: `${base}/tableau`, fois: 1, connexion: false }] };
    for (const cas of [r, { ...r, session: { fichier: 'etat.json', cookies: 1, expires: 0, origines: 0 } }]) {
      expect(codeSortie(cas)).toBe(0);
      expect(nonMesures(cas)).toEqual([]);
      const texte = formater(cas);
      expect(texte).toContain(`note : page ouverte sur ${base}/tableau et non sur ${base}/ (1 ouverture(s) sur 1), sans signe de page de connexion`);
      expect(texte).not.toMatch(/⚠ page ouverte|refusée ou expirée|une page de connexion :/);
    }
  });

  it('refusDuNavigateur : seule une erreur qui parle de l\'état est attribuée au fichier ; un navigateur fermé reste une passe interrompue', () => {
    const o = { storageState: 'etat.json', session: { fichier: 'etat.json', cookies: 1, expires: 0, origines: 0 } };
    expect(refusDuNavigateur(o, new Error('browser.newContext: Error setting storage state:\nCookie should have a url or a domain/path pair\nCall log:\n  - x')))
      ?.toHaveProperty('message', '--storage-state etat.json : refusé par le navigateur (Error setting storage state: Cookie should have a url or a domain/path pair)');
    expect(refusDuNavigateur(o, new Error('browser.newContext: storageState.cookies[0].httpOnly: expected boolean, got string'))?.message)
      .toBe('--storage-state etat.json : refusé par le navigateur (storageState.cookies[0].httpOnly: expected boolean, got string)');
    expect(refusDuNavigateur(o, new Error('browser.newContext: Target page, context or browser has been closed'))).toBeUndefined();
    expect(refusDuNavigateur(o, new Error('browser.newContext: Protocol error (Target.createBrowserContext): Browser closed.'))).toBeUndefined();
  });

  it('rapport : avec la session, une page ouverte ailleurs rend la passe partielle (3) ; sans la session, une ligne ⚠ et le code inchangé', () => {
    const mesure = { sautMax: 0, sautFinal: 0, defilement: [], regions: null };
    const r: Rapport = { url: `${base}/app`, largeur: 1440, hauteur: 900, seuil: 1, date: 'd', repos: [], ecrituresBloquees: 0, parcours: [],
      controles: [{ id: '1', nom: 'Se souvenir de moi', role: 'bascule', liste: false, mesure, constats: [] }],
      ouvertures: 2, redirections: [{ vers: `${base}/login`, fois: 1, connexion: true }] };
    expect(codeSortie(r)).toBe(0);
    expect(nonMesures(r)).toEqual([]);
    expect(formater(r)).toContain(`⚠ page ouverte sur ${base}/login et non sur ${base}/app (1 ouverture(s) sur 2), une page de connexion : c'est elle qui a été sondée`);
    const avec = { ...r, session: { fichier: 'etat.json', cookies: 1, expires: 0, origines: 0 } };
    expect(codeSortie(avec)).toBe(3);
    expect(nonMesures(avec)).toEqual([`page ouverte sur ${base}/login et non sur ${base}/app (1 ouverture(s) sur 2), une page de connexion — session de --storage-state refusée ou expirée ? ce qui y a été mesuré n'est pas la page demandée`]);
    expect(formater(avec)).toContain('passe partielle');
    expect(formater(avec).split('\n')[1]).toBe('session chargée depuis etat.json (--storage-state) : 1 cookie(s), 0 origine(s) avec localStorage');
    // aucune redirection : la session ne change ni le code ni les non-mesurés
    expect(codeSortie({ ...avec, redirections: [] })).toBe(0);
  });
});

const { rendu: lance } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
afterAll(async () => { await lance?.fermer(); });
const noms = (r: Rapport) => r.controles.map((c) => c.nom);

describe.skipIf(!lance)('L1212 — page derrière une connexion (navigateur réel, serveur local)', () => {
  it('sans --storage-state : comportement inchangé, la page de connexion est sondée (code 0), la redirection est dite', async () => {
    const r = await sonder(lance!.navigateur, `${base}/app`, RAPIDE, []);
    expect(noms(r)).toEqual(['Se souvenir de moi']);
    expect(r.session).toBeUndefined();
    expect(r.redirections).toEqual([{ vers: `${base}/login`, fois: 1, connexion: true }]);
    expect(codeSortie(r)).toBe(0);
    expect(formater(r)).toContain(`⚠ page ouverte sur ${base}/login et non sur ${base}/app (1 ouverture(s) sur 1), une page de connexion`);
  }, 60000);

  it('avec --storage-state : la page est mesurée connectée, localStorage compris ; ni la valeur du cookie ni celle du localStorage dans le rapport', async () => {
    ecrire('etat.json', etat());
    const lignes: string[] = [];
    const sortie = join(dossier, 'r.json');
    // les cases sont balayées, sauf « Se déconnecter » (--max 2) : la session reste ouverte toute la passe
    const code = await main([`${base}/app`, '--storage-state', 'etat.json', '--max', '2', '--charge', '200', '--repos', '300', '--attente', '300', '--json', sortie],
      { cwd: dossier, env: process.env, out: (l) => lignes.push(l), err: (l) => lignes.push(l) });
    const r = JSON.parse(readFileSync(sortie, 'utf8')) as Rapport;
    expect(noms(r)).toEqual(['Filtre connecté', 'Équipe Bleue']);
    expect(r.redirections).toEqual([]);
    expect(r.session).toEqual({ fichier: 'etat.json', cookies: 1, expires: 0, origines: 1 });
    expect(lignes.join('\n')).toContain('session chargée depuis etat.json (--storage-state) : 1 cookie(s), 1 origine(s) avec localStorage');
    expect(code).toBe(0);
    for (const texte of [lignes.join('\n'), readFileSync(sortie, 'utf8')]) {
      expect(texte).not.toContain(JETON);
      expect(texte).not.toContain('"localStorage"'); // l'état lui-même n'est pas recopié (la valeur « Bleue » n'est que dans le nom mesuré)
    }
  }, 60000);

  it('l\'état est lu une fois : le fichier changé puis retiré avant la passe ne change rien à la session chargée', async () => {
    const f = ecrire('etat-une-fois.json', etat());
    const { etat: e, resume } = lireEtatSession('etat-une-fois.json', f);
    writeFileSync(f, JSON.stringify(etat([])));
    rmSync(f);
    const r = await sonder(lance!.navigateur, `${base}/app`, { ...RAPIDE, max: 2, etatSession: e, session: resume }, []);
    expect(noms(r)).toEqual(['Filtre connecté', 'Équipe Bleue']);
    expect(r.redirections).toEqual([]);
  }, 60000);

  it('une session expirée (cookie refusé) : la page de connexion est sondée, la passe est partielle (code 3), jamais « aucun constat » seul', async () => {
    const { etat: e, resume } = lireEtatSession('perime.json', ecrire('perime.json', etat([{ name: 'session', value: 'perime', domain: '127.0.0.1', path: '/' }])));
    const r = await sonder(lance!.navigateur, `${base}/app`, { ...RAPIDE, etatSession: e, session: resume }, []);
    expect(noms(r)).toEqual(['Se souvenir de moi']);
    expect(codeSortie(r)).toBe(3);
    expect(formater(r)).toContain('session de --storage-state refusée ou expirée ?');
  }, 60000);

  it('revue L1212, défaut 1 (scénario rejoué) : connecté, l\'app réécrit son adresse (/vue → /vue?vue=1#carte) : code 0, aucune redirection', async () => {
    ecrire('etat-vue.json', etat());
    const lignes: string[] = [];
    const code = await main([`${base}/vue`, '--storage-state', 'etat-vue.json', '--charge', '300', '--repos', '300', '--attente', '300', '--json', 'vue.json'],
      { cwd: dossier, env: process.env, out: (l) => lignes.push(l), err: (l) => lignes.push(l) });
    const r = JSON.parse(readFileSync(join(dossier, 'vue.json'), 'utf8')) as Rapport;
    expect(noms(r)).toEqual(['Vue connectée']);
    expect(r.redirections).toEqual([]);
    expect(lignes.join('\n')).not.toMatch(/refusée ou expirée|page ouverte sur/);
    expect(code).toBe(0);
  }, 60000);

  it('connecté, le routeur réécrit / en /tableau : la page est sondée, une note, code 0 (pas « session refusée »)', async () => {
    const { etat: e, resume } = lireEtatSession('etat-racine.json', ecrire('etat-racine.json', etat()));
    const r = await sonder(lance!.navigateur, `${base}/`, { ...RAPIDE, etatSession: e, session: resume }, []);
    expect(noms(r)).toEqual(['Racine connectée']);
    expect(r.redirections).toEqual([{ vers: `${base}/tableau`, fois: 1, connexion: false }]);
    expect(codeSortie(r)).toBe(0);
    expect(formater(r)).toContain(`note : page ouverte sur ${base}/tableau et non sur ${base}/ (1 ouverture(s) sur 1), sans signe de page de connexion`);
  }, 60000);

  it('sans --storage-state, une page publique qui réécrit son adresse : rien sur une requête ou une ancre, une note neutre sur un autre chemin, jamais « derrière une connexion »', async () => {
    const vue = await sonder(lance!.navigateur, `${base}/public`, RAPIDE, []);
    expect(noms(vue)).toEqual(['Carte publique']);
    expect(vue.redirections).toEqual([]);
    expect(formater(vue)).not.toMatch(/page ouverte sur/);
    const accueil = await sonder(lance!.navigateur, `${base}/accueil`, RAPIDE, []);
    expect(accueil.redirections).toEqual([{ vers: `${base}/tableau-public`, fois: 1, connexion: false }]);
    expect(codeSortie(accueil)).toBe(0);
    expect(formater(accueil)).not.toMatch(/⚠|connexion :|derrière une connexion/);
  }, 60000);

  it('une passerelle sans mot de connexion dans l\'adresse mais avec un champ de mot de passe (/espace → /bienvenue) : vue comme connexion', async () => {
    const sans = await sonder(lance!.navigateur, `${base}/espace`, RAPIDE, []);
    expect(sans.redirections).toEqual([{ vers: `${base}/bienvenue`, fois: 1, connexion: true }]);
    expect(codeSortie(sans)).toBe(0);
    expect(formater(sans)).toContain(`⚠ page ouverte sur ${base}/bienvenue et non sur ${base}/espace (1 ouverture(s) sur 1), une page de connexion`);
    const { etat: e, resume } = lireEtatSession('perime2.json', ecrire('perime2.json', etat([{ name: 'session', value: 'perime', domain: '127.0.0.1', path: '/' }])));
    const avec = await sonder(lance!.navigateur, `${base}/espace`, { ...RAPIDE, etatSession: e, session: resume }, []);
    expect(codeSortie(avec)).toBe(3);
  }, 60000);

  it('revue L1212, défaut 2 : un état que le navigateur refuse (lecture contournée) nomme le fichier et la raison, sans journal d\'appels', async () => {
    const etatSession = { cookies: [{ name: 's', value: JETON, domain: '127.0.0.1' }], origins: [] };
    const session = { fichier: 'main.json', cookies: 1, expires: 0, origines: 0 };
    await expect(sonder(lance!.navigateur, `${base}/app`, { ...RAPIDE, etatSession, session }, []))
      .rejects.toThrow(/^--storage-state main\.json : refusé par le navigateur \(Error setting storage state: Cookie should have a url or a domain\/path pair\)$/);
    // la passe refusée est fermée : une passe suivante sur le même navigateur part
    const r = await sonder(lance!.navigateur, `${base}/login`, RAPIDE, []);
    expect(noms(r)).toEqual(['Se souvenir de moi']);
  }, 60000);

  it('cadence sondes : un champ que la lecture ne vérifie pas et que le navigateur refuse (httpOnly texte) → fichier et raison, code 2, aucune valeur', async () => {
    ecrire('httponly.json', { cookies: [{ name: 'session', value: JETON, domain: '127.0.0.1', path: '/', httpOnly: 'oui' }] });
    const err: string[] = [];
    const out: string[] = [];
    const code = await main([`${base}/app`, '--storage-state', 'httponly.json', '--charge', '200'], { cwd: dossier, env: process.env, out: (l) => out.push(l), err: (l) => err.push(l) });
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err).toEqual([`sondes : --storage-state httponly.json : refusé par le navigateur (storageState.cookies[0].httpOnly: expected boolean, got string) : rien n'est sondé, non vérifié`]);
  }, 60000);

  it('une session perdue en cours de passe (un clic qui déconnecte) : la réouverture suivante est vue ailleurs, passe partielle', async () => {
    const { etat: e, resume } = lireEtatSession('etat2.json', ecrire('etat2.json', etat()));
    // le balayage clique « Se déconnecter » (GET /logout, permis par la garde, qui efface le cookie) ; le parcours rouvre la page
    const r = await sonder(lance!.navigateur, `${base}/app`, { ...RAPIDE, etatSession: e, session: resume }, [{ nom: 'rouvrir', etapes: [{ type: 'attendre', ms: 10 }] }]);
    expect(noms(r)).toEqual(['Filtre connecté', 'Équipe Bleue', 'Se déconnecter']);
    expect(r.ouvertures).toBe(2);
    expect(r.redirections).toEqual([{ vers: `${base}/login`, fois: 1, connexion: true }]);
    expect(codeSortie(r)).toBe(3);
    expect(recu).toContain('GET /logout connecté');
  }, 60000);
});
