// L1126/t6 : la revue de la passe t5 (~/projects/developpeur/.cadence/revues/cadence-L1126_t5.md, 11-12 11 h 10) et la décision du lead après
// trois passes non conformes sur le même sujet. Un run vu seulement dans le journal du moteur n'est JAMAIS dit « bloqué » par une durée de
// silence (runs sains réels de 93 à 124 min sans une ligne) : il vole, « vu par le moteur, dernière ligne il y a N min » ; seul un mot du moteur
// pour son lot change son état (QUESTION : en attente ; ÉCHEC, ARRÊT, REFUS : bloqué ; FINI, INTÉGRÉ… : il quitte la salle) ; 24 h après sa
// dernière ligne il est replié, « run du moteur sans fin écrite — vérifier sur <machine> », sans commande `--clore`. Mineur 3 : `--etat` exporte 48 h.
process.env.TZ = 'Europe/Paris';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { etatDeCetteMachine } from '../src/salle/salle-commande.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { runsDuMoteur } from '../src/salle/salle-evenements.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { vueFigee } from './salle-fixture-11-12.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue, ligneRepliee, reponseQuestion, texteQuestion, titreReplies } = await import(`${PAGE}bord.mjs`);
const { abandonne, couleurAppareil, horsDuCiel, sousEtiquette } = await import(`${PAGE}disposition.mjs`);

const a = (hm: string, jour = 11) => new Date(`2026-12-${jour}T${hm}+01:00`);
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
const ligne = (hm: string, type: string, m: string, lot: string, texte = '', jour = 11): Evenement =>
  ({ heure: a(hm, jour).toISOString(), type, machine: m, lot, texte, source: 'moteur' });
const duJournal = (v: VueSalle) => v.machines.flatMap((m) => m.runs).filter((r) => r.moteur);
const etat = (lignes: Evenement[], machine = 'tour') => runsDuMoteur(machine, lignes, []).map((r) => [cle(r), r.statut, r.raison]);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

describe('L1126/t6 majeur 1 : jamais « bloqué » par une durée de silence', () => {
  it('run sain de 124 min sans une ligne (réel : L1049, 10-12, 21:13 → 23:17) : en vol à chaque minute, « dernière ligne il y a N », puis parti au FINI', () => {
    const lance = [ligne('21:13', 'lancé', 'tour', 'cadence:L1049', '', 10)];
    const [r] = runsDuMoteur('tour', lance, []);
    expect([cle(r!), r!.statut, r!.raison, r!.dernier, r!.etapes[1]!.etat]).toEqual(['cadence:L1049', 'vol', '', a('21:13', 10).toISOString(), 'actif']);
    for (const [hm, dit] of [['21:33', '20 min'], ['22:43', '1 h 30'], ['22:44', '1 h 31'], ['23:16', '2 h 03']] as const) {
      const t = a(hm, 10).getTime();
      expect(sousEtiquette(r, t)).toBe(`vu par le moteur, dernière ligne il y a ${dit}`); // t5 : « bloqué depuis … » dès 22:43
      expect([horsDuCiel(r, t, [r]), couleurAppareil(r)]).toEqual([false, '--green']);
      expect(etatsDeLaVue({ machines: [{ nom: 'tour', runs: [r] }] }, t).enVol).toBe(1);
    }
    // les deux autres runs sains du 10-12 : 96 min (13:01 → 14:37) et 93 min (18:56 → 20:29)
    expect(etat([ligne('13:01', 'lancé', 'tour', 'cadence:L1027', '', 10), ligne('18:56', 'lancé', 'tour', 'cadence:L1126/t1', '', 10)]).map((x) => x[1])).toEqual(['vol', 'vol']);
    expect(etat([...lance, ligne('23:17', 'fini', 'tour', 'cadence:L1049', 'fini rc=integre', 10)])).toEqual([]);
  });

  it('aucune borne en config ne le bloque non plus : runsDuMoteur ne reçoit ni horloge ni borne', () => {
    expect(runsDuMoteur.length).toBe(3);
    expect(readFileSync(join(import.meta.dirname, '..', 'src', 'salle', 'salle-evenements.ts'), 'utf8')).not.toMatch(/MOTEUR_MUET_MIN/);
  });

  it('une ligne de son lot qui n’est pas un signal (une étape Porte sur sa machine, une REVUE) le laisse en vol et date sa dernière ligne', () => {
    const lignes = [ligne('08:00', 'lancé', 'tour', 'p:L1'), ligne('08:20', 'etape', 'tour', 'p:L1', 'Porte'), ligne('08:30', 'porte', 'tour', 'p:L1')];
    expect(etat(lignes)).toEqual([['p:L1', 'vol', '']]); // second avis de la revue : il disparaissait dès l'étape Porte
    expect(runsDuMoteur('tour', lignes, [])[0]!.dernier).toBe(a('08:30').toISOString());
    expect(etat([...lignes, ligne('08:40', 'revue-échec', '', 'p:L1', 'worktree impossible')])).toEqual([['p:L1', 'vol', '']]); // l'échec d'une revue n'est pas celui du run
  });
});

