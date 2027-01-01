import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { relecteursDe } from '../src/spec-relecteurs.js';
import { git } from './session-harness.js';
import { gitRepo, readJsonLines, tempDir } from './helpers.js';

// L1327, critères 3, 4 et 5 : `cadence spec pret`. Données : la fiche, la maquette et les huit captures réelles de la « bande des lots clos »
// (docs/specs/bande-lots-clos), copiées telles quelles. Seul `claude` est faux : il journalise ce qu'il reçoit et rend la sortie que le test lui dicte.

const root = join(import.meta.dirname, '..');
const DIR = 'docs/specs/bande-lots-clos', FICHE = `${DIR}/fiche.yaml`, RESULTAT = `${DIR}/fiche.pret.json`;
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2), brief = fs.readFileSync(0, 'utf8'), val = (k) => args.includes(k) ? args[args.indexOf(k) + 1] : null;
const arbre = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? arbre(path.join(d, e.name)) : [path.relative(process.cwd(), path.join(d, e.name))]);
const agent = val('--agent'), aveugle = agent === 'spec-lecteur';
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ agent, aveugle, args, brief, cwd: process.cwd(), fichiers: aveugle ? arbre(process.cwd()).sort() : [], agents: val('--agents') }) + '\\n');
const plan = JSON.parse(fs.readFileSync(process.env.FAKE_PLAN, 'utf8')), rendu = aveugle ? plan.lecture : (plan.relecture[agent] ?? plan.relecture['*']);
if (plan.pendant && aveugle === (plan.pendant.quand === 'lecture')) fs.appendFileSync(plan.pendant.fichier, plan.pendant.ajout);
const out = (o) => process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's', num_turns: 2, duration_ms: 5, result: '', usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 }, ...o }));
if (rendu === 'quota') { out({ is_error: true, subtype: 'error', result: 'Claude usage limit reached | resets at 5pm' }); process.exit(0); }
if (rendu === 'crash') { process.stderr.write('boom'); process.exit(1); }
if (rendu === 'pas du JSON') { process.stdout.write('Voici mes questions : aucune'); process.exit(0); }
if (rendu === 'sans structure') { out({ result: 'aucune question' }); process.exit(0); }
out({ structured_output: rendu });
`;
const RAS = { defauts: [], nonVerifie: [] }, QUESTION = { questions: [{ cible: 'compteur-livres', question: 'que montrer au-delà de 99 lots ?' }] };
const DEFAUT = (gravite: string) => ({ defauts: [{ gravite, ou: 'R1', constat: 'contraste de 3,2:1', correction: 'prendre la couleur du texte courant' }], nonVerifie: ['le lecteur d écran'] });

function projet(o: { config?: string } = {}) {
  const repo = gitRepo(), base = tempDir(), home = join(base, 'home');
  cpSync(join(root, DIR), join(repo, DIR), { recursive: true });
  writeFileSync(join(repo, 'CLAUDE.md'), 'secret du projet\n');
  if (o.config) writeFileSync(join(repo, 'cadence.yaml'), o.config);
  git(repo, 'add', '-A');
  const date = '2026-12-20T10:00:00+01:00'; // avant la montée : la fiche réelle n'a pas encore les clés de L1327
  execFileSync('git', ['commit', '-qm', 'docs: fiche'], { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  const bin = join(base, 'claude'), log = join(base, 'log'), plan = join(base, 'plan');
  writeFileSync(bin, FAKE); chmodSync(bin, 0o755); writeFileSync(log, '');
  const env: Record<string, string> = { PATH: process.env.PATH!, HOME: base, CADENCE_HOME: join(base, 'cadence'), CADENCE_CLAUDE_BIN: bin, CLAUDE_CONFIG_DIR: home, FAKE_LOG: log, FAKE_PLAN: plan };
  const pret = async (rendus: { relecture?: Record<string, unknown>; lecture?: unknown; pendant?: object }, args: string[] = [FICHE], plus: Record<string, string> = {}, cwd = repo) => {
    writeFileSync(plan, JSON.stringify({ relecture: { '*': RAS }, lecture: { questions: [] }, ...rendus })); writeFileSync(log, '');
    const l: string[] = [];
    const code = await run(['spec', 'pret', ...args], { cwd, env: { ...env, ...plus }, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date('2027-01-05T10:00:00Z') });
    return { code, sortie: l.join('\n'), appels: readJsonLines(log) as { agent: string; aveugle: boolean; args: string[]; brief: string; cwd: string; fichiers: string[] }[] };
  };
  const resultat = () => JSON.parse(readFileSync(join(repo, RESULTAT), 'utf8'));
  const retoucher = (f = FICHE, t = '\n# précisé\n') => writeFileSync(join(repo, f), readFileSync(join(repo, f), 'utf8') + t);
  return { repo, base, home, pret, resultat, retoucher };
}
const agentDans = (dossier: string, nom: string, corps = 'Tu connais le métier.') => {
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, `${nom}.md`), `---\nname: ${nom}\ndescription: expert\ntools: Read, Grep\n---\n${corps}\n`);
};

describe('critère 5 : check, relecteurs, lecture à l aveugle, résultat à côté de la fiche', () => {
  it('spec sans défaut ni question : prête, résultat écrit avec l empreinte de la fiche, de la maquette et des captures', async () => {
    const p = projet(), r = await p.pret({});
    expect(r.sortie).toContain('spec prête');
    expect(r.code).toBe(0);
    expect(r.appels.map((a) => a.agent)).toEqual(['ux-reviewer', 'spec-lecteur']);
    expect(r.appels[0]!.brief).toContain('mockup mode');
    const e = p.resultat();
    expect(e).toMatchObject({ version: 1, etat: 'prete', lecture: { passes: 1, questions: [] } });
    expect(Object.keys(e.empreinte)).toEqual(expect.arrayContaining([FICHE, `${DIR}/maquette.html`, `${DIR}/maquette-vide-390.png`]));
    expect(Object.keys(e.empreinte)).toHaveLength(10);
  });

  it('la commande de commit conseillée se joue telle quelle et laisse le dépôt propre', async () => {
    const p = projet(), r = await p.pret({});
    execFileSync('bash', ['-c', /git add -- .*$/m.exec(r.sortie)![0]], { cwd: p.repo });
    expect(git(p.repo, 'status', '--porcelain')).toBe('');
    expect(git(p.repo, 'log', '-1', '--format=%s')).toContain('L609');
  });

  it('la commande de commit n emporte ni un fichier déjà indexé ni rien d autre, se joue depuis un sous-dossier, et passe un résultat ignoré', async () => {
    const p = projet(), ici = join(p.repo, 'docs');
    writeFileSync(join(p.repo, '.gitignore'), '*.json\n'); git(p.repo, 'add', '.gitignore'); git(p.repo, 'commit', '-qm', 'ignore');
    writeFileSync(join(p.repo, 'autre.txt'), 'travail en cours'); git(p.repo, 'add', 'autre.txt');
    const r = await p.pret({}, ['specs/bande-lots-clos/fiche.yaml'], {}, ici);
    expect(r.code, r.sortie).toBe(0); expect(r.sortie).toContain('ignoré par git');
    execFileSync('bash', ['-c', /git add .*$/m.exec(r.sortie)![0]], { cwd: ici });
    expect(git(p.repo, 'show', '--format=', '--name-only', 'HEAD')).toBe(RESULTAT);
    expect(git(p.repo, 'status', '--porcelain')).toBe('A  autre.txt');
    expect((await p.pret({})).sortie).not.toContain('git add'); // déjà commitée : rien à jouer
  });

  it('« rejouer » depuis un sous-dossier : la commande citée retrouve la fiche', async () => {
    const p = projet(), ici = join(p.repo, 'docs', 'qa'); mkdirSync(ici, { recursive: true });
    const r = await p.pret({ lecture: QUESTION }, ['../specs/bande-lots-clos/fiche.yaml'], {}, ici);
    expect(r.sortie).toMatch(/cadence spec pret \.\.\/specs\/bande-lots-clos\/fiche\.yaml$/m);
  });

  it('échec d une passe lancée avec --tranche : « rejouer » garde la décision', async () => {
    const p = projet();
    await p.pret({ lecture: QUESTION }); p.retoucher(); await p.pret({ lecture: QUESTION }); p.retoucher();
    const r = await p.pret({ relecture: { '*': 'crash' } }, [FICHE, '--tranche', 'on montre 99+']);
    expect(r.sortie).toMatch(/rejouer : cadence spec pret \S+ --tranche 'on montre 99\+'$/m);
    expect((await p.pret({}, [FICHE, '--tranche', 'on montre 99+'])).code).toBe(0);
  });

  it('srcset, poster et <image href> de la maquette : reçus par le lecteur, et leur modification annule « prête »', async () => {
    const p = projet(), images = ['a-1x.png', 'a-2x.png', 'b.png', 'poster.jpg', 'fond.png', 'plan.svg'];
    for (const f of images) writeFileSync(join(p.repo, DIR, f), f);
    p.retoucher(`${DIR}/maquette.html`, '<img srcset="a-1x.png 1x,a-2x.png 2x, b.png"><video poster="poster.jpg"></video><svg><image href="fond.png"/><use xlink:href="plan.svg#x"/></svg><a href="absent.html">x</a>');
    const r = await p.pret({});
    expect(r.code, r.sortie).toBe(0); expect(r.sortie).not.toContain('absent.html');
    for (const f of images) {
      expect(r.appels.at(-1)!.fichiers).toContain(`${DIR}/${f}`);
      expect(Object.keys(p.resultat().empreinte)).toContain(`${DIR}/${f}`);
    }
  });

  it('rejouée sans changement : prête, aucune session ; fiche, maquette ou capture modifiée après « prêt » : tout est relu', async () => {
    for (const f of [FICHE, `${DIR}/maquette.html`, `${DIR}/maquette-vide-390.png`]) {
      const p = projet();
      await p.pret({});
      expect(await p.pret({})).toMatchObject({ code: 0, appels: [] });
      p.retoucher(f);
      const r = await p.pret({ lecture: QUESTION });
      expect(r.appels.map((a) => a.agent), f).toEqual(['ux-reviewer', 'spec-lecteur']);
      expect(r.code).toBe(1);
      expect(p.resultat()).toMatchObject({ etat: 'questions', lecture: { passes: 1 } });
    }
  });

  it('un défaut bloquant ou majeur arrête avant la lecture à l aveugle ; un mineur est dit et n arrête pas', async () => {
    for (const g of ['bloquant', 'majeur']) {
      const p = projet(), r = await p.pret({ relecture: { '*': DEFAUT(g) } });
      expect(r).toMatchObject({ code: 1 });
      expect(r.appels).toHaveLength(1);
      expect(r.sortie).toContain(`✗ ${g} · R1 : contraste de 3,2:1 → prendre la couleur du texte courant`);
      expect(p.resultat().etat).toBe('relecture');
      expect(await p.pret({})).toMatchObject({ code: 1, appels: [] }); // rien n'a changé : redit, sans session
    }
    const r = await projet().pret({ relecture: { '*': DEFAUT('mineur') } });
    expect(r.code).toBe(0);
    expect(r.sortie).toContain('⚠ mineur · R1');
    expect(r.sortie).toContain('non vérifié : le lecteur d écran');
  });

  it('spec check en échec, maquette absente, fiche hors du dépôt, session de run : refus nommé, aucune session', async () => {
    const p = projet();
    writeFileSync(join(p.repo, FICHE), readFileSync(join(p.repo, FICHE), 'utf8').replace('statut: sourcee', 'statut: sure'));
    const c = await p.pret({});
    expect(c).toMatchObject({ code: 1, appels: [] });
    expect(c.sortie).toContain('pas prête : corriger ces écarts');
    const q = projet();
    rmSync(join(q.repo, DIR, 'maquette.html'));
    const r = await q.pret({});
    expect(r).toMatchObject({ code: 1, appels: [] });
    expect(r.sortie).toMatch(/maquette/);
    const ailleurs = join(tempDir(), 'fiche.yaml');
    writeFileSync(ailleurs, 'a: 1\n');
    expect((await q.pret({}, [ailleurs])).sortie).toContain('hors du dépôt');
    const s = await projet().pret({}, [FICHE], { CADENCE_ORCHESTRATED: 'v1' });
    expect(s.appels).toEqual([]);
    expect(s.code).not.toBe(0);
    expect(s.sortie).toContain('session de run');
  });

  it('fiche ou résultat changé pendant une session : rien n est écrit', async () => {
    const p = projet();
    const r = await p.pret({ pendant: { quand: 'relecture', fichier: join(p.repo, FICHE), ajout: '\n# pendant\n' } });
    expect(r).toMatchObject({ code: 1 });
    expect(r.sortie).toContain(`modifié pendant la passe, rien n'est écrit : ${FICHE}`);
    expect(existsSync(join(p.repo, RESULTAT))).toBe(false);
    const q = projet(), s = await q.pret({ pendant: { quand: 'lecture', fichier: join(q.repo, RESULTAT), ajout: ' ' } });
    expect(s).toMatchObject({ code: 1 });
    expect(s.sortie).toContain('a changé pendant la passe');
    expect(q.resultat().etat).toBe('relue');
  });

  it('résultat illisible, ou « prête » sans lecture à zéro question : dit, ignoré, jamais cru', async () => {
    const p = projet();
    await p.pret({});
    const bon = p.resultat();
    for (const t of ['{ "etat": ', JSON.stringify({ ...bon, lecture: { passes: 1 } })]) {
      writeFileSync(join(p.repo, RESULTAT), t);
      const r = await p.pret({});
      expect(r.sortie).toContain('ignoré, la passe repart du début');
      expect(r.appels).toHaveLength(2);
    }
  });
});

