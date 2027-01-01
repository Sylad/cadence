import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AIDE_RUN, cmdRun } from '../src/run/cli.js';
import { avecBrief } from '../../scripts/echanges-ia.mjs';
import { optionsLancement } from '../../scripts/options-run.mjs';
import type { Etat } from '../src/run/run.js';
import { empreinteSpec, piecesSpec, resultatDe } from '../../scripts/spec-prete.mjs';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

// L1327, critères 6 et 7 : cadence run d'un lot visible sans spec prête s'arrête avant toute écriture. Données : la fiche, la maquette et les captures réelles
// de la « bande des lots clos » (docs/specs/bande-lots-clos, ecran.lot: L609), copiées telles quelles ; le plan reprend l'id et le titre de ce lot.
const DIR = 'docs/specs/bande-lots-clos', FICHE = `${DIR}/fiche.yaml`, RESULTAT = resultatDe(FICHE), racine = join(import.meta.dirname, '..', '..');
const PAGE = '    visible: true\n    screen: page\n';
const commit = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };
const lire = (repo: string, f: string) => readFileSync(join(repo, f), 'utf8');

/** Le résultat que `cadence spec pret` écrit pour une spec prête (test/spec-pret-l1327.test.ts le montre), à l'empreinte réelle des fichiers. */
function declarerPrete(repo: string, etat = 'prete', fiche = FICHE) {
  writeFileSync(join(repo, resultatDe(fiche)), JSON.stringify({ version: 1, etat, date: '2026-12-31T10:00:00.000Z', empreinte: empreinteSpec(repo, piecesSpec(repo, fiche).fichiers),
    relecteurs: [], avis: [], lecture: { passes: 1, questions: [] } }));
}
function projet(champs: string, o: { fiche?: boolean; prete?: boolean; lots?: string } = {}) {
  const repo = depot();
  git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L609\n    title: Bande des lots clos\n    status: todo\n${champs}${o.lots ?? ''}`);
  if (o.fiche !== false) cpSync(join(racine, DIR), join(repo, DIR), { recursive: true });
  if (o.prete) declarerPrete(repo);
  commit(repo, 'plan et fiche');
  return repo;
}
async function lancer(repo: string, extra: string[] = [], o: { lot?: string; env?: Record<string, string>; actions?: Parameters<typeof fauxClaude>[0] } = {}) {
  const l: string[] = [], appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], avant = etats(repo).length;
  const code = await cmdRun(['Montre la bande', '--lot', o.lot ?? 'L609', ...extra], { cwd: repo, env: o.env ?? {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() },
    fauxClaude(o.actions ?? [commite('fait.txt')], appels), () => ({ code: 1, sortie: '{}' }));
  return { code, sortie: l.join('\n'), brief: appels[0] ? appels[0].args[appels[0].args.indexOf('-p') + 1]! : '', lances: etats(repo).length - avant };
}
const refuse = (r: Awaited<ReturnType<typeof lancer>>) => { expect(r.sortie).toContain('sans spec prête (L1327), rien n\'est lancé'); expect(r.code).toBe(1); expect(r.lances).toBe(0); expect(r.brief).toBe(''); };

describe('critère 6 : un lot visible sans spec prête s arrête avant toute écriture', () => {
  it('fiche jamais relue : refus, la fiche et la commande nommées, ni état, ni worktree, ni commit', async () => {
    for (const champs of [PAGE, '    visible: true\n', '    screen: component\n']) {
      const repo = projet(champs), tete = git(repo, 'rev-parse', 'HEAD'), r = await lancer(repo);
      refuse(r);
      expect(r.sortie).toContain(`cadence spec pret ${FICHE}`);
      expect(r.sortie).toContain('--sans-spec "<raison>"');
      expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain'), git(repo, 'worktree', 'list').split('\n').length]).toEqual([tete, '', 1]);
    }
  });

  it('aucune fiche du lot : le message dit où l écrire, avec le lot et le gabarit', async () => {
    const r = await lancer(projet(PAGE, { fiche: false }));
    refuse(r);
    expect(r.sortie).toContain('aucune fiche de docs/specs/ ne nomme le lot L609');
    expect(r.sortie).toContain('« lot: L609 »');
    expect(lire('/', /gabarit : (\S+)\)/.exec(r.sortie)![1]!.slice(1))).toContain('interactions');
  });

  it('spec prête et commitée : le run part, le brief nomme la fiche et sa maquette', async () => {
    const r = await lancer(projet('    visible: true\n', { prete: true }));
    expect(r.sortie).not.toContain('L1327');
    expect(r.code).toBe(0);
    expect(r.brief).toContain(`Spec du lot (à lire en entier avant de coder) : \`${FICHE}\`, maquette \`${DIR}/maquette.html\``);
  });

  it('fiche ou maquette modifiée après « prêt » : de nouveau refusé, le fichier nommé', async () => {
    for (const f of [FICHE, `${DIR}/maquette.html`]) {
      const repo = projet(PAGE, { prete: true });
      writeFileSync(join(repo, f), `${lire(repo, f)}\n`); commit(repo, 'retouche');
      const r = await lancer(repo);
      refuse(r);
      expect(r.sortie).toContain(f);
    }
  });

  it('questions montées à l humain : pas prête', async () => {
    const repo = projet(PAGE); declarerPrete(repo, 'humain'); commit(repo, 'résultat');
    refuse(await lancer(repo));
  });

  it('prête mais pas commitée : refus ; la commande conseillée, jouée telle quelle, lève le refus', async () => {
    const repo = projet(PAGE); declarerPrete(repo);
    const r = await lancer(repo);
    refuse(r);
    expect(r.sortie).toContain('pas commitée');
    execFileSync('bash', ['-c', /git add -- .*$/m.exec(r.sortie)![0]], { cwd: repo });
    expect((await lancer(repo, ['--sans-maquette'])).code).toBe(0);
  });

  it('lot voisin L60, lot non visible, lot hors plan : une fiche de L609 ne compte pas pour L60, les autres ne sont pas gardés', async () => {
    const lots = '  - id: L60\n    title: Voisin\n    status: todo\n    visible: true\n  - id: L7\n    title: Fond\n    status: todo\n';
    const repo = projet(PAGE, { prete: true, lots }), voisin = await lancer(repo, [], { lot: 'L60' });
    refuse(voisin);
    expect(voisin.sortie).toContain('ne nomme le lot L60 ');
    expect((await lancer(repo, [], { lot: 'L7' })).code).toBe(0);
    expect((await lancer(repo, [], { lot: 'L999' })).sortie).not.toContain('L1327');
    for (const lot of ['x:L609', '-']) { // les deux autres formats du champ lot (registres, moteur) : --lot veut l'id du plan, le run dit que celui-ci n'y est pas
      const r = await lancer(repo, [], { lot });
      expect(r.sortie, lot).not.toContain('L1327');
      expect(r.sortie, lot).toMatch(/absent du plan/);
    }
  });

  it('sous-tâche : la spec du lot vaut pour elle ; « visible: false » la sort de la garde', async () => {
    const t = '    tasks:\n      - id: t1\n        title: Le compteur\n        status: todo\n', sans = projet(`${PAGE}${t}`), avec = projet(`${PAGE}${t}`, { prete: true });
    refuse(await lancer(sans, [], { lot: 'L609/t1' }));
    expect((await lancer(avec, ['--sans-maquette'], { lot: 'L609/t1' })).code).toBe(0);
    expect((await lancer(projet(`${PAGE}${t}        visible: false\n`), [], { lot: 'L609/t1' })).code).toBe(0);
  });

  it('fournée (--avec, L1346) : un lot visible passager sans spec arrête le run ; --sans-spec note la raison à son lot, le brief garde la spec du porteur', async () => {
    const lots = '  - id: L610\n    title: Panneau des lots\n    status: todo\n    visible: true\n';
    const repo = projet('    visible: true\n', { prete: true, lots }), r = await lancer(repo, ['--avec', 'L610']);
    refuse(r);
    expect(r.sortie).toContain('lot L610 visible sans spec prête');
    expect(r.sortie).toContain('ne nomme le lot L610 ');
    const suite = await lancer(repo, ['--avec', 'L610', '--sans-spec', 'essai'], { actions: [() => {}] });
    expect(suite.sortie).toContain('raison notée au lot L610 et commitée');
    expect(suite.brief).toContain(`Spec du lot (à lire en entier avant de coder) : \`${FICHE}\``);
  });

  it('--fond : refusé au terminal, rien de détaché ; le run détaché, déjà gardé, ne l est plus', async () => {
    refuse(await lancer(projet(PAGE), ['--fond']));
    const enfant = await lancer(projet('    visible: true\n'), [], { env: { CADENCE_RUN_JOURNAL: '/dev/null', CADENCE_RUN_ID: '20261231100000-1' } });
    expect(enfant.sortie).not.toContain('sans spec prête');
    expect(enfant.lances).toBe(1);
  });
});

