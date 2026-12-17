// L1217 (suite de L1212, issue #85 du compte pro) : deux défauts rejoués vrais de classerOuverture (scripts/sondes-rapport.mjs).
// 1) une app à routage par fragment, session expirée : #/dashboard → #/login était classé « même page » (code 0, le formulaire de connexion
//    sondé à la place de l'app) ; 2) une page connectée qui ajoute ?login=success était classée « connexion » (code 3, fausse alerte).
// Un serveur local sert les deux pages ; la session se lit à un cookie httpOnly, que seul le serveur voit.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { classerOuverture, codeSortie, DEFAUTS, formater, lancerNavigateur, lireEtatSession, sonder, type Rapport } from '../scripts/sondes-interaction.mjs';
import { tempDir } from './helpers.js';
import { sousTempDir } from './sondes-tmp-l778.js';

const JETON = 'jeton-l1217';
const RAPIDE = { ...DEFAUTS, charge: 400, repos: 300, attente: 300 };
const page = (titre: string, corps: string) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${titre}</title>
<style>body{font:14px sans-serif;margin:0;padding:16px} label{display:block;padding:6px 0}</style></head><body>${corps}</body></html>`;
// une app à routage par fragment : sa garde de routes demande /api/moi ; sans session, elle va à #/login et montre le formulaire
const SPA = page('SPA', `<div id="vue"></div><script>
  const montrer = () => {
    const vue = document.getElementById('vue');
    vue.innerHTML = location.hash.startsWith('#/login')
      ? '<h1>Connexion</h1><label><input type="checkbox"> Se souvenir de moi</label><input type="password" aria-label="Mot de passe">'
      : '<h1>Tableau</h1><label><input type="checkbox"> Filtre connecté</label>';
  };
  window.addEventListener('hashchange', montrer);
  fetch('/api/moi').then((r) => { if (r.status === 401) location.hash = '#/login'; else montrer(); });
</script>`);
// une page connectée qui écrit le succès de la connexion dans son adresse (?login=success)
const BIENVENUE = page('Accueil connecté', `<label><input type="checkbox"> Filtre connecté</label>
<script>history.replaceState(null, '', location.pathname + '?login=success')</script>`);

let srv: Server;
let base = '';
let dossier = '';

beforeAll(async () => {
  srv = createServer((req, res) => {
    const connecte = (req.headers.cookie ?? '').includes(`session=${JETON}`);
    const chemin = (req.url ?? '/').split('?')[0];
    if (chemin === '/api/moi') return void res.writeHead(connecte ? 200 : 401, { 'content-type': 'application/json' }).end('{}');
    if (chemin === '/spa') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(SPA);
    if (chemin === '/accueil') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(BIENVENUE);
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  dossier = tempDir();
});
afterAll(async () => { await new Promise<void>((ok) => srv.close(() => ok())); });

const session = (nom: string, valeur: string) => {
  const f = join(dossier, nom);
  writeFileSync(f, JSON.stringify({ cookies: [{ name: 'session', value: valeur, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] }));
  const { etat, resume } = lireEtatSession(nom, f);
  return { etatSession: etat, session: resume };
};

describe('L1217 — classerOuverture (sans navigateur)', () => {
  it('cas 1 : une route de fragment (#/…, #!/…) est un chemin : #/dashboard → #/login est une page de connexion', () => {
    for (const [demandee, vers] of [
      ['http://h:1/#/dashboard', 'http://h:1/#/login'],
      ['http://h:1/#/dashboard', 'http://h:1/#/login?redirect=%2Fdashboard'],
      ['http://h:1/app/#/dashboard', 'http://h:1/app/#/auth/signin'],
      ['http://h:1/#!/dashboard', 'http://h:1/#!/login'],
      ['http://h:1/app', 'http://h:1/app#/login'],
    ]) expect(classerOuverture(demandee, vers), `${demandee} → ${vers}`).toBe('connexion');
    // une autre route sans mot de connexion : ailleurs, sauf avec un champ de mot de passe visible
    expect(classerOuverture('http://h:1/#/dashboard', 'http://h:1/#/bienvenue')).toBe('ailleurs');
    expect(classerOuverture('http://h:1/#/dashboard', 'http://h:1/#/bienvenue', true)).toBe('connexion');
    // la route par défaut du routeur (`/app` → `/app#/dashboard`) est une autre page sans signe : une note, comme `/` → `/tableau`
    expect(classerOuverture('http://h:1/app', 'http://h:1/app#/dashboard')).toBe('ailleurs');
    // un mot voisin dans la route n'est pas la connexion
    for (const vers of ['http://h:1/#/author/12', 'http://h:1/#/connexions']) expect(classerOuverture('http://h:1/#/dashboard', vers), vers).toBe('ailleurs');
  });

  it('cas 1 : la même route réécrite reste la même page ; une ancre simple (#carte) n\'est pas une route', () => {
    for (const [demandee, vers] of [
      ['http://h:1/#/dashboard', 'http://h:1/#/dashboard'],
      ['http://h:1/#/dashboard', 'http://h:1/#/dashboard/'],
      ['http://h:1/#/dashboard', 'http://h:1/#/dashboard?onglet=2'],
      ['http://h:1/#/dashboard', 'http://h:1/?v=2#/dashboard'],
      ['http://h:1/app', 'http://h:1/app#/'],
      ['http://h:1/app', 'http://h:1/app#carte'],
      ['http://h:1/app#login', 'http://h:1/app#carte'],
      ['http://h:1/#/login', 'http://h:1/#/login?x=1'],
    ]) expect(classerOuverture(demandee, vers, true), `${demandee} → ${vers}`).toBe('meme');
  });

  it('cas 2 : même chemin, une requête nouvelle qui nomme la connexion sans champ de mot de passe est la même page (?login=success)', () => {
    for (const vers of ['http://h:1/accueil?login=success', 'http://h:1/accueil?from=login', 'http://h:1/accueil?sso=ok', 'http://h:1/accueil#/?login=success'])
      expect(classerOuverture('http://h:1/accueil', vers), vers).toBe('meme');
    // avec un champ de mot de passe visible, c'est un portail à un seul fichier
    expect(classerOuverture('http://h:1/index.php', 'http://h:1/index.php?action=login', true)).toBe('connexion');
    expect(classerOuverture('http://h:1/#/app', 'http://h:1/#/app?action=login', true)).toBe('connexion');
    // L1220 : `?action=login` route vers la connexion, mot de passe ou non (un portail qui demande d'abord l'adresse)
    expect(classerOuverture('http://h:1/index.php', 'http://h:1/index.php?action=login', false)).toBe('connexion');
  });

  it('le champ de mot de passe ne fait que rendre « connexion » plus probable : jamais « même page » avec lui quand elle ne l\'est pas sans', () => {
    // noterOuverture n'évalue la page que si l'adresse n'est pas la même page, mot de passe compris (classerOuverture(…, true))
    const cas = [['http://h:1/a', 'http://h:1/b'], ['http://h:1/a', 'http://h:1/a?login=1'], ['http://h:1/#/a', 'http://h:1/#/b'], ['http://h:1/a', 'http://h:1/a#/x']];
    for (const [a, b] of cas) if (classerOuverture(a, b, true) === 'meme') expect(classerOuverture(a, b, false)).toBe('meme');
  });
});

