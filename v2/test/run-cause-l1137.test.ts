// L1137 (compte pro, 10-12) : un run rendu disait à --liste « rapport sans marqueur : à vérifier dans le journal », et il fallait lire le journal pour
// savoir pourquoi il s'était arrêté. L'état garde `cause` (une ligne), --liste la dit à la place. Cas de D-87 : séquences (reprise, run tué après
// la reprise), état périmé (cause d'un arrêt d'avant laissée dans le fichier), deux détails différents qui donneraient la même cause.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { causeDuRun, CAUSE_MAX, noteCause, poserCause } from '../../scripts/cause-du-run.mjs';
import { rougeDuVerrou } from '../../scripts/environnement-run.mjs';
import { lignePlafondAtteint } from '../../scripts/plafond-memoire.mjs';
import { reprendreAuFond } from '../../scripts/reponse-fond.mjs';
import { regenerer } from '../src/run/regenerer.js';
import { jouerCommandes, ligneSignal } from '../src/run/rejeu.js';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, repondreRun, sauver, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, poserTranscript } from './run-outils.js';

const SANS = 'à vérifier dans le journal';
const lire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
async function liste(repo: string): Promise<string> {
  const l: string[] = [];
  await cmdRun(['--liste'], { cwd: repo, env: {}, now: () => new Date(), out: (x) => l.push(x), err: (x) => l.push(x) });
  return l.join('\n');
}
const ligneDe = (texte: string, id: string) => texte.split('\n').find((l) => l.startsWith(`${id}  `)) ?? '';
const question = (texte: string) => (cwd: string) => { writeFileSync(`${cwd}.question.md`, texte); };

describe('causeDuRun : une ligne, pourquoi le run s\'est arrêté (L1137)', () => {
  it('porte rouge : la commande rouge et la dernière ligne de sa sortie ; deux bilans différents d\'une même commande ne donnent pas la même cause', () => {
    const a = causeDuRun({ etat: 'porte-rouge', detail: '$ npx vitest run\n FAIL a.test.ts\n\n Tests  1 failed | 20 passed\n' });
    const b = causeDuRun({ etat: 'porte-rouge', detail: '$ npx vitest run\n FAIL b.test.ts\n Tests  3 failed | 18 passed' });
    expect(a).toBe('porte rouge sur « npx vitest run » : Tests 1 failed | 20 passed');
    expect(b).not.toBe(a);
    expect(causeDuRun({ etat: 'porte-rouge', detail: '$ test -f fait.txt\n' })).toBe('porte rouge sur « test -f fait.txt »');
    expect(causeDuRun({ etat: 'porte-rouge', detail: '' })).toBe('porte rouge (sortie vide)');
  });
  it('une seule ligne : un détail sur plusieurs lignes rend sa première, espaces tassés', () => {
    const c = causeDuRun({ etat: 'echec', detail: '\n  erreur pendant le run :   git a échoué\nfatal: x\n' });
    expect(c).toBe('erreur pendant le run : git a échoué');
    expect(c).not.toContain('\n');
  });
  it('attente : la première ligne de la question, sans préfixe qui dirait question ou maquette', () => {
    expect(causeDuRun({ etat: 'attente', detail: 'Faut-il garder l\'ancien format ?\nDétail…' })).toBe('Faut-il garder l\'ancien format ?');
    expect(causeDuRun({ etat: 'attente', detail: 'maquette non soumise (L875) : le lot ajoute un écran' })).toBe('maquette non soumise (L875) : le lot ajoute un écran');
    expect(causeDuRun({ etat: 'attente', detail: '' })).toBe('attente (détail vide)');
  });
  it('environnement périmé : ses problèmes, sinon la première ligne du détail', () => {
    expect(causeDuRun({ etat: 'environnement-perime', detail: 'x', perime: [{ probleme: 'node_modules d\'un autre verrou' }, { probleme: 'Node 18 < 20' }] }))
      .toBe('environnement périmé : node_modules d\'un autre verrou ; Node 18 < 20');
    expect(causeDuRun({ etat: 'environnement-perime', detail: 'porte du run : environnement périmé\n  - x :' })).toBe('porte du run : environnement périmé');
  });
  it('coupée au-delà de CAUSE_MAX et marquée « … » : une cause coupée ne se lit pas comme une cause courte qui lui serait égale', () => {
    const long = 'x'.repeat(CAUSE_MAX + 50), court = 'x'.repeat(CAUSE_MAX - 1);
    const c = causeDuRun({ etat: 'echec', detail: long })!;
    expect(c.length).toBe(CAUSE_MAX);
    expect(c.endsWith('…')).toBe(true);
    expect(causeDuRun({ etat: 'echec', detail: court })).toBe(court);
    expect(c).not.toBe(causeDuRun({ etat: 'echec', detail: court }));
  });
  it('aucune cause tant qu\'il travaille (en-cours) ou que son processus est mort sans la dire (interrompu)', () => {
    expect(causeDuRun({ etat: 'en-cours', detail: 'vieux détail' })).toBeUndefined();
    expect(causeDuRun({ etat: 'interrompu', detail: 'vieux détail' })).toBeUndefined();
  });
  it('poserCause retire une cause d\'avant quand le run repart (en-cours) ; noteCause recalcule de l\'état, jamais du champ', () => {
    expect(poserCause({ etat: 'en-cours', detail: 'question', cause: 'question' }).cause).toBeUndefined();
    expect(noteCause({ etat: 'attente', detail: 'Laquelle ?', cause: 'porte rouge sur « vieux »' }, 'attente')).toBe('cause : Laquelle ?');
    expect(noteCause({ etat: 'en-cours', detail: 'Laquelle ?', cause: 'Laquelle ?' }, 'interrompu')).toBe('');
    for (const vu of ['integre', 'quota', 'fini-sans-integration']) expect(noteCause({ etat: vu, detail: 'd' }, vu)).toBe('');
  });
});

