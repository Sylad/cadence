// L1348 : critères 14, 15 et 17 de la fiche v11 (§ 12) : le mouvement s'arrête, la coupure se dit et se répare, rien ne sort de 127.0.0.1.
// Jeu figé : test/fixtures/salle-acceptation/ (formes de src/salle/salle-types.ts et du § 6.2, noms inventés). `vie` toutes les 5 s (P17) ; la page se
// dit coupée après 20 s sans rien recevoir.
import { afterEach, describe, expect, it } from 'vitest';
import { a, animations, fermerTout, lotDe, ouvrir, presents, vue, z, zonesCoupees, ZONES, type Page } from './salle-acceptation.js';

afterEach(fermerTout);

/** Le jeu où tout ce qui peut bouger bouge : une correction en cours (les flèches coulent) et une entrée ratée (le barrage respire). */
const mouvante = (maintenant = a('15:42')) => vue((v) => {
  v.maintenant = maintenant;
  for (const m of v.machines) m.lu = maintenant;
  v.lots.push({ ...lotDe(v, 'N108'), cle: 'beta:N111', projet: 'beta', lot: 'N111', colonne: 'correction', regle: '8a', refus: 3, note: undefined });
});
/** 15 h 42 min 56 s : la minute change 4 s plus tard. */
const PRESQUE_43 = new Date(Date.parse(a('15:42')) + 56_000).toISOString();

