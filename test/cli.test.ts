import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureGitignore, run } from '../src/cli.js';
import { commit, gitRepo, tempDir } from './helpers.js';

import { parse, stringify } from 'yaml';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { docText } from './docs-text.js';
import { lotsDuPlanReel } from './plan-reel.js';

const raf = (dir: string, ...argv: string[]) => rafEnv({}, dir, ...argv);

function rafEnv(env: Record<string, string>, dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, {
    cwd: dir,
    env: { RAF_TODAY: '2026-09-28', ...env },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date('2026-09-28T09:30:00'),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('raf public', () => {
  it('add --public pose le titre public ; raf public le change et --clear l\'efface', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    expect(raf(dir, 'add', 'Titre', 'technique', '--visible', '--public', 'Une nouveauté').out).toBe('L1');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('public: Une nouveauté');
    expect(raf(dir, 'public', 'L1', 'Autre', 'titre').code).toBe(0);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('public: Autre titre');
    expect(raf(dir, 'public', 'L1', '--clear').code).toBe(0);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).not.toContain('public:');
  });

  it('raf public refuse sans titre ni --clear, et un lot inconnu', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'A');
    expect(raf(dir, 'public', 'L1').code).not.toBe(0);
    expect(raf(dir, 'public', 'L9', 'x').code).not.toBe(0);
    expect(raf(dir, 'add', 'B', '--parent', 'L1', '--public', 'x').code).not.toBe(0);
  });

  // Vécu le 01-01 : la livraison d'une application refusée pour quatre titres publics oubliés. Les lots joués sont ceux du plan du dépôt.
  describe('raf add --visible réclame le titre public dans un plan qui en porte', () => {
    const PLAN = '.cadence/raf.yaml';
    const planText = (dir: string) => readFileSync(join(dir, PLAN), 'utf8');
    const reel = (id: string) => lotsDuPlanReel().find((l) => l.id === id)!;
    /** Un dépôt dont le plan porte ces lots réels, avec leur titre, leur statut, leur visibilité et leur titre public. */
    const plan = (...ids: string[]) => {
      const dir = gitRepo();
      mkdirSync(join(dir, '.cadence'), { recursive: true });
      const lots = ids.map(reel).map(({ id, title, public: pub, status, visible }) => ({ id, title, public: pub, status, estimate: 1, visible, created: '2026-12-10' }));
      writeFileSync(join(dir, PLAN), stringify({ project: 'cadence', prefix: 'L', lots: JSON.parse(JSON.stringify(lots)) }));
      commit(dir, 'chore: plan');
      return dir;
    };
    /** La commande conseillée en fin de message, jouée telle que le shell la donnerait à raf. */
    const conseillees = (err: string): string[][] => err.slice(err.indexOf(' — usage : ') + ' — usage : '.length).split(' && raf ')
      .map((c) => execFileSync('sh', ['-c', `printf '%s\\0' ${c.replace(/^raf /, '')}`], { encoding: 'utf8' }).split('\0').slice(0, -1));

    it('refusé, rien n\'est écrit, et la commande conseillée ajoute le lot avec tout ce qui a été tapé', () => {
      const dir = plan('L401', 'L494', 'L1383'), avant = planText(dir), { title } = reel('L1126');
      writeFileSync(join(dir, 'cadence.yaml'), "plan:\n  idPattern: 'L\\d+'\n");
      const r = raf(dir, 'add', title, '--visible', '--screen', 'page', '--estimate', '2', '--after', 'L494', '--id', 'L1126');
      expect(r).toMatchObject({ code: 2, out: '' });
      expect(r.err).toContain('titre public absent, un lot visible de ce plan a son titre public (L401, L1383)');
      expect(planText(dir)).toBe(avant);
      const [argv] = conseillees(r.err);
      expect(raf(dir, ...argv!)).toEqual({ code: 0, out: 'L1126', err: '' });
      const { lots } = parse(planText(dir)) as { lots: Record<string, unknown>[] };
      expect(lots.at(-1)).toMatchObject({ id: 'L1126', title, public: 'titre public', visible: true, screen: 'page', estimate: 2, after: ['L494'] });
    });

    it('la commande conseillée garde --file, une valeur et un titre qui commencent par un tiret, une apostrophe, chaque --set', () => {
      const dir = plan('L401');
      mkdirSync(join(dir, 'mon plan'));
      writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  extras:\n    ticket: {}\n    suivi: {}\n');
      writeFileSync(join(dir, 'mon plan/raf.yaml'), planText(dir));
      const defaut = planText(dir);
      const r = raf(dir, 'add', '--visible', '--file', 'mon plan/raf.yaml', '--set', 'ticket=l\'un', '--set=suivi=- deux', '--', '- l\'écran $HOME');
      expect(r.code, r.err).toBe(2);
      expect(raf(dir, ...conseillees(r.err)[0]!).code).toBe(0);
      expect(planText(dir)).toBe(defaut);
      const { lots } = parse(readFileSync(join(dir, 'mon plan/raf.yaml'), 'utf8')) as { lots: Record<string, unknown>[] };
      expect(lots.at(-1)).toMatchObject({ title: '- l\'écran $HOME', public: 'titre public', ticket: 'l\'un', suivi: '- deux' });
    });

    it('une autre faute est dite d\'abord : la commande conseillée ne bute pas sur un second refus', () => {
      const dir = plan('L401');
      expect(raf(dir, 'add', 'A', '--visible', '--after', 'L9999').err).toContain('dépendance inconnue : L9999');
      expect(raf(dir, 'add', 'A', '--visible', '--id', 'L401').err).not.toContain('titre public');
      expect(raf(dir, 'add', 'A', '--visible', '--public', ' ').err).toContain('titre public vide');
    });

    it('au-delà de trois lots titrés, les derniers sont cités et les autres comptés', () => {
      const dir = plan('L401', 'L402', 'L409', 'L410', 'L1383');
      expect(raf(dir, 'add', 'A', '--visible').err).toContain('(L409, L410, L1383 et 2 de plus)');
    });

    it('rien n\'est réclamé quand aucun lot visible n\'a de titre public, ni pour un lot non visible', () => {
      const sans = plan('L494', 'L1126');
      expect(raf(sans, 'add', 'A', '--visible')).toMatchObject({ code: 0, err: '' });
      // Titre public d'un lot abandonné, ou d'un lot que le public ne voit pas : il ne dit rien de l'usage du plan.
      expect(raf(sans, 'add', 'B', '--public', 'Un titre').code).toBe(0);
      raf(sans, 'public', 'L1127', 'Un titre');
      raf(sans, 'drop', 'L1127', '--reason', 'plus utile');
      expect(raf(sans, 'add', 'C', '--visible')).toMatchObject({ code: 0, err: '' });
      expect(raf(plan('L401'), 'add', 'A')).toMatchObject({ code: 0, err: '' });
    });

    it('un titre public posé par un lot archivé compte encore', () => {
      const dir = plan('L401', 'L494');
      mkdirSync(join(dir, 'docs/nouveautes'), { recursive: true });
      writeFileSync(join(dir, 'docs/nouveautes/2026-10-28-panneau.md'), '---\ntitle: Un panneau\ndate: 2026-10-28\ncreated: 2026-10-28T10:00:00+02:00\nlots: [L401]\ncaptures: []\nnocapture: test\n---\ncorps\n');
      const archive = raf(dir, 'archive');
      expect(planText(dir), archive.err + archive.out).not.toContain('L401');
      expect(raf(dir, 'add', 'A', '--visible').err).toContain('(L401)');
    });

    it('dépôt tenu par une porte : refusé à la frappe, rien en attente ; la commande conseillée s\'y met', () => {
      const dir = plan('L401'), rendre = holdRepo(dir, 'porte', 'cadence verify --gate');
      try {
        const r = raf(dir, 'add', 'A', '--visible');
        expect(r.code).toBe(2);
        expect(r.err).toContain('titre public absent');
        expect(readPending(dir)).toEqual([]);
        expect(r.err).toMatch(/^raf: refusé avant la mise en attente, rien n'y est ajouté : raf add --visible/);
        // La commande finit la ligne : collée jusqu'au bout, elle est lue par le shell.
        const [argv] = conseillees(r.err);
        expect(raf(dir, ...argv!).out).toContain('mis en attente');
      } finally {
        rendre();
      }
    });

    it('accepté à la mise en attente avant qu\'un titre public arrive au plan : écrit à l\'application, l\'oubli est dit avec sa commande', () => {
      const dir = plan('L494'), rendre = holdRepo(dir, 'porte', 'cadence verify --gate');
      try {
        for (const argv of [['add', 'A', '--visible'], ['add', 'B']]) expect(raf(dir, ...argv).out).toContain('mis en attente');
        expect(raf(dir, 'visible', 'L496', 'on').out).toContain('mis en attente');
      } finally {
        rendre();
      }
      writeFileSync(join(dir, PLAN), planText(dir).replace('    status:', '    public: Un titre\n    status:'));
      commit(dir, 'chore: titre public');
      const r = raf(dir, 'attente', 'appliquer');
      expect(r.code, r.err).toBe(0);
      expect(readPending(dir)).toEqual([]);
      for (const id of ['L495', 'L496']) expect(r.out).toContain(`⚠ ${id} est visible sans titre public, accepté à la mise en attente — raf public ${id} "titre public"`);
      expect(r.out).not.toContain('et non L495 annoncé');
      expect(raf(dir, 'public', 'L495', 'titre public').code).toBe(0);
    });

    /** Un titre public arrive au plan pendant que des écritures attendent. */
    const titrer = (dir: string, fichier = PLAN) => {
      const f = join(dir, fichier);
      writeFileSync(f, readFileSync(f, 'utf8').replace('    status:', '    public: Un titre\n    status:'));
      commit(dir, 'chore: titre public');
    };

    it('un titre public arrivé pendant l\'attente ne défait pas l\'ajout accepté : les écritures suivantes le voient, la sienne comprise', () => {
      const dir = plan('L494'), rendre = holdRepo(dir, 'porte', 'cadence verify --gate');
      try {
        expect(raf(dir, 'add', 'A', '--visible').out).toContain('id prévu : L495');
        titrer(dir);
        expect(raf(dir, 'note', 'L495', 'suite')).toMatchObject({ code: 0, err: '' });
        expect(raf(dir, 'public', 'L495', 'Mon titre')).toMatchObject({ code: 0, err: '' });
        expect(raf(dir, 'add', 'B').out).toContain('id prévu : L496');
        // L'écriture neuve, elle, est toujours refusée.
        expect(raf(dir, 'add', 'C', '--visible').err).toContain('titre public absent');
        expect(raf(dir, 'visible', 'L496', 'on').err).toContain('n\'a pas de titre public');
      } finally {
        rendre();
      }
    });

    it('l\'oubli dit à l\'application nomme le plan de l\'écriture (--file, --config)', () => {
      const dir = plan('L494');
      writeFileSync(join(dir, 'autre.yaml'), planText(dir));
      writeFileSync(join(dir, 'autre-cadence.yaml'), 'plan: {}\n');
      commit(dir, 'chore: autre plan');
      const rendre = holdRepo(dir, 'porte', 'cadence verify --gate');
      const ou = ['--file', 'autre.yaml', '--config', 'autre-cadence.yaml'];
      try {
        for (const argv of [['add', 'A', '--visible', '--estimate', '2'], ['add', 'B'], ['visible', 'L496', 'on']]) expect(raf(dir, ...argv, ...ou).out).toContain('mis en attente');
      } finally {
        rendre();
      }
      titrer(dir, 'autre.yaml');
      const r = raf(dir, 'attente', 'appliquer');
      for (const id of ['L495', 'L496']) expect(r.out, r.err).toContain(`— raf public ${id} "titre public" --file autre.yaml --config autre-cadence.yaml\n`);
      expect(raf(dir, 'public', 'L495', 'titre public', ...ou).code).toBe(0);
      expect(readFileSync(join(dir, 'autre.yaml'), 'utf8')).toContain('public: titre public');
    });

    it('plan nommé par RAF_FILE : la commande conseillée le nomme, elle écrit le même plan sans la variable', () => {
      const dir = plan('L401', 'L494'), defaut = planText(dir), autre = () => readFileSync(join(dir, 'autre.yaml'), 'utf8');
      writeFileSync(join(dir, 'autre.yaml'), defaut);
      for (const argv of [['add', 'A', '--visible'], ['visible', 'L494', 'on']]) {
        // L494 est visible au plan réel : il ne l'est plus ici.
        if (argv[0] === 'visible') expect(raf(dir, 'visible', 'L494', 'off', '--file', 'autre.yaml').code).toBe(0);
        const avant = autre(), r = rafEnv({ RAF_FILE: 'autre.yaml' }, dir, ...argv);
        expect(r.code).toBe(2);
        for (const conseil of conseillees(r.err)) expect(raf(dir, ...conseil).code).toBe(0);
        expect(autre()).not.toBe(avant);
        expect(planText(dir)).toBe(defaut);
      }
      // --file l'emporte sur la variable, comme pour la commande tapée.
      expect(rafEnv({ RAF_FILE: 'ailleurs.yaml' }, dir, 'add', 'B', '--visible', '--file', 'autre.yaml').err).not.toContain('ailleurs');
    });
  });
});

