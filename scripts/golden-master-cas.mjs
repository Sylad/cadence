// Les cas du golden master et leur dépôt-fixture : lus par scripts/golden-master.mjs. Ajouter un cas, puis --enregistrer et relire test/golden/.
// Chaque cas joue `outil args` dans une copie neuve de la fixture (`dans: 'dossier'` : depuis le dossier parent du projet, celui de lead tour) ;
// `avant(dir)` modifie la copie et son résultat est commité comme base du cas, pour qu'il ne reste au diff que ce que la commande écrit.
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Lignes du grep qui ne sont pas des commandes (« la `cadence en service` », « `raf start en attente` », « `raf next` » des notes de la 3.6.0) : écartées par le test de couverture. */
export const CITATIONS_HORS_COMMANDE = ['cadence en service', 'raf start en', 'raf next'];

const DEPOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Les commandes citées par README.md et docs/*.md, lues comme l'étude les compte (`grep -ohE '`(cadence|raf) [a-z-]+( [a-z-]+)?' README.md docs/*.md`) :
 * un mot d'option (--x) en deuxième place écarte la citation, en troisième place il est retiré. Lues dans la doc à chaque jeu, jamais recopiées :
 * une commande ajoutée à la doc ajoute ses deux cas (`aide--`, `refus--`), que le rejeu signale « joué, jamais enregistré » jusqu'au réenregistrement.
 */
