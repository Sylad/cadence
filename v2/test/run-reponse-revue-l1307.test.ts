import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { commandeReprise } from '../../scripts/environnement-run.mjs';
import { cite, copierPieces, refusDisparu, texteDeReprise } from '../../scripts/reponse-revue.mjs';
import { ligneDeclaration, sousTachesDeclarees } from '../../scripts/attente-fin-run.mjs';
import { reporterCommits } from '../../src/lead/moteur-conflits.js';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git, poserTranscript, sortieProcessus } from './run-outils.js';
import { dossierTemp } from './temp.js';

// L1307 : une branche `fini-sans-integration` relue et refusée repartait dans une session neuve, qui relisait tout (relevé du 30-12 sur l'état réel des runs :
// 55 lancements sur 94 refaisaient un lot déjà lancé, 115 h sur 183). `cadence run --reponse <id> "<texte>" --piece revue.md` rend la revue à la session qui a
// écrit le lot, dans son worktree, et rejoue la porte.
// La revue est un extrait mot pour mot d'une vraie : tmp/codex-revues/cadence-L1287-d2f48d153-voisins/revue.md, second avis « non conforme » du 30-12.
const REVUE = `## Second avis Codex (non conforme)

33 tests ciblés réussis. Les tests de bout en bout restent bloqués par l’environnement. Aucune capture à contrôler.
DÉFAUT 1
- où : scripts/eval-plugin.mjs:215
- introduit par le lot : oui (6834dffb4)
- usage normal : oui
- sortie observée : \`- c : 0,67 au premier passage, rejoué : 1,00 — échoue\` puis \`Éval rouge : c reste sous le seuil.\`
- classe : majeur
- cause : message faux
`;
const FOND = join(import.meta.dirname, 'fond');
type Appel = { args: string[]; env: NodeJS.ProcessEnv };

