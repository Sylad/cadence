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

// Revue L1189 du 16-12 (deux relecteurs) : chaque défaut, son scénario.
describe.skipIf(!AVEC_CHROME)('L1189, revue du 16-12 : plus de texte ambre pour une question, Échap hors bulle, focus gardé, aria', () => {
  const fermer: (() => Promise<void>)[] = [];
  afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

  /** Les textes visibles en ambre (couleur d'un élément HTML, remplissage d'un texte SVG) qui parlent d'une question. */
  const AMBRES = `[...document.querySelectorAll('body *')].filter((e) => e.childElementCount === 0 && /question|hors place|--reponse/i.test(e.textContent)
    && e.getBoundingClientRect().height > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden'
    && (e instanceof SVGElement ? getComputedStyle(e).fill : getComputedStyle(e).color) === '${AMBRE}').map((e) => e.textContent)`;
  // les 7 du 04 au 10-12, une question d'1 h 59 (encore dans le ciel) ; le fil a l'événement de chacune (type « question »)
  const recente = question('L1200', 119);
  const evenements = [...SEPT, recente].map((r) => ({ heure: r.dernier, type: 'question', machine: 'big', lot: `cadence:${r.lot}`, texte: 'question posée', run: r.id }));
  const vueRevue = vue([enVol('L1'), ...SEPT, recente], { evenements });

  for (const largeur of [390, 1280]) {
    it(`${largeur} px : aucun texte ambre ne parle d'une question, SVG et fil compris ; la question récente est dite en gris`, async () => {
      const { n } = await pageDeVues(largeur, vueRevue, fermer);
      expect(await n.eval(AMBRES)).toEqual([]);
      // le scénario n'est pas vide : la question récente et le fil sont bien à l'écran, en texte neutre
      expect(await n.eval(`[...document.querySelectorAll('body *')].some((e) => e.childElementCount === 0 && /hors place/.test(e.textContent) && e.getBoundingClientRect().height > 0)`)).toBe(true);
      expect(await n.eval(`[...document.querySelectorAll('.k')].filter((e) => e.textContent === 'QUESTION' && e.getBoundingClientRect().height > 0).length`)).toBeGreaterThan(0);
      if (process.env.SALLE_CAPTURES) {
        mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
        writeFileSync(join(process.env.SALLE_CAPTURES, `salle-questions-l1189-revue-${largeur}.png`), Buffer.from(await n.capture(), 'base64'));
      }
    }, 60_000);
  }

  it('sans run en vol, « À bord » suit d’office la question la plus récente : rien d’ambre n’y parle de question non plus', async () => {
    const { n } = await pageDeVues(1280, vue([...SEPT, recente], { evenements }), fermer);
    expect(await n.eval(`document.getElementById('bord-nom').textContent`)).toBe('cadence:L1200');
    expect(await n.eval(AMBRES)).toEqual([]);
  }, 60_000);

  it('390 px : la liste du téléphone ne garde que la question de moins de 2 h (comme le ciel) ; les 7 anciennes ne sont que sous l’icône', async () => {
    const { n, pousser } = await pageDeVues(390, vue([enVol('L1'), ...SEPT, question('L1200', 119), question('L1201', 121)]), fermer);
    const lignes = `[...document.querySelectorAll('#cartes-etroites .lr')].map((e) => e.querySelector('.n').textContent)`;
    expect(await n.eval(lignes)).toEqual(['cadence:L1', 'cadence:L1200']);
    // la ligne de la question récente : ni son nom, ni son état, ni son fond ne sont ambre (seul l'avion ✈ garde la couleur de son état, comme au ciel)
    expect(await n.eval(`(() => { const l = document.querySelector('#cartes-etroites .lr[data-run$="L1200"]'), c = (s) => getComputedStyle(l.querySelector(s)).color;
      return [c('.n'), c('.e'), getComputedStyle(l).backgroundColor, getComputedStyle(l).borderTopStyle, c('.av')]; })()`))
      .toEqual(['rgb(232, 238, 245)', 'rgb(138, 154, 171)', 'rgba(0, 0, 0, 0)', 'none', AMBRE]);
    expect(await n.eval(`document.getElementById('questions-n').textContent`)).toBe('9');
    // la même question passe les 2 h : elle quitte la liste
    await pousser(vue([enVol('L1'), question('L1200', 121)]));
    expect(await n.eval(lignes)).toEqual(['cadence:L1']);
  }, 60_000);

  it('Échap tapé ailleurs, bulle fermée (focus sur un avion du ciel) : Maj+Tab jusqu’à l’icône l’ouvre, et le premier survol aussi', async () => {
    const { n } = await pageDeVues(1280, vue([enVol('L1'), ...SEPT]), fermer);
    await n.eval(`document.querySelector('#avions .appareil').focus()`);
    await n.touche('Escape');
    for (let i = 0; i < 40 && await n.eval(`document.activeElement.id`) !== 'questions-bouton'; i++) await n.touche('Tab', { shift: true });
    expect(await n.eval(`[document.activeElement.id, ${montre('#questions-liste')}]`)).toEqual(['questions-bouton', true]);
    await n.eval(`document.activeElement.blur()`);
    await n.touche('Escape'); // focus sur le corps de la page, souris ailleurs : rien n'est montré, rien n'est « tué »
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.souris(x, y);
    expect(await n.eval(montre('#questions-liste'))).toBe(true);
  }, 60_000);

  it('Échap pendant le survol puis l’icône qui part : la question suivante s’ouvre au premier survol', async () => {
    const { n, pousser } = await pageDeVues(1280, vue(SEPT), fermer);
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.souris(x, y);
    await n.touche('Escape');
    expect(await n.eval(montre('#questions-liste'))).toBe(false);
    await pousser(vue([enVol('L1')])); // toutes répondues, la souris est encore là où était l'icône
    expect(await n.eval(`[${montre('#questions-bouton')}, document.getElementById('questions').classList.contains('tue')]`)).toEqual([false, false]);
    await n.souris(5, 1000);
    await pousser(vue([question('L1300', 300)]));
    const [x2, y2] = await n.eval<[number, number]>(centre);
    await n.souris(x2, y2);
    expect(await n.eval(montre('#questions-liste'))).toBe(true);
  }, 60_000);

  it('fermée au clic, la souris et le focus encore sur l’icône quand elle part : la question suivante s’ouvre au focus, sans que la souris ait bougé', async () => {
    const { n, pousser } = await pageDeVues(1280, vue(SEPT), fermer);
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.clic(x, y);
    await n.clic(x, y); // fermée pour de bon (« tue ») tant que la souris et le focus y sont
    expect(await n.eval(`[document.activeElement.id, ${montre('#questions-liste')}]`)).toEqual(['questions-bouton', false]);
    await pousser(vue([enVol('L1')]));
    await pousser(vue([question('L1300', 300)]));
    expect(await n.eval(`document.getElementById('questions').classList.contains('tue')`)).toBe(false);
    await n.eval(`document.getElementById('questions-bouton').focus({ focusVisible: true })`);
    expect(await n.eval(montre('#questions-liste'))).toBe(true);
  }, 60_000);

  it('Échap quand la bulle est montrée la ferme toujours (survol, focus) ; aria-expanded dit si elle est montrée', async () => {
    const { n } = await pageDeVues(1280, vue(SEPT), fermer);
    const etat = `new Promise((ok) => setTimeout(() => ok([document.getElementById('questions-bouton').getAttribute('aria-expanded'), ${montre('#questions-liste')}]), 30))`;
    expect(await n.eval(etat)).toEqual(['false', false]);
    const [x, y] = await n.eval<[number, number]>(centre);
    await n.souris(x, y);
    expect(await n.eval(etat)).toEqual(['true', true]);
    await n.touche('Escape');
    expect(await n.eval(etat)).toEqual(['false', false]);
    await n.souris(5, 1000);
    expect(await n.eval(etat)).toEqual(['false', false]);
    await n.touche('Tab');
    expect(await n.eval(etat)).toEqual(['true', true]);
    await n.touche('Escape');
    expect(await n.eval(etat)).toEqual(['false', false]);
    await n.touche('Tab');
    expect(await n.eval(`[document.getElementById('questions').contains(document.activeElement)]`)).toEqual([false]);
    expect(await n.eval(etat)).toEqual(['false', false]);
  }, 60_000);

  it('D-87 : bulle ouverte au clavier, une réponse à une autre question garde le focus et la bulle ; la question qui a le focus répondue, le focus passe à la suivante', async () => {
    const { n, pousser } = await pageDeVues(1280, vue(SEPT), fermer);
    await n.touche('Tab');
    await n.touche('Tab');
    await n.touche('Tab'); // la 2e question, L1102, ouverte par le seul focus (pas de clic)
    await n.eval(`document.activeElement.dataset.marque = 'x'`);
    const lire = `[document.activeElement.textContent, document.activeElement.dataset.marque ?? null, ${montre('#questions-liste')}, document.querySelectorAll('#questions-liste > div').length]`;
    expect(await n.eval(lire)).toEqual(['cadence:L1102', 'x', true, 7]);
    await pousser(vue(SEPT.filter((r) => r.lot !== 'L1101'))); // une autre est répondue
    expect(await n.eval(lire)).toEqual(['cadence:L1102', 'x', true, 6]);
    // sa commande change (relancée ailleurs) : le texte suit, le focus reste sur le même nœud
    await pousser(vue(SEPT.filter((r) => r.lot !== 'L1101').map((r) => (r.lot === 'L1102' ? { ...r, reprendre: 'cadence run --reponse neuf "…"' } : r))));
    expect(await n.eval(lire)).toEqual(['cadence:L1102', 'x', true, 6]);
    expect(await n.eval(`document.activeElement.parentElement.querySelector('code').textContent`)).toBe('cadence run --reponse neuf "…"');
    await pousser(vue(SEPT.filter((r) => r.lot !== 'L1101' && r.lot !== 'L1102'))); // elle est répondue : le focus passe à la suivante
    expect(await n.eval(lire)).toEqual(['cadence:L1103', null, true, 5]);
    await pousser(vue(SEPT.slice(6))); // toutes sauf la dernière : le focus passe à la seule qui reste
    expect(await n.eval(lire)).toEqual(['cadence:L1107', null, true, 1]);
    await pousser(vue([question('L1400', 300)])); // la dernière répondue, une autre arrivée : le focus va à la nouvelle
    expect(await n.eval(lire)).toEqual(['cadence:L1400', null, true, 1]);
  }, 60_000);

  it('D-87 : l’ordre change autour du run qui a le focus (une question plus ancienne arrive, une autre recule) : ordre juste, focus et bulle gardés ; sans focus aussi', async () => {
    const { n, pousser } = await pageDeVues(1280, vue(SEPT.slice(0, 4)), fermer);
    const ordre = `[...document.querySelectorAll('#questions-liste [data-run]')].map((e) => e.textContent)`;
    await n.touche('Tab');
    await n.touche('Tab');
    await n.touche('Tab');
    await n.eval(`document.activeElement.dataset.marque = 'x'`);
    const lire = `[document.activeElement.textContent, document.activeElement.dataset.marque ?? null, ${montre('#questions-liste')}]`;
    expect(await n.eval(lire)).toEqual(['cadence:L1102', 'x', true]);
    // L1104 reposée il y a 13 jours (la plus ancienne), une neuve d'il y a 13 jours et demi avant tout, une d'il y a 5 h à la fin ; L1101 reposée récemment
    const [a, b, c, d] = SEPT;
    const plus = [question('L1600', 13.5 * 24 * 60), { ...d!, dernier: il(13 * 24 * 60) }, b!, c!, { ...a!, dernier: il(6 * 60) }, question('L1601', 5 * 60)];
    await pousser(vue(plus));
    expect(await n.eval(ordre)).toEqual(['cadence:L1600', 'cadence:L1104', 'cadence:L1102', 'cadence:L1103', 'cadence:L1101', 'cadence:L1601']);
    expect(await n.eval(lire)).toEqual(['cadence:L1102', 'x', true]);
    // sans focus dans la bulle (ouverte au clic) : l'ordre suit aussi
    await n.eval(`document.getElementById('questions-bouton').click(); document.getElementById('questions-bouton').click(); document.activeElement.blur()`);
    await pousser(vue([...plus].reverse().map((r, i) => ({ ...r, dernier: il((10 - i) * 60) }))));
    expect(await n.eval(ordre)).toEqual(['cadence:L1601', 'cadence:L1101', 'cadence:L1103', 'cadence:L1102', 'cadence:L1104', 'cadence:L1600']);
  }, 60_000);

  it('D-87 : deux runs du même id sur deux machines sont deux lignes ; une ligne sans commande n’en garde pas une ancienne', async () => {
    const a = question('L1500', 300), b = { ...a, machine: 'autre' };
    const vue2 = (runs: RunSalle[][]) => vue([], { machines: runs.map((rs, i) => ({ nom: i ? 'autre' : 'big', libelle: '', lire: 'local', runs: rs }) as MachineSalle) });
    const { n, pousser } = await pageDeVues(1280, vue2([[a], [b]]), fermer);
    const lire = `[...document.querySelectorAll('#questions-liste > div')].map((d) => [d.querySelector('[data-run]').dataset.run, d.querySelector('code:not([hidden])')?.textContent ?? null])`;
    expect(await n.eval(lire)).toEqual([['big/cadence-L1500', a.reprendre], ['autre/cadence-L1500', a.reprendre]]);
    await pousser(vue2([[{ ...a, statut: 'attend', raison: 'quota atteint', reprendre: undefined }], [b]]));
    expect(await n.eval(lire)).toEqual([['big/cadence-L1500', 'cadence run --reponse cadence-L1500 "…"'], ['autre/cadence-L1500', a.reprendre]]);
  }, 60_000);

  it('la bulle est un groupe nommé (un nom sur un div sans rôle est ignoré)', async () => {
    const { n } = await pageDeVues(1280, vue(SEPT), fermer);
    expect(await n.eval(`[document.getElementById('questions-liste').getAttribute('role'), document.getElementById('questions-liste').getAttribute('aria-label')]`))
      .toEqual(['group', 'Questions de runs en attente, pour le lead']);
  }, 60_000);
});