describe('raf screen', () => {
  const yaml = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');

  it('pose screen: sur un lot visible existant, le remplace, puis le retire avec none', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'A', '--visible');
    expect(raf(dir, 'screen', 'L1', 'page').code).toBe(0);
    expect(yaml(dir)).toContain('screen: page');
    expect(raf(dir, 'screen', 'L1', 'journey').code).toBe(0);
    expect(yaml(dir)).toContain('screen: journey');
    expect(yaml(dir)).not.toContain('screen: page');
    expect(raf(dir, 'screen', 'L1', 'none').code).toBe(0);
    expect(yaml(dir)).not.toContain('screen:');
    expect(yaml(dir)).toContain('visible: true');
  });

  it('refuse un lot non visible, une valeur inconnue, une sous-tâche, un lot inconnu, un usage incomplet', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'A');
    raf(dir, 'add', 'B', '--visible');
    raf(dir, 'add', 'T', '--parent', 'L2');
    const before = yaml(dir);
    const sansVisible = raf(dir, 'screen', 'L1', 'page');
    expect(sansVisible.code).not.toBe(0);
    expect(sansVisible.err).toContain('visible');
    expect(raf(dir, 'screen', 'L2', 'ecran').code).not.toBe(0);
    expect(raf(dir, 'screen', 'L2/T1', 'page').code).not.toBe(0);
    expect(raf(dir, 'screen', 'L9', 'page').code).not.toBe(0);
    expect(raf(dir, 'screen', 'L2').code).not.toBe(0);
    expect(yaml(dir)).toBe(before);
  });

  it('none sur un lot sans screen ne change rien, même non visible', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'A');
    const before = yaml(dir);
    expect(raf(dir, 'screen', 'L1', 'none').code).toBe(0);
    expect(yaml(dir)).toBe(before);
  });

  it('raf show affiche le screen posé', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'A', '--visible');
    raf(dir, 'screen', 'L1', 'component');
    expect(raf(dir, 'show', 'L1').out).toContain('screen : component');
  });
});