const lancer = async (repo: string, a: string[], exec?: Parameters<typeof cmdRun>[2]) => {
  const out: string[] = [], err: string[] = [];
  const code = await cmdRun(a, { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, exec);
  return { code, texte: out.join('\n'), erreur: err.join('\n') };
};
const relu = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const prompt = (a: Appel) => a.args[a.args.indexOf('-p') + 1];

/** Un run fini sans intégration (la porte veut fait.txt) et la revue qui le refuse, dans un dossier à part. */
async function runRefuse() {
  const repo = depot(), main = git(repo, 'rev-parse', 'main');
  await lancer(repo, ['Crée fait.txt', '--sans-integration'], fauxClaude([commite('fait.txt')]));
  const [e] = etats(repo), revue = join(dossierTemp('revue-l1307-'), 'revue.md');
  expect(e.etat).toBe('fini-sans-integration');
  writeFileSync(revue, REVUE);
  return { repo, main, e, revue };
}
/** Ce que la commande du run neuf dit de la branche du travail déjà fait (L1328 : en --squash, déclarations recopiées, une seule branche d'une chaîne). */
const consigneReprise = (e: Etat) => `Le travail déjà fait est sur la branche ${e.branche} : reprends-le d'abord (${consigne(e.branche)}). `
  + 'Une autre branche nommée avant elle n\'est à reprendre que si son travail n\'y est pas.';
const consigne = (b: string) => `git merge --ff-only ${b}, ou, si git le refuse, git cherry-pick --no-merges --allow-empty HEAD..${b} ; un commit que git dit vide, `
  + 'après un conflit ou non, se garde, jamais de --skip : GIT_EDITOR=true git commit --allow-empty puis git cherry-pick --continue ; ni squash ni commit de '
  + 'fusion, le run lit les déclarations et les reverts commit par commit';
const copie = (e: Etat, n: number, nom = 'revue.md') => join(`${e.worktree}.revue`, String(n), nom);

describe('cadence run --reponse <id> "<texte>" --piece revue.md sur un run fini sans intégration (L1307)', () => {
  it('même session, même worktree, porte rejouée, fini-sans-integration de nouveau, main inchangé', async () => {
    const { repo, main, e, revue } = await runRefuse(), appels: Appel[] = [];
    let cwd = '', lue = '';
    const r = await lancer(repo, ['--reponse', e.id, 'Corrige le défaut 1', '--piece', revue], fauxClaude([(d) => { cwd = d; lue = readFileSync(copie(e, 1), 'utf8'); commite('corrige.txt')(d); }], appels));
    expect(r.code, r.erreur).toBe(0);
    expect(appels).toHaveLength(1);
    expect(appels[0].args[appels[0].args.indexOf('--resume') + 1]).toBe(e.session);
    expect(cwd).toBe(e.worktree);
    expect(lue).toBe(REVUE); // la session lit la revue entière
    const apres = relu(e);
    expect(apres.etat).toBe('fini-sans-integration');
    expect(git(repo, 'rev-parse', 'main')).toBe(main);
    expect(git(repo, 'log', '--format=%s', `main..${e.branche}`)).toBe('ajoute corrige.txt\najoute fait.txt');
    expect(git(e.worktree, 'status', '--porcelain')).toBe(''); // la revue n'est pas entrée dans le worktree
  });

  it('la porte est vraiment rejouée : une correction qui la casse rend porte-rouge', async () => {
    const { repo, e, revue } = await runRefuse();
    const casse = (d: string) => { git(d, 'rm', '-q', 'fait.txt'); commite('autre.txt')(d); };
    const r = await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece', revue], fauxClaude([casse, () => {}, () => {}]));
    expect(r.code).toBe(1);
    expect(relu(e).etat).toBe('porte-rouge');
  });

  it('le brief dit la revue, jamais « Réponse de Sylvain » ; la pièce y est nommée et exigée par le hook de lecture', async () => {
    const { repo, e, revue } = await runRefuse(), appels: Appel[] = [];
    await lancer(repo, ['--reponse', e.id, 'Corrige le défaut 1', '--piece', revue], fauxClaude([commite('corrige.txt')], appels));
    const p = prompt(appels[0]);
    expect(p).toContain('Revue du lot : corrige les seuls défauts majeurs');
    expect(p).toContain('Corrige le défaut 1');
    expect(p).toContain(copie(e, 1));
    expect(p).not.toContain('Réponse de Sylvain');
    expect(p).not.toContain('--piece');
    expect(JSON.parse(appels[0].env.CADENCE_PIECES ?? '[]')).toContain(copie(e, 1));
  });

  it('sans pièce, le texte seul reste une revue', async () => {
    const { repo, e } = await runRefuse(), appels: Appel[] = [];
    await lancer(repo, ['--reponse', e.id, 'Corrige le défaut 1'], fauxClaude([commite('corrige.txt')], appels));
    expect(prompt(appels[0])).toMatch(/^Revue du lot : corrige les seuls défauts majeurs/);
  });

  it('la réponse à une question (attente) garde « Réponse de Sylvain », avec ou sans pièce', () => {
    for (const p of [[], ['/x/revue.md']]) expect(texteDeReprise({ etat: 'attente' } as Etat, 'oui', p)).toMatch(/^Réponse de Sylvain : oui/);
  });

  it('deux revues de même nom ne s\'écrasent pas, et la copie ne suit pas une pièce modifiée après', async () => {
    const { repo, e, revue } = await runRefuse();
    await lancer(repo, ['--reponse', e.id, 'Un', '--piece', revue], fauxClaude([(d) => { writeFileSync(revue, 'changée pendant la session'); commite('un.txt')(d); }]));
    await lancer(repo, ['--reponse', e.id, 'Deux', '--piece', revue], fauxClaude([commite('deux.txt')]));
    expect(readFileSync(copie(e, 1), 'utf8')).toBe(REVUE);
    expect(readFileSync(copie(e, 2), 'utf8')).toBe('changée pendant la session');
  });

  it('les figures que la revue cite la suivent', async () => {
    const { repo, e, revue } = await runRefuse();
    mkdirSync(join(dirname(revue), 'fig')); writeFileSync(join(dirname(revue), 'fig', 'a.png'), 'png'); writeFileSync(revue, `${REVUE}\n![écran](fig/a.png)\n`);
    await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece', revue], fauxClaude([commite('un.txt')]));
    expect(readFileSync(copie(e, 1, 'fig/a.png'), 'utf8')).toBe('png');
  });

  it('une pièce absente, ou --piece sans valeur : refusée avant tout, état inchangé, aucune session', async () => {
    const { repo, e } = await runRefuse(), avant = readFileSync(e.fichier, 'utf8'), appels: Appel[] = [];
    const absente = await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece', '/nulle/part/revue.md'], fauxClaude([], appels));
    expect(absente.code).not.toBe(0);
    expect(absente.erreur).toContain('/nulle/part/revue.md');
    const vide = await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece'], fauxClaude([], appels));
    expect(vide.code).toBe(2);
    expect(vide.erreur).toContain('[--piece chemin]…');
    const collee = await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece=revue.md'], fauxClaude([], appels)); // relecture : partait dans le texte
    expect(collee.code).toBe(2);
    expect(collee.erreur).toContain('[--piece chemin]…');
    expect(appels).toHaveLength(0);
    expect(readFileSync(e.fichier, 'utf8')).toBe(avant);
    expect(existsSync(`${e.worktree}.revue`)).toBe(false);
  });

  it('la commande de reprise redonnée par un refus garde les pièces, citées pour le shell', () => {
    const c = commandeReprise('r1', 'l\'état', true, ['/tmp/ma revue.md']);
    expect(execFileSync('bash', ['-c', `cadence() { printf '%s\\n' "$@"; }; ${c}`], { encoding: 'utf8' })).toBe('run\n--reponse\nr1\nl\'état\n--piece\n/tmp/ma revue.md\n--fond\n');
  });
});

/** `cadence run <args>` dans un vrai processus : `config` tient les transcripts, un faux claude reprend la session et commite corrige.txt. */
function vrai(repo: string, config: string, args: string[]) {
  const bin = dossierTemp('revue-l1307-bin-');
  writeFileSync(join(bin, 'claude'), `#!/bin/bash
sid=; prec=; for a in "$@"; do [ "$prec" = --resume ] && sid=$a; prec=$a; done
printf '%s\\n' "$@" > "${bin}/args"
echo ok > corrige.txt; git add -A; git -c user.email=t@t -c user.name=t commit -qm 'corrige'
printf '{"session_id":"%s","total_cost_usd":0,"result":"fini","subtype":"success"}' "$sid"
`, { mode: 0o755 });
  const p = spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', ...args], { cwd: repo, env: { ...process.env, CLAUDE_CONFIG_DIR: config, PATH: `${bin}:${process.env.PATH}` } });
  return sortieProcessus(p).then((r) => ({ ...r, appele: existsSync(join(bin, 'args')) }));
}
describe('la session ou le worktree n\'existe plus : code 3, rien de modifié (L1307)', { timeout: 60_000 }, () => {
  for (const fond of [[], ['--fond']]) {
    for (const quoi of ['worktree', 'session'] as const) {
      it(`${quoi} disparu${fond.length ? ', --fond' : ''} : une ligne, la commande d'un run neuf, aucune session`, async () => {
        const { repo, e, revue } = await runRefuse();
        const config = quoi === 'worktree' ? poserTranscript(e) : dossierTemp('revue-l1307-vide-');
        if (quoi === 'worktree') renameSync(e.worktree, `${e.worktree}-ailleurs`);
        const avant = readFileSync(e.fichier, 'utf8');
        const r = await vrai(repo, config, ['--reponse', e.id, 'Corrige l\'état\net le reste', '--piece', revue, ...fond]);
        expect(r.code, r.sortie + r.err).toBe(3);
        expect(r.err.trim().split('\n')).toHaveLength(1);
        expect(r.err).toMatch(quoi === 'worktree' ? /son worktree n'existe plus/ : /sa session n'existe plus/);
        expect(r.err).toContain('rien n\'est modifié ; lance un run neuf : cadence run "');
        expect(r.appele).toBe(false);
        expect(readFileSync(e.fichier, 'utf8')).toBe(avant);
        expect(existsSync(`${e.worktree}.revue`)).toBe(false);
        expect(existsSync(join(dirname(e.fichier), `fond-${e.id}.log`))).toBe(false);
        // Le remède, joué tel quel dans un vrai bash : la demande du run, la revue et ses options arrivent à cadence, un mot chacune.
        const commande = r.err.slice(r.err.indexOf('lance un run neuf : ') + 'lance un run neuf : '.length).trim();
        const mots = execFileSync('bash', ['-c', `cadence() { printf '%s\\0' "$@"; }; ${commande}`], { cwd: repo, encoding: 'utf8' }).split('\0').slice(0, -1);
        expect(mots).toEqual(['run', 'Crée fait.txt', consigneReprise(e), 'Revue du lot : Corrige l\'état et le reste', '--sans-integration', '--piece', revue]);
        // … et cadence l'accepte : un run neuf va au bout.
        const neuf = await lancer(repo, mots.slice(1), fauxClaude([commite('fait.txt')]));
        expect(neuf.code, neuf.erreur).toBe(0);
        expect(etats(repo).filter((x) => x.id !== e.id).map((x) => x.etat)).toEqual(['fini-sans-integration']);
      });
    }
  }

  // Relecture du lot (30-12) : 62 des 1423 vrais états de .cadence-run ont une pièce notée dans leur propre worktree (maritime-atlas-20261207170648-2101511).
  it('la commande du run neuf nomme une pièce du dépôt dans le dépôt, jamais dans l\'ancien worktree', async () => {
    const repo = depot();
    writeFileSync(join(repo, 'norme.md'), '# Norme\n');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [fait], docs: [norme.md] }\n');
    git(repo, 'add', 'norme.md', 'cadence.yaml');
    git(repo, 'commit', '-qm', 'norme');
    await lancer(repo, ['Crée le fichier fait', '--sans-integration'], fauxClaude([commite('fait.txt')]));
    const [e] = etats(repo);
    expect(e.pieces).toEqual([join(e.worktree, 'norme.md')]);
    const vide = dossierTemp('revue-l1307-vide-');
    for (const transcripts of [{ CLAUDE_CONFIG_DIR: vide }, null]) { // la session disparue, puis le worktree
      if (!transcripts) renameSync(e.worktree, `${e.worktree}-ailleurs`);
      expect(() => refusDisparu(e, { texte: 'Corrige', transcripts })).toThrow(new RegExp(`--sans-integration --piece '${join(repo, 'norme.md')}'$`));
    }
  });

  it('une session introuvable : le dossier cherché est nommé (un autre compte Claude Code se voit)', async () => {
    const { e } = await runRefuse(), vide = dossierTemp('revue-l1307-vide-');
    expect(() => refusDisparu(e, { texte: 'Corrige', transcripts: { CLAUDE_CONFIG_DIR: vide } })).toThrow(`transcript introuvable dans ${join(vide, 'projects')}`);
  });

  it('un run --demande-humaine : la revue n\'entre pas dans la demande que le registre garde mot pour mot, et le refus le dit', async () => {
    const { repo, e, revue } = await runRefuse();
    writeFileSync(e.fichier, JSON.stringify({ ...e, registre: 'humaine' }));
    renameSync(e.worktree, `${e.worktree}-ailleurs`);
    const r = await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece', revue], fauxClaude([]));
    expect(r.code).toBe(3);
    expect(r.erreur).toContain('ton texte n\'y est pas');
    const commande = r.erreur.slice(r.erreur.indexOf(' : cadence run "') + 3);
    const mots = execFileSync('bash', ['-c', `cadence() { printf '%s\\0' "$@"; }; ${commande}`], { cwd: repo, encoding: 'utf8' }).split('\0').slice(0, -1);
    expect(mots).toEqual(['run', 'Crée fait.txt', '--demande-humaine', '--sans-integration', '--piece', revue]);
    const neuf = await lancer(repo, mots.slice(1), fauxClaude([commite('fait.txt')]));
    expect(neuf.code, neuf.erreur).toBe(0);
    const [n] = etats(repo).filter((x) => x.id !== e.id);
    expect((JSON.parse(readFileSync(join(n.worktree, '.cadence/demandes/D-1.json'), 'utf8')) as { texte: string }).texte).toBe('Crée fait.txt');
  });

  it('session et worktree présents : la reprise va au bout au premier plan', async () => {
    const { repo, e, revue } = await runRefuse();
    const r = await vrai(repo, poserTranscript(e), ['--reponse', e.id, 'Corrige', '--piece', revue]);
    expect(r.code, r.sortie + r.err).toBe(0);
    expect(r.appele).toBe(true);
    expect(relu(e).etat).toBe('fini-sans-integration');
  });

  it('--fond avec une pièce en chemin relatif : la reprise détachée va au bout avec la revue', async () => {
    const { repo, e, revue } = await runRefuse();
    writeFileSync(join(repo, 'node_modules', basename(revue)), REVUE); // ignoré par git, comme une pièce posée à la main
    const r = await vrai(repo, poserTranscript(e), ['--reponse', e.id, 'Corrige', '--piece', 'node_modules/revue.md', '--fond']);
    expect(r.code, r.sortie + r.err).toBe(0);
    for (const fin = Date.now() + 40_000; Date.now() < fin && git(repo, 'rev-list', '--count', `main..${e.branche}`) !== '2';) await new Promise((ok) => setTimeout(ok, 100));
    for (const fin = Date.now() + 40_000; Date.now() < fin && relu(e).etat !== 'fini-sans-integration';) await new Promise((ok) => setTimeout(ok, 100));
    expect(relu(e).etat).toBe('fini-sans-integration');
    expect(git(repo, 'log', '--format=%s', `main..${e.branche}`)).toBe('corrige\najoute fait.txt');
    expect(readFileSync(copie(e, 1), 'utf8')).toBe(REVUE);
  });

  it('la purge du run retire ses revues copiées', async () => {
    const { repo, e, revue } = await runRefuse();
    await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece', revue], fauxClaude([commite('un.txt')]));
    git(repo, 'merge', '-q', '--ff-only', e.branche);
    expect((await lancer(repo, ['--clore', e.id])).code).toBe(0);
    const { purger } = await import('../src/run/purger.js');
    rmSync(e.worktree, { recursive: true, force: true });
    purger(repo, dirname(e.fichier), { dryRun: false, out: () => {}, maintenant: () => new Date(Date.now() + 400 * 86_400_000) });
    expect(existsSync(e.fichier)).toBe(false);
    expect(existsSync(`${e.worktree}.revue`)).toBe(false);
  });
});

