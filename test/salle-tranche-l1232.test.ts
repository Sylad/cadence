// L1232 : un run arrêté dont le lot a été tranché par le lead (raf apres à une date à venir, raf review postérieur, lot clos) n'est plus montré
// « bloqué depuis N h ». Vécu 17-12 : L1113, run arrêté à 16:28, apres 2026-12-30 posé à 16:51, « bloqué depuis 3 h 58 » à 20:19 — attendu
// « mis de côté jusqu'au 30-12 », gris, hors du ciel. Un run arrêté non tranché reste rouge ; un run vivant muet n'est jamais tranché.
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { toDay } from '../src/dates.js';
import { Plan } from '../src/plan/plan.js';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { decisionDuLot, lecteurDePlans, runsTranches, type LotsDuPlan } from '../src/salle/salle-tranche.js';
import type { RunSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { etatRun, projet, runDistant } from './salle-helpers.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue, ligneRepliee, titreReplies } = await import(`${PAGE}bord.mjs`);
const { couleurAppareil, horsDuCiel, sousEtiquette } = await import(`${PAGE}disposition.mjs`);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });

/** Un plan de raf avec ces lignes de lots (YAML), écrit dans le projet `dir`. */
const plan = (dir: string, lots: string) => writeFileSync(join(dir, '.cadence', 'raf.yaml'), `lots:\n${lots}`);
const lot = (id: string, plus = '', statut = 'todo') =>
  `  - id: ${id}\n    title: "Lot ${id}"\n    status: ${statut}\n    estimate: 1\n    created: 2026-12-08\n${plus}`;
/** Les lots d'un plan en mémoire (YAML). */
function lots(yaml: string): LotsDuPlan {
  const d = realpathSync(tempDir());
  mkdirSync(join(d, '.cadence'), { recursive: true });
  plan(d, yaml);
  return new Map(Plan.load(join(d, '.cadence', 'raf.yaml')).lots().map((l) => [l.id, l]));
}
const local = (j: number, h: number, m: number) => new Date(2026, 11, j, h, m);