describe('raf public --clear', () => {
  it('refuse --clear accompagné d\'un titre sans toucher au titre public existant', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'A', '--public', 'Existant');
    const avant = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    const r = raf(dir, 'public', 'L1', 'Titre', '--clear');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('--clear');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toBe(avant);
  });
});

describe('raf init : .gitignore', () => {
  it('init crée le .gitignore avec .playwright-mcp/ et sort en 0', () => {
    const dir = gitRepo();
    expect(raf(dir, 'init', '--no-hook').code).toBe(0);
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('.playwright-mcp/\n');
  });

  it('ensureGitignore : ajoute sans perdre le contenu, sans doublon, quelle que soit la variante déjà posée', () => {
    const cas: Array<[string, string | null, string, boolean]> = [
      ['fichier absent', null, '.playwright-mcp/\n', true],
      ['sans retour final', 'node_modules', 'node_modules\n.playwright-mcp/\n', true],
      ['avec retour final', 'node_modules\n', 'node_modules\n.playwright-mcp/\n', true],
      ['.playwright-mcp', '.playwright-mcp', '.playwright-mcp', false],
      ['/.playwright-mcp', '/.playwright-mcp\n', '/.playwright-mcp\n', false],
      ['.playwright-mcp/', '.playwright-mcp/\n', '.playwright-mcp/\n', false],
      ['variante sans retour final', 'a\n/.playwright-mcp', 'a\n/.playwright-mcp', false],
    ];
    for (const [nom, avant, apres, ecrit] of cas) {
      const dir = gitRepo();
      if (avant !== null) writeFileSync(join(dir, '.gitignore'), avant);
      expect(ensureGitignore(dir, '.playwright-mcp/'), nom).toBe(ecrit);
      expect(readFileSync(join(dir, '.gitignore'), 'utf8'), nom).toBe(apres);
      expect(ensureGitignore(dir, '.playwright-mcp/'), `${nom} (2e appel)`).toBe(false);
      expect(readFileSync(join(dir, '.gitignore'), 'utf8'), `${nom} (2e appel)`).toBe(apres);
    }
  });
});