describe('L1126/t6 : seul un mot du moteur pour son lot change l’état d’un run du journal', () => {
  const lance = ligne('08:00', 'lancé', 'tour', 'p:L1');

  it('QUESTION qui nomme la machine (réel : L1126, 10-12 14:01) : en attente, « question posée », pas effacé ; sans machine : pareil', () => {
    for (const m of ['tour', '']) {
      const [r] = runsDuMoteur('tour', [lance, ligne('08:30', 'question', m, 'p:L1', 'quelle base ?')], []);
      expect([cle(r!), r!.statut, r!.raison, r!.dernier, r!.moteur]).toEqual(['p:L1', 'attend', 'question posée', a('08:30').toISOString(), true]);
      const t = a('08:40').getTime(), v = { machines: [{ nom: 'tour', runs: [r] }] };
      expect(sousEtiquette(r, t)).toBe('question posée · hors place');
      expect(couleurAppareil(r)).toBe('--amber');
      expect(etatsDeLaVue(v, t).question.map(cle)).toEqual(['p:L1']);
      expect(etatsDeLaVue(v, t).enVol).toBe(0);
      expect(texteQuestion(r, t)).toBe('question posée depuis 08 h 30 · hors place');
      // une question ne se replie jamais, même après 24 h : elle reste au bandeau
      expect(abandonne(r, a('09:00', 12).getTime())).toBe(false);
    }
    // l'autre côté : la question d'une autre machine, ou d'un autre lot, n'est pas la sienne
    expect(etat([lance, ligne('08:30', 'question', 'ci-runner', 'p:L1')])).toEqual([['p:L1', 'vol', '']]);
    expect(etat([lance, ligne('08:30', 'question', 'tour', 'p:L2')])).toEqual([['p:L1', 'vol', '']]);
  });

  it('la réponse à une question vue par le moteur : sa machine, aucune commande ; un run lu garde la sienne', () => {
    const [r] = runsDuMoteur('tour', [lance, ligne('08:30', 'question', 'tour', 'p:L1')], []);
    expect(reponseQuestion(r)).toEqual({ texte: 'vue par le moteur — répondre sur tour' });
    expect(reponseQuestion({ id: 'x1', machine: 'tour' })).toEqual({ texte: 'répondre :', commande: 'cadence run --reponse x1 "…"' });
    expect(reponseQuestion({ id: 'x1', machine: 'tour', reprendre: 'cadence run --reponse x1 "oui"' }).commande).toBe('cadence run --reponse x1 "oui"');
  });

  it.each([['échec', 'porte rouge'], ['echec', ''], ['arrêt', 'SIGTERM reçu'], ['arret', ''], ['refus', 'intégration refusée']])('%s : bloqué depuis cette ligne, la raison dit le mot du moteur', (mot, texte) => {
    const [r] = runsDuMoteur('tour', [lance, ligne('08:30', mot, 'tour', 'p:L1', texte || mot)], []);
    expect([r!.statut, r!.raison, r!.dernier, r!.etapes[1]!.etat]).toEqual(['bloque', `${mot} écrit par le moteur${texte ? ` : ${texte}` : ''}`, a('08:30').toISOString(), 'rouge']);
    expect(sousEtiquette(r, a('08:42').getTime())).toBe('bloqué depuis 12 min');
    expect(couleurAppareil(r)).toBe('--red');
  });

  it('le dernier signal l’emporte ; un LANCÉ plus récent du lot sur la machine repart en vol', () => {
    const q = ligne('08:30', 'question', 'tour', 'p:L1'), e = ligne('08:50', 'échec', 'tour', 'p:L1', 'porte rouge');
    expect(etat([lance, q, e])[0]![1]).toBe('bloque');
    expect(etat([lance, e, { ...q, heure: a('08:55').toISOString() }])[0]![1]).toBe('attend');
    expect(runsDuMoteur('tour', [lance, e, ligne('09:00', 'lancé', 'tour', 'p:L1')], []).map((r) => [r.debut, r.statut])).toEqual([[a('09:00').toISOString(), 'vol']]);
  });

  it.each(['fini', 'intégré', 'intégré-auto', 'integre', 'a_revoir', 'relance', 'vide'])('%s : il quitte la salle, que la ligne nomme sa machine ou aucune ; pas sur la ligne d’une autre machine', (mot) => {
    expect(etat([lance, ligne('08:30', mot, 'tour', 'p:L1')])).toEqual([]);
    expect(etat([lance, ligne('08:30', mot, '', 'p:L1')])).toEqual([]);
    expect(etat([lance, ligne('08:30', mot, 'ci-runner', 'p:L1')])).toEqual([['p:L1', 'vol', '']]); // le FINI tardif d'un autre run du lot
    expect(etat([ligne('07:30', mot, 'tour', 'p:L1'), lance])).toEqual([['p:L1', 'vol', '']]); // la fin du run précédent
  });

  it('relancé sur une autre machine à la même minute, plus bas dans le journal : l’ancien est fini (second avis : les deux restaient)', () => {
    const lignes = [lance, ligne('08:00', 'lancé', 'ci-runner', 'p:L1', 'relance')];
    expect(etat(lignes)).toEqual([]);
    expect(etat(lignes, 'ci-runner')).toEqual([['p:L1', 'vol', '']]);
  });

  it('un run lu déjà fini avant la ligne LANCÉ n’est pas ce lancement (second avis : la relance de 08:00 était masquée par le run fini à 07:55)', () => {
    const lu = (plus: Partial<RunSalle>) => ({ projet: 'p', lot: 'L1', machine: 'tour', debut: a('07:52').toISOString(), ...plus }) as RunSalle;
    expect(runsDuMoteur('tour', [lance], [lu({ statut: 'fini', fin: a('07:55').toISOString() })]).map(cle)).toEqual(['p:L1']);
    expect(runsDuMoteur('tour', [lance], [lu({ statut: 'vol' })])).toEqual([]); // le même run, lu : pas deux fois
    expect(runsDuMoteur('tour', [lance], [lu({ statut: 'fini', fin: a('08:04').toISOString() })])).toEqual([]); // fini après sa ligne : c'est lui
  });
});