describe('L1232 — la décision du plan sur le lot d’un run arrêté', () => {
  const arret = local(17, 16, 28).getTime(), jour = '2026-12-17';

  it('vécu 17-12 : L1113, apres 2026-12-30 → « mis de côté jusqu’au 30-12 » ; le 30-12, l’événement passé, plus rien', () => {
    const l = lots(lot('L1113', '    apres: 2026-12-30\n'));
    expect(decisionDuLot(l, 'L1113', arret, jour)).toBe("mis de côté jusqu'au 30-12");
    expect(decisionDuLot(l, 'L1113', arret, '2026-12-30')).toBeNull();
  });

  it('apres sur un lot encore ouvert : mis de côté jusqu’à ce lot ; clos, plus rien ; illisible ou absent du plan : rien', () => {
    const ouvert = lots(lot('L1', '    apres: L2\n') + lot('L2'));
    expect(decisionDuLot(ouvert, 'L1', arret, jour)).toBe("mis de côté jusqu'à L2");
    expect(decisionDuLot(lots(lot('L1', '    apres: L2\n') + lot('L2', '', 'done')), 'L1', arret, jour)).toBeNull();
    expect(decisionDuLot(lots(lot('L1', '    apres: 12\n')), 'L1', arret, jour)).toBeNull();
    expect(decisionDuLot(ouvert, 'L9', arret, jour)).toBeNull();
  });

  it('revue r2 (Codex, mineur 2) : apres vers un lot qui n’est pas au plan, ou vers le lot lui-même, n’est pas une décision — le run reste rouge', () => {
    const inconnu = lots(lot('L1', '    apres: L9\n'));
    expect(inconnu.has('L9')).toBe(false);
    expect(decisionDuLot(inconnu, 'L1', arret, jour)).toBeNull();
    expect(decisionDuLot(lots(lot('L1', '    apres: L1\n')), 'L1', arret, jour)).toBeNull(); // il attendrait sa propre clôture
    // la référence invalide ne masque pas une vraie décision (revue après l'arrêt), et le même plan avec L9 ouvert tranche
    const revu = lots(lot('L1', '    apres: L9\n    review: { date: 2026-12-17, verdict: "non conforme", time: "17:23" }\n'));
    expect(decisionDuLot(revu, 'L1', arret, jour)).toBe('revu le 17-12 à 17:23 (non conforme)');
    expect(decisionDuLot(lots(lot('L1', '    apres: L9\n') + lot('L9')), 'L1', arret, jour)).toBe("mis de côté jusqu'à L9");
    const m = local(17, 20, 19);
    const [r] = runsTranches([runDistant('r1', 'cadence', 'L1', 'Session', 'bloque', m, { raison: 'porte rouge', fin: new Date(arret).toISOString() })],
      ['/p/cadence'], () => inconnu, m);
    expect(r!.tranche).toBeUndefined();
    expect(sousEtiquette(r, m.getTime())).toBe('bloqué depuis 3 h 51');
    expect(couleurAppareil(r, 'Code')).toBe('--red');
  });

  it('revue r2 (Claude, mineur 2) — limite gardée : apres n’a pas de date au plan, il tranche même posé avant l’arrêt ; passé, il ne tranche plus', () => {
    const l = lots(lot('L1', '    apres: 2026-12-30\n'));
    expect(decisionDuLot(l, 'L1', local(29, 23, 59).getTime(), '2026-12-29')).toBe("mis de côté jusqu'au 30-12");
    expect(decisionDuLot(l, 'L1', local(29, 23, 59).getTime(), '2026-12-30')).toBeNull();
  });

  it('revue tranchée après l’arrêt (minute suivante) : revu ; même minute, avant, indécise : pas tranché', () => {
    const revue = (time: string, verdict = 'non conforme : test absent') =>
      lots(lot('L1', `    review: { date: 2026-12-17, verdict: "${verdict}", time: "${time}" }\n`));
    expect(decisionDuLot(revue('16:29'), 'L1', arret, jour)).toBe('revu le 17-12 à 16:29 (non conforme)');
    expect(decisionDuLot(revue('17:23', 'conforme : revue auto abc'), 'L1', arret, jour)).toBe('revu le 17-12 à 17:23 (conforme)');
    expect(decisionDuLot(revue('16:28'), 'L1', arret + 40_000, jour)).toBeNull(); // 16:28 contre 16:28:40 : qui précède ? on ne devine pas
    expect(decisionDuLot(revue('16:10'), 'L1', arret, jour)).toBeNull();
    expect(decisionDuLot(revue('18:00', 'indécis (session de revue arrêtée sans ligne VERDICT)'), 'L1', arret, jour)).toBeNull();
  });

  it('revue sans heure : le jour d’après tranche, le même jour ne dit pas qui précède', () => {
    const revue = (date: string) => lots(lot('L1', `    review: { date: ${date}, verdict: "non conforme" }\n`));
    expect(decisionDuLot(revue('2026-12-17'), 'L1', arret, jour)).toBeNull();
    expect(decisionDuLot(revue('2026-12-18'), 'L1', arret, '2026-12-18')).toBe('revu le 18-12 (non conforme)');
  });

  it('lot clos ou abandonné : tranché ; une tâche se lit par sa tâche, son lot pour le reste', () => {
    expect(decisionDuLot(lots(lot('L1', '    finished: 2026-12-18\n', 'done')), 'L1', arret, jour)).toBe('lot clos le 18-12');
    expect(decisionDuLot(lots(lot('L1', '', 'dropped')), 'L1', arret, jour)).toBe('lot abandonné au plan');
    const taches = lots(lot('L1', '    tasks:\n      - { id: t1, title: a, status: done }\n      - { id: t2, title: b, status: todo }\n'));
    expect(decisionDuLot(taches, 'L1/t1', arret, jour)).toBe('tâche t1 close');
    expect(decisionDuLot(taches, 'L1/t2', arret, jour)).toBeNull();
    expect(decisionDuLot(taches, 'L1/t9', arret, jour)).toBeNull();
  });
});