describe('raf CLI', () => {
  it('runs a full lot lifecycle', () => {
    const dir = gitRepo();
    expect(raf(dir, 'init', '--project', 'demo').code).toBe(0);
    expect(existsSync(join(dir, '.cadence/raf.yaml'))).toBe(true);
    expect(raf(dir, 'add', 'Cache', 'des', 'prêts', '--estimate', '2').out).toBe('L1');
    expect(raf(dir, 'add', 'Petit', 'correctif', '--quickwin').out).toBe('L2');
    expect(raf(dir, 'add', 'Après', 'le', 'cache', '--after', 'L1').out).toBe('L3');
    expect(raf(dir, 'add', 'sous-tâche', '--parent', 'L1').out).toBe('L1/t1');
    expect(raf(dir, 'start', 'L1').code).toBe(0);
    commit(dir, 'feat(L1): cache', '2026-09-28T10:00:00');

    const now = raf(dir, 'now').out;
    expect(now).toMatch(/En cours\n {2}L1 {2}Cache des prêts {2}\(2 j, 1 commit\(s\), sous-tâches 0\/1\)/);
    expect(now.indexOf('⚡ L2')).toBeLessThan(now.indexOf('en attente'));
    expect(now).toContain('en attente de dépendances : L3');

    expect(raf(dir, 'done', 'L1').code).toBe(2);
    raf(dir, 'done', 'L1/t1');
    expect(raf(dir, 'done', 'L1').code).toBe(0);
    raf(dir, 'drop', 'L2', '--reason', 'plus utile');
    raf(dir, 'note', 'L3', 'à', 'découper');
    const yaml = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    expect(yaml).toContain('text: "abandonné : plus utile"');
    expect(yaml).toContain('text: à découper');
    expect(raf(dir, 'list', '--status', 'todo').out).toMatch(/^L3 +todo +Après le cache$/);
  });

  it('check exits 1 on drift and 0 when clean', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'A');
    commit(dir, 'feat(L1): a');
    expect(raf(dir, 'check').code).toBe(1);
    raf(dir, 'start', 'L1');
    const ok = raf(dir, 'check');
    expect(ok.out).toContain('cohérents');
    expect(ok.code).toBe(0);
  });

  it('reports usage errors with code 2', () => {
    const dir = gitRepo();
    expect(raf(dir, 'now').err).toMatch(/raf init/);
    raf(dir, 'init', '--no-hook');
    expect(raf(dir, 'add', 'x', '--estimate', 'abc').code).toBe(2);
    expect(raf(dir, 'frobnicate').err).toMatch(/commande inconnue/);
  });

  it('post-commit only talks, never writes', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'A');
    const before = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    commit(dir, 'feat(L1): a');
    expect(raf(dir, 'hook', 'post-commit').err).toContain('L1 est encore todo');
    commit(dir, 'wip');
    expect(raf(dir, 'hook', 'post-commit').err).toContain('commit sans lot');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toBe(before);
  });

  it('(L15/t2) post-commit : seule la portée décide des lots annoncés, pas les mentions en passage', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    for (let i = 0; i < 30; i++) raf(dir, 'add', `lot ${i + 1}`);
    raf(dir, 'start', 'L24');
    commit(dir, 'chore(L24): lot terminé — (L27) et (L28–L30) planifiés — voir L99');
    const { err } = raf(dir, 'hook', 'post-commit');
    expect(err).toContain('L24 (doing)');
    for (const id of ['L27', 'L28', 'L30', 'L99']) expect(err).not.toContain(id);
  });

  it('hook install keeps an existing hook and is idempotent', () => {
    const dir = gitRepo();
    const hook = join(dir, '.git/hooks/post-commit');
    writeFileSync(hook, '#!/bin/sh\necho existing\n');
    raf(dir, 'hook', 'install');
    expect(raf(dir, 'hook', 'install').out).toContain('déjà présent');
    const text = readFileSync(hook, 'utf8');
    expect(text.startsWith('#!/bin/sh\necho existing\n# >>> raf')).toBe(true);
    expect(text.match(/>>> raf/g)).toHaveLength(1);
    expect(statSync(hook).mode & 0o111).not.toBe(0);
  });

  it('gantt writes a self-contained page with escaped data', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook', '--project', 'demo');
    raf(dir, 'add', '</script><img src=x onerror=alert(1)>');
    const path = raf(dir, 'gantt').out;
    const html = readFileSync(path, 'utf8');
    expect(path).toBe(join(dir, '.cadence/gantt.html'));
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=|https?:\/\/(?!www\.w3\.org)/);
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    const json = /<script type="application\/json" id="raf-data">(.*?)<\/script>/s.exec(html)![1];
    const data = JSON.parse(json);
    expect(data.bars[0]).toMatchObject({ id: 'L1', start: '2026-09-28', end: '2026-09-28', projected: true });
    expect(data.generated).toBe('2026-09-28 09:30');
  });
});