describe('L1126/t6 majeur 2 : au-delà de 24 h sans fin écrite, ligne repliée sans commande --clore', () => {
  it('la vraie salle figée, le 12-12 à 09:00 : 3 runs du journal en vol côté serveur, repliés ; « run du moteur sans fin écrite — vérifier sur <machine> », aucune commande', async () => {
    const v = await vueFigee(a('09:00', 12)), t = a('09:00', 12).getTime();
    expect(duJournal(v).map((r) => [cle(r), r.statut])).toEqual([['cadence:L1083', 'vol'], ['cadence:L1084', 'vol'], ['cadence:L1085', 'vol']]);
    const e = etatsDeLaVue({ ...v, machines: v.machines.filter((m) => m.erreur) }, t);
    expect(e.enVol).toBe(0);
    expect(e.abandonnes.map((x: object) => ligneRepliee(x, t))).toEqual([
      { texte: 'cadence:L1083 sur tour, run du moteur sans fin écrite — vérifier sur tour' },
      { texte: 'cadence:L1084 sur tour, run du moteur sans fin écrite — vérifier sur tour' },
      { texte: 'cadence:L1085 sur ci-runner, run du moteur sans fin écrite — vérifier sur ci-runner' }]);
    expect(JSON.stringify(e.abandonnes.map((x: { nettoyer?: string }) => x.nettoyer))).toBe('[null,null,null]');
    // le titre ne les dit pas « arrêtés » (on n'en sait rien) : comptés à part des runs lus
    expect(titreReplies(e.abandonnes)).toBe('3 runs du moteur sans fin écrite');
    expect(titreReplies(e.abandonnes.slice(0, 1))).toBe('1 run du moteur sans fin écrite');
    expect(titreReplies(etatsDeLaVue(v, t).abandonnes)).toBe('9 runs arrêtés · 3 runs du moteur sans fin écrite');
    // toute la page : aucune commande --clore ne nomme un run du moteur
    expect(etatsDeLaVue(v, t).abandonnes.filter((x: { nettoyer?: string }) => /moteur /.test(x.nettoyer ?? ''))).toEqual([]);
  });

  it('les deux côtés de 24 h : 23 h 59 après sa dernière ligne il vole dans le ciel, 24 h 01 après il est replié ; un bloqué par ÉCHEC aussi, sans commande', () => {
    const [r] = runsDuMoteur('tour', [ligne('08:00', 'lancé', 'tour', 'p:L1'), ligne('09:00', 'revue', '', 'p:L1')], []);
    expect([abandonne(r, a('08:59', 12).getTime()), abandonne(r, a('09:01', 12).getTime())]).toEqual([false, true]);
    const [b] = runsDuMoteur('tour', [ligne('08:00', 'lancé', 'tour', 'p:L1'), ligne('09:00', 'échec', 'tour', 'p:L1')], []);
    const e = etatsDeLaVue({ machines: [{ nom: 'tour', runs: [b] }] }, a('09:01', 12).getTime());
    expect(e.abandonnes.map((x: object) => ligneRepliee(x))).toEqual([{ texte: 'p:L1 sur tour, run du moteur sans fin écrite — vérifier sur tour' }]);
  });

  it('un run lu (un vrai run de cadence run) garde sa commande --clore et son texte ; en vol, il ne se replie jamais par l’âge', () => {
    const lu = { id: '20261210-1', projet: 'p', lot: 'L2', machine: 'tour', statut: 'bloque', raison: 'porte rouge', debut: a('08:00', 10).toISOString(),
      dernier: a('08:30', 10).toISOString(), etape: 'Porte', etapes: [], demande: '' } as RunSalle;
    const t = a('09:00').getTime(), e = etatsDeLaVue({ machines: [{ nom: 'tour', runs: [lu] }] }, t);
    expect(e.abandonnes.map((x: object) => ligneRepliee(x, t))).toEqual([{ texte: 'p:L2 sur tour, sans bouger depuis 24 h 30 — nettoyer :', commande: 'cadence run --clore 20261210-1' }]);
    expect([titreReplies(e.abandonnes), titreReplies([...e.abandonnes, { ...e.abandonnes[0], arrete: lu.dernier }])]).toEqual(['1 run abandonné', '2 runs arrêtés']);
    expect(abandonne({ ...lu, statut: 'vol' }, t)).toBe(false);
    expect(abandonne({ ...lu, statut: 'vol', moteur: true }, t)).toBe(true);
  });
});