describe('L1232, revue (Codex) — ids de lot à barre, tâche close sous un lot ouvert', () => {
  const arret = local(17, 16, 28).getTime(), jour = '2026-12-17';

  it('majeur 1 : le lot « Q4/admin-6 » clos est clos (la barre fait partie de son id) ; ouvert, pas tranché', () => {
    expect(decisionDuLot(lots(lot('Q4/admin-6', '', 'done')), 'Q4/admin-6', arret, jour)).toBe('lot clos');
    expect(decisionDuLot(lots(lot('Q4/admin-6', '', 'dropped')), 'Q4/admin-6', arret, jour)).toBe('lot abandonné au plan');
    expect(decisionDuLot(lots(lot('Q4/admin-6')), 'Q4/admin-6', arret, jour)).toBeNull();
    expect(decisionDuLot(lots(lot('Q4/admin-6', '    apres: 2026-12-30\n')), 'Q4/admin-6', arret, jour)).toBe("mis de côté jusqu'au 30-12");
  });

  it('majeur 1 : la tâche d’un lot à barre (« Q4/admin-6/t1 ») se lit par sa tâche ; un lot « Q4 » voisin ne la prend pas', () => {
    const l = lots(lot('Q4', '    tasks:\n      - { id: admin-6, title: a, status: done }\n')
      + lot('Q4/admin-6', '    tasks:\n      - { id: t1, title: a, status: done }\n      - { id: t2, title: b, status: todo }\n'));
    expect(decisionDuLot(l, 'Q4/admin-6', arret, jour)).toBeNull(); // le lot entier, ouvert — jamais la tâche admin-6 de Q4, close
    expect(decisionDuLot(l, 'Q4/admin-6/t1', arret, jour)).toBe('tâche t1 close');
    expect(decisionDuLot(l, 'Q4/admin-6/t2', arret, jour)).toBeNull();
    expect(decisionDuLot(lots(lot('Q4', '    tasks:\n      - { id: admin-6, title: a, status: done }\n')), 'Q4/admin-6', arret, jour)).toBe('tâche admin-6 close');
  });

  it('mineur 3 : une tâche close sous un lot en cours dit « tâche close », jamais « lot clos » ; abandonnée, « tâche abandonnée » ; lot clos, « lot clos »', () => {
    const sous = (lotStatut: string, tache: string) => lots(lot('L888', `    tasks:\n      - { id: t1, title: a, status: ${tache} }\n`, lotStatut));
    expect(decisionDuLot(sous('doing', 'done'), 'L888/t1', arret, jour)).toBe('tâche t1 close');
    expect(decisionDuLot(sous('doing', 'dropped'), 'L888/t1', arret, jour)).toBe('tâche t1 abandonnée au plan');
    expect(decisionDuLot(sous('done', 'todo'), 'L888/t1', arret, jour)).toBe('lot clos');
    expect(decisionDuLot(sous('dropped', 'done'), 'L888/t1', arret, jour)).toBe('lot abandonné au plan');
    expect(decisionDuLot(sous('doing', 'doing'), 'L888/t1', arret, jour)).toBeNull();
  });
});