const { rendu: lance } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
afterAll(async () => { await lance?.fermer(); });
const noms = (r: Rapport) => r.controles.map((c) => c.nom);

describe.skipIf(!lance)('L1217 — les deux cas rejoués (navigateur réel, serveur local)', () => {
  it('cas 1 : app à fragment, session expirée (#/dashboard → #/login) : passe partielle (code 3), « session refusée ou expirée ? »', async () => {
    const r = await sonder(lance!.navigateur, `${base}/spa#/dashboard`, { ...RAPIDE, ...session('perime.json', 'perime') }, []);
    expect(noms(r)).toEqual(['Se souvenir de moi']);
    expect(r.redirections).toEqual([{ vers: `${base}/spa#/login`, fois: 1, connexion: true }]);
    expect(codeSortie(r)).toBe(3);
    expect(formater(r)).toContain(`page ouverte sur ${base}/spa#/login et non sur ${base}/spa#/dashboard (1 ouverture(s) sur 1), une page de connexion — session de --storage-state refusée ou expirée ?`);
  }, 60000);

  it('cas 1, contre-épreuve : la même app connectée reste sur #/dashboard : code 0, aucune redirection', async () => {
    const r = await sonder(lance!.navigateur, `${base}/spa#/dashboard`, { ...RAPIDE, ...session('valide.json', JETON) }, []);
    expect(noms(r)).toEqual(['Filtre connecté']);
    expect(r.redirections).toEqual([]);
    expect(codeSortie(r)).toBe(0);
  }, 60000);

  it('cas 2 : page connectée qui ajoute ?login=success : même page, code 0, aucune alerte', async () => {
    const r = await sonder(lance!.navigateur, `${base}/accueil`, { ...RAPIDE, ...session('accueil.json', JETON) }, []);
    expect(noms(r)).toEqual(['Filtre connecté']);
    expect(r.redirections).toEqual([]);
    expect(codeSortie(r)).toBe(0);
    expect(formater(r)).not.toMatch(/refusée ou expirée|page ouverte sur/);
  }, 60000);
});