describe('adoption date', () => {
  it('check ignores commits made before raf init', () => {
    const dir = gitRepo();
    commit(dir, 'feat: ancien travail', '2026-09-20T10:00:00');
    raf(dir, 'init', '--no-hook');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('since: 2026-09-28');
    expect(raf(dir, 'check').code).toBe(0);
    commit(dir, 'feat: nouveau travail sans lot', '2026-09-28T08:00:00');
    expect(raf(dir, 'check').out).toContain('commit sans lot');
  });
});

describe('plan-only commits', () => {
  it('do not need to cite a lot', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'A');
    execFileSync('git', ['add', '.cadence/raf.yaml'], { cwd: dir });
    commit(dir, 'chore: plan raf');
    expect(raf(dir, 'check').code).toBe(0);
    expect(raf(dir, 'hook', 'post-commit').err).toBe('');
    writeFileSync(join(dir, 'x.txt'), 'x');
    execFileSync('git', ['add', 'x.txt'], { cwd: dir });
    commit(dir, 'chore: autre chose');
    expect(raf(dir, 'check').out).toContain('commit sans lot : ');
  });
});

describe('(L94) --config hors du dépôt, qa.expectations absolu dans le dépôt', () => {
  it('raf check accepte le chemin absolu, lu depuis la racine du dépôt de travail, et le fichier est tenu avec le plan', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'A');
    execFileSync('git', ['add', '.cadence/raf.yaml'], { cwd: dir });
    commit(dir, 'chore: plan raf');
    mkdirSync(join(dir, 'docs/quality'), { recursive: true });
    writeFileSync(join(dir, 'docs/quality/pages.md'), 'attendus\n');
    execFileSync('git', ['add', 'docs/quality/pages.md'], { cwd: dir });
    commit(dir, 'docs(qa): attendus');
    const outside = tempDir();
    const config = join(outside, 'cadence.yaml');
    writeFileSync(config, `qa:\n  expectations: ${join(dir, 'docs/quality/pages.md')}\n`);
    const r = raf(dir, 'check', '--config', config);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('commit sans lot');
    // sans la config, le même fichier est un fichier comme un autre : le commit est sans lot
    expect(raf(dir, 'check').out).toContain('commit sans lot');
  });

  it('un chemin absolu hors du dépôt de travail reste refusé', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    const outside = tempDir();
    const config = join(outside, 'cadence.yaml');
    writeFileSync(config, `qa:\n  expectations: ${join(outside, 'pages.md')}\n`);
    const r = raf(dir, 'check', '--config', config);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('hors du dépôt');
  });
});