it('cite : un mot pour bash, quel que soit son contenu', () => {
  const t = 'l\'$HOME `id` "x" !\\';
  expect(execFileSync('bash', ['-c', `printf %s ${cite(t)}`], { encoding: 'utf8' })).toBe(t);
});

/** Le message du refus d'un run dont la session n'est plus là. */
const refusDe = (e: Etat, texte = 'Corrige') => {
  try { refusDisparu(e, { texte, transcripts: { CLAUDE_CONFIG_DIR: dossierTemp('revue-l1307-vide-') } }); } catch (x) { return (x as Error).message; }
  return '';
};
/** Les mots que bash passe à cadence quand on colle la commande de run neuf que le refus imprime. */
const motsDuRemede = (repo: string, message: string) => execFileSync('bash', ['-c', `cadence() { printf '%s\\0' "$@"; }; ${message.slice(message.indexOf(' : cadence run "') + 3)}`], { cwd: repo, encoding: 'utf8' }).split('\0').slice(0, -1);

/** Suit dans `d` la consigne de `texte` (un brief, un refus) comme la session qui la lit, chaque commande telle quelle : la `git merge`, sinon le
 * `git cherry-pick` ; un conflit garde la version de `d` ; un commit vide est commité vide, sauf consigne qui le fait passer (`git cherry-pick --skip`)
 * quand il ne déclare rien ; ce qu'un squash indexe est commité avec les lignes « Clé: … » que la consigne nomme. Rend les fichiers qui ont été en conflit. */