describe('L1126/t6 mineur 3 : `cadence salle --etat` exporte 48 h du journal, toutes ses lignes', () => {
  /** Un journal de 300 lignes : un LANCÉ il y a 30 h, puis une ligne d'un autre lot toutes les 5 min, et une ligne de 49 h. */
  const dossier = () => {
    const d = tempDir(), journal = join(d, 'moteur.log'), t0 = a('09:00', 12).getTime();
    const jour = (t: number) => new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }).slice(0, 16);
    const lignes = [`${jour(t0 - 49 * 3600_000)} LANCÉ tour p:L0`, `${jour(t0 - 30 * 3600_000)} LANCÉ tour p:L1`];
    for (let i = 298; i > 0; i--) lignes.push(`${jour(t0 - i * 5 * 60_000)} REVUE q:L${i} : conforme`);
    writeFileSync(journal, `${lignes.join('\n')}\n`);
    const config: ConfigSalle = { machines: [{ nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' } as MachineConfig], sources: [{ nom: 'moteur', fichier: journal }],
      bloqueApresMin: 20, port: 0, fichier: null };
    return { d, config };
  };

  it('le LANCÉ de 30 h et les 299 lignes de moins de 48 h sortent (t5 : 24 h et 200 lignes au plus) ; pas la ligne de 49 h', () => {
    const { d, config } = dossier(), e = etatDeCetteMachine(config, [d], {}, a('09:00', 12));
    expect(e.evenements!.length).toBe(299);
    expect(e.evenements!.filter((x) => x.type === 'lancé').map((x) => x.lot)).toEqual(['p:L1']);
  });

  it('une salle qui ne reçoit le journal que par --etat garde le run de 30 h, replié ; son fil ne montre que 24 h', async () => {
    const { d, config } = dossier(), exporte = etatDeCetteMachine(config, [d], {}, a('09:00', 12));
    let t = a('08:59', 12), ok = true;
    const machines = [{ nom: 'relais', libelle: '', lire: 'ssh', hote: 'relais' }, { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' }] as MachineConfig[];
    const s = serveurSalle({ config: { machines, sources: [], bloqueApresMin: 20, port: 0, fichier: null }, dossiers: [], projets: [], env: {}, maintenant: () => t,
      lireDistante: (m): Promise<EtatMachine> => (m.nom === 'relais' && ok ? Promise.resolve({ ...exporte, runs: [] }) : Promise.reject(new Error('ssh: refusé'))),
      compterCommits: async () => 0 });
    fermer.push(s.fermer);
    await s.relireDistantes();
    t = a('09:00', 12); ok = true;
    await s.relireDistantes();
    const v = s.relire(), ms = t.getTime();
    expect(duJournal(v).map((r) => [r.machine, cle(r), r.statut, abandonne(r, ms)])).toEqual([['tour', 'p:L1', 'vol', true]]);
    expect(v.evenements.filter((x) => !x.panne && ms - Date.parse(x.heure) > 24 * 3600_000)).toEqual([]);
  });
});

it('docs/salle.md et le changelog disent la règle : jamais bloqué par le silence, les mots du moteur, le repli sans commande, 48 h par --etat', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');
  expect(doc).toMatch(/never « bloqué » for being silent/);
  expect(doc).toMatch(/« vu par le moteur, dernière ligne il y a N min »/);
  expect(doc).toMatch(/`QUESTION`[^.]*« question posée »/);
  expect(doc).toMatch(/`ÉCHEC`, `ARRÊT` or `REFUS`/);
  expect(doc).toMatch(/« run du moteur sans fin écrite — vérifier sur <machine> », with no command/);
  expect(doc).toMatch(/`cadence salle --etat` exports the lines of the last 48 h, all of them/);
  expect(doc).not.toMatch(/sans événement depuis N min\S* only after/);
  const entree = entreeDuLot(join(import.meta.dirname, '..'), 'L1126'); // le fragment, ou la section publiée une fois le fragment retiré
  expect(entree).toMatch(/never « bloqué » for being silent/);
  expect(entree).toMatch(/« run du moteur sans fin écrite — vérifier sur <machine> », with no `cadence run --clore` command/);
  expect(entree).toMatch(/`cadence salle --etat` now exports the lines of the last 48 h/);
});

describe.skipIf(!AVEC_CHROME)('L1126/t6 la page nourrie de la vraie salle, à 1440 px', () => {
  const capture = async (n: { capture: () => Promise<string> }, nom: string) => {
    if (!process.env.SALLE_CAPTURES) return;
    mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
    writeFileSync(join(process.env.SALLE_CAPTURES, nom), Buffer.from(await n.capture(), 'base64'));
  };

  it('à 10:57 (124 min après le LANCÉ de 08:53 ajouté) : avion en contour, vert, « dernière ligne il y a 2 h 04 », aucun rouge ; QUESTION avec machine : ambre, bandeau sans commande', async () => {
    const plus = (t: string) => `${t.trimEnd()}\n2026-12-11 08:53 LANCÉ tour status:L30\n2026-12-11 09:40 QUESTION ci-runner cadence:L1085 : quelle base ?\n`;
    const v = await vueFigee(a('10:57'), { journal: plus });
    const { n } = await pageDeVues(1440, v, fermer);
    const lu = await n.eval<{ avions: [string, string, boolean][]; question: string[]; codes: string[]; enVol: string }>(`(() => ({
      avions: [...document.querySelectorAll('#avions .appareil')].filter((g) => g.classList.contains('contour'))
        .map((g) => [g.querySelector('[data-etiquette]').textContent, g.dataset.statut, g.classList.contains('contour')]),
      question: [...document.querySelectorAll('#question > div')].map((e) => e.textContent),
      codes: [...document.querySelectorAll('#question code')].map((e) => e.textContent),
      enVol: document.getElementById('enVol').textContent }))()`);
    expect(lu.avions).toEqual([['cadence:L1084 · vu par le moteur, dernière ligne il y a 2 h 24', 'vol', true], ['cadence:L1083 · vu par le moteur, dernière ligne il y a 2 h 10', 'vol', true],
      ['status:L30 · vu par le moteur, dernière ligne il y a 2 h 04', 'vol', true], ['cadence:L1085 · question posée · hors place', 'attend', true]]);
    expect(lu.question.find((q) => q.startsWith('cadence:L1085'))).toBe('cadence:L1085question posée depuis 09 h 40 · hors place — vue par le moteur — répondre sur ci-runner');
    expect(lu.codes.filter((c) => /moteur /.test(c))).toEqual([]);
    await capture(n, 'salle-t6-124-min-question-1440.png');
  }, 90_000);

  it('le 12-12 à 09:00 : les 3 runs du journal sont sous le ciel, « run du moteur sans fin écrite — vérifier sur … », sans <code> ; les runs lus gardent leur commande', async () => {
    const v = await vueFigee(a('09:00', 12));
    const { n } = await pageDeVues(1440, v, fermer);
    await n.eval(`document.querySelector('#abandonnes').open = true`);
    const lu = await n.eval<{ lignes: [string, string | null][]; contours: number; titre: string }>(`(() => ({
      titre: document.querySelector('#abandonnes summary').textContent,
      lignes: [...document.querySelectorAll('#abandonnes li')].map((li) => [li.textContent, li.querySelector('code')?.textContent ?? null]),
      contours: document.querySelectorAll('#avions .appareil.contour').length }))()`);
    expect(lu.contours).toBe(0);
    expect(lu.titre).toBe('9 runs arrêtés · 3 runs du moteur sans fin écrite');
    expect(lu.lignes.filter(([t]) => /run du moteur/.test(t))).toEqual([
      ['cadence:L1083 sur tour, run du moteur sans fin écrite — vérifier sur tour', null],
      ['cadence:L1084 sur tour, run du moteur sans fin écrite — vérifier sur tour', null],
      ['cadence:L1085 sur ci-runner, run du moteur sans fin écrite — vérifier sur ci-runner', null]]);
    const autres = lu.lignes.filter(([t]) => !/run du moteur/.test(t));
    expect(autres.length).toBeGreaterThan(0);
    for (const [t, code] of autres) { expect(t).toMatch(/ — nettoyer : cadence run --clore \S+$/); expect(code).toMatch(/^cadence run --clore \S+$/); }
    expect(lu.lignes.map(([t]) => t).join('\n')).not.toMatch(/--clore moteur/);
    await capture(n, 'salle-t6-repli-24h-1440.png');
  }, 90_000);
});
