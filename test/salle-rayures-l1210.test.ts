// L1210 (D-101) — « À bord » : les rayures de la phase en cours défilent lentement vers la droite (~1,5 s par motif), sans saut ; aucune animation sur une
// phase faite ou en attente ; aucune avec prefers-reduced-motion: reduce ; aucune quand la machine du run n'est plus lue (« en cours à la dernière lecture »).
// Mesuré dans un vrai Chrome sans tête (test/salle-navigateur.ts) : getComputedStyle(…).animationName et l'animation elle-même. La fluidité n'est pas jugée ici.
// L1270 : aucun temps réel jugé. La CI de main a mesuré un écart de 62,5 à 97,7 ms entre l'animation et l'horloge de la page (gh run 50484571859,
// 50361875048, 50111500176 : « expected 93.59999999999991 to be less than 60 ») sur une machine lente ; l'écart dépendait de quand la page était lue.
// La phase se lit dans les réglages de l'animation (son départ et son délai sur la ligne de temps du document), et le sens du défilement en posant
// soi-même le temps de l'animation (currentTime) : ni attente ni seuil en millisecondes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EtapeRun, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

const NOMS = ['Lancé', 'Session', 'Porte', 'Intégré'];
const avant = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** Un run en vol à l'étape « Porte » : Session faite, Porte en cours, Intégré en attente. */
function run(id = 'a'): RunSalle {
  const ici = NOMS.indexOf('Porte');
  const etapes = NOMS.map((nom, i): EtapeRun => ({ nom, etat: i < ici ? 'fait' : i === ici ? 'actif' : 'avenir', ...(i <= ici ? { debut: avant(30 - i * 2) } : {}) }));
  return { id, projet: 'atlas', lot: id, demande: `Lot ${id}`, machine: 'tour', statut: 'vol', etape: 'Porte', etapes, debut: avant(30), dernier: avant(1), raison: '' };
}
function vue(m: Partial<MachineSalle> = {}, runs = [run()]): VueSalle {
  return { maintenant: new Date().toISOString(), bloqueApresMin: 20, projets: [], evenements: [],
    machines: [{ nom: 'tour', libelle: '', lire: 'local', runs, ...m } as MachineSalle] };
}

/** Pour chaque case de « À bord » : son état, le nom de l'animation de sa barre, et si elle tourne. */
const BARRES = `[...document.querySelectorAll('#chaine .st')].map((st) => { const s = st.querySelector('.pb>span'), a = s.getAnimations()[0];
  return { etat: st.className.replace('st ', ''), nom: getComputedStyle(s).animationName, joue: a?.playState ?? 'aucune' }; })`;
/**
 * Où l'animation de la case en cours est calée sur la ligne de temps du document : son départ (null tant qu'elle attend l'image suivante) et l'écart
 * (ms, modulo 1,5 s) entre départ + délai et zéro. Écart nul : la phase des rayures est celle de l'horloge de la page, à tout instant, quelle que soit
 * la vitesse de la machine (temps de l'animation = horloge − départ − délai). Une animation repartie de zéro à l'image suivante a pour départ l'heure
 * de cette image et un délai nul : son écart est cette heure modulo 1,5 s.
 */
const CALAGE = `(() => { const a = document.querySelector('#chaine .st.on .pb>span').getAnimations()[0];
  const d = ((a.startTime + a.effect.getTiming().delay) % 1500 + 1500) % 1500; return { depart: a.startTime === null ? null : 'posé', ecart: Math.min(d, 1500 - d) }; })()`;
/** La position x des rayures de la case en cours quand son animation est figée à `ms` de son temps propre (l'horloge de l'animation, posée par le test). */
const xA = (ms: number) => `(() => { const s = document.querySelector('#chaine .st.on .pb>span'), a = s.getAnimations()[0]; a.pause(); a.currentTime = ${ms};
  return parseFloat(getComputedStyle(s).backgroundPositionX); })()`;