describe('L1232 — runsTranches : seuls les runs arrêtés bloqués d’un projet connu sans ambiguïté', () => {
  const m = local(17, 20, 19), l = lots(lot('L1113', '    apres: 2026-12-30\n'));
  const arrete = (plus: Partial<RunSalle> = {}) => runDistant('r1', 'cadence', 'L1113', 'Session', 'bloque', m,
    { raison: "la session n'a rien commité", fin: local(17, 16, 28).toISOString(), ...plus });

  it('vécu 17-12 : le run de L1113 porte la décision ; la page le dit gris, hors du ciel, dans la ligne repliée — jamais « bloqué depuis 3 h 51 »', () => {
    const [r] = runsTranches([arrete()], ['/p/cadence'], () => l, m);
    expect(r!.tranche).toBe("mis de côté jusqu'au 30-12");
    const t = m.getTime();
    expect(sousEtiquette(r, t)).toBe("mis de côté jusqu'au 30-12");
    expect(couleurAppareil(r, 'Code')).toBe('--dim');
    expect(horsDuCiel(r, t, [r])).toBe(true);
    const etats = etatsDeLaVue({ machines: [{ nom: 'bb', runs: [r] }] }, t);
    expect(etats.abandonnes).toHaveLength(1);
    expect(ligneRepliee(etats.abandonnes[0], t).texte).toBe("cadence:L1113 sur x, mis de côté jusqu'au 30-12 — nettoyer :");
    expect(titreReplies(etats.abandonnes)).toBe('1 run arrêté');
  });

  it('un run arrêté non tranché reste rouge dans le ciel, « bloqué depuis 3 h 51 »', () => {
    const [r] = runsTranches([arrete({ lot: 'L7' })], ['/p/cadence'], () => lots(lot('L7')), m);
    expect(r!.tranche).toBeUndefined();
    expect(sousEtiquette(r, m.getTime())).toBe('bloqué depuis 3 h 51');
    expect(couleurAppareil(r, 'Code')).toBe('--red');
    expect(horsDuCiel(r, m.getTime(), [r])).toBe(false);
  });

  it('un run vivant muet (sans événement, porte muette), en vol, en attente ou sans lot n’est jamais tranché', () => {
    const runs = [arrete({ raison: 'sans événement depuis 40 min', fin: undefined }), arrete({ raison: 'porte sans événement depuis 95 min (délai de ses commandes : 90 min)' }),
      arrete({ statut: 'vol', raison: '' }), arrete({ statut: 'attend', raison: 'question posée' }), arrete({ lot: undefined })];
    for (const r of runsTranches(runs, ['/p/cadence'], () => l, m)) expect(r.tranche).toBeUndefined();
  });

  it('revue r2 (Claude, mineur 1) : le plan d’un projet est lu une fois par composition, quel que soit le nombre de ses runs arrêtés ; jamais pour un run non arrêté', () => {
    const lus: string[] = [];
    const lire = (dir: string) => { lus.push(dir); return l; };
    const autre = { ...arrete(), projet: 'alfred' };
    const rendus = runsTranches([arrete(), arrete(), autre, arrete({ lot: 'L7' })], ['/p/cadence', '/p/alfred'], lire, m);
    expect(lus).toEqual(['/p/cadence', '/p/alfred']);
    expect(rendus.map((r) => r.tranche)).toEqual(["mis de côté jusqu'au 30-12", "mis de côté jusqu'au 30-12", "mis de côté jusqu'au 30-12", undefined]);
    lus.length = 0;
    runsTranches([arrete({ statut: 'vol', raison: '' }), arrete({ raison: 'sans événement depuis 40 min' })], ['/p/cadence'], lire, m);
    expect(lus).toEqual([]); // aucun run arrêté bloqué : aucun plan lu ni haché
    // un plan illisible (null) n'est pas redemandé non plus dans la même composition
    let n = 0;
    runsTranches([arrete(), arrete()], ['/p/cadence'], () => { n++; return null; }, m);
    expect(n).toBe(1);
  });

  it('projet inconnu, deux dossiers du même nom, plan illisible : pas tranché ; une décision venue d’ailleurs est retirée', () => {
    expect(runsTranches([arrete()], ['/p/autre'], () => l, m)[0]!.tranche).toBeUndefined();
    expect(runsTranches([arrete()], ['/a/cadence', '/b/cadence'], () => l, m)[0]!.tranche).toBeUndefined();
    expect(runsTranches([arrete()], ['/p/cadence'], () => null, m)[0]!.tranche).toBeUndefined();
    expect(runsTranches([arrete({ tranche: 'mis de côté' })], ['/p/cadence'], () => lots(lot('L1113')), m)[0]!.tranche).toBeUndefined();
  });
});

