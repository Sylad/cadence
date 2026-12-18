// L1220 (suite de L1217, issue #85 du compte pro) : un portail à un seul fichier qui, la session expirée, redirige vers ?action=login et demande
// d'abord l'adresse (pas de champ de mot de passe visible) était classé « même page », code 0. Une requête nouvelle qui route vers la connexion
// (`action=login`, `do=login`, `?login` sans valeur) est une page de connexion avec ou sans mot de passe ; une requête qui ne fait que nommer la
// connexion (`?login=success`, `?from=login`) reste la même page sans lui.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { classerOuverture, codeSortie, DEFAUTS, formater, lancerNavigateur, lireEtatSession, sonder, type Rapport } from '../scripts/sondes-interaction.mjs';
import { tempDir } from './helpers.js';
import { sousTempDir } from './sondes-tmp-l778.js';

describe('L1220 — classerOuverture : une requête qui route vers la connexion, sans mot de passe', () => {
  it('la preuve rejouée : ?action=login est une connexion (code 3), ?login=success reste la même page (code 0)', () => {
    const code = (k: string) => codeSortie({ session: {}, repos: [], parcours: [], controles: [{ nom: 'Se souvenir de moi', mesure: { sautMax: 0 } }],
      redirections: k === 'meme' ? [] : [{ connexion: k === 'connexion' }] } as unknown as Rapport);
    const a = classerOuverture('https://h/index.php', 'https://h/index.php?action=login', false);
    expect([a, code(a)]).toEqual(['connexion', 3]);
    const b = classerOuverture('https://h/index.php', 'https://h/index.php?login=success', false);
    expect([b, code(b)]).toEqual(['meme', 0]);
  });

  it('une clé de routage (action, do, mode, view, task, module, page, _task…) dont la valeur nomme la connexion, ou la clé seule (?login)', () => {
    for (const q of ['?action=login', '?ACTION=Login', '?do=login', '?mode=login', '?view=login', '?task=user.login', '?module=Login',
      '?page=signin', '?_task=login', '?option=com_users&view=login', '?id=start&do=login', '?login', '?signin=', '?x=1&action=log-in', '?act=sso'])
      expect(classerOuverture('http://h:1/index.php', `http://h:1/index.php${q}`), q).toBe('connexion');
    // dans la requête d'une route de fragment aussi
    expect(classerOuverture('http://h:1/#/app', 'http://h:1/#/app?action=login')).toBe('connexion');
  });

  it('une requête qui ne fait que nommer la connexion (succès, provenance, retour) reste la même page sans mot de passe', () => {
    for (const q of ['?login=success', '?login=1', '?from=login', '?sso=ok', '?source=login', '?next=/login', '?redirect=%2Flogin', '?state=login',
      '?action=logout', '?action=loginsight', '?view=connexions', '?q=login'])
      expect(classerOuverture('http://h:1/index.php', `http://h:1/index.php${q}`), q).toBe('meme');
    expect(classerOuverture('http://h:1/accueil', 'http://h:1/accueil#/?login=success')).toBe('meme');
  });

  it('la demandée qui portait déjà la même route vers la connexion reste la même page ; une route nouvelle à côté d\'une ancienne ne l\'est pas', () => {
    expect(classerOuverture('http://h:1/index.php?action=login', 'http://h:1/index.php?action=login&x=1')).toBe('meme');
    expect(classerOuverture('http://h:1/index.php?action=login', 'http://h:1/index.php?Action=LOGIN')).toBe('meme');
    // l'ancienne règle comparait toute la requête : `?from=login` sur la demandée masquait un `action=login` nouveau
    expect(classerOuverture('http://h:1/index.php?from=login', 'http://h:1/index.php?from=login&action=login')).toBe('connexion');
    expect(classerOuverture('http://h:1/index.php?from=login', 'http://h:1/index.php?from=login&action=login', true)).toBe('connexion');
    // la clé change de valeur : `action=voir` → `action=login`
    expect(classerOuverture('http://h:1/index.php?action=voir', 'http://h:1/index.php?action=login')).toBe('connexion');
    // deux paires différentes dont `clé=valeur` s'écrit pareil une fois décodées (`r=a=b/login`) : la demandée ne masque pas la nouvelle
    // (L1229 : `login=` n'est plus une route de connexion, l'exemple garde la collision avec une valeur qui en est une)
    expect(classerOuverture('http://h:1/index.php?r%3Da=b/login', 'http://h:1/index.php?r=a%3Db/login')).toBe('connexion');
    // la même paire dans la requête de la page et dans celle de la route de fragment : déjà portée
    expect(classerOuverture('http://h:1/?action=login#/app', 'http://h:1/#/app?action=login')).toBe('meme');
  });

  it('le mot de passe ne fait que rendre « connexion » plus probable : jamais « même page » avec lui quand elle ne l\'est pas sans', () => {
    const qs = ['', '?action=login', '?login=success', '?from=login', '?login', '?x=1', '?from=login&action=login', '#/?action=login', '#/?login=1'];
    for (const qa of qs) for (const qb of qs) {
      const a = `http://h:1/index.php${qa}`;
      const b = `http://h:1/index.php${qb}`;
      if (classerOuverture(a, b, true) === 'meme') expect(classerOuverture(a, b, false), `${a} → ${b}`).toBe('meme');
    }
  });
});