describe('raf show', () => {
  function planAvecLot() {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'Base');
    raf(dir, 'add', 'Titre technique', '--public', 'Une nouveauté', '--after', 'L1');
    raf(dir, 'start', 'L2');
    raf(dir, 'note', 'L2', 'première', 'note');
    raf(dir, 'note', 'L2', 'seconde note');
    commit(dir, 'feat(L2): premier', '2026-09-28T10:00:00');
    commit(dir, 'feat(L2): second', '2026-09-28T11:00:00');
    return dir;
  }

  it('affiche identifiant, statut, dates, after, titre public, notes dans l\'ordre, puis les commits comptés', () => {
    const dir = planAvecLot();
    const r = raf(dir, 'show', 'L2');
    expect(r.code).toBe(0);
    const lignes = r.out.split('\n');
    expect(lignes[0]).toBe('L2  doing  Titre technique');
    expect(r.out).toContain('after : L1');
    expect(r.out).toContain('public : Une nouveauté');
    expect(r.out).toContain('créé : 2026-09-28');
    expect(r.out).toContain('démarré : 2026-09-28');
    expect(r.out.indexOf('première note')).toBeGreaterThan(-1);
    expect(r.out.indexOf('première note')).toBeLessThan(r.out.indexOf('seconde note'));
    expect(r.out).toContain('2026-09-28  première note');
    expect(r.out).toContain('commits (2)');
    expect(r.out.indexOf('feat(L2): premier')).toBeLessThan(r.out.indexOf('feat(L2): second'));
    expect(r.out.indexOf('seconde note')).toBeLessThan(r.out.indexOf('commits (2)'));
  });

  it('les lignes suivantes d\'une note sur plusieurs lignes restent sous « notes : », sous le texte', () => {
    const dir = planAvecLot();
    raf(dir, 'note', 'L2', 'ligne un\nligne deux');
    const r = raf(dir, 'show', 'L2');
    expect(r.out).toContain('  2026-09-28  ligne un\n              ligne deux\n');
    expect(r.out.split('\n').filter((l) => l && !l.startsWith(' ') && !/^(L2 |créé|after|public|notes|commits)/.test(l))).toEqual([]);
  });

  it('l\'aide et le README ne promettent pas « en entier » : ils listent ce que show affiche', () => {
    const aide = raf(gitRepo(), '--help').out;
    expect(aide).not.toContain('en entier');
    expect(docText()).not.toMatch(/raf show[^\n.]*in full/); // 3.2.0 : une même phrase ; whats-new met une version entière sur une ligne
  });

  it('README — la liste des champs renommables de plan.fields cite gate et goal, et dit que spec: true d\'un gate demande plan.fields.spec', () => {
    const readme = docText();
    expect(readme).toMatch(/`parent`, `gate`, `goal` \(L258[^\n]*\); one left out/);
    expect(readme).toMatch(/gate: \{ count: N, spec: true \}[^\n]*read-only plan[^\n]*plan\.fields\.spec/);
  });

  it('--notes n\'affiche que les notes, une par ligne', () => {
    const dir = planAvecLot();
    const r = raf(dir, 'show', 'L2', '--notes');
    expect(r.code).toBe(0);
    expect(r.out).toBe('2026-09-28  première note\n2026-09-28  seconde note');
  });

  it('un lot sans after ni titre public ni note ni commit masque ces lignes et affiche « commits (0) : »', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'Base');
    const r = raf(dir, 'show', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('after :');
    expect(r.out).not.toContain('public :');
    expect(r.out).not.toContain('notes :');
    expect(r.out).not.toContain('terminé');
    expect(r.out).toContain('commits (0) :');
  });

  it('un lot terminé affiche la date « terminé : … »', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'Base');
    raf(dir, 'start', 'L1');
    commit(dir, 'feat(L1): fait', '2026-09-28T10:00:00');
    const d = raf(dir, 'done', 'L1');
    expect(d.code, d.err).toBe(0);
    const r = raf(dir, 'show', 'L1');
    expect(r.out).toContain('créé : 2026-09-28  démarré : 2026-09-28  terminé : 2026-09-28');
    expect(r.out.split('\n')[0]).toContain('done');
  });

  it('un lot abandonné ne se dit pas « terminé »', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'Base');
    const d = raf(dir, 'drop', 'L1', '--reason', 'plus utile');
    expect(d.code, d.err).toBe(0);
    const r = raf(dir, 'show', 'L1');
    expect(r.out).toContain('dropped');
    expect(r.out).toContain('créé : 2026-09-28  abandonné : 2026-09-28');
    expect(r.out).not.toContain('terminé');
  });

  it('R7 — test/cli.test.ts (L439) : raf show imprime « visible : oui », « screen », « ux : absent » puis « ux : <verdict> » après raf ux, et rien de tel pour un lot non visible', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    raf(dir, 'add', 'Caché');
    raf(dir, 'add', 'Écran', '--visible', '--screen', 'page');
    const cache = raf(dir, 'show', 'L1').out;
    expect(cache).not.toContain('visible :');
    expect(cache).not.toContain('ux :');
    const avant = raf(dir, 'show', 'L2');
    expect(avant.code).toBe(0);
    const lignes = avant.out.split('\n');
    expect(lignes.indexOf('visible : oui')).toBeGreaterThan(0);
    expect(lignes.indexOf('screen : page')).toBe(lignes.indexOf('visible : oui') + 1);
    expect(lignes).toContain('ux : absent');
    expect(raf(dir, 'ux', 'L2', 'conforme à la maquette, sans réserve').code).toBe(0);
    const apres = raf(dir, 'show', 'L2').out.split('\n');
    expect(apres).toContain('ux : conforme à la maquette, sans réserve');
    expect(apres).not.toContain('ux : absent');
    expect(apres).toContain('visible : oui');
  });

  it('refuse un lot inconnu et une sous-tâche', () => {
    const dir = planAvecLot();
    expect(raf(dir, 'show', 'L9').err).toContain('lot inconnu');
    expect(raf(dir, 'show', 'L2/t1').code).not.toBe(0);
    expect(raf(dir, 'show').code).not.toBe(0);
  });
});