// Revue du 16-12 (majeur) : la cause prenait la dernière ligne du détail ; cadence y écrit ses propres lignes (plafond en 2e ligne, consigne de
// régénération, raison du rejeu). Chaque détail ci-dessous est celui du code réel : la ligne exportée, ou la sortie rendue par jouerCommandes et regenerer.
describe('causeDuRun, porte rouge : les formats réels du détail (revue du 16-12)', () => {
  const VERT = ' ✓ test/a.test.ts (12 tests) 340ms';
  const rouge = (detail: string) => causeDuRun({ etat: 'porte-rouge', detail })!;
  const porte = (repo: string, c: string) => jouerCommandes([c], { worktree: repo }, () => {}, 20_000, { workers: { workers: 2, part: 4, raison: 'test' } }).p.sortie;
  /** Une suite rouge comme vitest l'écrit : le bilan, puis « Start at » et « Duration ». */
  const suite = (repo: string, n: number) => {
    writeFileSync(join(repo, 's.sh'), `echo " FAIL  test/a.test.ts > a > casse"; echo " Test Files  1 failed (1)"; echo "      Tests  ${n} failed | 20 passed (21)"; echo "   Start at  10:00:00"; echo "   Duration  1.2s"; exit 1\n`);
    return 'sh s.sh';
  };

  it('plafond mémoire (rejeu.ts : la ligne du plafond en 2e position, la fin de la sortie après) : la cause est le plafond, jamais le test vert qui suit', () => {
    const c = rouge(`$ npx vitest run\n${lignePlafondAtteint('la commande', '2G')}\n${VERT}\n${VERT}`);
    expect(c).toBe('porte rouge sur « npx vitest run » : plafond mémoire atteint (run.memoryMax = 2G, L1056) : la commande tuée par le noyau dans son scope systemd, la machine reste debout');
    expect(c.length).toBeLessThan(CAUSE_MAX); // dite entière, pas coupée
    // deux plafonds différents ne donnent pas la même cause
    expect(rouge(`$ npx vitest run\n${lignePlafondAtteint('la commande', '4G')}\n${VERT}`)).not.toBe(c);
  });
  it('la ligne du plafond n\'est lue qu\'en 2e position : une suite qui l\'imprime au milieu de sa sortie garde son propre bilan', () => {
    const c = rouge(`$ npx vitest run\n${VERT}\n${lignePlafondAtteint('la commande', '2G')}\n Tests  2 failed | 5 passed (7)\n   Duration  3s`);
    expect(c).toBe('porte rouge sur « npx vitest run » : Tests 2 failed | 5 passed (7)');
  });
  it('commande tuée par un signal au rejeu aussi (ligneSignal, dernière ligne) : le signal, sans le conseil qui suit', () => {
    expect(rouge(`$ npx vitest run\n${VERT}\n${ligneSignal('npx vitest run', 137)}`)).toBe('porte rouge sur « npx vitest run » : tuée par un signal (code 137, SIGKILL) au rejeu aussi');
    expect(rouge(`$ npx vitest run\n${VERT}\n${ligneSignal('npx vitest run', 139)}`)).toContain('code 139, SIGSEGV');
    // la ligne du signal n'est lue qu'en dernière position
    expect(rouge(`$ c\n${ligneSignal('c', 137)}\nfin de la sortie`)).toBe('porte rouge sur « c » : fin de la sortie');
  });
  it('rouges non rejoués seuls (sortie réelle de jouerCommandes) : le bilan du lanceur, ni la raison du rejeu ni « Duration »', () => {
    const repo = depot(), sortie = porte(repo, suite(repo, 1));
    expect(sortie.trimEnd().split('\n').at(-1)).toMatch(/^rouges non rejoués seuls \(L842\) : /); // le suffixe que cadence ajoute est bien là
    expect(rouge(sortie)).toBe('porte rouge sur « sh s.sh » : Tests 1 failed | 20 passed (21)');
    // deux bilans différents de la même commande : deux causes
    expect(rouge(porte(repo, suite(repo, 3)))).toBe('porte rouge sur « sh s.sh » : Tests 3 failed | 20 passed (21)');
  });
  it('porte composée (sortie réelle) : la cause donne l\'échec, pas « enchaîne plusieurs commandes »', () => {
    const repo = depot(), sortie = porte(repo, `${suite(repo, 1)} && true`);
    expect(sortie).toMatch(/\n(rouges non rejoués seuls|rejeu seul des rouges) \(L842/);
    const c = rouge(sortie);
    expect(c).toBe('porte rouge sur « sh s.sh && true » : Tests 1 failed | 20 passed (21)');
    expect(c).not.toMatch(/L842|enchaîne|inconnue de la porte/);
  });
  it('rejeu seul, encore rouge(s) seul(s), et rejeu tué au plafond (lignes de rejeuSeul) : l\'échec de la commande, pas la ligne du rejeu', () => {
    const corps = '$ npx vitest run\n FAIL a.test.ts > casse\n Tests  1 failed | 2 passed (3)\n   Duration  2s';
    const attendu = 'porte rouge sur « npx vitest run » : Tests 1 failed | 2 passed (3)';
    expect(rouge(`${corps}\nrejeu seul des rouges (L842, vitest) : encore rouge(s) seul(s) : a.test.ts > casse`)).toBe(attendu);
    expect(rouge(`${corps}\nrejeu seul des rouges (L842) : ${lignePlafondAtteint('un rejeu', '2G')}`)).toBe(attendu);
  });
  it('sans bilan de lanceur (build, commande introuvable) : la dernière ligne de la sortie ; une sortie colorée se lit comme sans couleur', () => {
    const repo = depot();
    expect(rouge(porte(repo, 'echo "src/a.ts(3,1): error TS2304"; echo "Found 1 error."; exit 2'))).toMatch(/ : Found 1 error\.$/);
    expect(rouge('$ npx vitest run\n\u001b[31m Tests \u001b[39m \u001b[1m1 failed\u001b[22m | 2 passed (3)\n\u001b[2m   Duration \u001b[22m 2s')).toBe('porte rouge sur « npx vitest run » : Tests 1 failed | 2 passed (3)');
    // les bilans des autres lanceurs
    expect(rouge('$ npx jest\nTests:       1 failed, 2 passed, 3 total\nTime:        1.2 s\nRan all test suites.')).toMatch(/ : Tests: 1 failed, 2 passed, 3 total$/);
    expect(rouge('$ pytest\nFAILED t.py::a\n===== 1 failed, 2 passed in 0.12s =====\nfin')).toMatch(/ : ===== 1 failed, 2 passed in 0\.12s =====$/);
    expect(rouge('$ node --test\n# pass 2\n# fail 1\n# duration_ms 12')).toMatch(/ : # fail 1$/);
    expect(rouge('$ node --test\n# pass 2\n# fail 0\n# duration_ms 12')).toMatch(/ : # duration_ms 12$/); // « fail 0 » n'est pas un échec
    // un fichier qui ne se charge pas : aucun test rouge, le bilan des fichiers
    expect(rouge('$ npx vitest run\n Test Files  1 failed (1)\n      Tests  no tests\n   Duration  1s')).toMatch(/ : Test Files 1 failed \(1\)$/);
  });
  it('régénération rouge (sortie réelle de regenerer) : l\'échec de la commande avant la consigne, et dite régénération', () => {
    const repo = depot();
    appendFileSync(join(repo, 'cadence.yaml'), 'run:\n  regenerate:\n    - { command: "echo entrée mal formée >&2; exit 2" }\n');
    const r = regenerer(repo, 'id', 'L1')!;
    expect(r.ok).toBe(false);
    expect(r.sortie.trimEnd().split('\n').at(-1)).toMatch(/^\(régénération jouée par cadence run/); // la consigne est bien la dernière ligne
    const c = rouge(r.sortie);
    expect(c).toBe('porte rouge (régénération) sur « echo entrée mal formée >&2; exit 2 » : entrée mal formée');
    // la même commande rouge à la porte, même sortie : une autre cause (deux arrêts différents ne se confondent pas)
    expect(rouge('$ echo entrée mal formée >&2; exit 2\nentrée mal formée')).toBe('porte rouge sur « echo entrée mal formée >&2; exit 2 » : entrée mal formée');
    // régénération muette : la commande seule, sans la consigne
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  regenerate:\n    - { command: "exit 3" }\n');
    expect(rouge(regenerer(repo, 'id', 'L1')!.sortie)).toBe('porte rouge (régénération) sur « exit 3 »');
  });
  it('les deux autres consignes de regenerer.ts (fichiers non commités réécrits, commit refusé) sont écartées de même', () => {
    const consigne = '(régénération jouée par cadence run avant la porte, run.regenerate de cadence.yaml, L781 : corrige la cause dans tes fichiers)';
    expect(rouge(`$ npm run news\nfichiers non commités réécrits par la régénération : a.json\n(commite ou retire ton travail sur ces fichiers ; ${consigne.slice(1)}`))
      .toBe('porte rouge (régénération) sur « npm run news » : fichiers non commités réécrits par la régénération : a.json');
    expect(rouge('$ git commit (régénération : npm run news)\nhook : fichier généré refusé\n(le commit des fichiers générés est refusé, souvent par un hook pre-commit du dépôt : corrige)'))
      .toBe('porte rouge (régénération) sur « git commit (régénération : npm run news) » : hook : fichier généré refusé');
    // une dernière ligne entre parenthèses qui n'est pas une consigne de cadence reste la cause
    expect(rouge('$ make\n(erreur 2)')).toBe('porte rouge sur « make » : (erreur 2)');
  });
  it('sans « $ » (refus écrit par cadence, rougeDuVerrou) : la première ligne dit le refus, pas le geste de la dernière', () => {
    const c = rouge(rougeDuVerrou({ probleme: 'npm ci : lock désaccordé' }));
    expect(c).toBe('porte rouge : le package-lock.json du lot est refusé par npm ci, comme il le sera en CI (L963)');
    expect(c).not.toContain('npm install');
    expect(rouge('cadence.yaml du run : clé inconnue\nligne 3')).toBe('porte rouge : cadence.yaml du run : clé inconnue');
  });
});

describe('cadence run : l\'état garde la cause, --liste la dit à la place de « rapport sans marqueur » (L1137)', () => {
  it('porte rouge, rapport sans marqueur : l\'état porte `cause`, --liste dit la cause et plus « à vérifier dans le journal »', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([() => {}]), out: () => {}, attendre: null });
    expect(e.etat).toBe('sans-commit');
    const r = executerRun({ id: `${e.id}1`, repo, demande: 'Travaille encore', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    expect(r.etat).toBe('porte-rouge');
    expect(lire(r).rapport_sans_marqueur).toBe(true); // le cas du compte pro : la session n'a pas marqué son rapport
    expect(lire(r).cause).toBe('porte rouge sur « test -f fait.txt »');
    expect(lire(e).cause).toBe('la session n\'a rien commité ; son dernier mot : « fini »'); // L1236 : le dernier mot de la session suit
    const l = await liste(repo);
    expect(ligneDe(l, r.id)).toContain('  · cause : porte rouge sur « test -f fait.txt »');
    expect(ligneDe(l, e.id)).toContain('  · cause : la session n\'a rien commité ; son dernier mot : « fini »');
    expect(l).not.toContain(SANS);
  });

  it('question puis réponse : la cause de la question part à la reprise ; le run intégré n\'en hérite pas', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([question('Quel nom pour le fichier ?\nfait.txt ou autre ?')]), out: () => {}, attendre: null });
    expect(e.etat).toBe('attente');
    expect(lire(e).cause).toBe('Quel nom pour le fichier ?');
    expect(ligneDe(await liste(repo), e.id)).toContain('  · cause : Quel nom pour le fichier ?');
    const fini = repondreRun(e.id, repo, 'fait.txt', { exec: fauxClaude([commite('fait.txt')]), out: () => {}, attendre: null });
    expect(fini.etat).toBe('integre');
    expect(lire(fini).cause).toMatch(/^intégré \(main = [0-9a-f]+\)$/);
    expect(await liste(repo)).not.toContain('Quel nom pour le fichier');
  });

  it('reprise écrite puis processus tué avant toute fin : --liste dit interrompu et la cause du journal, jamais la question d\'avant', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([question('Quel nom ?')]), out: () => {}, attendre: null });
    const repris = lire(e);
    repris.etat = 'en-cours'; sauver(repris); // ce que repondreRun écrit avant de relancer la session ; aucun processus ne le tient ensuite (tué)
    expect(lire(e).cause).toBeUndefined();
    const l = ligneDe(await liste(repo), e.id);
    expect(l).toContain(`${e.id}  interrompu`);
    expect(l).not.toContain('cause : Quel nom ?');
  });

  it('état écrit par un autre programme qui a gardé une vieille cause (réponse en retard) : --liste dit la cause de l\'état qu\'elle affiche', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([question('Quel nom ?')]), out: () => {}, attendre: null });
    const vieux = { ...lire(e), cause: 'porte rouge sur « ancienne porte »' };
    writeFileSync(e.fichier, JSON.stringify(vieux)); // écrit sans sauver (un lanceur d'avant L1137, une copie à la main)
    const l = ligneDe(await liste(repo), e.id);
    expect(l).toContain('  · cause : Quel nom ?');
    expect(l).not.toContain('ancienne porte');
  });

  it('état d\'avant L1137 (sans `cause`) : --liste la calcule de son état et de son détail', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    const ancien = lire(e); delete ancien.cause;
    writeFileSync(e.fichier, JSON.stringify(ancien));
    expect(ligneDe(await liste(repo), e.id)).toContain('  · cause : porte rouge sur « test -f fait.txt »');
  });

  it('run tué au plafond mémoire, état écrit avant la correction (vieille cause : le test vert) : --liste dit le plafond', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    expect(e.etat).toBe('porte-rouge');
    const detail = `$ npx vitest run\n${lignePlafondAtteint('la commande', '2G')}\n ✓ test/a.test.ts (12 tests) 340ms`;
    writeFileSync(e.fichier, JSON.stringify({ ...lire(e), detail, cause: 'porte rouge sur « npx vitest run » : ✓ test/a.test.ts (12 tests) 340ms' }));
    const l = ligneDe(await liste(repo), e.id);
    expect(l).toContain('  · cause : porte rouge sur « npx vitest run » : plafond mémoire atteint (run.memoryMax = 2G, L1056)');
    expect(l).not.toContain('✓ test/a.test.ts');
    sauver(lire(e)); // la prochaine écriture de l'état remplace la vieille cause
    expect(lire(e).cause).toMatch(/^porte rouge sur « npx vitest run » : plafond mémoire atteint/);
  });

  // Revue du 16-12 (mineur) : la note disait « environnement périmé : A ; B », puis les lignes « cause : A », « cause : B » le redisaient.
  it('environnement périmé : --liste dit chaque problème une seule fois (sous la ligne), la note en dit le nombre ; l\'état garde la cause entière', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    const perime = [{ probleme: 'node_modules d\'un autre verrou', remede: 'npm ci' }, { probleme: 'Node 18 < 20', remede: 'nvm use' }];
    const p = { ...lire(e), etat: 'environnement-perime', detail: 'porte du run : environnement périmé', perime, rapport_tour: 1, rapport_sans_marqueur: true } as unknown as Etat;
    sauver(p);
    expect(lire(e).cause).toBe('environnement périmé : node_modules d\'un autre verrou ; Node 18 < 20');
    const l = await liste(repo);
    expect(ligneDe(l, e.id)).toContain('  · cause : environnement périmé (2 problèmes, ci-dessous)');
    for (const x of perime) expect(l.split(x.probleme).length - 1, x.probleme).toBe(1);
    expect(l).toContain('    cause : Node 18 < 20\n    remise à niveau : nvm use');
    expect(l).not.toContain(SANS);
    // un seul problème : singulier
    sauver({ ...p, perime: [perime[0]] } as unknown as Etat);
    expect(ligneDe(await liste(repo), e.id)).toContain('  · cause : environnement périmé (1 problème, ci-dessous)');
    // aucun problème noté ni lisible dans le détail : rien sous la ligne, la note garde la première ligne du détail
    const sans = { ...p } as unknown as Etat & { perime?: unknown }; delete sans.perime;
    sauver(sans);
    const l2 = await liste(repo);
    expect(ligneDe(l2, e.id)).toContain('  · cause : porte du run : environnement périmé');
    expect(l2).not.toContain('    cause : ');
  });
  it('noteCause : la note courte ne vaut que pour l\'état vu environnement-perime', () => {
    const perime = [{ probleme: 'A', remede: 'a' }];
    expect(noteCause({ etat: 'environnement-perime', detail: 'd', perime }, 'environnement-perime')).toBe('cause : environnement périmé (1 problème, ci-dessous)');
    expect(noteCause({ etat: 'echec', detail: 'git a échoué', perime }, 'echec')).toBe('cause : git a échoué');
  });

  // Revue du 16-12 (mineur) : l'écriture d'une reprise --fond refusée (scripts/reponse-fond.mjs) posait la cause sans aucun test.
  it('reprise --fond refusée (environnement toujours périmé) : l\'état réécrit porte la cause de son nouveau détail, pas celle d\'avant', () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    poserTranscript(e); // L1307
    writeFileSync(join(e.worktree, '.nvmrc'), '1\n'); // aucun Node 1 : périmé avant tout npm ci
    writeFileSync(e.fichier, JSON.stringify({ ...lire(e), etat: 'environnement-perime', detail: 'vieux détail', cause: 'vieille cause' }));
    const dit: string[] = [], libre = { occupantVivant: () => null, prendreVerrou: () => null, rendreVerrou: () => {} };
    const code = reprendreAuFond({ cwd: repo, out: (x: string) => dit.push(x), err: (x: string) => dit.push(x) }, { id: e.id, texte: 'reprends', pieces: [], fond: true, args: ['--reponse', e.id, 'reprends'] }, e.fichier, libre);
    expect(code, dit.join('\n')).toBe(1);
    expect(dit.join('\n')).toMatch(/environnement toujours périmé : aucune session lancée/);
    const ecrit = lire(e) as Etat & { perime?: { probleme: string }[] };
    expect(ecrit.detail).toMatch(/environnement toujours périmé/); // l'écriture a bien eu lieu
    expect(ecrit.perime?.length).toBeGreaterThan(0);
    expect(ecrit.cause).toBe(causeDuRun(ecrit));
    expect(ecrit.cause).toMatch(/^environnement périmé : \S/);
    expect(ecrit.cause).not.toBe('vieille cause');
  });
});