const reprendre = (d: string, texte: string) => {
  const env = { ...process.env, LC_ALL: 'C', GIT_EDITOR: 'true', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const conseillee = (motif: RegExp) => [...texte.matchAll(motif)].at(-1)?.[0] ?? 'false';
  const jouer = (commande: string) => spawnSync('bash', ['-c', commande], { cwd: d, encoding: 'utf8', env });
  const conflits = new Set<string>(), enCours = () => jouer('git rev-parse -q --verify CHERRY_PICK_HEAD').status === 0;
  const resoudre = () => {
    const en = git(d, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
    if (en.length) { en.forEach((f) => conflits.add(f)); git(d, 'checkout', '-q', '--ours', ...en); git(d, 'add', ...en); }
    return en.length > 0;
  };
  let r = jouer(conseillee(/git merge [^,»)]*cadence\/run-[\w-]+/g));
  if (r.status !== 0 && !resoudre()) r = jouer(conseillee(/git cherry-pick [^,;»)]*cadence\/run-[\w-]+/g));
  for (let i = 0; i < 9 && enCours(); i++) {
    if (resoudre()) r = jouer('git cherry-pick --continue');
    else if (!/git cherry-pick --skip/.test(texte) || /^(Sous-taches-faites|Analyse-\w+):/m.test(git(d, 'log', '-1', '--format=%B', 'CHERRY_PICK_HEAD'))) {
      r = jouer(`${conseillee(/GIT_EDITOR=true git commit --allow-empty/g)} && git cherry-pick --continue`);
    } else r = jouer(conseillee(/git cherry-pick --skip/g));
  }
  // après le dernier commit, gardé vide, `git commit` a clos le cherry-pick : le --continue conseillé n'a plus rien à poursuivre
  const fini = /no cherry-pick or revert in progress/.test(String(r.stderr));
  if (enCours() || (r.status !== 0 && !fini && !git(d, 'diff', '--cached', '--name-only'))) throw new Error(`consigne non suivie : ${r.stdout}${r.stderr}`);
  if (git(d, 'diff', '--cached', '--name-only')) {
    const cles = [...texte.matchAll(/« ([\w-]+): … »/g)].map((m) => m[1]);
    const lignes = readFileSync(git(d, 'rev-parse', '--path-format=absolute', '--git-path', 'SQUASH_MSG'), 'utf8').split('\n').map((l) => l.trim());
    git(d, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'feat: reprise', '-m', lignes.filter((l) => cles.some((k) => l.startsWith(k))).join('\n'));
  }
  return [...conflits];
};

