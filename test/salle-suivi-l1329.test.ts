// L1329 (D-143) : la salle dit vrai sur les runs arrêtés, les questions sans heure et les nombres du jour. Les cas viennent de la fiche du lot,
// constatés le 31-12 vers 09 h 35 : maritime Q-LBL12/a-part-2 (porte rouge finie à 09:19, INTÉGRÉ-AUTO à 09:27, dessinée rouge à 09:31), L144
// (close le 30-12, sa question du 30-12 à 11:52 encore dessinée le 31-12). L'état « teste » de maritime : test/suivant-etats-projetes-l933.test.ts ;
// la forme des lignes du moteur : test/salle-chiffres-l1298.test.ts.
import { mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planLoader } from '../src/plan/plan-config.js';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { decisionDuLot, lecteurDePlans, runsTranches } from '../src/salle/salle-tranche.js';
import type { Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { etatRun, projet, runDistant } from './salle-helpers.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue, ligneRepliee } = await import(`${PAGE}bord.mjs`);
const { couleurAppareil, horsDuCiel, sousEtiquette } = await import(`${PAGE}disposition.mjs`);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

const le = (jour: number, h: number, m = 0) => new Date(2026, 11, jour, h, m);
const LBL = 'Q-LBL12/a-part-2';
const INTEGRE = `2026-12-31 09:27 INTÉGRÉ-AUTO maritime-atlas:${LBL} : maritime-atlas:${LBL} : conforme, sur main, clos (testé)`;

/** Le plan de maritime, tenu par un autre outil : « teste » est traduit en doing ; `integres` : la clé integratedStatuses, quand il la déclare. */
function maritime(parent: string, etat: string, integres = ''): string {
  const d = projet(parent, 'maritime-atlas');
  mkdirSync(join(d, 'suivi'));
  writeFileSync(join(d, 'cadence.yaml'), "plan:\n  path: suivi/taches.yaml\n  lots: taches\n  idPattern: 'Q-[A-Z]+\\d+(?:/[a-z0-9-]+)?'\n"
    + '  fields: { id: code, title: titre, status: etat }\n  statuses: { todo: prevu, doing: [en_cours, teste, bloque], done: livre }\n' + integres);
  writeFileSync(join(d, 'suivi', 'taches.yaml'), `taches:\n  - { code: ${LBL}, titre: Étiquettes, etat: ${etat} }\n`);
  return d;
}

/** La salle de bout en bout : états sur disque, plan du projet, journal du moteur déclaré en source, /vue lue par HTTP. */
async function salle(parent: string, projets: string[], maintenant: Date, journal?: string): Promise<{ vue: () => Promise<VueSalle>; journal: string }> {
  const fichier = join(parent, 'moteur.log');
  if (journal !== undefined) writeFileSync(fichier, journal);
  const config: ConfigSalle = { machines: [{ nom: 'dark-blue', libelle: '', lire: 'local' }], bloqueApresMin: 20, port: 0, fichier: null,
    sources: journal === undefined ? [] : [{ fichier, nom: 'moteur' }] };
  const s = serveurSalle({ config, dossiers: [parent], projets, env: {}, maintenant: () => maintenant, compterCommits: async () => 0 });
  const url = await s.ecouter(0);
  fermer.push(s.fermer);
  return { journal: fichier, vue: async () => { s.relire(); return await (await fetch(new URL('/vue', url))).json() as VueSalle; } };
}

/** Le run du constat : lancé à 08:10, porte rouge, fini à 09:19. */
function porteRouge(parent: string, repo: string): void {
  const f = etatRun(parent, { id: '20261231081000-4242', repo, lot: LBL, etat: 'porte-rouge', debut: le(31, 8, 10).toISOString(),
    etapes: [{ nom: 'session', depuis: le(31, 8, 10).toISOString() }, { nom: 'porte', depuis: le(31, 9, 2).toISOString() }, { nom: 'fin', depuis: le(31, 9, 19).toISOString() }] });
  utimesSync(f, le(31, 9, 19), le(31, 9, 19));
}
const seul = (v: VueSalle): RunSalle => { expect(v.machines[0]!.runs).toHaveLength(1); return v.machines[0]!.runs[0]!; };

describe('L1329, C1 et C5 — un run arrêté dont le lot est intégré n’est plus « bloqué », et /vue dit pourquoi', () => {
  it('vécu 31-12 : Q-LBL12/a-part-2, fini 09:19, INTÉGRÉ-AUTO 09:27, regardé à 09:31 : rangé, gris ; sans la ligne, rouge', async () => {
    const p = realpathSync(tempDir()), d = maritime(p, 'teste'), t = le(31, 9, 31);
    porteRouge(p, d);
    const s = await salle(p, [d], t, '');
    const avant = seul(await s.vue());
    expect([avant.statut, avant.tranche, couleurAppareil(avant, 'Code')]).toEqual(['bloque', undefined, '--red']);
    writeFileSync(s.journal, `${INTEGRE}\n`);
    const vue = await s.vue(), r = seul(vue);
    expect(r.tranche).toBe('lot intégré le 31-12 à 09:27');
    expect([r.statut, r.lot, r.etape]).toEqual([avant.statut, avant.lot, avant.etape]); // le journal range le run, il n'en change rien d'autre
    expect(horsDuCiel(r, t.getTime())).toBe(true);
    expect(couleurAppareil(r, 'Code')).toBe('--dim');
    expect(sousEtiquette(r, t.getTime())).toBe('lot intégré le 31-12 à 09:27');
    const replies = (etatsDeLaVue(vue, t.getTime()) as { abandonnes: unknown[] }).abandonnes.map((x) => ligneRepliee(x, t.getTime()).texte as string);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain('lot intégré le 31-12 à 09:27');
  });

  it('le plan seul, sans journal : « teste » déclaré intégré (integratedStatuses) range le run ; non déclaré, ou « en_cours », il reste rouge', async () => {
    const cas = async (etat: string, integres?: string) => {
      const p = realpathSync(tempDir()), d = maritime(p, etat, integres);
      porteRouge(p, d);
      return seul(await (await salle(p, [d], le(31, 9, 31))).vue()).tranche;
    };
    const cle = '  integratedStatuses: [teste]\n';
    expect(await cas('teste', cle)).toBe('lot intégré (état « teste » du plan)');
    expect(await cas('teste')).toBeUndefined();
    expect(await cas('en_cours', cle)).toBeUndefined();
  });

  it('la raison dure autant que le run : dite encore à 09:18 le lendemain, et le run, arrêté en route, sort de la salle 72 h après sa fin (L1347 ; 24 h avant), avant la ligne qui l’intègre', async () => {
    const p = realpathSync(tempDir()), d = maritime(p, 'teste');
    porteRouge(p, d);
    const demain = (m: number) => new Date(2027, 0, 1, 9, m), a72h = (m: number) => new Date(2027, 0, 3, 9, m);
    expect(seul(await (await salle(p, [d], demain(18), `${INTEGRE}\n`)).vue()).tranche).toBe('lot intégré le 31-12 à 09:27');
    expect(seul(await (await salle(p, [d], a72h(18), `${INTEGRE}\n`)).vue()).tranche).toBe('lot intégré le 31-12 à 09:27');
    expect((await (await salle(p, [d], a72h(20), `${INTEGRE}\n`)).vue()).machines[0]!.runs).toEqual([]);
  });

  it('le journal ne crée aucun run : une intégration d’un lot sans run laisse la salle vide', async () => {
    const p = realpathSync(tempDir()), d = maritime(p, 'teste');
    expect((await (await salle(p, [d], le(31, 9, 31), `${INTEGRE}\n`)).vue()).machines[0]!.runs).toEqual([]);
  });
});

describe('L1329, C1 — les gardes de la ligne d’intégration', () => {
  const T = le(31, 9, 31);
  const run = (plus: Partial<RunSalle> = {}) => runDistant('r1', 'maritime-atlas', LBL, 'Porte', 'bloque', T,
    { raison: 'porte rouge', fin: le(31, 9, 19).toISOString(), dernier: le(31, 9, 19).toISOString(), ...plus });
  const ligne = (plus: Partial<Evenement> = {}): Evenement =>
    ({ heure: le(31, 9, 27).toISOString(), type: 'intégré-auto', machine: '', lot: `maritime-atlas:${LBL}`, texte: 'conforme', source: 'moteur', ...plus });
  const tranche = (e: Evenement[], r = run()) => runsTranches([r], [], () => null, T, e)[0]!.tranche;

  it('INTÉGRÉ comme INTÉGRÉ-AUTO ; un autre mot ne range rien', () => {
    expect(tranche([ligne()])).toBe('lot intégré le 31-12 à 09:27');
    expect(tranche([ligne({ type: 'intégré' })])).toBe('lot intégré le 31-12 à 09:27');
    for (const type of ['intégré-échec', 'fini', 'revue', 'livré']) expect(tranche([ligne({ type })]), type).toBeUndefined();
  });

  it('postérieure au dernier signe de vie : une minute après oui, la même minute ou avant non (le lot a été relancé depuis)', () => {
    expect(tranche([ligne({ heure: le(31, 9, 20).toISOString() })])).toBe('lot intégré le 31-12 à 09:20');
    expect(tranche([ligne({ heure: le(31, 9, 19).toISOString() })])).toBeUndefined();
    expect(tranche([ligne({ heure: le(31, 9, 18).toISOString() })])).toBeUndefined();
  });

  it('le lot exact du projet exact : autre projet, lot voisin, lot sans projet : non', () => {
    for (const lot of [`eywa:${LBL}`, 'maritime-atlas:Q-LBL12/a-part-21', 'maritime-atlas:Q-LBL12', LBL]) expect(tranche([ligne({ lot })]), lot).toBeUndefined();
  });

  it('une panne de source, une heure sans jour sûr ne rangent rien ; plusieurs lignes : la dernière est dite', () => {
    expect(tranche([ligne({ panne: true })])).toBeUndefined();
    expect(tranche([ligne({ heureSeule: true })])).toBeUndefined();
    expect(tranche([ligne({ heure: le(31, 9, 29).toISOString() }), ligne()])).toBe('lot intégré le 31-12 à 09:29');
  });

  it('un run vivant, muet ou en question n’est pas rangé par le journal', () => {
    expect(tranche([ligne()], run({ statut: 'vol' }))).toBeUndefined();
    expect(tranche([ligne()], run({ raison: 'sans événement depuis 25 min' }))).toBeUndefined();
    expect(tranche([ligne()], run({ statut: 'attend', raison: 'question posée' }))).toBeUndefined();
  });

  it('le plan passe avant le journal : le lot clos le dit', () => {
    const d = maritime(realpathSync(tempDir()), 'livre');
    expect(runsTranches([run()], [d], lecteurDePlans(), T, [ligne()])[0]!.tranche).toBe('lot clos');
  });

  it('relecture : une sous-tâche se lit par son propre état, jamais par celui de son parent (maritime : parent Q-LBL12)', () => {
    const tranche = (parent: string, tache: string) => {
      const d = maritime(realpathSync(tempDir()), tache, '  integratedStatuses: [teste]\n');
      writeFileSync(join(d, 'cadence.yaml'), readFileSync(join(d, 'cadence.yaml'), 'utf8').replace('status: etat }', 'status: etat, parent: parent }'));
      writeFileSync(join(d, 'suivi', 'taches.yaml'), `taches:\n  - { code: Q-LBL12, titre: Étiquettes, etat: ${parent} }\n  - { code: ${LBL}, titre: Suite, etat: ${tache}, parent: Q-LBL12 }\n`);
      const lots = lecteurDePlans()(d)!;
      expect(lots.get('Q-LBL12')!.tasks.map((t) => t.id)).toEqual(['a-part-2']);
      return runsTranches([run()], [d], () => lots, T)[0]!.tranche;
    };
    expect(tranche('en_cours', 'teste')).toBe('tâche a-part-2 intégrée (état « teste » du plan)');
    expect(tranche('teste', 'en_cours')).toBeUndefined(); // un vrai blocage n'est pas masqué par le parent intégré
    expect(tranche('livre', 'en_cours')).toBe('lot clos');
  });

  it('integratedStatuses nomme un état que statuses ne traduit pas : refusé, avec son nom', () => {
    const d = maritime(realpathSync(tempDir()), 'teste', '  integratedStatuses: [testé]\n');
    expect(() => planLoader(d)).toThrow(/integratedStatuses[\s\S]*testé/);
    const bon = maritime(realpathSync(tempDir()), 'teste', '  integratedStatuses: teste\n'); // un état seul, sans liste
    expect(decisionDuLot(lecteurDePlans()(bon)!, LBL, le(31, 9, 19).getTime(), '2026-12-31')).toBe('lot intégré (état « teste » du plan)');
  });
});

describe('L1329, C2 et C5 — une question sans heure d’un lot clos un jour antérieur n’attend plus personne', () => {
  /** L144 : une question du 30-12 11:52 dont l'état ne note pas l'heure (`posee` absente) ; le lot clos le `clos`. */
  const question = (clos: string, statut: string, maintenant: Date, posee?: string) => {
    const d = projet(realpathSync(tempDir()), 'cadence');
    writeFileSync(join(d, '.cadence', 'raf.yaml'), `lots:\n  - { id: L144, title: Question, status: ${statut}, estimate: 1, created: 2026-12-08${clos ? `, finished: ${clos}` : ''} }\n`);
    const q = runDistant('q1', 'cadence', 'L144', 'Session', 'attend', maintenant, { raison: 'question posée', dernier: le(30, 11, 52).toISOString(), ...(posee ? { posee } : {}) });
    const s = serveurSalle({ config: { machines: [{ nom: 'mini-blue', libelle: '', lire: 'commande', commande: 'x' }], sources: [], bloqueApresMin: 20, port: 0, fichier: null },
      dossiers: [], projets: [d], env: {}, maintenant: () => maintenant, compterCommits: async () => 0, lireDistante: async () => ({ lu: maintenant.toISOString(), runs: [q] }) });
    fermer.push(s.fermer);
    return s;
  };
  const vue = async (...a: Parameters<typeof question>) => {
    const s = question(...a), url = await s.ecouter(0);
    await s.relireDistantes();
    s.relire();
    return await (await fetch(new URL('/vue', url))).json() as VueSalle;
  };
  const enAttente = (v: VueSalle, t: Date) => (etatsDeLaVue(v, t.getTime()) as { question: RunSalle[] }).question.map((r) => r.lot);

  it('vécu : L144, close le 30-12, vue le 31-12 : plus dessinée, et /vue dit « lot clos le 30-12 »', async () => {
    const t = le(31, 9, 35), v = await vue('2026-12-30', 'done', t);
    expect(seul(v).tranche).toBe('lot clos le 30-12');
    expect(enAttente(v, t)).toEqual([]);
    expect(horsDuCiel(seul(v), t.getTime())).toBe(true);
  });

  it('le jour même de la clôture, on ne sait pas qui précède : elle reste ; à minuit passé elle sort ; lot ouvert ou clos sans date : elle reste', async () => {
    const soir = le(30, 23, 59), minuit = le(31, 0, 0), t = le(31, 9, 35);
    expect(enAttente(await vue('2026-12-30', 'done', soir), soir)).toEqual(['L144']);
    expect(enAttente(await vue('2026-12-30', 'done', minuit), minuit)).toEqual([]);
    expect(enAttente(await vue('', 'doing', t), t)).toEqual(['L144']);
    expect(enAttente(await vue('', 'done', t), t)).toEqual(['L144']);
    expect(enAttente(await vue('2026-12-30', 'dropped', t), t)).toEqual([]);
  });

  it('avec son heure, rien ne change : posée après la clôture, elle attend encore', async () => {
    const t = le(31, 9, 35);
    expect(enAttente(await vue('2026-12-29', 'done', t, le(30, 11, 52).toISOString()), t)).toEqual(['L144']);
  });
});