export function commandesDocumentees(depot = DEPOT) {
  const pages = ['README.md', ...readdirSync(join(depot, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
  const citees = new Set();
  for (const p of pages)
    for (const m of readFileSync(join(depot, p), 'utf8').matchAll(/`(cadence|raf) ([a-z-]+)(?: ([a-z-]+))?/g)) {
      if (m[2].startsWith('-')) continue;
      citees.add(m[3] && !m[3].startsWith('-') ? `${m[1]} ${m[2]} ${m[3]}` : `${m[1]} ${m[2]}`);
    }
  return [...citees].filter((c) => !CITATIONS_HORS_COMMANDE.includes(c)).sort();
}

export const COMMANDES_DOCUMENTEES = commandesDocumentees();

const CADENCE_YAML = `docs:
  sync:
    - paths: [src/**]
      docs: [README.md]
porte:
  test: node -e "process.exit(0)"
  build: node -e "process.exit(0)"
`;

const PACKAGE_JSON = `${JSON.stringify({ name: 'projet-golden', version: '1.2.3', private: true }, null, 2)}\n`;

/**
 * Le dépôt-fixture : `<dossier>/projet`, plan natif de six lots (L1 et L5 en cours, L3 clos, L4 après L2, L6 visible), commits de lot, une fiche
 * d'écran, un inventaire de référence, une entrée Nouveautés, un cadence.yaml et un package.json minimaux. `raf`, `cadence`, `git` sont lancés
 * dans le projet avec l'environnement figé du golden master.
 */
export function preparerFixture({ dir, git, raf, paquet }) {
  git('init', '-q', '-b', 'main');
  raf('init', '--project', 'projet-golden', '--no-hook');
  writeFileSync(join(dir, 'cadence.yaml'), CADENCE_YAML);
  writeFileSync(join(dir, 'package.json'), PACKAGE_JSON);
  writeFileSync(join(dir, 'README.md'), '# projet-golden\n');
  writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-11-01\n\n### Added\n\n- Premier essai.\n');
  mkdirSync(join(dir, 'changelog.d'));
  writeFileSync(join(dir, 'changelog.d', 'L1.md'), '### Fixed\n\n- Un correctif du premier lot (L1).\n');
  git('add', '-A');
  git('commit', '-qm', 'chore: init');
  raf('add', 'Premier lot', '--estimate', '1');
  raf('add', 'Second lot', '--estimate', '0.25');
  raf('add', 'Lot livré', '--estimate', '0.5');
  raf('add', 'Lot qui attend', '--after', 'L2');
  raf('add', 'Lot récurrent', '--every', '7');
  raf('add', 'Écran visible', '--visible', '--screen', 'page', '--public', 'Un écran pour tous');
  raf('start', 'L1');
  raf('start', 'L3');
  raf('start', 'L5');
  raf('note', 'L1', 'première note');
  git('add', '-A');
  git('commit', '-qm', 'plan: six lots');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'travail.ts'), 'export const travail = 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'feat(L1): premier travail');
  writeFileSync(join(dir, 'src', 'livre.ts'), 'export const livre = 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'feat(L3): travail livré');
  raf('done', 'L3', '--force');
  mkdirSync(join(dir, 'docs', 'specs', 'ecran-golden'), { recursive: true });
  const fiche = readFileSync(join(paquet, 'templates', 'fiche.yaml'), 'utf8');
  writeFileSync(join(dir, 'docs', 'specs', 'ecran-golden', 'fiche.yaml'), fiche);
  cpSync(join(paquet, 'templates', 'inventaire.json'), join(dir, 'docs', 'inventaire.json'));
  mkdirSync(join(dir, 'docs', 'nouveautes'), { recursive: true });
  writeFileSync(join(dir, 'docs', 'nouveautes', '2026-11-30-un-ecran.md'),
    '---\ntitle: Un écran pour tous\ndate: 2026-11-30\ncreated: 2026-11-30T09:00Z\nlots: [L6]\n---\n\nUn écran pour tous.\n');
  git('add', '-A');
  git('commit', '-qm', 'plan: L3 clos, fiche, inventaire, nouveautés');
}

/** Option que nulle commande ne connaît : le refus d'usage de chaque commande documentée. */
const INCONNUE = '--golden-option-inconnue';

const nomDe = (commande) => commande.replace(/ /g, '-');

function aideEtRefus() {
  return COMMANDES_DOCUMENTEES.flatMap((c) => {
    const [outil, ...args] = c.split(' ');
    return [
      { nom: `aide--${nomDe(c)}`, outil, args: [...args, '--help'] },
      { nom: `refus--${nomDe(c)}`, outil, args: [...args, INCONNUE] },
    ];
  });
}

const raf = (nom, args, plus = {}) => ({ nom, outil: 'raf', args, ...plus });
const cadence = (nom, args, plus = {}) => ({ nom, outil: 'cadence', args, ...plus });

const LECTURES = [
  cadence('lecture--aide', ['--help']),
  cadence('lecture--sans-argument', []),
  cadence('lecture--outil-inconnu', ['inexistant']),
  cadence('lecture--version', ['--version']),
  raf('lecture--raf-version', ['--version']),
  raf('lecture--show', ['show', 'L1']),
  raf('lecture--show-notes', ['show', 'L1', '--notes']),
  raf('lecture--show-inconnu', ['show', 'L99']),
  raf('lecture--list', ['list']),
  raf('lecture--list-json', ['list', '--json']),
  raf('lecture--list-doing', ['list', '--status', 'doing']),
  raf('lecture--check', ['check']),
  raf('lecture--check-ignored', ['check', '--ignored']),
  raf('lecture--now', ['now']),
  raf('lecture--gantt', ['gantt']),
  raf('lecture--export', ['export']),
  raf('lecture--export-json', ['export', '--json']),
  raf('lecture--events', ['events']),
  raf('lecture--events-json', ['events', '--json']),
  raf('lecture--commits', ['commits', 'L1']),
  raf('lecture--commits-revue', ['commits', 'L1', '--revue']),
  raf('lecture--quickwins', ['quickwins']),
  raf('lecture--status', ['status']),
  raf('lecture--attente', ['attente']),
  raf('lecture--demande', ['demande']),
  cadence('lecture--raf-list', ['raf', 'list']),
  cadence('lecture--news-list', ['news', 'list']),
  cadence('lecture--news-check', ['news', 'check']),
  raf('lecture--raf-news-check', ['news', 'check']),
  cadence('lecture--spec-check', ['spec', 'check', 'docs/specs/ecran-golden/fiche.yaml']),
  cadence('lecture--spec-check-absente', ['spec', 'check', 'docs/specs/absente/fiche.yaml']),
  cadence('lecture--spec-qa', ['spec', 'qa', 'docs/specs/ecran-golden/fiche.yaml']),
  cadence('lecture--ref-check', ['ref', 'check', 'docs/inventaire.json']),
  cadence('lecture--ref-coverage', ['ref', 'coverage', 'docs/inventaire.json']),
  cadence('lecture--lead-tour', ['lead', 'tour'], { dans: 'dossier' }),
  cadence('lecture--lead-tour-json', ['lead', 'tour', '--json'], { dans: 'dossier' }),
  cadence('lecture--suivant', ['suivant'], { dans: 'dossier' }),
  cadence('lecture--suivant-json', ['suivant', '--json'], { dans: 'dossier' }),
  cadence('lecture--projets', ['projets'], { dans: 'dossier' }),
  cadence('lecture--projets-json', ['projets', '--json'], { dans: 'dossier' }),
  cadence('lecture--perf', ['perf'], { dans: 'dossier' }),
  cadence('lecture--inspect', ['inspect'], { dans: 'dossier' }),
  cadence('lecture--corrections', ['corrections'], { dans: 'dossier' }),
  cadence('lecture--session-start', ['session', 'start']),
  cadence('lecture--session-close', ['session', 'close']),
  cadence('lecture--session-context', ['session', 'context']),
  cadence('lecture--run-liste', ['run', '--liste']),
  cadence('lecture--run-archives', ['run', '--archives']),
  cadence('lecture--run-sans-demande', ['run']),
  cadence('lecture--orchestrate', ['orchestrate']),
  cadence('lecture--lead-plafond', ['lead', 'plafond']),
  cadence('lecture--ecriture', ['ecriture', 'README.md']),
  cadence('lecture--analyse', ['analyse']),
  cadence('lecture--sondes-sans-url', ['sondes']),
  cadence('lecture--vitesse-sans-cle', ['vitesse']),
  cadence('lecture--verify', ['verify']),
  cadence('lecture--claude-hook-sans-mode', ['claude-hook']),
  cadence('lecture--claude-hook-retour', ['claude-hook', 'retour']),
];

const ECRITURES = [
  raf('ecriture--add', ['add', 'Nouveau lot', '--estimate', '0.5']),
  raf('ecriture--add-quickwin', ['add', 'Gain rapide', '--quickwin']),
  raf('ecriture--add-sous-tache', ['add', 'Sous-tâche', '--parent', 'L1']),
  raf('ecriture--add-sans-titre', ['add']),
  raf('ecriture--start', ['start', 'L2']),
  raf('ecriture--start-clos', ['start', 'L3']),
  raf('ecriture--done', ['done', 'L1']),
  raf('ecriture--done-force', ['done', 'L1', '--force']),
  raf('ecriture--drop', ['drop', 'L2', '--reason', 'plus utile']),
  raf('ecriture--todo', ['todo', 'L5']),
  raf('ecriture--note', ['note', 'L1', 'une note']),
  raf('ecriture--note-tiret', ['note', 'L1', '--', '-5 %']),
  raf('ecriture--move', ['move', 'L4', '--before', 'L1']),
  raf('ecriture--archive', ['archive']),
  raf('ecriture--archive-dry-run', ['archive', '--dry-run']),
  raf('ecriture--ignore', ['ignore', 'chore: init', '--reason', 'commit de départ']),
  raf('ecriture--docs-ok', ['docs-ok', 'L1', '--reason', 'rien à documenter']),
  raf('ecriture--estimate', ['estimate', 'L2', '2']),
  raf('ecriture--title', ['title', 'L2', 'Second lot renommé']),
  raf('ecriture--public', ['public', 'L1', 'Titre public']),
  raf('ecriture--public-clear', ['public', 'L6', '--clear']),
  raf('ecriture--visible-on', ['visible', 'L2', 'on'], { avant: titrePublic }),
  raf('ecriture--visible-on-sans-titre-public', ['visible', 'L2', 'on']),
  raf('ecriture--add-visible-sans-titre-public', ['add', 'Écran neuf', '--visible', '--estimate', '2']),
  raf('ecriture--visible-off-avec-screen', ['visible', 'L6', 'off']),
  raf('ecriture--screen', ['screen', 'L6', 'component']),
  raf('ecriture--spec-on', ['spec', 'L1', 'on']),
  raf('ecriture--spec-off', ['spec', 'L1', 'off']),
  raf('ecriture--maquette-on', ['maquette', 'L2', 'on']),
  raf('ecriture--maquette-off', ['maquette', 'L2', 'off']),
  raf('ecriture--apres', ['apres', 'L2', 'L1']),
  raf('ecriture--apres-date', ['apres', 'L2', '2026-12-10']),
  raf('ecriture--uses', ['uses', 'L2']),
  raf('ecriture--plan', ['plan', 'L2', '2026-12-02..2026-12-04']),
  raf('ecriture--plan-propose', ['plan', '--propose']),
  raf('ecriture--did', ['did', 'L5']),
  raf('ecriture--review', ['review', 'L1', 'conforme']),
  raf('ecriture--review-enable', ['review', 'enable']),
  raf('ecriture--ux', ['ux', 'L6', 'conforme']),
  raf('ecriture--ux-enable', ['ux', 'enable']),
  raf('ecriture--status-lot', ['status', 'L2', 'doing']),
  raf('ecriture--demande-new', ['demande', 'new', 'Une demande', '--lot', 'L1']),
  raf('ecriture--init-deja', ['init']),
  raf('ecriture--hook-install', ['hook', 'install']),
  raf('ecriture--migrate', ['migrate']),
  cadence('ecriture--migrate-plan-herite', ['migrate'], { avant: planHerite }),
  cadence('ecriture--migrate-dry-run', ['migrate', '--dry-run'], { avant: planHerite }),
  cadence('ecriture--migrate-orchestrate', ['migrate'], { avant: cleOrchestrate }),
  cadence('ecriture--config-set', ['config', 'set', 'hook.docs', 'warn', '--all'], { dans: 'dossier' }),
  cadence('ecriture--config-set-dry-run', ['config', 'set', 'hook.docs', 'warn', '--all', '--dry-run'], { dans: 'dossier' }),
  cadence('ecriture--news-new', ['news', 'new', 'L1']),
  cadence('ecriture--news-stamp', ['news', 'stamp']),
  cadence('ecriture--news-build', ['news', 'build', '-o', 'public/nouveautes']),
  cadence('ecriture--session-next', ['session', 'next', 'reprendre L1']),
  cadence('ecriture--lead-hold', ['lead', 'hold', 'essai']),
  cadence('ecriture--local-start-non-local', ['local', 'start', 'L1']),
  cadence('ecriture--skills-install', ['skills', 'install']),
];

const DRY_RUNS = [
  cadence('dry-run--release-patch', ['release', 'patch', '--dry-run']),
  cadence('dry-run--release-stable', ['release', 'stable', '1.2.3']),
  raf('dry-run--import-sans-plan-externe', ['import', '--from-config', '--dry-run']),
  // Projet configuré (plan tenu par un autre outil, journal déclaré) : les cas atteignent les gardes `--dry-run` d'écriture du plan et du journal.
  raf('dry-run--import-from-config', ['import', '--from-config', '--dry-run', '--out', '.cadence/importe.yaml'], { avant: planExterne }),
  raf('dry-run--import-from-config-force', ['import', '--from-config', '--dry-run', '--force'], { avant: planExterne }),
  raf('dry-run--import-to-config', ['import', '--to-config', '--dry-run', '--force'], { avant: planExterne }),
  cadence('dry-run--deliver', ['deliver', '--dry-run']),
  cadence('dry-run--eval', ['eval', 'L1', '--dry-run']),
];

/** L2 a son titre public : L6, visible, en a un, et `raf visible on` le réclame (L1390). */
function titrePublic(dir) {
  const plan = join(dir, '.cadence', 'raf.yaml');
  writeFileSync(plan, readFileSync(plan, 'utf8').replace(/(- id: L2\n {4}title: .*\n)/, '$1    public: Second titre\n'));
}

/** Le plan à l'ancien chemin docs/plan/raf.yaml (avant cadence migrate). */
function planHerite(dir, git) {
  mkdirSync(join(dir, 'docs', 'plan'), { recursive: true });
  git('mv', '.cadence/raf.yaml', 'docs/plan/raf.yaml');
}

/** Un plan tenu par un autre outil (cadence.yaml : plan.path, lots, fields, statuses, estimates, journal), à côté du plan natif de la fixture. */
function planExterne(dir) {
  const plan = `plan:
  path: docs/plan/taches.yaml
  lots: taches
  fields:
    id: [ident]
    title: [titre]
    status: [etat]
    estimate: [effort]
    created: [cree_le]
    started: [demarre_le]
  statuses:
    todo: [a_faire]
    doing: [code]
    done: [termine]
    dropped: [caduc]
  estimates: { S: 0.25, M: 0.5 }
  journal:
    path: docs/plan/journal.ndjson
    types: { created: cree, started: demarre, state: etat, note: note, closed: ferme, delivered: livre }
`;
  writeFileSync(join(dir, 'cadence.yaml'), CADENCE_YAML + plan);
  mkdirSync(join(dir, 'docs', 'plan'), { recursive: true });
  writeFileSync(join(dir, 'docs', 'plan', 'taches.yaml'),
    'taches:\n  - ident: AB-1\n    titre: Premier lot\n    etat: code\n    effort: S\n    cree_le: 2026-11-01\n    demarre_le: 2026-11-02\n  - ident: AB-2\n    titre: Autre\n    etat: a_faire\n    effort: M\n');
  writeFileSync(join(dir, 'docs', 'plan', 'journal.ndjson'), `${JSON.stringify({ at: '2026-11-01T00:00:00+00:00', task: 'AB-1', type: 'cree', message: 'Premier lot' })}\n`);
}

/** La porte sous l'ancienne clé orchestrate: (avant cadence migrate). */
function cleOrchestrate(dir) {
  writeFileSync(join(dir, 'cadence.yaml'), CADENCE_YAML.replace('porte:', 'orchestrate:'));
}

export const CAS = [...LECTURES, ...ECRITURES, ...DRY_RUNS, ...aideEtRefus()];