describe('lot visible sans titre public (L32)', () => {
  const setup = () => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    return dir;
  };

  it('raf check avertit sans échouer : code 0, ligne ⚠, compte d\'avertissements', () => {
    const dir = setup();
    raf(dir, 'add', 'A', '--visible');
    const r = raf(dir, 'check');
    expect(r.code).toBe(0);
    expect(r.out).toContain('⚠ L1 : lot visible sans titre public');
    expect(r.out).not.toContain('✗');
    expect(r.out).toContain('1 avertissement(s)');
  });

  it('se tait avec un titre public, pour un lot non visible et pour un lot abandonné', () => {
    const dir = setup();
    raf(dir, 'add', 'A', '--visible', '--public', 'Une nouveauté');
    raf(dir, 'add', 'B');
    raf(dir, 'add', 'C', '--visible', '--public', 'Autre nouveauté');
    raf(dir, 'public', 'L3', '--clear');
    raf(dir, 'drop', 'L3', '--reason', 'plus utile');
    const r = raf(dir, 'check');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('sans titre public');
    expect(r.out).toContain('✓ plan et historique cohérents');
  });

  it('un vrai écart fait toujours échouer et les deux se comptent séparément', () => {
    const dir = setup();
    raf(dir, 'add', 'A', '--visible');
    raf(dir, 'done', 'L1', '--force');
    const r = raf(dir, 'check');
    expect(r.code).toBe(1);
    expect(r.out).toContain('⚠ L1');
    expect(r.out).toMatch(/1 écart\(s\), 1 avertissement\(s\)/);
  });

  it('se tait pour un lot terminé dont une Nouveauté fournit le titre que le site affiche', () => {
    const dir = setup();
    raf(dir, 'add', 'A', '--visible');
    raf(dir, 'done', 'L1', '--force');
    mkdirSync(join(dir, 'docs/nouveautes'), { recursive: true });
    writeFileSync(join(dir, 'docs/nouveautes/2026-10-07-x.md'), '---\ntitle: Titre lisible\ndate: 2026-10-07\ncreated: 2026-10-07T10:00:00+02:00\nlots: [L1]\ncaptures: []\nnocapture: test\n---\ncorps\n');
    const r = raf(dir, 'check');
    expect(r.out).not.toContain('sans titre public');
    expect(r.out).not.toContain('avertissement');
  });

  it('avertit encore pour un lot visible en cours cité par une Nouveauté (le site ne reprend le titre qu\'une fois terminé)', () => {
    const dir = setup();
    raf(dir, 'add', 'A', '--visible');
    mkdirSync(join(dir, 'docs/nouveautes'), { recursive: true });
    writeFileSync(join(dir, 'docs/nouveautes/2026-10-07-x.md'), '---\ntitle: Titre lisible\ndate: 2026-10-07\ncreated: 2026-10-07T10:00:00+02:00\nlots: [L1]\ncaptures: []\nnocapture: test\n---\ncorps\n');
    expect(raf(dir, 'check').out).toContain('⚠ L1 : lot visible sans titre public');
  });
});