describe('L1232 — le plan relu quand il change, jamais gardé périmé', () => {
  const ecrire = (d: string, yaml: string) => plan(d, yaml);

  it('todo → done de même taille, réécrit dans la même milliseconde (mtime remis) : relu', () => {
    const d = projet(realpathSync(tempDir()), 'cadence'), lire = lecteurDePlans();
    ecrire(d, lot('L1'));
    const f = join(d, '.cadence', 'raf.yaml'), t = new Date('2026-12-17T16:00:00Z');
    utimesSync(f, t, t);
    expect(lire(d)!.get('L1')!.status).toBe('todo');
    ecrire(d, lot('L1', '', 'done'));
    utimesSync(f, t, t);
    expect(lire(d)!.get('L1')!.status).toBe('done');
  });

  it('revue (Claude), défauts 1 et 2 : l’empreinte est le contenu — réécrit à l’identique (date changée) : pas relu ; un octet changé à même taille et même date : relu', () => {
    const d = projet(realpathSync(tempDir()), 'cadence'), f = join(d, '.cadence', 'raf.yaml');
    let n = 0;
    const lire = lecteurDePlans((dir) => { n++; return Plan.load(join(dir, '.cadence', 'raf.yaml')); });
    ecrire(d, lot('L1'));
    expect(lire(d)!.get('L1')!.status).toBe('todo');
    ecrire(d, lot('L1'));
    utimesSync(f, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));
    expect(lire(d)!.get('L1')!.status).toBe('todo');
    expect(n).toBe(1); // même contenu, autre date : une empreinte de stat le relirait
    const t = new Date('2026-12-01T00:00:00Z');
    ecrire(d, lot('L1', '', 'done'));
    utimesSync(f, t, t);
    expect(lire(d)!.get('L1')!.status).toBe('done');
    expect(n).toBe(2);
  });

  it('revue (Codex), majeur 2 : cadence.yaml pointe vers un plan pas encore écrit, puis le plan est créé : relu', () => {
    const d = projet(realpathSync(tempDir()), 'cadence'), lire = lecteurDePlans();
    const p = (s: string) => `lots: [{id: L1, title: Test, status: ${s}}]\n`;
    writeFileSync(join(d, 'cadence.yaml'), 'plan: a.yaml\n');
    writeFileSync(join(d, 'a.yaml'), p('todo'));
    expect(lire(d)!.get('L1')!.status).toBe('todo');
    writeFileSync(join(d, 'cadence.yaml'), 'plan: b.yaml\n');
    expect(lire(d)).toBeNull(); // le plan nommé n'existe pas : rien ne tranche, pas l'ancien plan a.yaml
    writeFileSync(join(d, 'b.yaml'), p('done'));
    expect(lire(d)!.get('L1')!.status).toBe('done');
    writeFileSync(join(d, 'cadence.yaml'), 'plan: a.yaml\n'); // retour à a.yaml : relu aussi
    expect(lire(d)!.get('L1')!.status).toBe('todo');
  });

  it('plan par défaut absent puis créé, sans cadence.yaml : relu', () => {
    const d = projet(realpathSync(tempDir()), 'cadence'), lire = lecteurDePlans();
    rmSync(join(d, '.cadence', 'raf.yaml'));
    expect(lire(d)).toBeNull();
    ecrire(d, lot('L1', '', 'done'));
    expect(lire(d)!.get('L1')!.status).toBe('done');
  });

  describe('revue r2 (Codex, majeur 1) : l’archive du plan fait partie de ce qui est lu', () => {
    const t = '2026-12-18', h = new Date(`${t}T13:00Z`);
    const run = (id: string): RunSalle => runDistant('r1', 'cadence', id, 'Session', 'bloque', h, { raison: 'porte rouge', fin: `${t}T10:00:00.000Z` });
    const voir = (d: string, lire: (dir: string) => LotsDuPlan | null, id = 'L2') => sousEtiquette(runsTranches([run(id)], [d], lire, h)[0], h.getTime());

    it('scénario de la revue : un lot créé, clos et archivé rend au plan actif son contenu d’avant — la salle ouverte dit « lot clos », comme une salle neuve', () => {
      const d = projet(realpathSync(tempDir()), 'cadence'), f = join(d, '.cadence', 'raf.yaml');
      rmSync(f);
      const p = Plan.create(f, 'app'), lire = lecteurDePlans();
      p.add('A', t); p.save();
      const actif = readFileSync(f, 'utf8');
      expect(voir(d, lire)).toBe('bloqué depuis 3 h 00'); // L2 n'existe pas encore
      p.add('B', t); p.save();
      p.setStatus('L2', 'done', t); p.save();
      p.archive(t);
      expect(readFileSync(f, 'utf8')).toBe(actif); // le plan actif est octet pour octet celui de la première lecture : seule l'archive a changé
      expect(voir(d, lire)).toBe('lot clos le 18-12');
      expect(voir(d, lecteurDePlans())).toBe('lot clos le 18-12');
    });

    it('un fichier d’année déjà là qui change seul (lot rouvert à la main, autre lot archivé) : relu ; inchangé : pas relu', () => {
      const d = projet(realpathSync(tempDir()), 'cadence'), a = join(d, '.cadence', 'archive', '2026.yaml');
      mkdirSync(join(d, '.cadence', 'archive'));
      ecrire(d, lot('L1'));
      const archive = (statut: string) => writeFileSync(a, `lots:\n${lot('L2', '    finished: 2026-12-18\n', statut)}`);
      archive('done');
      let n = 0;
      const lire = lecteurDePlans((dir) => { n++; return Plan.load(join(dir, '.cadence', 'raf.yaml')); });
      expect(voir(d, lire)).toBe('lot clos le 18-12');
      archive('dropped'); // plan actif intact
      expect(voir(d, lire)).toBe('lot abandonné au plan');
      expect(n).toBe(2);
      voir(d, lire);
      expect(n).toBe(2);
      writeFileSync(join(d, '.cadence', 'archive', '2025.yaml'), `lots:\n${lot('L3', '    finished: 2025-12-18\n', 'done')}`); // une année de plus
      expect(voir(d, lire, 'L3')).toBe('lot clos le 18-12');
      rmSync(a); // l'archive retirée (git checkout d'une autre branche) : L2 n'est plus au plan
      expect(voir(d, lire)).toBe('bloqué depuis 3 h 00');
    });

    it('l’archive d’un plan nommé par cadence.yaml (à côté de ce plan) est suivie aussi', () => {
      const d = projet(realpathSync(tempDir()), 'cadence'), lire = lecteurDePlans();
      mkdirSync(join(d, 'docs', 'archive'), { recursive: true });
      writeFileSync(join(d, 'cadence.yaml'), 'plan: docs/plan.yaml\n');
      writeFileSync(join(d, 'docs', 'plan.yaml'), `lots:\n${lot('L1')}`);
      expect(voir(d, lire)).toBe('bloqué depuis 3 h 00');
      writeFileSync(join(d, 'docs', 'archive', '2026.yaml'), `lots:\n${lot('L2', '    finished: 2026-12-18\n', 'done')}`);
      expect(voir(d, lire)).toBe('lot clos le 18-12');
    });

    it('lu entre les deux écritures de `raf archive` (année écrite, plan pas encore : lot en double, chargement refusé) : la dernière lecture reste, puis le plan écrit est relu', () => {
      const d = projet(realpathSync(tempDir()), 'cadence'), a = join(d, '.cadence', 'archive', '2026.yaml'), lire = lecteurDePlans();
      const clos = lot('L2', '    finished: 2026-12-18\n', 'done');
      ecrire(d, lot('L1') + lot('L2', '    apres: 2026-12-30\n'));
      expect(voir(d, lire)).toBe("mis de côté jusqu'au 30-12");
      ecrire(d, lot('L1') + clos);
      mkdirSync(join(d, '.cadence', 'archive'));
      writeFileSync(a, `lots:\n${clos}`); // L2 dans le plan et dans l'archive
      expect(() => Plan.load(join(d, '.cadence', 'raf.yaml')).lots()).toThrow(/L2/);
      expect(voir(d, lire)).toBe("mis de côté jusqu'au 30-12");
      ecrire(d, lot('L1'));
      expect(voir(d, lire)).toBe('lot clos le 18-12');
    });

    it('archive illisible pendant son écriture : la dernière lecture reste ; entière, elle est relue', () => {
      const d = projet(realpathSync(tempDir()), 'cadence'), a = join(d, '.cadence', 'archive', '2026.yaml'), lire = lecteurDePlans();
      mkdirSync(join(d, '.cadence', 'archive'));
      ecrire(d, lot('L1'));
      writeFileSync(a, `lots:\n${lot('L2', '    finished: 2026-12-18\n', 'done')}`);
      expect(voir(d, lire)).toBe('lot clos le 18-12');
      writeFileSync(a, 'lots:\n  - id: L2\n    title: "Lot');
      expect(voir(d, lire)).toBe('lot clos le 18-12');
      writeFileSync(a, `lots:\n${lot('L2', '    finished: 2026-12-18\n', 'dropped')}`);
      expect(voir(d, lire)).toBe('lot abandonné au plan');
    });
  });

  it('plan remplacé par renommage (écriture atomique) : relu', () => {
    const d = projet(realpathSync(tempDir()), 'cadence'), lire = lecteurDePlans(), f = join(d, '.cadence', 'raf.yaml');
    ecrire(d, lot('L1'));
    expect(lire(d)!.get('L1')!.apres).toBeUndefined();
    writeFileSync(`${f}.tmp`, lot('L1', '    apres: 2026-12-30\n').replace(/^/, 'lots:\n'));
    renameSync(`${f}.tmp`, f);
    expect(lire(d)!.get('L1')!.apres).toEqual({ date: '2026-12-30' });
  });

  it('plan écrit pendant qu’on le lit : l’empreinte prise avant la lecture le fait relire à la composition suivante', () => {
    const d = projet(realpathSync(tempDir()), 'cadence');
    ecrire(d, lot('L1'));
    let n = 0;
    const lire = lecteurDePlans((dir) => {
      const p = Plan.load(join(dir, '.cadence', 'raf.yaml'));
      if (n++ === 0) ecrire(dir, lot('L1', '    apres: 2026-12-30\n')); // la réponse lue est déjà périmée
      return p;
    });
    expect(lire(d)!.get('L1')!.apres).toBeUndefined();
    expect(lire(d)!.get('L1')!.apres).toEqual({ date: '2026-12-30' });
    expect(n).toBe(2);
    lire(d);
    expect(n).toBe(2); // inchangé : pas relu
  });

  it('plan tronqué pendant son écriture : la dernière lecture reste ; fini d’écrire, il est relu', () => {
    const d = projet(realpathSync(tempDir()), 'cadence'), lire = lecteurDePlans();
    ecrire(d, lot('L1', '    apres: 2026-12-30\n'));
    expect(lire(d)!.get('L1')!.apres).toEqual({ date: '2026-12-30' });
    writeFileSync(join(d, '.cadence', 'raf.yaml'), 'lots:\n  - id: L1\n    title: "Lot');
    expect(lire(d)!.get('L1')!.apres).toEqual({ date: '2026-12-30' });
    ecrire(d, lot('L1'));
    expect(lire(d)!.get('L1')!.apres).toBeUndefined();
  });

  it('jamais lu et illisible : null, pas de décision', () => {
    const d = projet(realpathSync(tempDir()), 'cadence');
    writeFileSync(join(d, '.cadence', 'raf.yaml'), 'lots: [');
    expect(lecteurDePlans()(d)).toBeNull();
  });
});