const zones = async (p: Page, lot: 'a' | 'b') => expect(await p.lire(zonesCoupees, ZONES[lot], false), `zones ${lot} à l’écran`).toEqual([]);
/** Le texte de [etat], relevé toutes les 100 ms pendant `ms`. */
async function releves(p: Page, ms: number) {
  return p.lire((q: string, duree: number) => new Promise<string[]>((ok) => {
    const vus = new Set<string>(), t0 = performance.now(), e = document.querySelector(q)!;
    const i = setInterval(() => { vus.add(e.textContent!.replace(/[\s\u00a0\u202f]+/g, ' ')); if (performance.now() - t0 > duree) { clearInterval(i); ok([...vus]); } }, 100);
  }), z('etat'), ms);
}
/** Les secondes passent : le texte de [etat] change avant la prochaine `vie` (5 s), sans vue poussée ni minute franchie. */
async function secondePassee(p: Page) {
  const avant = await p.lire((q: string) => document.querySelector(q)!.textContent!, z('etat'));
  await p.attendre('une seconde de plus dans [etat]', 4000, (q: string, t: string) => document.querySelector(q)!.textContent !== t, z('etat'), avant);
}
/** Sans secondes, l'heure avance encore à la minute. */
async function avanceALaMinute(p: Page) {
  await p.pousser(mouvante(PRESQUE_43));
  expect(await p.manque('etat', ['15 h 42'])).toEqual([]);
  await p.attendre('« 15 h 43 » dans [etat]', 10_000, (q: string) => /15[\s\u00a0\u202f]h[\s\u00a0\u202f]43/.test(document.querySelector(q)!.textContent!), z('etat'));
}
const coupee = (p: Page, ms: number) => p.attendre('« Coupé depuis » dans [connexion]', ms, (q: string) => document.querySelector(q)!.textContent!.includes('Coupé depuis'), z('connexion'));
const enDirect = (p: Page, ms: number) => p.attendre('« En direct » dans [connexion]', ms, (q: string) => document.querySelector(q)!.textContent!.includes('En direct'), z('connexion'));

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé des critères 14, 15 et 17 : la vue est prise à 15 h 42, heure de Paris', () => {
  expect(new Date(vue().maintenant).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })).toBe('15:42');
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critères 14, 15 et 17, la page vivante', () => {
  describe.each(['a', 'b'] as const)('lot %s', (lot) => {
    /** b : l'histoire et le détail à l'écran ne bougent pas non plus. */
    const detail = async (p: Page) => { if (lot === 'b') { await p.clic(z('tableau-ouvrir')); expect(await p.texte(z('detail'))).not.toBe(''); } };

    it(`critère 14${lot} : bouton [mouvement], mouvement réduit, coupure : aucune animation en cours${lot === 'b' ? ', [resultats] [cadran] et [detail] ouvert compris' : ''} ; l’heure de [etat] perd ses secondes et avance à la minute`, async () => {
      const p = await ouvrir(mouvante(), 1920, 900);
      await zones(p, lot);
      expect(await animations(p), 'l’eau, les arêtes et le barrage bougent').toBeGreaterThan(0);
      await secondePassee(p);

      // le bouton
      expect(await p.lire((q: string) => document.querySelector(q)!.getAttribute('aria-pressed'), z('mouvement'))).toBe('false');
      await p.clic(z('mouvement'));
      await detail(p);
      expect(await animations(p), 'après « Arrêter le mouvement »').toBe(0);
      if (lot === 'b') await p.frappe('Escape');
      expect(await p.manque('mouvement', ['Relancer le mouvement'])).toEqual([]);
      expect(await p.lire((q: string) => document.querySelector(q)!.getAttribute('aria-pressed'), z('mouvement'))).toBe('true');
      await p.pousser(mouvante());
      expect(await releves(p, 2500), 'plus de secondes').toHaveLength(1);
      await avanceALaMinute(p);
      expect(await animations(p), 'une vue de plus ne relance rien').toBe(0);
      await p.clic(z('mouvement'));
      expect(await p.manque('mouvement', ['Arrêter le mouvement'])).toEqual([]);
      expect(await animations(p), 'après « Relancer le mouvement »').toBeGreaterThan(0);

      // la préférence du système
      const reduit = await ouvrir(mouvante(), 1920, 900, { reduit: true });
      await zones(reduit, lot);
      await detail(reduit);
      expect(await animations(reduit), 'mouvement réduit').toBe(0);
      if (lot === 'b') await reduit.frappe('Escape');
      expect(await releves(reduit, 2500), 'plus de secondes').toHaveLength(1);
      await avanceALaMinute(reduit);

      // la coupure
      p.serveur.couper();
      await coupee(p, 25_000);
      await detail(p);
      expect(await animations(p), 'page coupée').toBe(0);
    }, 120_000);

    it(`critère 15${lot} : serveur arrêté, « Coupé depuis » dans [connexion] en 25 s au plus ; relancé, « En direct » sans recharger${lot === 'b' ? ', [temps] [histoire] [journee] [resultats] toujours affichés' : ''}`, async () => {
      const arrete = await ouvrir(vue(), 1920, 900), muet = await ouvrir(vue(), 1920, 900);
      await Promise.all([arrete, muet].map(async (p) => {
        await zones(p, lot);
        await p.lire(() => { (window as unknown as { temoin: number }).temoin = 1; });
        if (p === arrete) p.serveur.couper(); else p.serveur.taire();
        await coupee(p, 25_000);
        expect(presents(await p.texte(z('connexion')), ['En direct']), 'une seule des deux').toEqual([]);
        await zones(p, lot);
        if (lot === 'b') expect(await p.manque('resultats', ['Intégrés aujourd’hui', '11', '47 %'])).toEqual([]);
        p.serveur.retablir();
        await enDirect(p, 15_000);
        expect(presents(await p.texte(z('connexion')), ['Coupé depuis'])).toEqual([]);
        expect(await p.lire(() => (window as unknown as { temoin?: number }).temoin), 'la page n’a pas été rechargée').toBe(1);
        // et ce qui arrive ensuite est bien montré
        await p.pousser(vue((v) => {
          v.lots.push({ ...lotDe(v, 'N211'), cle: 'alpha:N212', lot: 'N212', depuis: a('15:41'), rang: 0 });
          v.chiffres.integres.n = v.performance.jours.at(-1)!.integres = 12;
          v.phrase.detail = '5 se codent, 2 sont relus';
        }));
        expect(lot === 'a' ? await p.manque('phrase', ['5 se codent, 2 sont relus']) : await p.manque('resultats', ['Intégrés aujourd’hui 12'])).toEqual([]);
      }));
    }, 90_000);

    it(`critère 17${lot} : aucune requête hors de 127.0.0.1, les polices Staatliches et Hanken Grotesk chargées${lot === 'b' ? ', [histoire] et [detail] compris' : ''}`, async () => {
      const p = await ouvrir(vue(), 1920, 900);
      await zones(p, lot);
      if (lot === 'b') {
        await p.clic(z('histoire-detail'));
        expect(await p.texte(z('detail'))).not.toBe('');
        expect(p.requetes.filter((u) => new URL(u).pathname === '/histoire'), 'l’histoire vient du serveur').not.toEqual([]);
      }
      expect(p.requetes.length).toBeGreaterThan(2);
      expect(p.requetes.filter((u) => !/^(data|blob|about):/.test(u) && new URL(u).hostname !== '127.0.0.1')).toEqual([]);
      // `check` est vrai aussi pour une police que rien ne déclare : il faut qu'elles soient déclarées et chargées
      expect(await p.lire(() => ['Staatliches', 'Hanken Grotesk'].map((f) => ({ f, check: document.fonts.check(`16px "${f}"`), chargee: [...document.fonts].some((x) => x.family.replace(/["']/g, '') === f && x.status === 'loaded') }))))
        .toEqual(['Staatliches', 'Hanken Grotesk'].map((f) => ({ f, check: true, chargee: true })));
    }, 60_000);
  });
});