describe('titre public trop long (L106)', () => {
  const long = 'x'.repeat(88);
  const setup = (yaml?: string) => {
    const dir = gitRepo();
    raf(dir, 'init', '--project', 'demo');
    if (yaml !== undefined) writeFileSync(join(dir, 'cadence.yaml'), yaml);
    raf(dir, 'add', 'A', '--visible');
    return dir;
  };

  it('raf public, add --public et news new refusent au-delà de news.publicTitleMax', () => {
    const dir = setup('news:\n  publicTitleMax: 80\n');
    const r = raf(dir, 'public', 'L1', long);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('88');
    expect(r.err).toContain('80');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).not.toContain('public:');
    expect(raf(dir, 'add', 'B', '--public', long).code).not.toBe(0);
    expect(raf(dir, 'news', 'new', 'L1', '--title', long).code).not.toBe(0);
    expect(raf(dir, 'public', 'L1', 'y'.repeat(80)).code).toBe(0);
    expect(raf(dir, 'news', 'new', 'L1', '--title', 'z'.repeat(80)).code).toBe(0);
  });

  it('raf done refuse un lot dont le titre public dépasse la limite déclarée', () => {
    const dir = setup();
    expect(raf(dir, 'public', 'L1', long).code).toBe(0); // sans clé : rien n'est refusé
    expect(raf(dir, 'done', 'L1').code).toBe(0);
    const dir2 = setup('news:\n  publicTitleMax: 60\n');
    writeFileSync(join(dir2, '.cadence/raf.yaml'), readFileSync(join(dir2, '.cadence/raf.yaml'), 'utf8').replace('title: A', `title: A\n    public: ${'y'.repeat(70)}`));
    const r = raf(dir2, 'done', 'L1');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('70');
    expect(readFileSync(join(dir2, '.cadence/raf.yaml'), 'utf8')).not.toContain('status: done');
  });

  it('raf check ne signale rien sans clé déclarée ni dossier de Nouveautés : aucun site ne publie ce titre', () => {
    const dir = setup();
    raf(dir, 'public', 'L1', long);
    expect(raf(dir, 'check').out).not.toContain('titre public');
  });

  it('raf check signale, avec 80 par défaut sans clé, dans un projet qui publie des Nouveautés', () => {
    const dir = setup();
    mkdirSync(join(dir, 'docs/nouveautes'), { recursive: true });
    raf(dir, 'public', 'L1', long);
    const r = raf(dir, 'check');
    expect(r.out).toContain('L1');
    expect(r.out).toContain('titre public');
    expect(r.out).toContain('88');
    raf(dir, 'public', 'L1', 'court');
    expect(raf(dir, 'check').out).not.toContain('titre public');
  });

  it('la clé news.publicTitleMax règle aussi le seuil de raf check', () => {
    const dir = setup('news:\n  publicTitleMax: 100\n');
    raf(dir, 'public', 'L1', long);
    expect(raf(dir, 'check').out).not.toContain('titre public');
  });

  it('la clé déclarée l\'emporte sur l\'absence du dossier de Nouveautés : raf check signale même sans docs/nouveautes', () => {
    const dir = setup('news:\n  publicTitleMax: 60\n');
    // raf public refuse lui-même au-delà de la clé : le public: s'écrit à la main, comme un titre venu d'ailleurs
    writeFileSync(join(dir, '.cadence/raf.yaml'), readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8').replace('title: A', `title: A\n    public: ${'z'.repeat(70)}`));
    const r = raf(dir, 'check');
    expect(r.out).toContain('L1');
    expect(r.out).toContain('70');
    expect(r.out).toContain('titre public');
  });

  const entreeLongue = (dir: string, title = long) => {
    mkdirSync(join(dir, 'docs/nouveautes'), { recursive: true });
    writeFileSync(join(dir, 'docs/nouveautes/2026-10-07-x.md'), `---\ntitle: ${title}\ndate: 2026-10-07\ncreated: 2026-10-07T10:00:00+02:00\nlots: [L1]\ncaptures: []\nnocapture: test\n---\ncorps\n`);
  };

  it('raf check signale le titre repris de la Nouveauté d\'un lot visible terminé sans public (cas ccc L32)', () => {
    const dir = setup();
    raf(dir, 'done', 'L1', '--force');
    entreeLongue(dir);
    const r = raf(dir, 'check');
    expect(r.out).toContain('L1');
    expect(r.out).toContain('88');
    expect(r.out).toContain('Nouveauté');
    raf(dir, 'public', 'L1', 'court'); // un public: l'emporte sur le titre de la Nouveauté
    expect(raf(dir, 'check').out).not.toContain('88 caractères');
  });

  it('raf check ne signale pas la Nouveauté longue d\'un lot non visible, ni d\'un lot visible pas terminé', () => {
    const dir = setup('news:\n  publicTitleMax: 80\n');
    raf(dir, 'add', 'B'); // L2, non visible
    entreeLongue(dir);
    writeFileSync(join(dir, 'docs/nouveautes/2026-10-07-y.md'), readFileSync(join(dir, 'docs/nouveautes/2026-10-07-x.md'), 'utf8').replace('[L1]', '[L2]'));
    expect(raf(dir, 'done', 'L2', '--force').code).toBe(0);
    expect(raf(dir, 'check').out).not.toContain('88 caractères'); // L1 visible mais pas terminé, L2 terminé mais non visible
  });

  it('raf done accepte un lot non visible dont une Nouveauté citée est longue', () => {
    const dir = setup('news:\n  publicTitleMax: 80\n');
    raf(dir, 'add', 'B'); // L2, non visible
    entreeLongue(dir);
    writeFileSync(join(dir, 'docs/nouveautes/2026-10-07-y.md'), readFileSync(join(dir, 'docs/nouveautes/2026-10-07-x.md'), 'utf8').replace('[L1]', '[L2]'));
    expect(raf(dir, 'done', 'L2', '--force').code).toBe(0);
  });

  it('raf done refuse un lot visible dont la Nouveauté, reprise par le site, dépasse la limite déclarée', () => {
    const dir = setup('news:\n  publicTitleMax: 80\n');
    entreeLongue(dir);
    const r = raf(dir, 'done', 'L1', '--force');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('88');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).not.toContain('status: done');
    raf(dir, 'public', 'L1', 'court');
    expect(raf(dir, 'done', 'L1', '--force').code).toBe(0);
  });

  it('news new sans --title refuse un titre de lot trop long et propose --title', () => {
    const dir = setup('news:\n  publicTitleMax: 80\n');
    writeFileSync(join(dir, '.cadence/raf.yaml'), readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8').replace('title: A', `title: ${long}`));
    const r = raf(dir, 'news', 'new', 'L1');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('--title');
    expect(raf(dir, 'news', 'new', 'L1', '--title', 'court').code).toBe(0);
  });

  it('news new mesure le titre après fusion des espaces', () => {
    const dir = setup('news:\n  publicTitleMax: 80\n');
    const t = `${'a'.repeat(40)}${' '.repeat(30)}${'b'.repeat(40)}`; // 110 brut, 81 fusionné
    expect(raf(dir, 'news', 'new', 'L1', '--title', t).code).not.toBe(0);
    const ok = `${'a'.repeat(40)}${' '.repeat(30)}${'b'.repeat(39)}`; // 80 fusionné
    expect(raf(dir, 'news', 'new', 'L1', '--title', ok).code).toBe(0);
  });

  it('news new écrit un titre de plus de 80 caractères sur une seule ligne', () => {
    const dir = setup();
    const titre = Array.from({ length: 16 }, (_, i) => `mot${i}`).join(' '); // > 80, avec espaces
    const r = raf(dir, 'news', 'new', 'L1', '--title', titre);
    expect(r.code, r.err).toBe(0);
    const f = readFileSync(r.out.trim(), 'utf8');
    expect(f.split('\n').find((l) => l.startsWith('title:'))).toBe(`title: ${titre}`);
    expect(f.split('\n')[2]).toMatch(/^date:/);
  });
});