describe('L1232 — la salle de bout en bout : état du run sur disque, plan du projet', () => {
  const config: ConfigSalle = { machines: [{ nom: 'bb', libelle: '', lire: 'local' }], sources: [], bloqueApresMin: 20, port: 0, fichier: null };

  it('apres posé après l’arrêt : le run quitte le ciel au relire suivant ; retiré, il y revient rouge ; l’autre run arrêté reste rouge', async () => {
    const p = realpathSync(tempDir()), d = projet(p, 'cadence'), m = new Date(), avant = (min: number) => new Date(m.getTime() - min * 60_000).toISOString();
    const plus12 = toDay(new Date(m.getTime() + 12 * 86_400_000));
    const fin = (min: number) => [{ nom: 'session', depuis: avant(min + 30) }, { nom: 'fin', depuis: avant(min) }];
    etatRun(p, { id: '20261217150148-45521', repo: d, lot: 'L1113', etat: 'sans-commit', debut: avant(270), etapes: fin(231) });
    etatRun(p, { id: '20261217150148-45522', repo: d, lot: 'L7', etat: 'porte-rouge', debut: avant(270), etapes: fin(231) });
    ecrire(d, lot('L1113') + lot('L7'));
    const s = serveurSalle({ config, dossiers: [p], projets: [d], env: process.env, maintenant: () => m, compterCommits: async () => 0 });
    await s.ecouter(0);
    fermer.push(s.fermer);
    const run = (lotId: string) => s.relire().machines[0]!.runs.find((r) => r.lot === lotId)!;
    expect(run('L1113').tranche).toBeUndefined();
    ecrire(d, lot('L1113', `    apres: ${plus12}\n`) + lot('L7'));
    expect(run('L1113').tranche).toBe(`mis de côté jusqu'au ${plus12.slice(8, 10)}-${plus12.slice(5, 7)}`);
    expect(run('L1113').statut).toBe('bloque'); // l'état du run ne change pas : seule la salle dit la décision
    expect(run('L7').tranche).toBeUndefined();
    expect(sousEtiquette(run('L7'), m.getTime())).toBe('bloqué depuis 3 h 51');
    ecrire(d, lot('L1113') + lot('L7'));
    expect(run('L1113').tranche).toBeUndefined();
    expect(readFileSync(join(d, '.cadence', 'raf.yaml'), 'utf8')).not.toContain('apres');
  });

  function ecrire(d: string, yaml: string) { plan(d, yaml); }
});