describe('critère 4 : la lecture à l aveugle', () => {
  it('la session ne reçoit que la maquette et la fiche : dossier à part, Read seul, ni CLAUDE.md ni dossier ajouté', async () => {
    const p = projet(), a = (await p.pret({})).appels[1]!;
    expect(a.cwd.startsWith(p.repo)).toBe(false);
    expect(a.fichiers).toEqual(Object.keys(p.resultat().empreinte).sort());
    expect(a.args).not.toContain('--add-dir');
    expect(JSON.stringify(a)).not.toContain(p.repo);
    expect(JSON.stringify(a)).not.toContain('secret du projet');
    expect(existsSync(a.cwd)).toBe(false); // retiré après
  });

  it('des questions : chacune avec sa cible ; corrigées, UNE relecture ; s il en reste, l humain', async () => {
    const p = projet(), un = await p.pret({ lecture: QUESTION });
    expect(un.code).toBe(1);
    expect(un.sortie).toContain('✗ compteur-livres : que montrer au-delà de 99 lots ?');
    expect(await p.pret({})).toMatchObject({ code: 1, appels: [] }); // sans correction, pas de deuxième tirage
    p.retoucher();
    const deux = await p.pret({ lecture: QUESTION });
    expect(deux.sortie).toContain('l\'humain tranche');
    expect(p.resultat()).toMatchObject({ etat: 'humain', lecture: { passes: 2 } });
    p.retoucher();
    expect(await p.pret({})).toMatchObject({ code: 1, appels: [] }); // pas de troisième lecture sans l'humain
  });

  it('corrigée avant la deuxième lecture : prête', async () => {
    const p = projet();
    await p.pret({ lecture: QUESTION });
    p.retoucher();
    expect(await p.pret({})).toMatchObject({ code: 0 });
    expect(p.resultat()).toMatchObject({ etat: 'prete', lecture: { passes: 2 } });
  });

  it('--tranche : seulement après deux lectures, avec une fiche changée et une décision ; elle est gardée au résultat', async () => {
    const p = projet();
    expect((await p.pret({}, [FICHE, '--tranche', 'x'])).appels).toEqual([]);
    await p.pret({ lecture: QUESTION }); p.retoucher(); await p.pret({ lecture: QUESTION });
    expect(await p.pret({}, [FICHE, '--tranche', '99 au plus'])).toMatchObject({ code: 1, appels: [] });
    p.retoucher();
    expect((await p.pret({}, [FICHE, '--tranche', ' '])).sortie).toContain('décision vide');
    expect(await p.pret({}, [FICHE, '--tranche', '99 au plus'])).toMatchObject({ code: 0 });
    expect(p.resultat()).toMatchObject({ etat: 'prete', decision: '99 au plus', lecture: { passes: 1 } });
  });

  it('JSON illisible, forme inattendue, vide, plantage ou quota : échec dit, jamais zéro question ; la relecture des experts est gardée', async () => {
    for (const lecture of ['pas du JSON', 'sans structure', {}, { questions: 'aucune' }, { questions: [{ cible: '', question: 'x' }] }, { questions: ['que faire ?'] }, null, 'crash', 'quota']) {
      const p = projet(), r = await p.pret({ lecture });
      expect(r.code, JSON.stringify(lecture)).toBe(1);
      expect(r.sortie).toContain('jamais comptée comme zéro question');
      expect(p.resultat().etat).toBe('relue');
      expect((await p.pret({})).appels.map((a) => a.agent)).toEqual(['spec-lecteur']);
      expect(p.resultat().etat).toBe('prete');
    }
  }, 60_000);

  it('une relecture d expert illisible ou en échec n est pas « aucun défaut »', async () => {
    for (const x of ['pas du JSON', { defauts: [] }, { defauts: [{ gravite: 'grave', ou: 'R1', constat: 'c', correction: 'd' }], nonVerifie: [] }, 'crash']) {
      const p = projet(), r = await p.pret({ relecture: { '*': x } });
      expect(r.code).toBe(1);
      expect(r.appels.every((a) => !a.aveugle)).toBe(true);
      expect(existsSync(join(p.repo, RESULTAT))).toBe(false);
    }
  }, 60_000);
});

