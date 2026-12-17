// L1212 (issue #85, compte pro) : `cadence sondes <url>` ouvrait la page sans session ; derrière une passerelle à connexion, il mesurait la page de
// connexion. `--storage-state <fichier>` charge l'état Playwright d'un test de connexion dans le contexte du navigateur. Un petit serveur local
// redirige vers /login sans le cookie de session ; la page de l'app montre aussi une valeur du localStorage de l'état.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { codeSortie, DEFAUTS, formater, lancerNavigateur, lireEtatSession, lireOptions, main, nonMesures, sonder, type Rapport } from '../scripts/sondes-interaction.mjs';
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

let srv: Server;
let base = '';
let dossier = '';
const recu: string[] = [];

beforeAll(async () => {
  srv = createServer((req, res) => {
    const cookie = req.headers.cookie ?? '';
    recu.push(`${req.method} ${req.url} ${cookie.includes(`session=${JETON}`) ? 'connecté' : 'anonyme'}`);
    if (req.url === '/login') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LOGIN);
    if (req.url === '/logout') return void res.writeHead(200, { 'set-cookie': 'session=; Path=/; Max-Age=0' }).end('ok');
    if (!cookie.includes(`session=${JETON}`)) return void res.writeHead(302, { location: '/login' }).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(APP);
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
    ['cookie sans domaine', () => ecrire('dom.json', { cookies: [{ name: 'a', value: 'b' }] }), /cookies\[0\] n'a pas de name et value/],
    ['cookie sans valeur', () => ecrire('val.json', { cookies: [{ name: 'a', domain: 'h' }] }), /cookies\[0\]/],
    ['origine sans localStorage', () => ecrire('or.json', { cookies: [], origins: [{ origin: 'http://h' }] }), /origins\[0\] n'a pas d'origin texte/],
  ])('%s : refusé avec le fichier et la raison', (_nom, fichier, raison) => {
    const f = fichier();
    expect(() => lireEtatSession('donne.json', f)).toThrow(raison);
    expect(() => lireEtatSession('donne.json', f)).toThrow(/^--storage-state donne\.json : .*storageState\(\{ path \}\) de Playwright/);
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

  it('rapport : avec la session, une page ouverte ailleurs rend la passe partielle (3) ; sans la session, une ligne ⚠ et le code inchangé', () => {
    const mesure = { sautMax: 0, sautFinal: 0, defilement: [], regions: null };
    const r: Rapport = { url: `${base}/app`, largeur: 1440, hauteur: 900, seuil: 1, date: 'd', repos: [], ecrituresBloquees: 0, parcours: [],
      controles: [{ id: '1', nom: 'Se souvenir de moi', role: 'bascule', liste: false, mesure, constats: [] }],
      ouvertures: 2, redirections: [{ vers: `${base}/login`, fois: 1 }] };
    expect(codeSortie(r)).toBe(0);
    expect(nonMesures(r)).toEqual([]);
    expect(formater(r)).toContain(`⚠ page ouverte sur ${base}/login et non sur ${base}/app (1 ouverture(s) sur 2) : derrière une connexion`);
    const avec = { ...r, session: { fichier: 'etat.json', cookies: 1, expires: 0, origines: 0 } };
    expect(codeSortie(avec)).toBe(3);
    expect(nonMesures(avec)).toEqual([`page ouverte sur ${base}/login et non sur ${base}/app (1 ouverture(s) sur 2) — session de --storage-state refusée ou expirée ? ce qui y a été mesuré n'est pas la page demandée`]);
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
    expect(r.redirections).toEqual([{ vers: `${base}/login`, fois: 1 }]);
    expect(codeSortie(r)).toBe(0);
    expect(formater(r)).toContain(`⚠ page ouverte sur ${base}/login et non sur ${base}/app`);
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

  it('une session perdue en cours de passe (un clic qui déconnecte) : la réouverture suivante est vue ailleurs, passe partielle', async () => {
    const { etat: e, resume } = lireEtatSession('etat2.json', ecrire('etat2.json', etat()));
    // le balayage clique « Se déconnecter » (GET /logout, permis par la garde, qui efface le cookie) ; le parcours rouvre la page
    const r = await sonder(lance!.navigateur, `${base}/app`, { ...RAPIDE, etatSession: e, session: resume }, [{ nom: 'rouvrir', etapes: [{ type: 'attendre', ms: 10 }] }]);
    expect(noms(r)).toEqual(['Filtre connecté', 'Équipe Bleue', 'Se déconnecter']);
    expect(r.ouvertures).toBe(2);
    expect(r.redirections).toEqual([{ vers: `${base}/login`, fois: 1 }]);
    expect(codeSortie(r)).toBe(3);
    expect(recu).toContain('GET /logout connecté');
  }, 60000);
});