const JETON = 'jeton-l1220';
const RAPIDE = { ...DEFAUTS, charge: 400, repos: 300, attente: 300 };
const page = (titre: string, corps: string) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${titre}</title>
<style>body{font:14px sans-serif;margin:0;padding:16px} label{display:block;padding:6px 0}</style></head><body>${corps}</body></html>`;
// le portail demande d'abord l'adresse ; le mot de passe viendrait à l'étape suivante
const ADRESSE = page('Connexion', `<h1>Connexion</h1><label><input type="checkbox"> Se souvenir de moi</label>
<label>Adresse <input type="email" name="email"></label><button type="button">Continuer</button>`);
const APP = page('Portail', '<h1>Tableau</h1><label><input type="checkbox"> Filtre connecté</label>');

let srv: Server;
let base = '';
let dossier = '';

beforeAll(async () => {
  srv = createServer((req, res) => {
    const connecte = (req.headers.cookie ?? '').includes(`session=${JETON}`);
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname !== '/index.php') return void res.writeHead(404).end();
    if (u.searchParams.get('action') === 'login') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(ADRESSE);
    if (!connecte) return void res.writeHead(302, { location: '/index.php?action=login' }).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(APP);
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

const { rendu: lance } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
afterAll(async () => { await lance?.fermer(); });
const noms = (r: Rapport) => r.controles.map((c) => c.nom);

describe.skipIf(!lance)('L1220 — le portail rejoué (navigateur réel, serveur local)', () => {
  it('session expirée : redirigé vers ?action=login qui demande l\'adresse : page de connexion, passe partielle (code 3)', async () => {
    const r = await sonder(lance!.navigateur, `${base}/index.php`, { ...RAPIDE, ...session('perime.json', 'perime') }, []);
    expect(noms(r)).toEqual(['Se souvenir de moi']);
    expect(r.redirections).toEqual([{ vers: `${base}/index.php?action=login`, fois: 1, connexion: true }]);
    expect(codeSortie(r)).toBe(3);
    expect(formater(r)).toContain(`page ouverte sur ${base}/index.php?action=login et non sur ${base}/index.php (1 ouverture(s) sur 1), une page de connexion — session de --storage-state refusée ou expirée ?`);
  }, 60000);

  it('contre-épreuve : la session valide reste sur la page : code 0, aucune redirection', async () => {
    const r = await sonder(lance!.navigateur, `${base}/index.php`, { ...RAPIDE, ...session('valide.json', JETON) }, []);
    expect(noms(r)).toEqual(['Filtre connecté']);
    expect(r.redirections).toEqual([]);
    expect(codeSortie(r)).toBe(0);
  }, 60000);
});