// Relecture du 31-12 : le run neuf proposé partait de la cible, sans le travail refusé, avec une revue qui le vise ; rien ne nommait sa branche.
describe('la commande du run neuf rend au run neuf le travail déjà fait (L1307)', () => {
  it('son brief nomme la branche : la session qui le suit voit le travail refusé', async () => {
    const { repo, e } = await runRefuse(), appels: Appel[] = [];
    renameSync(e.worktree, `${e.worktree}-ailleurs`);
    const r = await lancer(repo, ['--reponse', e.id, 'Corrige fait.txt'], fauxClaude([]));
    let vu = false;
    const suit = (d: string) => {
      reprendre(d, prompt(appels[0]));
      vu = existsSync(join(d, 'fait.txt'));
      commite('corrige.txt')(d);
    };
    const neuf = await lancer(repo, motsDuRemede(repo, r.erreur).slice(1), fauxClaude([suit, () => {}, () => {}], appels));
    expect(vu).toBe(true);
    expect(neuf.code, neuf.erreur).toBe(0);
  });

  it('une branche déjà sur la cible, ou retirée, n\'est pas nommée ; un dépôt que git ne lit pas la garde', async () => {
    const { repo, e } = await runRefuse();
    expect(refusDe(e)).toContain(`git merge --ff-only ${e.branche}, ou`);
    expect(refusDe({ ...e, repo: dossierTemp('revue-l1307-sans-git-') })).toContain(`git merge --ff-only ${e.branche}, ou`);
    git(repo, 'merge', '-q', '--ff-only', e.branche);
    expect(refusDe(e)).toContain('lance un run neuf');
    expect(refusDe(e)).not.toContain(e.branche);
    git(repo, 'reset', '-q', '--hard', 'HEAD~1'); git(repo, 'worktree', 'remove', '--force', e.worktree); git(repo, 'branch', '-q', '-D', e.branche);
    expect(refusDe(e)).not.toContain(e.branche);
  });

  // Relecture du 31-12 (Codex) : tout blanc devenait une espace, « Remplace « 10<fine insécable>km » par « 10 km » » perdait son sens.
  it('son texte est cité tel quel (insécables, tabulations, doubles espaces) ; seuls les retours à la ligne partent', async () => {
    const { repo, e } = await runRefuse();
    const message = refusDe(e, 'Remplace « 10\u202fkm » par « 10 km »,\u00a0puis « a  b »\r\net\t« c » par le caractère \u202f');
    expect(message).not.toMatch(/[\r\n]/);
    expect(motsDuRemede(repo, message)).toContain('Revue du lot : Remplace « 10\u202fkm » par « 10 km »,\u00a0puis « a  b » et\t« c » par le caractère \u202f');
  });

  it('un run --demande-humaine : la demande reste mot pour mot, la branche est dite pour la pièce', async () => {
    const { repo, e } = await runRefuse(), message = refusDe({ ...e, registre: 'humaine' });
    expect(message).toContain(`mets-le dans une pièce, avec « ${consigne(e.branche)} »`);
    expect(motsDuRemede(repo, message)).toEqual(['run', 'Crée fait.txt', '--demande-humaine', '--sans-integration']);
  });
});

// Relecture du 31-12 (Codex et cas voisins) : les copies d'une reprise s'ajoutaient à `pieces` sans taille ni figures, et une figure donnée aussi comme
// pièce (un dossier entier) était copiée deux fois : cadence inspect ne disait plus ce que le hook exige, ni le total.
describe('les pièces d\'une reprise : le hook exige chaque fichier une fois, et cadence inspect dit les mêmes avec leur total (L1307)', () => {
  const dossier = (fichiers: Record<string, string>) => {
    const d = dossierTemp('revue-l1307-pieces-');
    for (const [nom, texte] of Object.entries(fichiers)) { mkdirSync(dirname(join(d, nom)), { recursive: true }); writeFileSync(join(d, nom), texte); }
    return d;
  };
  /** Ce que le hook de lecture exige, et ce que cadence inspect dit du même état. */
  const lus = async (e: Etat) => {
    const { avecFigures } = await import('../../scripts/pieces-run.mjs'), { measureRuns } = await import('../../src/inspect/inspect.js');
    const exiges: string[] = avecFigures(e.pieces ?? []);
    const dit = measureRuns([{ ...e, project: 'p', lot: 'L1', etat: 'integre', fin: e.debut }]).lots[0].readings[0];
    return { exiges, dit, total: exiges.reduce((n, f) => n + statSync(f).size, 0) };
  };

  it.each<[string, Record<string, string>, string[]]>([
    ['une revue Markdown et son image', { 'revue.md': '![écran](a.png)', 'a.png': 'A' }, ['revue.md']],
    ['une revue HTML et ses deux captures', { 'revue.html': '<img src=390.png><img src=1440.png>', '390.png': '390', '1440.png': '1440' }, ['revue.html']],
    ['un dossier entier', { 'revue.md': '![vue](vue.png)', 'vue.png': 'V' }, ['.']],
    ['un dossier à sous-dossier', { 'revue.md': '![vue](fig/vue.png)', 'fig/vue.png': 'V' }, ['.']],
    ['deux revues d\'une même figure', { 'a.md': '![vue](vue.png) A', 'b.md': '![vue](vue.png) B', 'vue.png': 'V' }, ['a.md', 'b.md']],
    ['une figure d\'un dossier voisin, donnée aussi en pièce', { 'revues/revue.md': '![vue](../captures/vue.png)', 'captures/vue.png': 'V' }, ['revues/revue.md', 'captures/vue.png']],
    ['deux revues de même nom, de deux dossiers', { 'un/revue.md': 'UN', 'deux/revue.md': 'DEUX' }, ['un/revue.md', 'deux/revue.md']],
    ['deux revues de même nom, l\'une sous le dossier de l\'autre', { 'revue.md': 'HAUT', 'sous/revue.md': 'BAS' }, ['revue.md', 'sous/revue.md']],
  ])('%s', async (_, fichiers, donnees) => {
    const { repo, e } = await runRefuse(), d = dossier(fichiers);
    const r = await lancer(repo, ['--reponse', e.id, 'Corrige', ...donnees.flatMap((p) => ['--piece', join(d, p)])], fauxClaude([commite('corrige.txt')]));
    expect(r.code, r.erreur).toBe(0);
    const { exiges, dit, total } = await lus(relu(e));
    expect(exiges.map((f) => readFileSync(f, 'utf8')).sort()).toEqual(Object.values(fichiers).sort());
    expect(dit.pieces?.map((p) => p.path).sort()).toEqual([...exiges].sort());
    expect(dit.bytes).toBe(total);
  });

  it('la pièce donnée au lancement et la revue : les deux dites, total connu', async () => {
    const repo = depot(), d = dossier({ 'norme.md': '# Norme\n', 'revue.md': REVUE });
    await lancer(repo, ['Crée fait.txt', '--sans-integration', '--piece', join(d, 'norme.md')], fauxClaude([commite('fait.txt')]));
    const [e] = etats(repo);
    await lancer(repo, ['--reponse', e.id, 'Corrige', '--piece', join(d, 'revue.md')], fauxClaude([commite('corrige.txt')]));
    const { dit, total } = await lus(relu(e));
    expect(dit.pieces?.map((p) => p.path)).toEqual([join(d, 'norme.md'), copie(e, 1)]);
    expect(dit.bytes).toBe(total);
  });

  it('une copie qui échoue ne laisse ni dossier ni pièce', async () => {
    const { e } = await runRefuse(), d = dossier({ 'revue.md': REVUE }), avant = JSON.stringify(e);
    expect(() => copierPieces(e, [join(d, 'revue.md'), join(d, 'absente.md')])).toThrow('absente.md');
    expect(existsSync(join(`${e.worktree}.revue`, '1'))).toBe(false);
    expect(JSON.stringify(e)).toBe(avant);
  });
});

