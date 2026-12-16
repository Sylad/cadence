// L1189 (D-71) : les questions de runs ne sont plus un bandeau orange en haut de la salle. Critères du lot : une icône discrète dans l'en-tête,
// couleur neutre, compteur N ; le texte de chaque question et sa commande dans sa bulle (survol, et aussi au clavier, par le focus) ; plus aucun
// texte orange permanent pour une question adressée au lead ; pas d'animation. Plus les cas de D-87 : une vue poussée pendant que la bulle est
// ouverte, une question répondue puis une autre, deux listes différentes qui rendraient la même bulle.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
// @ts-expect-error module de la page, sans déclaration de types
import { libelleQuestions } from '../templates/salle/bord.mjs';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const il = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** Une question posée il y a `min` minutes (les 7 du 16-12 dataient du 04 au 10-12 : plus de 2 h, hors du ciel). */
const question = (lot: string, min: number, plus: Partial<RunSalle> = {}): RunSalle => ({
  id: `cadence-${lot}`, projet: 'cadence', lot, demande: `Lot ${lot}`, machine: 'big', statut: 'attend', raison: 'question posée', etape: 'Session',
  etapes: [{ nom: 'Session', etat: 'actif', debut: il(min) }], debut: il(min), dernier: il(min), reprendre: `cadence run --reponse cadence-${lot} "…"`, ...plus });
const enVol = (lot: string): RunSalle => ({ ...question(lot, 3), statut: 'vol', raison: '', reprendre: undefined });
const vue = (runs: RunSalle[], plus: Partial<VueSalle> = {}): VueSalle => ({ maintenant: new Date().toISOString(), bloqueApresMin: 20, projets: [], evenements: [],
  machines: [{ nom: 'big', libelle: '', lire: 'local', runs } as MachineSalle], compteurs: { lances: 0, integresSeuls: 0, revues: 0 }, sources: [], prod: false, ...plus });
const SEPT = ['L1101', 'L1102', 'L1103', 'L1104', 'L1105', 'L1106', 'L1107'].map((lot, i) => question(lot, (12 - i) * 24 * 60));

const AMBRE = 'rgb(255, 182, 39)';
const montre = (sel: string) => `(() => { const e = document.querySelector('${sel}'); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; })()`;
const centre = `(() => { const r = document.getElementById('questions-bouton').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`;

describe('L1189 le nom de l’icône pour un lecteur d’écran', () => {
  it('dit combien de runs attendent et pour qui', () => {
    expect(libelleQuestions(1)).toBe('1 run en attente d\'une réponse ou d\'un quota, pour le lead : détail et commande dans la bulle');
    expect(libelleQuestions(7)).toMatch(/^7 runs en attente/);
  });
});