describe('critère 3 : les relecteurs déclarés par le projet', () => {
  const conf = (...l: string[]) => `spec:\n  relecteurs:\n${l.map((x) => `    - ${x}\n`).join('')}`;
  it('sans la clé : ux-reviewer seul, et la sortie dit qu aucun relecteur métier n est déclaré', async () => {
    const r = await projet().pret({});
    expect(r.sortie).toContain('aucun relecteur métier déclaré');
    expect(r.appels.filter((a) => !a.aveugle).map((a) => a.agent)).toEqual(['ux-reviewer']);
  });

  it('agent du projet, agent de l utilisateur et skill sont joués avec leur texte ; un défaut métier arrête', async () => {
    const p = projet({ config: conf('{ role: ux, agent: ux-maison }', '{ role: metier, agent: metier-perso }', '{ role: metier, skill: regles-vagues }') });
    agentDans(join(p.repo, '.claude/agents'), 'ux-maison'); agentDans(join(p.home, 'agents'), 'metier-perso');
    const skill = join(p.repo, '.claude/skills/regles-vagues');
    mkdirSync(skill, { recursive: true }); writeFileSync(join(skill, 'SKILL.md'), '---\nname: regles-vagues\ndescription: règles\n---\nUne vague clôt ses lots.\n');
    const r = await p.pret({ relecture: { '*': RAS, 'regles-vagues': DEFAUT('majeur') } });
    expect(r.appels.map((a) => a.agent).sort()).toEqual(['metier-perso', 'regles-vagues', 'ux-maison']);
    expect(JSON.stringify(r.appels.find((a) => a.agent === 'regles-vagues'))).toContain('Une vague clôt ses lots.');
    expect(r.sortie).not.toContain('aucun relecteur métier');
    expect(r.code).toBe(1);
  });

  it('spec.relecteurs change entre la relecture et la lecture à l aveugle : la relecture est refaite, et l avis suit la configuration', async () => {
    const p = projet();
    await p.pret({ lecture: 'pas du JSON' });
    expect(p.resultat()).toMatchObject({ etat: 'relue', relecteurs: [{ nom: 'ux-reviewer' }], avis: [expect.stringContaining('aucun relecteur métier déclaré')] });
    agentDans(join(p.repo, '.claude/agents'), 'medecin');
    writeFileSync(join(p.repo, 'cadence.yaml'), conf('{ role: ux, agent: ux-reviewer }', '{ role: metier, agent: medecin }'));
    const r = await p.pret({ lecture: 'pas du JSON' });
    expect(r.appels.map((a) => a.agent).sort()).toEqual(['medecin', 'spec-lecteur', 'ux-reviewer']);
    expect(r.sortie).toContain('les relecteurs à passer ont changé');
    expect(r.sortie).not.toContain('aucun relecteur métier déclaré');
    writeFileSync(join(p.repo, 'cadence.yaml'), conf('{ role: metier, agent: medecin }', '{ role: ux, agent: ux-reviewer }'));
    const s = await p.pret({});
    expect(s.appels.map((a) => a.agent), 'mêmes relecteurs, autre ordre : rien à refaire').toEqual(['spec-lecteur']);
    expect(s.code, s.sortie).toBe(0);
    expect(p.resultat()).toMatchObject({ etat: 'prete', avis: [] });
  });

  it('agent ou skill introuvable : erreur nommée avec les dossiers regardés, avant toute session', async () => {
    for (const x of ['agent: fantome', 'skill: fantome']) {
      const p = projet({ config: conf(`{ role: metier, ${x} }`) }), r = await p.pret({});
      expect(r.code).toBe(2);
      expect(r.appels).toEqual([]);
      expect(r.sortie).toContain('« fantome » (metier) introuvable dans');
      expect(existsSync(join(p.repo, RESULTAT))).toBe(false);
    }
  });

  it('quand : mots (casse, accents, pluriel) ou chemins ; un métier déclaré mais non retenu est dit', async () => {
    const vaut = async (quand: string) => {
      const p = projet({ config: conf(`{ role: metier, agent: expert, quand: [${quand}] }`) });
      agentDans(join(p.repo, '.claude/agents'), 'expert');
      const r = await p.pret({});
      expect(r.code, r.sortie).toBe(0);
      if (!r.appels.some((a) => a.agent === 'expert')) expect(r.sortie).toContain('aucun relecteur métier retenu');
      return r.appels.some((a) => a.agent === 'expert');
    };
    for (const oui of ['Vagues', 'lot clos', 'CHARGÉ', 'docs/specs/bande-lots-clos/**', '"**/maquette.html"']) expect(await vaut(oui), oui).toBe(true);
    for (const non of ['météo', 'vag', 'docs/specs/autre/**', '"*.sql"']) expect(await vaut(non), non).toBe(false);
  }, 60_000);

  it('quand : pluriels en -aux et -ies retrouvés ; « prix » ne trouve pas « pris », « port » ni « portes »', () => {
    const lu = (mot: string, texte: string) => relecteursDe([{ role: 'metier', type: 'agent', nom: 'expert', quand: [mot] }], { doc: { cas: `on voit ${texte} ici` }, fichiers: [] }, false).retenus.length === 1;
    for (const [m, t] of [['canal', 'les canaux'], ['canaux', 'le canal'], ['journal', 'journaux'], ['travail', 'travaux'], ['travaux', 'travail'], ['Tableaux', 'un tableau'], ['jeu', 'jeux'], ['jeux', 'un jeu'],
      ['prix', 'le prix'], ['lots clos', 'le lot clos'], ['marée', 'MAREES'], ['entry', 'entries'], ['boxes', 'a box'], ['box', 'boxes']] as const) expect(lu(m, t), `${m} / ${t}`).toBe(true);
    for (const [m, t] of [['prix', 'il a pris'], ['pris', 'le prix'], ['port', 'les portes'], ['canal', 'canard'], ['mal', 'normal']] as const) expect(lu(m, t), `${m} / ${t}`).toBe(false);
  });

  // La forme des agents réellement installés : une description non citée qui contient « : ». Claude Code la charge, un parseur YAML strict la refuse.
  const installe = (dossier: string, nom: string, outils = 'tools: Read, Grep') => {
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, `${nom}.md`), `---\nname: ${nom}\ndescription: Expert cartes (projet perso) : OACI, symboles. Exemple : « les vagues ».\n${outils}\nmodel: opus\n---\nTu connais les cartes.\n`);
  };

  it('un agent sans rapport à l en-tête YAML invalide n arrête ni le relecteur par défaut ni les relecteurs déclarés', async () => {
    const defaut = projet();
    installe(join(defaut.home, 'agents'), 'sans-rapport');
    const r = await defaut.pret({});
    expect(r.code, r.sortie).toBe(0);
    expect(r.appels.map((a) => a.agent)).toEqual(['ux-reviewer', 'spec-lecteur']);
    const p = projet({ config: conf('{ role: ux, skill: interface-utilisable }', '{ role: metier, agent: inquisiteur, quand: [lot] }') });
    installe(join(p.home, 'agents'), 'sans-rapport'); agentDans(join(p.home, 'agents'), 'inquisiteur');
    const skill = join(p.home, 'skills/interface-utilisable');
    mkdirSync(skill, { recursive: true }); writeFileSync(join(skill, 'SKILL.md'), '---\nname: interface-utilisable\ndescription: règles\n---\nCibles de 44 px.\n');
    const s = await p.pret({});
    expect(s.code, s.sortie).toBe(0);
    expect(s.appels.map((a) => a.agent).sort()).toEqual(['inquisiteur', 'interface-utilisable', 'spec-lecteur']);
  });

  it('relecteur dont l en-tête est invalide : chargé quand même, avec son texte, sa description et ses seuls outils', async () => {
    for (const outils of ['tools: Read, Grep', 'tools: [Read, Grep]', 'tools:\n  - Read\n  - "Grep"']) {
      const p = projet({ config: conf('{ role: metier, agent: cartes }', '{ role: metier, skill: symboles }') });
      installe(join(p.home, 'agents'), 'cartes', outils);
      const skill = join(p.home, 'skills/symboles');
      mkdirSync(skill, { recursive: true }); writeFileSync(join(skill, 'SKILL.md'), '---\nname: symboles\ndescription: Symboles : front, grain\n---\nUn front a ses triangles.\n');
      const r = await p.pret({});
      expect(r.code, r.sortie).toBe(0);
      const def = (nom: string) => JSON.parse((r.appels.find((a) => a.agent === nom) as unknown as { agents: string }).agents)[nom];
      expect(def('cartes'), outils).toMatchObject({ description: 'Expert cartes (projet perso) : OACI, symboles. Exemple : « les vagues ».', prompt: 'Tu connais les cartes.', tools: ['Read', 'Grep', 'StructuredOutput'] });
      expect(def('symboles').description).toBe('Symboles : front, grain');
      expect(def('symboles').prompt).toContain('Un front a ses triangles.');
    }
  });

  it('clé mal formée : erreur nommée, aucune session', async () => {
    const r = await projet({ config: conf('{ role: chef, agent: x }') }).pret({});
    expect(r.appels).toEqual([]);
    expect(r.sortie).toContain('spec.relecteurs');
    expect(r.code).not.toBe(0);
  });
});