// Défaut « à suivre » de la revue de L1307 (.cadence/revues/cadence-L1307.md du 31-12, DÉFAUT 4) : la commande de secours conseillait `git merge`. Sur un lot
// sous contrat, le run neuf a déjà commité le sien : le merge est en conflit, la session le résout, puis le rebase avant la porte aplatissait ce merge et
// rouvrait le conflit, en accusant une avancée de main. Les trois exigences sont citées mot pour mot du vrai contrat .cadence/contrats/L1307.json (points 6, 11, 13).
describe('le run neuf reprend un lot sous contrat jusqu\'au bout, sans rouvrir le conflit résolu (L1328)', () => {
  const EXIGENCES = ['les données de test viennent d\'une vraie source du projet', 'lire un champ fixe, sinon dire inconnu', 'jouer la commande que chaque message conseille'];
  const CONTRAT = '.cadence/contrats/L1.json', points = EXIGENCES.map((c) => ({ texte: c, source: 'demande', ou: '', citation: c }));
  const lecteur = () => ({ stdout: JSON.stringify({ session_id: 'l', total_cost_usd: 0, result: JSON.stringify({ points, pieces_absentes: [] }), subtype: 'success' }), code: 0 });
  /** Rend chaque point du contrat, puis commite `fichier`. */
  const rendre = (d: string, fichier: string) => {
    const f = join(d, CONTRAT), c = JSON.parse(readFileSync(f, 'utf8')) as { points: { rendu?: object }[] };
    for (const p of c.points) p.rendu = { fait: true, preuve: 'fait.txt:1' };
    writeFileSync(f, JSON.stringify(c, null, 2));
    commite(fichier)(d);
  };

  for (const avance of [false, true]) {
    it(avance ? 'main avance pendant le run neuf, sur un autre fichier' : 'main ne bouge pas', () => {
      const repo = depot(), appels: Appel[] = [], lignes: string[] = [];
      const o = { repo, lot: 'L1', sansIntegration: true, lecteur, attendre: null, out: (l: string) => { lignes.push(l); } };
      const e = executerRun({ ...o, demande: `${EXIGENCES.join(' ; ')}.`, exec: fauxClaude([(d) => rendre(d, 'fait.txt')]) });
      expect(e.etat, e.detail).toBe('fini-sans-integration');
      renameSync(e.worktree, `${e.worktree}-ailleurs`);
      const mots = motsDuRemede(repo, refusDe(e, 'Corrige le défaut 1')), demande = mots.slice(1, mots.indexOf('--lot')).join(' ');
      let conflits: string[] = [], vu = false;
      const suit = (d: string) => {
        if (avance) commite('autre.txt')(repo);
        conflits = reprendre(d, prompt(appels[0]));
        vu = existsSync(join(d, 'fait.txt'));
        rendre(d, 'corrige.txt');
      };
      const neuf = executerRun({ ...o, demande, exec: fauxClaude([suit], appels) });
      expect(conflits).toEqual([CONTRAT]); // le conflit du scénario a bien eu lieu, dans la session
      expect(vu).toBe(true);
      expect(neuf.etat, neuf.detail).toBe('fini-sans-integration');
      expect(appels).toHaveLength(1);
      expect(neuf.conflits ?? []).toEqual([]);
      expect(lignes.filter((l) => l.startsWith('conflit au rebase'))).toEqual([]);
      expect(git(repo, 'diff', '--name-only', `main...${neuf.branche}`).split('\n')).toEqual([CONTRAT, 'corrige.txt', 'fait.txt']);
      expect(git(repo, 'merge-base', 'main', neuf.branche)).toBe(git(repo, 'rev-parse', 'main')); // rebasé sur main, avancé ou non
    });
  }

  // Relecture de L1328 : une chaîne de runs perdus cumule les consignes, or la branche du deuxième contient déjà le travail du premier.
  it('dans une chaîne de reprises, seule la dernière branche est à prendre ; la sous-tâche déclarée suit', async () => {
    const repo = depot(), appels: Appel[] = [], signe = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
    const declare = (d: string) => { commite('fait.txt')(d); git(d, ...signe, 'commit', '-q', '--amend', '-m', 'feat(L1): fait', '-m', ligneDeclaration(['L1/t1'])); };
    const o = { repo, sansIntegration: true, attendre: null, out: () => {} };
    const a = executerRun({ ...o, demande: 'Crée fait.txt', exec: fauxClaude([declare]) });
    const corrige = (d: string) => {
      expect(reprendre(d, prompt(appels.at(-1) as Appel))).toEqual([]);
      writeFileSync(join(d, 'fait.txt'), `${readFileSync(join(d, 'fait.txt'), 'utf8')}corrigé\n`); // la correction touche le fichier déjà repris
      git(d, 'add', '-A');
      git(d, ...signe, 'commit', '-qm', 'feat(L1): reprise');
    };
    let perdu = a;
    for (const _ of [1, 2]) { // le premier run perdu, puis celui qui l'a repris
      const message = refusDe(perdu), mots = motsDuRemede(repo, message);
      expect(mots).toContain(consigneReprise(perdu));
      perdu = executerRun({ ...o, demande: mots.slice(1, mots.indexOf('--sans-integration')).join(' '), exec: fauxClaude([corrige], appels) });
      expect(perdu.etat, perdu.detail).toBe('fini-sans-integration');
      expect(perdu.conflits ?? []).toEqual([]);
      expect(sousTachesDeclarees(['L1/t1'], git(repo, 'log', '-z', '--format=%B', `main..${perdu.branche}`).split('\0')).declarees).toEqual(['L1/t1']);
    }
    expect(prompt(appels[1])).toContain(a.branche); // le troisième run lit bien les deux branches
    expect(git(repo, 'show', `${perdu.branche}:fait.txt`)).toBe('okcorrigé\ncorrigé');
  });
});