describe('critère 6 : les deux exceptions', () => {
  it('lot déjà commencé (un run intégré, ou des commits non intégrés, ou une revue au plan) : la correction part sans spec', async () => {
    const integre = projet('    visible: true\n');
    expect((await lancer(integre, ['--sans-spec', 'essai'])).code).toBe(0);
    const suite = await lancer(integre, [], { actions: [commite('suite.txt')] });
    expect(suite.sortie).not.toContain('sans spec prête'); expect(suite.code).toBe(0);
    const enCours = projet('    visible: true\n');
    await lancer(enCours, ['--sans-spec', 'essai'], { actions: [commite('autre.txt'), commite('autre2.txt')] }); // porte rouge : commits restés sur la branche
    expect(etats(enCours).map((e: Etat) => e.etat)).not.toContain('integre');
    expect((await lancer(enCours)).code).toBe(0);
    expect((await lancer(projet('    visible: true\n    review:\n      verdict: non-conforme\n      by: revue\n'))).code).toBe(0);
  });

  it('un premier run sans aucun commit, ou un simple « doing », ne commence pas le lot', async () => {
    const repo = projet('    visible: true\n');
    await lancer(repo, ['--sans-spec', 'essai'], { actions: [() => {}] });
    expect(etats(repo)).toHaveLength(1);
    refuse(await lancer(repo));
    const doing = projet('    visible: true\n');
    writeFileSync(join(doing, '.cadence', 'raf.yaml'), lire(doing, '.cadence/raf.yaml').replace('status: todo', 'status: doing')); commit(doing, 'start');
    refuse(await lancer(doing));
  });

  it('--sans-spec "<raison>" : le run part, la raison est notée au lot et commitée ; relancé avec la même raison, pas de doublon', async () => {
    const repo = projet('    visible: true\n'), raison = 'panne en production, l écran « bande » est vide';
    const r = await lancer(repo, ['--sans-spec', raison], { actions: [() => {}] });
    expect(r.sortie).toContain('raison notée au lot L609 et commitée');
    expect(git(repo, 'show', 'HEAD:.cadence/raf.yaml')).toContain(raison);
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect((await lancer(repo, ['--sans-spec', raison], { actions: [() => {}] })).sortie).toContain('raison déjà notée');
    expect(lire(repo, '.cadence/raf.yaml').split(raison)).toHaveLength(2);
  });

  it('plan déjà modifié : la note s ajoute sans commiter le travail d autrui', async () => {
    const repo = projet('    visible: true\n'), tete = git(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), `${lire(repo, '.cadence/raf.yaml')}  - id: L8\n    title: En cours d écriture\n    status: todo\n`);
    const r = await lancer(repo, ['--sans-spec', 'essai'], { actions: [() => {}] });
    expect(r.sortie).toContain('à commiter avec le plan');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(tete);
    expect(lire(repo, '.cadence/raf.yaml')).toContain('lancé sans spec prête : essai');
  });

  it('--sans-spec sans raison, ou avec --relire ou --reponse : refusé (code 2), rien noté', async () => {
    const repo = projet(PAGE);
    for (const extra of [['--sans-spec'], ['--sans-spec', ' '], ['--sans-spec', '--fond'], ['--relire', '--sans-spec', 'x']]) {
      const r = await lancer(repo, extra);
      expect([r.code, r.lances]).toEqual([2, 0]); expect(r.sortie).toContain('--sans-spec');
    }
    const l: string[] = [];
    expect(await cmdRun(['--reponse', 'x1', 'ok', '--sans-spec', 'x'], { cwd: repo, env: {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() })).toBe(2);
    expect(l.join('\n')).toContain('--sans-spec et --reponse');
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('--sans-spec quand rien ne manque : dit sans objet, rien noté au plan', async () => {
    const repo = projet('    visible: true\n', { prete: true }), r = await lancer(repo, ['--sans-spec', 'au cas où']);
    expect(r.sortie).toContain('--sans-spec sans objet'); expect(r.code).toBe(0);
    expect(lire(repo, '.cadence/raf.yaml')).not.toContain('au cas où');
  });
});

describe('relecture du lot : ce que la garde laissait passer ou disait mal', () => {
  const ecritSpec = (cwd: string) => { writeFileSync(join(cwd, FICHE), `${lire(cwd, FICHE)}\n# précisée\n`); mkdirSync(join(cwd, 'docs/nouveautes'), { recursive: true }); writeFileSync(join(cwd, 'docs/nouveautes/2026-12-31-bande.md'), 'L609\n'); commit(cwd, 'docs(L609): fiche'); };
  const sansPorte = ['--sans-porte'];
  /** La porte du projet de test veut `fait.txt` ; un run de spec ne l'écrit pas : il est déjà dans la base. */
  const porteVerte = (repo: string): string => { writeFileSync(join(repo, 'fait.txt'), 'base\n'); commit(repo, 'base'); return repo; };

  it('un run qui n a écrit que la spec, intégré ou non, ne commence pas le lot : le run de code veut sa spec prête', async () => {
    const repo = porteVerte(projet('    visible: true\n'));
    expect((await lancer(repo, ['--sans-spec', 'écrit la spec', ...sansPorte], { actions: [ecritSpec] })).code).toBe(0);
    expect(etats(repo)[0]).toMatchObject({ etat: 'integre', hors_spec: false });
    refuse(await lancer(repo));
    expect((await lancer(repo, ['--sans-spec', 'urgence', ...sansPorte], { actions: [commite('src.txt')] })).code).toBe(0);
    expect((await lancer(repo, sansPorte, { actions: [commite('suite.txt')] })).code).toBe(0); // du code intégré : une correction
  });

  it('la spec s écrit dans un run sans --lot : ni garde, ni étape maquette, ni consigne contraire ; il ne commence pas le lot', async () => {
    const repo = porteVerte(projet(PAGE)), l: string[] = [], appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const code = await cmdRun(['Écris la maquette et la fiche de L609, aucun code', ...sansPorte], { cwd: repo, env: {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() }, fauxClaude([ecritSpec], appels));
    expect(code, l.join('\n')).toBe(0);
    expect(appels[0]!.args.join('\n')).not.toContain('Maquette d\'abord'); expect(appels[0]!.args.join('\n')).not.toContain('N\'écris pour ce lot ni fiche');
    const r = await lancer(repo);
    refuse(r);
    rmSync(join(repo, 'docs/specs'), { recursive: true }); commit(repo, 'sans fiche');
    expect((await lancer(repo)).sortie).toContain('cadence run sans --lot');
    for (const f of ['skills/lead/SKILL.md', 'docs/v2/2026-11-09-cadence-run.md']) { expect(lire(racine, f)).not.toMatch(/--sans-spec "writes the spec"|ou le run qui écrit la spec/); }
  });

  it('lancé depuis un sous-dossier : les commandes conseillées s y jouent telles quelles', async () => {
    const repo = projet('    visible: true\n'), ici = join(repo, 'docs');
    const depuis = async (extra: string[] = []) => { const l: string[] = []; const code = await cmdRun(['Montre la bande', '--lot', 'L609', ...extra], { cwd: ici, env: {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() }, fauxClaude([commite('fait.txt')])); return { code, sortie: l.join('\n') }; };
    expect((await depuis()).sortie).toContain('à jouer : cadence spec pret specs/bande-lots-clos/fiche.yaml');
    declarerPrete(repo);
    const r = await depuis();
    execFileSync('bash', ['-c', /git add .*$/m.exec(r.sortie)![0]], { cwd: ici });
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect((await depuis()).code).toBe(0);
  });

  it('résultat ignoré par .gitignore : la cause est dite et la commande conseillée passe', async () => {
    const repo = projet('    visible: true\n');
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n*.json\n'); commit(repo, 'ignore'); declarerPrete(repo);
    const r = await lancer(repo);
    refuse(r);
    expect(r.sortie).toContain(`ignoré par git : ${RESULTAT}`);
    execFileSync('bash', ['-c', /git add .*$/m.exec(r.sortie)![0]], { cwd: repo });
    expect((await lancer(repo)).code).toBe(0);
  });

  it('--sans-spec avec un refus plus tardif : rien noté ni commité', async () => {
    const repo = projet('    visible: true\n'), tete = git(repo, 'rev-parse', 'HEAD');
    const r = await lancer(repo, ['--sans-spec', 'essai', '--registre', 'D-99']);
    expect(r.sortie).toContain('D-99 absente du registre'); expect([r.code, r.lances]).toEqual([1, 0]);
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')]).toEqual([tete, '']);
    writeFileSync(join(repo, 'cadence.yaml'), `${lire(repo, 'cadence.yaml')}run:\n  loop: 12\n`); commit(repo, 'réglage mal formé');
    const avant = git(repo, 'rev-parse', 'HEAD');
    expect((await lancer(repo, ['--sans-spec', 'essai'])).lances).toBe(0);
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')]).toEqual([avant, '']);
  });

  it('--fond détache --sans-spec : le run détaché, déjà gardé, note la raison', async () => {
    const repo = projet('    visible: true\n');
    const r = await lancer(repo, ['--sans-spec', 'urgence'], { env: { CADENCE_RUN_JOURNAL: '/dev/null', CADENCE_RUN_ID: '20261231100000-2' } });
    expect(r.sortie).toContain('raison notée au lot L609 et commitée'); expect(r.lances).toBe(1);
  });

  it('lot lancé par --brief : la commande du refus, rejouée avec --sans-spec "<raison>", part et note la raison', async () => {
    const repo = projet('    visible: true\n');
    writeFileSync(join(repo, 'b.yaml'), 'but: Montre la bande\ncriteres: [La bande est montrée]\nfichiers: [fait.txt]\nhors_perimetre: [le reste]\n'); commit(repo, 'brief');
    const jouer = async (extra: string[]) => {
      const b = avecBrief(['--brief', 'b.yaml', '--lot', 'L609', ...extra], repo);
      if (!b.args) return { code: 2, sortie: b.erreur! };
      const l: string[] = [];
      return { code: await cmdRun(b.args, { cwd: repo, env: {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() }, fauxClaude([commite('fait.txt')])), sortie: l.join('\n') };
    };
    expect((await jouer([])).sortie).toContain('même commande avec --sans-spec "<raison>"');
    const r = await jouer(['--sans-spec', 'urgence en production']);
    expect(r.sortie).not.toContain('mots en trop'); expect(r.code, r.sortie).toBe(0);
    expect(lire(repo, '.cadence/raf.yaml')).toContain('lancé sans spec prête : urgence en production');
  });

  it('--brief accepte la valeur de toute option de cadence run qui en prend une (lue dans l aide)', () => {
    const d = projet(PAGE);
    writeFileSync(join(d, 'b.yaml'), 'but: x\ncriteres: [y]\nfichiers: [z]\nhors_perimetre: [w]\n');
    // une option à valeur la prend : elle ne reste pas dans les mots de la demande
    const aValeur = [...new Set(AIDE_RUN.match(/--[a-z-]+/g))].filter((o) => !['--brief', '--reponse'].includes(o) && optionsLancement([o, 'valeur']).mots.length === 0);
    expect(aValeur).toEqual(expect.arrayContaining(['--piece', '--lot', '--avec', '--sans-spec', '--modele']));
    for (const o of aValeur) expect(avecBrief(['--brief', 'b.yaml', o, 'valeur'], d).erreur, o).toBeUndefined();
  });

  it('questions montées à l humain : la commande porte --tranche', async () => {
    const repo = projet(PAGE); declarerPrete(repo, 'humain'); commit(repo, 'résultat');
    expect((await lancer(repo)).sortie).toContain(`cadence spec pret ${FICHE} --tranche "<sa décision>"`);
  });

  it('porte.spec.dir écrit autrement (./, //, lien symbolique) : la même fiche a la même empreinte, et un run de spec ne commence toujours pas le lot', async () => {
    for (const dir of ['./docs/specs', 'docs//specs', 'docs/./specs/', 'fiches']) {
      const repo = porteVerte(projet('    visible: true\n', { prete: true }));
      if (dir === 'fiches') symlinkSync('docs/specs', join(repo, dir));
      writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\n  spec:\n    dir: ${dir}\n`); commit(repo, 'réglage');
      const r = await lancer(repo, sansPorte, { actions: [ecritSpec] }); // la spec inchangée passe la garde
      expect(r.sortie, dir).not.toContain('sans spec prête'); expect(r.code, r.sortie).toBe(0);
      refuse(await lancer(repo)); // la fiche a changé et ce run n'a écrit qu'elle
    }
  });

  it('porte.spec.dir « . » (fiches à la racine) : la fiche déclarée prête est reconnue', async () => {
    const repo = projet('    visible: true\n', { fiche: false }), fiche = 'bande-lots-clos/fiche.yaml';
    cpSync(join(racine, DIR), join(repo, 'bande-lots-clos'), { recursive: true });
    writeFileSync(join(repo, fiche), lire(repo, fiche).replaceAll(`${DIR}/`, 'bande-lots-clos/'));
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n  spec:\n    dir: .\n'); declarerPrete(repo, 'prete', fiche); commit(repo, 'fiches à la racine');
    const r = await lancer(repo, ['--sans-maquette']);
    expect(r.sortie).not.toContain('sans spec prête'); expect(r.code, r.sortie).toBe(0);
  });

  /** Une autre machine : le dépôt cloné, plan et commits compris, sans aucun état de run. */
  function autreMachine(repo: string): string {
    const d = join(dossierTemp('machine-'), 'projet');
    git(repo, 'clone', '-q', repo, d); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't');
    return d;
  }
  const VOISIN = '  - id: L60\n    title: Voisin\n    status: todo\n    visible: true\n';
  const TACHES = '    tasks:\n      - id: t1\n        title: Le compteur\n        status: todo\n';

  it('lot parti avec --sans-spec sur une machine, revue pas notée au plan : la correction lancée sur une autre machine part, la raison déjà au plan suffit', async () => {
    const a = porteVerte(projet('    visible: true\n', { lots: VOISIN }));
    expect((await lancer(a, ['--sans-spec', 'urgence', ...sansPorte], { actions: [commite('src.txt')] })).code).toBe(0);
    const b = autreMachine(a);
    expect(etats(b)).toHaveLength(0);
    refuse(await lancer(b, sansPorte, { lot: 'L60' })); // la raison d'un lot ne vaut pas pour son voisin
    const r = await lancer(b, sansPorte, { actions: [commite('suite.txt')] });
    expect(r.sortie).not.toContain('sans spec prête'); expect(r.code, r.sortie).toBe(0);
  });

  it('autre machine, sous-tâche : la raison notée au lot ou à sa sous-tâche vaut pour l un et l autre', async () => {
    for (const [parti, corrige] of [['L609', 'L609/t1'], ['L609/t1', 'L609/t1'], ['L609/t1', 'L609']] as const) {
      const a = porteVerte(projet(`    visible: true\n${TACHES}`));
      expect((await lancer(a, ['--sans-spec', 'urgence', ...sansPorte], { lot: parti, actions: [commite('src.txt')] })).code).toBe(0);
      const r = await lancer(autreMachine(a), sansPorte, { lot: corrige, actions: [commite('suite.txt')] });
      expect(r.sortie, `${parti} puis ${corrige}`).not.toContain('sans spec prête'); expect(r.code, r.sortie).toBe(0);
    }
  });

  it('passager d une fournée (--avec) : son code commité le commence, la correction lancée pour lui seul part ; sans commit, il reste à faire', async () => {
    const lots = '  - id: L610\n    title: Panneau des lots\n    status: todo\n    visible: true\n';
    for (const [sujet, commence] of [['feat(L610): panneau', true], ['feat(L609): bande', false]] as const) {
      const repo = porteVerte(projet('    visible: true\n', { lots }));
      writeFileSync(join(repo, FICHE), lire(repo, FICHE).replaceAll('lot: L609', 'lot: [L609, L610]')); declarerPrete(repo); commit(repo, 'fiche des deux lots');
      const travail = (cwd: string) => { writeFileSync(join(cwd, 'src.txt'), 'x'); commit(cwd, sujet); };
      expect((await lancer(repo, ['--avec', 'L610', ...sansPorte], { actions: [travail] })).code).toBe(0);
      writeFileSync(join(repo, FICHE), `${lire(repo, FICHE)}\n# précisée\n`); commit(repo, 'retouche');
      const r = await lancer(repo, sansPorte, { lot: 'L610', actions: [commite('suite.txt')] });
      if (commence) { expect(r.sortie).not.toContain('sans spec prête'); expect(r.code, r.sortie).toBe(0); } else refuse(r);
    }
    // parti avec --sans-spec, donc la raison est à son lot, mais laissé sans commit par un run de cette machine : la note ne le commence pas
    const repo = porteVerte(projet('    visible: true\n', { prete: true, lots }));
    const travail = (cwd: string) => { writeFileSync(join(cwd, 'src.txt'), 'x'); commit(cwd, 'feat(L609): bande'); };
    expect((await lancer(repo, ['--avec', 'L610', '--sans-spec', 'essai', ...sansPorte], { actions: [travail] })).sortie).toContain('raison notée au lot L610');
    refuse(await lancer(repo, sansPorte, { lot: 'L610' }));
  });
});

describe('critère 7 : l humain valide une maquette déjà relue', () => {
  it('écran neuf à spec prête : la maquette du dépôt est soumise à l humain, pas une autre ; la validation reste', async () => {
    const repo = projet(PAGE, { prete: true });
    const r = await lancer(repo, [], { actions: [(cwd) => { mkdirSync(`${cwd}.maquette`); for (const f of ['index.html', 'maquette-1440.png', 'maquette-390.png']) writeFileSync(join(`${cwd}.maquette`, f), 'x'); writeFileSync(`${cwd}.question.md`, 'Valides-tu ?'); }] });
    expect(r.brief).toContain(`les relecteurs l'ont déjà relue : \`${DIR}/maquette.html\``);
    expect(r.brief).toContain('N\'en dessine pas une autre');
    expect(r.brief).not.toContain('Écris une maquette statique');
    expect(r.brief.indexOf('Spec du lot')).toBeLessThan(r.brief.indexOf('Maquette d\'abord'));
    expect(etats(repo)[0]).toMatchObject({ etat: 'attente', maquette: { etat: 'soumise' } });
  });
});