describe('L1210 la règle (sans navigateur)', () => {
  const css = readFileSync(join(import.meta.dirname, '..', 'templates', 'salle', 'salle.css'), 'utf8');
  it('un motif carré de 20 px qui avance de 20 px en 1,5 s : la boucle se raccorde à elle-même ; la durée est celle de salle.js', () => {
    expect(css).toContain('@keyframes rayures{from{background-position:0 0}to{background-position:20px 0}}');
    expect(css).toMatch(/\.st\.on \.pb>span\{[^}]*0 0\/20px 20px[^}]*animation:rayures 1\.5s linear var\(--phase,0s\) infinite\}/);
    expect(readFileSync(join(import.meta.dirname, '..', 'templates', 'salle', 'salle.js'), 'utf8')).toContain('const RAYURES_MS = 1_500;');
  });
});

describe.skipIf(!AVEC_CHROME)('L1210 les rayures de la phase en cours, dans un vrai navigateur', () => {
  it('(1) la phase en cours est animée et ses rayures avancent vers la droite ; (2) les phases faites et en attente ne le sont pas', async () => {
    const { n } = await pageDeVues(1440, vue(), fermer);
    const barres = await n.eval<{ etat: string; nom: string; joue: string }[]>(BARRES);
    expect(barres.map((b) => b.etat)).toEqual(expect.arrayContaining(['ok', 'on', 'attente']));
    for (const b of barres) expect(b, b.etat).toEqual(b.etat === 'on' ? { etat: 'on', nom: 'rayures', joue: 'running' } : { etat: b.etat, nom: 'none', joue: 'aucune' });
    // 300 ms de temps de l'animation (posés, pas attendus) : 20 px × 300 / 1 500 = 4 px vers la droite
    const x0 = await n.eval<number>(xA(3_000)), x1 = await n.eval<number>(xA(3_300));
    expect(x1 - x0).toBeCloseTo(4, 1);
  }, 60_000);

  it('la chaîne réécrite (vue neuve, relecture) reprend les rayures à la phase de l’horloge : aucun saut à zéro', async () => {
    const { n, pousser } = await pageDeVues(1440, vue(), fermer);
    await n.eval(`window.__span = document.querySelector('#chaine .st.on .pb>span')`);
    expect(await n.eval(CALAGE)).toEqual({ depart: 'posé', ecart: expect.closeTo(0, 3) });
    await pousser(vue());
    expect(await n.eval(`document.querySelector('#chaine .st.on .pb>span') !== window.__span`)).toBe(true); // la case a bien été réécrite
    expect(await n.eval(CALAGE)).toEqual({ depart: 'posé', ecart: expect.closeTo(0, 3) });
  }, 60_000);

  it('(3) prefers-reduced-motion: reduce : aucune animation, pas même sur la phase en cours', async () => {
    const { n, pousser } = await pageDeVues(1440, vue(), fermer);
    await n.media([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await pousser(vue());
    const barres = await n.eval<{ etat: string; nom: string }[]>(BARRES);
    expect(barres.some((b) => b.etat === 'on')).toBe(true);
    expect(barres.map((b) => b.nom)).toEqual(barres.map(() => 'none'));
  }, 60_000);

  it('machine plus lue (« en cours à la dernière lecture ») : les rayures restent immobiles ; relue, elles repartent', async () => {
    const lu = avant(10);
    const { n, pousser } = await pageDeVues(1440, vue({ lu, figeDepuis: lu }), fermer);
    expect(await n.eval(`document.querySelector('#chaine .st.on .ss').textContent`)).toContain('à la dernière lecture');
    const figees = await n.eval<{ etat: string; nom: string }[]>(BARRES);
    expect(figees.some((b) => b.etat === 'on')).toBe(true);
    expect(figees.map((b) => b.nom)).toEqual(figees.map(() => 'none'));
    await pousser(vue({ lu: new Date().toISOString() }));
    expect((await n.eval<{ etat: string; nom: string }[]>(BARRES)).find((b) => b.etat === 'on')!.nom).toBe('rayures');
  }, 60_000);
});