// Seconde relecture de L1328 (cadence-L1328.md, sha 76194b1, « Second avis Codex » et « Cas voisins prouvés ») : la reprise en --squash réécrivait les
// commits, or le run et la porte lisent les messages commit par commit (titres des reverts, lignes déclaratives, lignes en retrait qui ne déclarent rien).
describe('la reprise rend les commits un par un : ce que le run et la porte lisent de leurs messages ne change pas (L1328)', () => {
  const SIGNE = ['-c', 'user.email=t@t', '-c', 'user.name=t'], BRANCHE = 'cadence/run-r1';
  const ecrit = (d: string, fichiers: Record<string, string>, ...message: string[]) => {
    for (const [f, texte] of Object.entries(fichiers)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), texte); }
    git(d, 'add', '-A'); git(d, ...SIGNE, 'commit', '-q', '--allow-empty', ...message.flatMap((m) => ['-m', m]));
  };
  const fait = (d: string, t: string) => ecrit(d, { [t]: t }, `feat(L13): ${t}`, ligneDeclaration([`L13/${t}`]));
  const messages = (d: string) => git(d, 'log', '--reverse', '--no-merges', '-z', '--format=%B', 'main..HEAD').split('\0').filter(Boolean);
  const lues = (d: string) => sousTachesDeclarees(['L13/t1', 'L13/t2'], messages(d));
  /** L'ancienne branche porte `faire` ; le run neuf part de main, avec d'abord son propre commit quand `propre` (le contrat), et suit la consigne du refus. */
  const reprise = (propre: boolean, faire: (d: string) => void, o: { registre?: string; surMain?: (d: string) => void } = {}) => {
    const repo = depot();
    o.surMain?.(repo);
    git(repo, 'checkout', '-qb', BRANCHE); faire(repo); git(repo, 'checkout', '-qb', 'neuf', 'main');
    if (propre) ecrit(repo, { 'contrat.json': 'neuf' }, 'chore(L13): contrat du lot');
    const e = { id: 'r1', repo, worktree: join(repo, 'absent'), branche: BRANCHE, registre: o.registre, demande: 'x', fichier: join(repo, 'e.json') };
    reprendre(repo, refusDe(e as unknown as Etat));
    return repo;
  };

  describe.each([['run neuf sans commit', false], ['run neuf qui a déjà commité son contrat', true]] as const)('%s', (_, propre) => {
    it('une sous-tâche annulée par revert reste annulée', () => {
      const repo = reprise(propre, (d) => { fait(d, 't1'); fait(d, 't2'); git(d, ...SIGNE, 'revert', '--no-edit', 'HEAD'); });
      expect(lues(repo)).toEqual({ declarees: ['L13/t1'], annulees: ['L13/t2'] });
    });

    it('une déclaration montrée en retrait, en exemple, ne déclare rien (--demande-humaine)', () => {
      const repo = reprise(propre, (d) => ecrit(d, { doc: 'exemple' }, 'docs(L13): ligne à employer après la mesure', '  Sous-taches-faites: L13/t1'), { registre: 'humaine' });
      expect(lues(repo)).toEqual({ declarees: [], annulees: [] });
    });

    it('le revert, après la reprise, du seul commit d\'origine de t2 n\'annule que t2', () => {
      const repo = reprise(propre, (d) => { fait(d, 't1'); fait(d, 't2'); });
      git(repo, ...SIGNE, 'revert', '--no-edit', BRANCHE);
      expect(lues(repo)).toEqual({ declarees: ['L13/t1'], annulees: ['L13/t2'] });
    });

    const OUTIL = 'analyse:\n  - name: lint\n    command: echo []\n    format: eslint-json\n    configs: [seuils.json]\n';
    const INSTALLE = { 'cadence.yaml': `porte:\n  test: true\n${OUTIL}`, '.cadence/analyse/lint.json': '{}' };
    it.each<[string, (d: string) => void, { registre?: string; surMain?: (d: string) => void }]>([
      ['Analyse-adoption', (d) => ecrit(d, INSTALLE, 'chore: lint', 'Analyse-adoption: lint'), {}],
      ['Analyse-config, sans plan natif, --demande-humaine', (d) => ecrit(d, { 'seuils.json': '{"max":9}' }, 'chore: seuils', 'Analyse-config: lint'),
        { registre: 'humaine', surMain: (d) => ecrit(d, INSTALLE, 'base lint') }],
    ])('la porte d\'analyse lit encore la ligne %s', async (__, faire, o) => {
      const { gardeIdentite, declarationsDuLot, lireAnalyse } = await import('../../scripts/analyse.mjs'), { lireRef } = await import('../../scripts/qualite.mjs');
      const repo = reprise(propre, faire, o);
      expect(gardeIdentite(repo, lireRef(repo, 'main'), lireAnalyse(parse(OUTIL).analyse), parse, declarationsDuLot(repo, 'main')).refus).toBeNull();
    });

    it('chaque message revient entier, commit vide compris ; une fusion dans l\'ancienne branche n\'arrête rien', () => {
      let anciens: string[] = [];
      const repo = reprise(propre, (d) => {
        fait(d, 't1');
        ecrit(d, {}, 'docs(L13): mesure', ligneDeclaration(['L13/t2']));
        if (propre) { // avec un commit propre, la fusion n'est pas reprise : ses deux côtés le sont
          git(d, 'checkout', '-qb', 'cote', 'main'); ecrit(d, { cote: 'c' }, 'feat(L13): côté');
          git(d, 'checkout', '-q', BRANCHE); git(d, ...SIGNE, 'merge', '-q', '--no-ff', '--no-edit', 'cote');
        }
        anciens = messages(d);
      });
      expect(messages(repo).filter((m) => !m.startsWith('chore(L13): contrat')).sort()).toEqual([...anciens].sort());
      expect(git(repo, 'log', '--merges', '--format=%s', 'main..HEAD')).toBe('');
      expect(reporte(repo)).toEqual({ echec: null, messages: expect.arrayContaining(anciens) });
    });
  });

  /** Ce que fait la suite : main avance (un commit vide compris), le run rebase sa branche, puis le moteur reporte ses commits sur main. */
  const reporte = (repo: string) => {
    git(repo, 'checkout', '-q', 'main');
    ecrit(repo, { 'autre.txt': 'autre' }, 'feat: autre lot');
    ecrit(repo, {}, 'chore: commit vide de main');
    const avant = git(repo, 'rev-parse', 'HEAD'), env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
    git(repo, 'checkout', '-q', 'neuf'); git(repo, ...SIGNE, 'rebase', '-q', 'main'); git(repo, 'checkout', '-q', 'main');
    const commits = git(repo, 'rev-list', '--reverse', '--no-merges', '--right-only', '--cherry-pick', 'main...neuf').split('\n');
    const { echec } = reporterCommits({ depot: repo, env }, commits);
    return { echec, messages: git(repo, 'log', '--reverse', '-z', '--format=%B', `${avant}..HEAD`).split('\0').filter(Boolean) };
  };

  // Relecture de b1578e264 (cadence-L1328.md, les deux avis) : la consigne passait le commit vidé qui ne déclare rien, or un revert vidé, passé, laissait
  // close la sous-tâche qu'il annulait ; et le commit gardé vide arrêtait le report du moteur, un cherry-pick sans --allow-empty.
  it.each<[string, (d: string) => void, string[], string[]]>([
    ['sans déclaration', (d) => { ecrit(d, { 'contrat.json': 'ancien' }, 'chore(L13): ancien contrat'); fait(d, 't2'); }, ['L13/t2'], []],
    ['avec une déclaration', (d) => { ecrit(d, { 'contrat.json': 'ancien' }, 'chore(L13): ancien contrat', ligneDeclaration(['L13/t1'])); fait(d, 't2'); },
      ['L13/t1', 'L13/t2'], []],
    ['un revert, vidé comme le commit qu\'il annule', (d) => { ecrit(d, { 'contrat.json': 'ancien' }, 'feat(L13): t2', ligneDeclaration(['L13/t2']));
      git(d, ...SIGNE, 'revert', '--no-edit', 'HEAD'); }, [], ['L13/t2']],
    ['sans conflit, le run neuf ayant déjà le même changement', (d) => { ecrit(d, { 'contrat.json': 'neuf' }, 'feat(L13): t1', ligneDeclaration(['L13/t1']));
      fait(d, 't2'); }, ['L13/t1', 'L13/t2'], []],
  ])('un commit vide, %s : gardé, lu comme avant, et reporté par le moteur', (_, faire, declarees, annulees) => {
    let anciens: string[] = [];
    const repo = reprise(true, (d) => { faire(d); anciens = messages(d); }, { surMain: (d) => ecrit(d, { 'contrat.json': 'base' }, 'chore: base') });
    expect(lues(repo)).toEqual({ declarees, annulees });
    expect(messages(repo).slice(1)).toEqual(anciens);
    expect(readFileSync(join(repo, 'contrat.json'), 'utf8')).toBe('neuf');
    const r = reporte(repo);
    expect(r.echec).toBeNull();
    expect(r.messages.slice(1)).toEqual(anciens);
    expect(sousTachesDeclarees(['L13/t1', 'L13/t2'], r.messages)).toEqual({ declarees, annulees });
  });

  // Même cause, autre chemin du moteur : le conflit réglé par le résolveur du projet (clé conflicts), puis --continue ou --skip.
  it.each(['--theirs', '--ours'])('après un conflit réglé par le résolveur (%s), le moteur reporte encore le commit vide qui suit', (cote) => {
    const repo = depot(), declare = ligneDeclaration(['L13/t2']);
    ecrit(repo, { 'cadence.yaml': `conflicts:\n  - paths: [contrat.json]\n    command: git checkout ${cote} --\n`, 'contrat.json': 'base' }, 'chore: base');
    git(repo, 'checkout', '-qb', 'neuf');
    ecrit(repo, { 'contrat.json': 'neuf' }, 'feat(L13): contrat');
    ecrit(repo, {}, 'docs(L13): mesure', declare);
    const commits = git(repo, 'rev-list', '--reverse', 'main..neuf').split('\n');
    git(repo, 'checkout', '-q', 'main');
    ecrit(repo, { 'contrat.json': 'main' }, 'feat: autre lot');
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
    expect(reporterCommits({ depot: repo, env }, commits)).toEqual({ echec: null, regles: ['contrat.json'] });
    expect(git(repo, 'log', '-1', '--format=%B')).toBe(`docs(L13): mesure\n\n${declare}`);
  });
});