describe.skipIf(!AVEC_CHROME)('L1189 (D-71) les questions de runs : une icône neutre dans l’en-tête, le détail dans sa bulle', () => {
  const fermer: (() => Promise<void>)[] = [];
  afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

  it('7 questions : plus de bandeau ; « ? 7 » à côté du titre, gris, sans animation ; aucun texte ambre visible qui parle d’une question', async () => {
    const { n } = await pageDeVues(1280, vue([enVol('L1'), ...SEPT]), fermer);
    expect(await n.eval(`[document.getElementById('question'), ${montre('#questions-bouton')}, document.getElementById('questions-n').textContent,
      ${montre('#questions-liste')}, document.getElementById('questions-bouton').getAttribute('aria-label')]`))
      .toEqual([null, true, '7', false, libelleQuestions(7)]);
    // couleur neutre : ni le texte, ni le compteur, ni la bordure, ni le fond ne sont ambre ; aucune animation ni transition
    const style = await n.eval<string[]>(`(() => { const b = getComputedStyle(document.getElementById('questions-bouton')), c = getComputedStyle(document.getElementById('questions-n'));
      return [b.color, c.color, b.borderTopColor, b.backgroundColor, b.animationName, c.animationName, b.transitionDuration]; })()`);
    expect(style.slice(0, 4)).not.toContain(AMBRE);
    expect(style.slice(4)).toEqual(['none', 'none', '0s']);
    // à côté du titre, dans l'en-tête, au-dessus du ciel ; il ne touche pas le texte du titre
    expect(await n.eval(`(() => { const r = (e) => e.getBoundingClientRect(), b = r(document.getElementById('questions-bouton')), t = document.createRange();
      t.selectNodeContents(document.querySelector('h1')); const h = t.getBoundingClientRect();
      return [b.bottom <= r(document.getElementById('carte-bloc')).top, b.left >= h.right || b.top >= h.bottom, b.height >= 24 && b.width >= 24]; })()`)).toEqual([true, true, true]);
    // aucun texte ambre visible ne dit « question » (le compteur « revues de code » de la maquette reste ambre, il ne parle pas de questions)
    expect(await n.eval(`[...document.querySelectorAll('body *:not(svg *)')].filter((e) => e.childElementCount === 0 && /question|--reponse/.test(e.textContent)
      && getComputedStyle(e).color === '${AMBRE}' && e.getBoundingClientRect().height > 0).map((e) => e.textContent)`)).toEqual([]);
  }, 60_000);

  it('survol : la bulle s’ouvre, reste quand la souris y descend, et part quand la souris s’en va ; elle donne chaque question et sa commande', async () => {
    const { n } = await pageDeVues(1280, vue(SEPT), fermer);
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.souris(x, y);
    expect(await n.eval(montre('#questions-liste'))).toBe(true);
    const lignes = await n.eval<string[][]>(`[...document.querySelectorAll('#questions-liste > div')].map((d) => [d.querySelector('[data-run]').textContent, d.querySelector('code').textContent])`);
    expect(lignes).toEqual(SEPT.map((r) => [`cadence:${r.lot}`, r.reprendre]));
    // la souris descend dans la bulle, sans trou entre l'icône et elle
    const dedans = await n.eval<number[]>(`(() => { const b = document.getElementById('questions').getBoundingClientRect(), l = document.getElementById('questions-liste').getBoundingClientRect();
      return [l.top - b.bottom, l.left + 20, l.top + 10]; })()`);
    expect(dedans[0]).toBeLessThan(1);
    for (let yy = y; yy <= dedans[2]!; yy += 2) await n.souris(x, yy);
    await n.souris(dedans[1]!, dedans[2]!);
    expect(await n.eval(montre('#questions-liste'))).toBe(true);
    await n.souris(5, 1000);
    expect(await n.eval(montre('#questions-liste'))).toBe(false);
  }, 60_000);

  it('clavier : Tab sur l’icône ouvre la bulle, Tab passe dans ses runs, Entrée suit un run ; Échap la ferme ; sortir et revenir la rouvre', async () => {
    const { n } = await pageDeVues(1280, vue(SEPT), fermer);
    await n.touche('Tab');
    expect(await n.eval(`[document.activeElement.id, ${montre('#questions-liste')}]`)).toEqual(['questions-bouton', true]);
    await n.touche('Tab');
    expect(await n.eval(`[document.activeElement.textContent, ${montre('#questions-liste')}]`)).toEqual(['cadence:L1101', true]);
    await n.touche('Enter');
    expect(await n.eval(`document.getElementById('bord-nom').textContent`)).toBe('cadence:L1101');
    await n.touche('Escape');
    // fermée, et le focus revient sur l'icône (il ne se perd pas dans une bulle cachée)
    expect(await n.eval(`[document.activeElement.id, ${montre('#questions-liste')}]`)).toEqual(['questions-bouton', false]);
    await n.touche('Tab'); // la bulle fermée ne prend pas le focus : on sort de l'icône
    expect(await n.eval(`document.getElementById('questions').contains(document.activeElement)`)).toBe(false);
    await n.eval(`document.getElementById('questions-bouton').focus({ focusVisible: true })`);
    expect(await n.eval(montre('#questions-liste'))).toBe(true);
  }, 60_000);

  it('Échap avec la souris sur l’icône et le focus dessus : la bulle reste fermée quand la souris s’en va (le focus la rouvrirait sinon)', async () => {
    const { n } = await pageDeVues(1280, vue(SEPT), fermer);
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.souris(x, y);
    await n.touche('Tab');
    expect(await n.eval(`[document.activeElement.id, ${montre('#questions-liste')}]`)).toEqual(['questions-bouton', true]);
    await n.touche('Escape');
    expect(await n.eval(montre('#questions-liste'))).toBe(false);
    await n.souris(5, 1000);
    expect(await n.eval(`[document.activeElement.id, ${montre('#questions-liste')}]`)).toEqual(['questions-bouton', false]);
    await n.souris(x, y); // ni le survol tant que le focus reste : fermée pour de bon jusqu'à ce que les deux soient partis
    expect(await n.eval(montre('#questions-liste'))).toBe(false);
  }, 60_000);

  it('clic (toucher) : ouvre et ferme, aria-expanded suit ; un clic ailleurs la ferme', async () => {
    const { n } = await pageDeVues(390, vue(SEPT), fermer);
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.clic(x, y);
    await n.souris(5, 1300); // le toucher ne laisse pas de survol : seule l'ouverture par le clic la tient
    expect(await n.eval(`[document.getElementById('questions-bouton').getAttribute('aria-expanded'), document.getElementById('questions').classList.contains('ouvert')]`)).toEqual(['true', true]);
    expect(await n.eval(`(() => { document.activeElement.blur(); return ${montre('#questions-liste')}; })()`)).toBe(true);
    await n.clic(x, y);
    expect(await n.eval(`[document.getElementById('questions-bouton').getAttribute('aria-expanded'), ${montre('#questions-liste')}]`)).toEqual(['false', false]);
    await n.clic(x, y);
    await n.clic(5, 1300);
    expect(await n.eval(`[document.getElementById('questions-bouton').getAttribute('aria-expanded'), document.activeElement.blur(), ${montre('#questions-liste')}]`)).toEqual(['false', null, false]);
  }, 60_000);

  it('D-87 : une vue poussée pendant que la bulle est ouverte ne la ferme pas et garde le focus ; une réponse la met à jour ; sans question l’icône part et ne se rouvre pas seule', async () => {
    const { n, pousser } = await pageDeVues(1280, vue(SEPT), fermer);
    await n.eval(`document.getElementById('questions-bouton').click()`);
    await n.eval(`(() => { const e = document.querySelector('#questions-liste [data-run]'); e.focus(); e.dataset.marque = 'x'; })()`);
    // la même liste, avec d'autres compteurs : la bulle n'est pas réécrite, le run qui a le focus est le même nœud
    await pousser(vue(SEPT, { compteurs: { lances: 4, integresSeuls: 1, revues: 2 } }));
    expect(await n.eval(`[document.getElementById('lances').textContent, document.activeElement.dataset.marque, ${montre('#questions-liste')}]`)).toEqual(['4', 'x', true]);
    // une question répondue entre deux vues : 6, la bulle reste ouverte et ne montre plus la question répondue
    await pousser(vue(SEPT.slice(1)));
    expect(await n.eval(`[document.getElementById('questions-n').textContent, [...document.querySelectorAll('#questions-liste [data-run]')].map((e) => e.textContent).includes('cadence:L1101'),
      document.querySelectorAll('#questions-liste > div').length, ${montre('#questions-liste')}]`)).toEqual(['6', false, 6, true]);
    // toutes répondues : plus d'icône, la bulle fermée ; une question neuve plus tard : l'icône revient, la bulle fermée
    await pousser(vue([enVol('L1')]));
    expect(await n.eval(`[${montre('#questions-bouton')}, document.getElementById('questions-bouton').getAttribute('aria-expanded')]`)).toEqual([false, 'false']);
    await n.eval(`document.activeElement.blur()`);
    await pousser(vue([enVol('L1'), question('L1200', 300)]));
    expect(await n.eval(`[${montre('#questions-bouton')}, document.getElementById('questions-n').textContent, ${montre('#questions-liste')}]`)).toEqual([true, '1', false]);
  }, 60_000);

  it('D-87 : deux listes du même nombre qui ne diffèrent que par la commande ou le run rendent deux bulles différentes', async () => {
    const a = question('L1300', 300);
    const { n, pousser } = await pageDeVues(1280, vue([a]), fermer);
    const lire = () => n.eval<string[]>(`[...document.querySelectorAll('#questions-liste [data-run], #questions-liste code')].map((e) => e.textContent)`);
    expect(await lire()).toEqual(['cadence:L1300', 'cadence run --reponse cadence-L1300 "…"']);
    await pousser(vue([{ ...a, reprendre: 'cadence run --reponse autre-id "…"' }]));
    expect(await lire()).toEqual(['cadence:L1300', 'cadence run --reponse autre-id "…"']);
    await pousser(vue([{ ...a, id: 'cadence-L1301', lot: 'L1301', reprendre: 'cadence run --reponse autre-id "…"' }]));
    expect(await lire()).toEqual(['cadence:L1301', 'cadence run --reponse autre-id "…"']);
    expect(await n.eval(`document.querySelector('#questions-liste [data-run]').dataset.run`)).toContain('L1301');
  }, 60_000);

  it('320, 390, 600, 840, 1280 px et 844 × 390 : bulle ouverte dans l’écran, pas de défilement horizontal, cible de 24 px au moins ; captures (SALLE_CAPTURES)', async () => {
    const { n } = await pageDeVues(1280, vue([enVol('L1'), ...SEPT]), fermer);
    await n.eval(`document.getElementById('questions-bouton').click()`);
    for (const [l, h] of [[320, 900], [390, 900], [600, 900], [840, 900], [1280, 900], [844, 390]] as const) {
      await n.largeur(l, h);
      const m = await n.eval<{ gauche: number; droite: number; largeur: number; deborde: boolean; cible: number[]; montree: boolean }>(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => {
        const b = document.getElementById('questions-liste').getBoundingClientRect(), c = document.getElementById('questions-bouton').getBoundingClientRect();
        ok({ gauche: b.left, droite: b.right, largeur: innerWidth, deborde: document.documentElement.scrollWidth > innerWidth, cible: [c.width, c.height], montree: ${montre('#questions-liste')} }); })))`);
      expect(m.montree, `${l}`).toBe(true);
      expect(m.gauche, `${l}`).toBeGreaterThanOrEqual(0);
      expect(m.droite, `${l}`).toBeLessThanOrEqual(m.largeur);
      expect(m.deborde, `${l}`).toBe(false);
      expect(Math.min(...m.cible), `${l}`).toBeGreaterThanOrEqual(24);
      if (process.env.SALLE_CAPTURES) {
        mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
        writeFileSync(join(process.env.SALLE_CAPTURES, `salle-questions-l1189-${l}x${h}.png`), Buffer.from(await n.capture(), 'base64'));
      }
    }
  }, 90_000);
});
