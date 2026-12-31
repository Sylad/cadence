import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { CAS, CITATIONS_HORS_COMMANDE, COMMANDES_DOCUMENTEES } from '../scripts/golden-master-cas.mjs';
import { PAS_DEFAUT } from '../scripts/golden-master-horloge.mjs';
import {
  DATE_GIT, DELAI_CAS, HORS_DES_CAS, delaiDuRejeu, INSTANT, OUTILS, PAS_HORLOGE, SANS_SAUT_FINAL, VIDE, bilanEnregistrement, bilanRejeu, blancsVisibles, cheminReduit,
  construirePaquet, ecarts, ecartsHorsArbre, etatGit, etiquettesCommits, exact, fichierNeuf, jouer, lireGolden, main, normaliser, objetsDuDepot, optionsNode,
  photographier, rendu,
} from '../scripts/golden-master.mjs';
import { delaiSousCharge, gitRepo, tempDir } from './helpers.js';

// L1032 (sous-lot a du nettoyage L1029, docs/etudes/nettoyage-L1029.md §3.2 a) : le golden master des commandes documentées, enregistré dans
// test/golden/ par `node scripts/golden-master.mjs --enregistrer`, rejoué ici sur le code courant. Un écart voulu se réenregistre et se relit au diff.
const racine = join(import.meta.dirname, '..');

/** Les commandes que cite la doc, lues comme l'étude les compte (§3.2 a) : `cadence|raf` puis un ou deux mots, options retirées. */
function commandesCitees(): string[] {
  const pages = ['README.md', ...readdirSync(join(racine, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
  const citees = new Set<string>();
  for (const p of pages)
    for (const m of readFileSync(join(racine, p), 'utf8').matchAll(/`(cadence|raf) ([a-z-]+)(?: ([a-z-]+))?/g)) {
      if (m[2].startsWith('-')) continue;
      citees.add(m[3] && !m[3].startsWith('-') ? `${m[1]} ${m[2]} ${m[3]}` : `${m[1]} ${m[2]}`);
    }
  return [...citees].filter((c) => !CITATIONS_HORS_COMMANDE.includes(c)).sort();
}

/**
 * L1270 : le délai d'un test qui rejoue `n` cas, `rejeux` fois. La CI de main a vu R9 (373 cas rejoués à l'envers) dépasser 120 s (gh run 50303120027 et
 * 50111500176 : « Test timed out in 120000ms ») : un délai fixe jugeait la vitesse de la machine. Ce qui rend le test rouge est désormais un
 * événement : un cas tué à DELAI_CAS (son écart le nomme, R17), ou aucun cas fini pendant deux délais de cas (le rejeu s'arrête, R18). Ce délai-ci,
 * la somme des délais de cas (delaiDuRejeu) plus la préparation (fixture, et pour le beforeAll la construction du paquet), n'est qu'un filet.
 */
const borne = (n: number, o: { rejeux?: number; paralleles?: number; paquet?: boolean } = {}) =>
  delaiSousCharge(o.paquet ? 180_000 : 60_000) + (o.rejeux ?? 1) * delaiDuRejeu(n, o.paralleles === undefined ? {} : { paralleles: o.paralleles });

describe('L1032 — golden master des commandes documentées', () => {
  let paquet = '';
  let joues: Record<string, string> = {};
  beforeAll(async () => {
    paquet = construirePaquet(tempDir());
    joues = await jouer({ pkg: paquet });
  }, borne(CAS.length, { paquet: true }));

  it('R1 — rejoué sur le code courant, sans écart avec test/golden/', () => {
    const enregistre = lireGolden();
    expect(Object.keys(enregistre).length).toBe(CAS.length);
    expect(ecarts(enregistre, joues), 'changement voulu : node scripts/golden-master.mjs --enregistrer, puis relire le diff de test/golden/').toEqual([]);
  });

  it('R2 — chaque commande citée par README.md et docs/*.md a son cas --help et son cas d option inconnue', () => {
    expect(commandesCitees()).toEqual([...COMMANDES_DOCUMENTEES].sort());
    expect(COMMANDES_DOCUMENTEES.length).toBeGreaterThanOrEqual(100);
    for (const c of ['raf add', 'raf hook pre-push', 'cadence lead tour', 'cadence run']) expect(COMMANDES_DOCUMENTEES).toContain(c);
    expect(COMMANDES_DOCUMENTEES).not.toContain('raf start en');
    const noms = new Set(CAS.map((c) => c.nom));
    for (const c of COMMANDES_DOCUMENTEES) {
      const n = c.replace(/ /g, '-');
      expect(noms.has(`aide--${n}`) && noms.has(`refus--${n}`), c).toBe(true);
    }
    expect(noms.size).toBe(CAS.length);
  });

  it('R3 — lectures, écritures et --dry-run du §3.2 a sont joués', () => {
    const joue = (outil: string, ...args: string[]) => CAS.some((c) => c.outil === outil && args.every((a, i) => c.args[i] === a));
    for (const c of ['show', 'list', 'check', 'now', 'gantt', 'export', 'events', 'commits', 'quickwins']) expect(joue('raf', c), c).toBe(true);
    for (const c of [['news', 'list'], ['news', 'check'], ['spec', 'check'], ['ref', 'check']]) expect(joue('cadence', ...c), c.join(' ')).toBe(true);
    const ecritures = ['add', 'start', 'done', 'drop', 'note', 'move', 'archive', 'ignore', 'docs-ok', 'estimate', 'title', 'public', 'visible', 'screen', 'maquette'];
    for (const c of ecritures) expect(joue('raf', c), c).toBe(true);
    for (const c of [['spec', 'L1', 'on'], ['spec', 'L1', 'off'], ['demande', 'new']]) expect(joue('raf', ...c), c.join(' ')).toBe(true);
    for (const c of [['config', 'set'], ['migrate'], ['release', 'patch', '--dry-run']]) expect(joue('cadence', ...c), c.join(' ')).toBe(true);
    expect(joue('raf', 'import', '--from-config', '--dry-run')).toBe(true);
  });

  it('R4 — une écriture garde sa sortie, le plan écrit et le commit créé ; une lecture ne montre aucun diff', () => {
    expect(joues['ecriture--add']).toContain('== diff');
    expect(joues['ecriture--add']).toMatch(/\+ {2}- id: L7\n\+ {4}title: Nouveau lot/);
    expect(joues['ecriture--hook-install']).toContain('code: 0');
    expect(joues['lecture--list']).not.toContain('== diff');
    expect(joues['lecture--list']).not.toContain('== commits');
    expect(joues['ecriture--migrate-plan-herite']).toContain('.cadence/raf.yaml');
  });

  it('R5 — le rejeu tombe quand une sortie change (message de bin/cadence.js modifié dans une copie du paquet)', async () => {
    const bin = join(paquet, 'bin', 'cadence.js');
    const avant = readFileSync(bin, 'utf8');
    writeFileSync(bin, avant.replace('outil inconnu', 'outil introuvable'));
    try {
      const rejoue = await jouer({ pkg: paquet, filtre: 'lecture--outil-inconnu' });
      const e = ecarts({ 'lecture--outil-inconnu': joues['lecture--outil-inconnu'] }, rejoue);
      expect(e).toHaveLength(1);
      expect(e[0]).toContain('outil introuvable');
    } finally {
      writeFileSync(bin, avant);
    }
  }, borne(1));

  it('R6 — l environnement est figé : date du plan, horloge de Node, aucune variable de l appelant', () => {
    expect(joues['lecture--now']).toContain(`projet-golden — ${INSTANT.slice(0, 10)}`);
    expect(joues['ecriture--news-new']).toContain('2026-12-01');
    expect(joues['lecture--session-context']).toContain('<HOME>/.cadence/hud-context absent');
    expect(Object.values(joues).join('\n')).not.toContain(racine);
  });

  // Revue r1 (corrections-L1032.md, constats 1 Claude, 3 et 4 Codex) : ce qu'un cas écrit hors de l'arbre suivi, et qui sont ses commits.
  it('R7 — écritures hors de l arbre suivi enregistrées : .git/hooks, .git/cadence, HOME/.cadence ; une lecture n en montre aucune', () => {
    const hook = joues['ecriture--hook-install'];
    for (const h of ['pre-push', 'post-commit', 'pre-commit']) expect(hook, h).toContain(`--- neuf : .git/hooks/${h} (exécutable)`);
    expect(hook).toContain('raf hook pre-push "$@"');
    expect(joues['ecriture--session-next']).toMatch(/--- neuf : \.git\/cadence\/next\.md\n# 2026-12-01\n- reprendre L1/);
    expect(joues['ecriture--lead-hold']).toMatch(/--- neuf : HOME\/\.cadence\/holds\/[^\n]+\n[^\n]*essai/);
    for (const n of ['lecture--list', 'lecture--lead-tour', 'lecture--now']) expect(joues[n], n).not.toMatch(/== hors de l'arbre suivi|== refs/);
  });

  it('R8 — identité des commits : chaque sha devient le commit qu il nomme, l auteur et le parent sont enregistrés', () => {
    expect(joues['lecture--events-json']).toMatch(/"sha": "<commit \d+>",\n\s+"subject": "feat\(L1\): premier travail"/);
    const l1 = /"sha": "(<commit \d+>)",\n\s+"subject": "feat\(L1\)/.exec(joues['lecture--events-json'])![1];
    const l3 = /"sha": "(<commit \d+>)",\n\s+"subject": "feat\(L3\)/.exec(joues['lecture--events-json'])![1];
    expect(l1).not.toBe(l3);
    expect(joues['ecriture--config-set']).toMatch(/== commits\ncommit <commit \d+> \(parent <commit \d+>\) : chore\(L7\): cadence\.yaml — hook\.docs = warn\ncontenu : [\w-]{22}\nauteur : Golden <golden@exemple\.invalid> 2026-12-01T10:00:00\+0000 · commit : Golden <golden@exemple\.invalid> 2026-12-01T10:00:00\+0000\n/);
    expect(joues['ecriture--config-set']).toMatch(/✓ projet · L7 · hook\.docs = warn · commit <commit \d+>/);
  });

  it('R9 — chaque cas a son HOME : rejoué dans l ordre inverse, le golden master est le même (lead hold avant lead tour)', async () => {
    const inverse = await jouer({ pkg: paquet, ordre: 'inverse' });
    expect(ecarts(joues, inverse)).toEqual([]);
    expect(joues['lecture--lead-tour']).not.toContain('essai');
  }, borne(CAS.length));

  it('R10 — import --dry-run sur un projet configuré atteint les gardes d écriture et n écrit rien', () => {
    expect(joues['dry-run--import-from-config']).toMatch(/code: 0\n== stdout\n\d+ lots vérifiés, sans perte — rien n'est écrit \(--dry-run\)/);
    expect(joues['dry-run--import-from-config-force']).toMatch(/code: 0\n== stdout\n\d+ lots vérifiés, sans perte — rien n'est écrit/);
    expect(joues['dry-run--import-to-config']).toMatch(/code: 0\n== stdout\n\d+ lots à écrire au format d'origine — rien n'est écrit \(--dry-run\)\ndocs\/plan\/journal\.ndjson : \d+ événements? à ajouter — rien n'est écrit/);
    for (const n of ['dry-run--import-from-config', 'dry-run--import-from-config-force', 'dry-run--import-to-config']) expect(joues[n], n).not.toMatch(/== diff|== fichiers neufs|== hors de/);
  });

  it('R11 — le rejeu tombe sur chaque mutation que la revue r1 laissait passer', async () => {
    const copie = join(tempDir(), 'paquet-mute');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const muter = (fichier: string, avant: string, apres: string) => {
      const f = join(copie, 'dist', fichier);
      const texte = readFileSync(f, 'utf8');
      expect(texte, `${fichier} : ${avant}`).toContain(avant);
      writeFileSync(f, texte.replace(avant, apres));
    };
    muter('hook/hook.js', "const push = installBlock(cwd, 'pre-push');", "const push = { path: '', changed: false, moved: false };");
    muter('session/state.js', "writeFileSync(join(dir, 'next.md'),", "void (join(dir, 'next.md'),");
    muter('cli/lead-commands.js', 'addHold(cadenceHome(), label, minutes, io.now(), repo);', 'void 0;');
    muter('plan/plan-events.js', 'sha: c.sha', 'sha: ([...byLot].flatMap(([, l]) => l).find((x) => x.sha !== c.sha) ?? c).sha');
    muter('config/config-set.js', 'const sha = commitPaths(', "process.env.GIT_AUTHOR_NAME = 'Autre'; const sha = commitPaths(");
    muter('cli/import-commands.js', "const dryRun = !!values['dry-run'];\n    if (!dryRun) {\n        mkdirSync", "const dryRun = !!values['dry-run'];\n    if (true) {\n        mkdirSync");
    const noms = ['ecriture--hook-install', 'ecriture--session-next', 'ecriture--lead-hold', 'lecture--events-json', 'ecriture--config-set', 'dry-run--import-from-config'];
    const mute = await jouer({ pkg: copie, noms });
    expect(Object.keys(mute).sort()).toEqual([...noms].sort());
    for (const n of noms) expect(ecarts({ [n]: joues[n] }, { [n]: mute[n] }), n).toHaveLength(1);
    expect(mute['ecriture--hook-install']).not.toContain('.git/hooks/pre-push');
    expect(mute['ecriture--config-set']).toContain('auteur : Autre <golden@exemple.invalid> 2026-12-01T10:00:00+0000');
  }, borne(6));

  it('R12 — rejeu filtré des aides : un changement de l aide générale reste un écart (lecture--aide rejouée avec elles)', async () => {
    const copie = join(tempDir(), 'paquet-aide');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const cli = join(copie, 'dist', 'cli.js');
    writeFileSync(cli, readFileSync(cli, 'utf8').replace('une méthode de travail qui vit dans le dépôt', 'une méthode de travail mutée'));
    const sortie: string[] = [];
    const io = { out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
    expect(await main(['--rejouer', '--paquet', copie, '--cas', 'aide--cadence-lead-hold'], io)).toBe(1);
    expect(sortie.join('\n')).toMatch(/lecture--aide : ligne \d+\n {2}attendu : cadence — une méthode de travail qui vit[^\n]*\n {2}obtenu {2}: cadence — une méthode de travail mutée/);
    sortie.length = 0;
    expect(await main(['--rejouer', '--paquet', paquet, '--cas', 'aide--cadence-lead-hold'], io)).toBe(0);
    expect(sortie.join('\n')).toContain('sans écart : 2 cas');
  }, borne(1, { rejeux: 2 }));

  // Revue r2 (corrections-L1032-r2.md : constats 2 et 4 Claude, 3 à 5 Codex) : ce que la photographie ou la normalisation laissait passer.
  it('R13 — le rejeu tombe sur chaque mutation de la revue r2 : dossier parent, TMPDIR, nom accentué, échéance à la seconde, saut de ligne final, date de commit', async () => {
    const copie = join(tempDir(), 'paquet-mute-r2');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const muter = (fichier: string, avant: string, apres: string) => {
      const f = join(copie, 'dist', fichier);
      const texte = readFileSync(f, 'utf8');
      expect(texte, `${fichier} : ${avant}`).toContain(avant);
      writeFileSync(f, texte.replace(avant, apres));
    };
    const ecrit = [
      "const fs = process.getBuiltinModule('node:fs');",
      "fs.writeFileSync('cache-suivant.json', '{}\\n');",
      "fs.writeFileSync(process.env.TMPDIR + '/reste.json', '{}\\n');",
      "fs.writeFileSync('projet/é \"x\".txt', 'accent\\n');",
    ].join(' ');
    muter('cli/lead-commands.js', 'export function cmdSuivant(c) {', `export function cmdSuivant(c) { ${ecrit}`);
    muter('registre/registry.js', 'ttlMinutes * 60_000', 'ttlMinutes * 60_000 + 1000');
    muter('session/state.js', ".join('\\n')}\\n`);", ".join('\\n')}`);");
    muter('config/config-set.js', 'const sha = commitPaths(', "process.env.GIT_COMMITTER_DATE = '2026-12-01T10:00:01Z'; const sha = commitPaths(");
    const noms = ['lecture--suivant', 'ecriture--lead-hold', 'ecriture--session-next', 'ecriture--config-set'];
    const mute = await jouer({ pkg: copie, noms });
    for (const n of noms) expect(ecarts({ [n]: joues[n] }, { [n]: mute[n] }), n).toHaveLength(1);
    expect(joues['lecture--suivant']).not.toMatch(/dossier parent\/|TMP\/|fichiers neufs/);
    expect(mute['lecture--suivant']).toContain('--- neuf : dossier parent/cache-suivant.json\n{}\n');
    expect(mute['lecture--suivant']).toContain('--- neuf : TMP/reste.json\n{}\n');
    expect(mute['lecture--suivant']).toContain('== fichiers neufs\n--- neuf : é "x".txt\naccent\n');
    expect(joues['ecriture--lead-hold']).toContain(`{"label":"essai","since":"2026-12-01T10:00:00.000Z","expires":"2026-12-01T11:00:00.000Z"}\n${SANS_SAUT_FINAL}\n`);
    expect(mute['ecriture--lead-hold']).toContain('"since":"2026-12-01T10:00:00.000Z","expires":"2026-12-01T11:00:01.000Z"');
    expect(joues['ecriture--session-next']).toMatch(/- reprendre L1\n$/);
    expect(mute['ecriture--session-next']).toContain(`- reprendre L1\n${SANS_SAUT_FINAL}\n`);
    expect(mute['ecriture--config-set']).toContain('auteur : Golden <golden@exemple.invalid> 2026-12-01T10:00:00+0000 · commit : Golden <golden@exemple.invalid> 2026-12-01T10:00:01+0000');
  }, borne(4));

  it('R14 — rien d effacé : la sortie garde ses lignes vides finales, aucun fichier enregistré n a de blanc en fin de ligne ni d instant masqué', () => {
    expect(joues['lecture--corrections']).toMatch(/\n␤\n$/);
    expect(joues['ecriture--news-build']).toMatch(/^␠␠$/m);
    expect(joues['lecture--session-start']).toContain('{"kind":"start","at":"2026-12-01T10:00:00.000Z"}');
    for (const [n, t] of Object.entries(joues)) {
      expect(t, n).not.toMatch(/[ \t]$/m);
      expect(t, n).not.toContain('<ss.mmm>');
      expect(t.endsWith('\n') && !t.endsWith('\n\n'), n).toBe(true);
    }
  });

  // Revue r3 (corrections-L1032-r3.md, constat 6 Codex) : chaque cas a son dossier jetable ; un `../x` écrit depuis le dossier parent du projet
  // reste au cas, se voit dans son golden et ne change la sortie d'aucun autre cas, dans un ordre comme dans l'autre.
  it('R15 — un dossier par cas : ../cache.json écrit par un cas fait un écart dans SON golden, jamais dans celui d un autre, dans les deux ordres', async () => {
    const copie = join(tempDir(), 'paquet-mute-r3');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const muter = (fichier: string, avant: string, apres: string) => {
      const f = join(copie, 'dist', fichier);
      const texte = readFileSync(f, 'utf8');
      expect(texte, `${fichier} : ${avant}`).toContain(avant);
      writeFileSync(f, texte.replace(avant, apres));
    };
    const fs = "const fs = process.getBuiltinModule('node:fs');";
    muter('cli/lead-commands.js', 'export function cmdSuivant(c) {', `export function cmdSuivant(c) { ${fs} fs.writeFileSync('../cache.json', '{}\\n');`);
    muter('cli/lead-commands.js', 'export function cmdLead(c) {', `export function cmdLead(c) { ${fs} if (fs.existsSync('../cache.json')) process.stdout.write('cache vu\\n');`);
    const noms = ['lecture--suivant', 'lecture--lead-tour'];
    for (const ordre of [undefined, 'inverse'] as const) {
      const mute = await jouer({ pkg: copie, noms, ordre, paralleles: 1 });
      expect(ecarts({ 'lecture--suivant': joues['lecture--suivant'] }, { 'lecture--suivant': mute['lecture--suivant'] }), ordre).toHaveLength(1);
      expect(mute['lecture--suivant'], ordre).toContain('--- neuf : dossier du cas/cache.json\n{}\n');
      expect(mute['lecture--lead-tour'], ordre).toBe(joues['lecture--lead-tour']);
    }
    expect(joues['lecture--suivant']).not.toContain('dossier du cas/');
  }, borne(2, { rejeux: 2, paralleles: 1 }));

  // Revue r4 (corrections-L1032-r4.md, constat 3 Codex) : env/ du cas n'est plus exclu en bloc, et toute écriture hors de la racine du cas (la
  // racine commune des cas, la racine d'un autre cas, le paquet) est un écart, quel que soit l'ordre, jamais enregistrable.
  it('R16 — écritures hors de l arbre visibles : ../env/cache.json dans le golden du cas, ../../cache-global.json et la racine d un autre cas en écart hors des cas', async () => {
    const copie = join(tempDir(), 'paquet-mute-r4');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const muter = (fichier: string, avant: string, apres: string) => {
      const f = join(copie, 'dist', fichier);
      const texte = readFileSync(f, 'utf8');
      expect(texte, `${fichier} : ${avant}`).toContain(avant);
      writeFileSync(f, texte.replace(avant, apres));
    };
    const fs = "const fs = process.getBuiltinModule('node:fs');";
    const ecrit = [
      "fs.writeFileSync('../env/cache.json', '{}\\n');",
      "fs.writeFileSync('../../cache-global.json', '{}\\n');",
      "fs.mkdirSync('../../cas-lecture--lead-tour', { recursive: true }); fs.writeFileSync('../../cas-lecture--lead-tour/x.json', '{}\\n');",
    ].join(' ');
    muter('cli/lead-commands.js', 'export function cmdSuivant(c) {', `export function cmdSuivant(c) { ${fs} ${ecrit}`);
    const noms = ['lecture--suivant', 'lecture--lead-tour'];
    for (const ordre of [undefined, 'inverse'] as const) {
      const mute = await jouer({ pkg: copie, noms, ordre, paralleles: 1 });
      expect(mute['lecture--suivant'], ordre).toContain('--- neuf : dossier du cas/env/cache.json\n{}\n');
      expect(mute[HORS_DES_CAS], ordre).toContain('<RACINE>/cache-global.json');
      expect(mute[HORS_DES_CAS], ordre).toContain('cas-lecture--lead-tour/x.json');
      const e = ecarts({ 'lecture--suivant': joues['lecture--suivant'], 'lecture--lead-tour': joues['lecture--lead-tour'] }, mute);
      expect(e.find((l) => l.startsWith(HORS_DES_CAS)), ordre).toContain('cache-global.json');
      expect(bilanEnregistrement(mute).code, ordre).toBe(1);
    }
    expect(joues[HORS_DES_CAS]).toBeUndefined();
    expect(bilanEnregistrement(joues).code).toBe(0);
    const sortie: string[] = [];
    const io = { out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
    expect(await main(['--rejouer', '--paquet', copie, '--cas', 'lecture--suivant'], io)).toBe(1);
    expect(sortie.join('\n')).toContain('cache-global.json');
  }, borne(2, { rejeux: 3, paralleles: 1 }));

  // L1270 : un cas qui ne rend jamais la main est tué à son délai et son écart le nomme (code SIGKILL) ; c'est ce qui borne un rejeu, pas l'horloge du test.
  it('R17 — un cas bloqué : tué à son délai, son écart le nomme et dit SIGKILL', async () => {
    const copie = join(tempDir(), 'paquet-bloque');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const bin = join(copie, 'bin', 'cadence.js'), avant = readFileSync(bin, 'utf8');
    writeFileSync(bin, avant.replace(/^(#![^\n]*\n)?/, (l) => `${l}if (process.argv.includes('inexistant')) setInterval(() => {}, 1 << 30);\n`));
    const mute = await jouer({ pkg: copie, noms: ['lecture--outil-inconnu'], delaiCas: 2_000 });
    const e = ecarts({ 'lecture--outil-inconnu': joues['lecture--outil-inconnu'] }, mute);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatch(/^lecture--outil-inconnu : /);
    expect(mute['lecture--outil-inconnu']).toContain('code: SIGKILL');
  }, borne(1));

  it('R18 — un cas dont le processus est tué mais dont la sortie reste ouverte (un petit-enfant la garde) : le rejeu s arrête en le nommant', async () => {
    const copie = join(tempDir(), 'paquet-orphelin'), pidf = join(tempDir(), 'petit-enfant.pid');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const bin = join(copie, 'bin', 'cadence.js'), avant = readFileSync(bin, 'utf8');
    const orphelin = `if (process.argv.includes('inexistant')) { const { spawn } = await import('node:child_process'); const { writeFileSync } = await import('node:fs');`
      + ` const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'inherit', detached: true });`
      + ` writeFileSync(${JSON.stringify(pidf)}, String(g.pid)); g.unref(); setInterval(() => {}, 1 << 30); }\n`;
    writeFileSync(bin, avant.replace(/^(#![^\n]*\n)?/, (l) => `${l}${orphelin}`));
    // pas un finally : un test qui dépasse son délai (la veille cassée) ne le jouerait jamais, et laisserait le petit-enfant vivre
    onTestFinished(() => { try { process.kill(Number(readFileSync(pidf, 'utf8')), 'SIGKILL'); } catch { /* déjà parti */ } });
    // le processus du cas est tué à 2 s ; le petit-enfant garde sa sortie : sans la veille, le rejeu attendrait sans fin
    await expect(jouer({ pkg: copie, noms: ['lecture--outil-inconnu'], delaiCas: 2_000 }))
      .rejects.toThrow('golden master : aucun cas fini depuis 4 s, en cours : lecture--outil-inconnu');
  }, borne(1));
});

describe('L1032 — comparaison, normalisation et usage du script', () => {
  it('ecarts : identique, différent, manquant, en trop', () => {
    expect(ecarts({ a: 'x\ny\n' }, { a: 'x\ny\n' })).toEqual([]);
    expect(ecarts({ a: 'x\ny\n' }, { a: 'x\nz\n' })).toEqual(['a : ligne 2\n  attendu : y\n  obtenu  : z']);
    expect(ecarts({ a: 'x\n' }, {})).toEqual(['a : enregistré, plus joué']);
    expect(ecarts({}, { b: 'x\n' })).toEqual(['b : joué, jamais enregistré']);
    expect(ecarts({ a: 'x' }, { a: 'x\ny' })[0]).toBe('a : ligne 2\n  attendu : (fin)\n  obtenu  : y');
  });

  it('bilanRejeu : code 0 sans écart, 1 avec écart et le geste pour réenregistrer', () => {
    expect(bilanRejeu({ a: 'x' }, { a: 'x' }, '1 s')).toEqual({ code: 0, texte: 'golden master rejoué sans écart : 1 cas (1 s)' });
    const r = bilanRejeu({ a: 'x' }, { a: 'y' }, '1 s');
    expect(r.code).toBe(1);
    expect(r.texte).toContain('1 écart(s) sur 1 cas');
    expect(r.texte).toContain('node scripts/golden-master.mjs --enregistrer');
  });

  it('normaliser : chemins, sha, durées et version remplacés ; « s\'il », « 30 jours » et une version voisine intacts', () => {
    const ctx = { racine: '/tmp/golden-x', pkg: '/tmp/golden-x/paquet', version: '3.0.0' };
    expect(normaliser('/tmp/golden-x/paquet/bin et /tmp/golden-x/cas', ctx)).toBe('<PAQUET>/bin et <RACINE>/cas');
    // Revue r4 : un hexadécimal n'est masqué que s'il nomme un objet du dépôt du cas (`objets`).
    const objets = ['0123abc000000000000000000000000000000000', '0123456789abcdef0123456789abcdef01234567'];
    expect(normaliser('commit 0123abc et 0123456789abcdef0123456789abcdef01234567', { ...ctx, objets })).toBe('commit <sha> et <sha>');
    expect(normaliser('commit 0123abc et 0123456789abcdef0123456789abcdef01234567', ctx)).toBe('commit 0123abc et 0123456789abcdef0123456789abcdef01234567');
    expect(normaliser('en 12 ms, puis 3,5 s et 7s', ctx)).toBe('en <durée>, puis <durée> et <durée>');
    expect(normaliser("code 1 s'il y a des écarts, 30 jours, abcdef", ctx)).toBe("code 1 s'il y a des écarts, 30 jours, abcdef");
    expect(normaliser('cadence 3.0.0 (fixture 1.2.3)', ctx)).toBe('cadence <version> (fixture 1.2.3)');
  });

  it('main : usage refusé avec le code 2, sans rien jouer', async () => {
    const sortie: string[] = [];
    const io = { out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
    expect(await main([], io)).toBe(2);
    expect(await main(['--enregistrer', '--rejouer'], io)).toBe(2);
    expect(await main(['--enregistrer', '--cas', 'aide'], io)).toBe(2);
    expect(await main(['--rejouer', '--inconnue'], io)).toBe(2);
    expect(await main(['--rejouer', '--paquet', tempDir()], io)).toBe(2);
    expect(sortie.join('\n')).toContain('bin/cadence.js introuvable');
    expect(sortie.join('\n')).toContain('usage : node scripts/golden-master.mjs');
  });

  it('horloge figée : new Date() et Date.now() partent de GOLDEN_INSTANT, une date explicite reste la sienne ; sans instant, l horloge réelle', () => {
    const horloge = join(racine, 'scripts', 'golden-master-horloge.mjs');
    const code = 'console.log(new Date().toISOString().slice(0,16), new Date(Date.now()).getUTCFullYear(), new Date(0).toISOString())';
    const lancer = (env: NodeJS.ProcessEnv) => execFileSync(process.execPath, [`--import=${horloge}`, '-e', code], { env, encoding: 'utf8' }).trim();
    expect(lancer({ ...process.env, GOLDEN_INSTANT: '2030-05-06T07:08:00Z' })).toBe('2030-05-06T07:08 2030 1970-01-01T00:00:00.000Z');
    expect(lancer({ ...process.env, GOLDEN_INSTANT: '' }).slice(0, 4)).toBe(String(new Date().getUTCFullYear()));
  });

  // Revue r2 (constat 4 Codex) : l'horloge ne bouge pas pendant un cas, un instant écrit se compare donc à la milliseconde, sans masque.
  it('horloge figée : exacte à la milliseconde tant que le pas (une minute, le délai d un cas) n est pas écoulé, puis elle avance par pas entiers', () => {
    const horloge = join(racine, 'scripts', 'golden-master-horloge.mjs');
    const code = 'const a = new Date().toISOString(); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120); console.log(a, Date.now() - Date.parse(a))';
    const lancer = (env: NodeJS.ProcessEnv) => execFileSync(process.execPath, [`--import=${horloge}`, '-e', code], { env, encoding: 'utf8' }).trim();
    expect(lancer({ ...process.env, GOLDEN_INSTANT: '2030-05-06T07:08:00Z', GOLDEN_PAS: '' })).toBe('2030-05-06T07:08:00.000Z 0');
    const [instant, ecoule] = lancer({ ...process.env, GOLDEN_INSTANT: '2030-05-06T07:08:00Z', GOLDEN_PAS: '40' }).split(' ');
    expect(instant).toBe('2030-05-06T07:08:00.000Z');
    expect(Number(ecoule)).toBeGreaterThanOrEqual(80);
    expect(Number(ecoule) % 40).toBe(0);
  });

  // Une barre oblique inverse n'est pas essayée : le chargeur ESM de Node refuse tout module dont le chemin en contient une (ce script compris).
  it('NODE_OPTIONS : l horloge se charge depuis un chemin qui contient une espace, un guillemet, # ou %', () => {
    for (const nom of ['work tree', 'un "x" et y', "l'a #1 %20"]) {
      const dir = join(tempDir(), nom);
      mkdirSync(dir);
      const horloge = join(dir, 'horloge.mjs');
      copyFileSync(join(racine, 'scripts', 'golden-master-horloge.mjs'), horloge);
      const env = { ...process.env, NODE_OPTIONS: optionsNode(horloge), GOLDEN_INSTANT: '2030-05-06T07:08:00Z' };
      expect(execFileSync(process.execPath, ['-e', 'console.log(new Date().getUTCFullYear())'], { env, encoding: 'utf8' }).trim(), nom).toBe('2030');
    }
  });

  it('PATH réduit : un outil absent du PATH de l appelant est un refus nommé ; la doc de mesure nomme chaque outil lié', () => {
    const bin = tempDir();
    for (const o of OUTILS.filter((o) => o !== 'uname' && o !== 'node')) {
      writeFileSync(join(bin, o), '#!/bin/sh\n');
      chmodSync(join(bin, o), 0o755);
    }
    expect(() => cheminReduit(tempDir(), bin)).toThrow(/outil introuvable dans le PATH : uname/);
    writeFileSync(join(bin, 'uname'), '#!/bin/sh\n');
    chmodSync(join(bin, 'uname'), 0o755);
    expect(readdirSync(cheminReduit(tempDir(), bin)).sort()).toEqual([...OUTILS].sort());
    const doc = readFileSync(join(racine, 'docs', 'mesures', 'golden-master-l1032.md'), 'utf8');
    for (const o of OUTILS) expect(doc, o).toContain(`\`${o}\``);
    expect(doc).not.toMatch(/réduit à node, git et sh/);
  });

  it('hors de l arbre : refs, hooks, .git/cadence, HOME, fichiers ignorés ; neuf, modifié, retiré ; avec les commits nommés', () => {
    const projet = gitRepo();
    const home = tempDir();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, encoding: 'utf8' }).trim();
    writeFileSync(join(projet, '.gitignore'), 'cache/\n');
    writeFileSync(join(projet, 'a.txt'), 'a\n');
    g('add', '-A');
    g('commit', '-qm', 'premier');
    writeFileSync(join(projet, 'a.txt'), 'b\n');
    g('commit', '-qam', 'second');
    mkdirSync(join(home, '.cadence'));
    writeFileSync(join(home, '.cadence', 'garde.json'), '{}\n');
    writeFileSync(join(home, '.cadence', 'retire.json'), '{}\n');
    const zones = { projet, home };
    const avant = photographier(zones);
    expect(ecartsHorsArbre(avant, photographier(zones))).toBe('');
    g('tag', 'v1', 'HEAD~1');
    writeFileSync(join(projet, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(projet, '.git', 'hooks', 'pre-push'), 0o755);
    mkdirSync(join(projet, '.git', 'cadence'));
    writeFileSync(join(projet, '.git', 'cadence', 'next.md'), '# 2026-12-01\n');
    writeFileSync(join(home, '.cadence', 'garde.json'), '{"x":1}\n');
    execFileSync('rm', [join(home, '.cadence', 'retire.json')]);
    mkdirSync(join(projet, 'cache'));
    writeFileSync(join(projet, 'cache', 'c.txt'), 'ignoré\n');
    const texte = ecartsHorsArbre(avant, photographier(zones));
    const commits = etiquettesCommits(projet, process.env);
    expect(commits.map(([, l]) => l)).toEqual(['<commit 1>', '<commit 2>']);
    const n = normaliser(texte, { racine: '/nulle-part', pkg: '/nulle-part/p', commits });
    expect(n).toContain('== refs\n+ refs/tags/v1 <commit 1>');
    expect(n).not.toContain('refs/heads/main');
    expect(n).toContain('--- neuf : .git/hooks/pre-push (exécutable)\n#!/bin/sh\nexit 0');
    expect(n).toContain('--- neuf : .git/cadence/next.md\n# 2026-12-01');
    expect(n).toContain('--- modifié : HOME/.cadence/garde.json\n{"x":1}');
    expect(n).toContain('--- retiré : HOME/.cadence/retire.json');
    expect(n).toContain('--- neuf : projet ignoré/cache/c.txt\nignoré');
    expect(n).not.toContain('garde.json\n{}');
  });

  // Revue r4 (corrections-L1032-r4.md, constat 4 Codex) : l'index et le contenu de chaque commit sont enregistrés.
  it('index et contenu des commits : MM a.txt apparaît ; deux historiques de même message mais de contenus différents se distinguent', () => {
    const base = () => {
      const projet = gitRepo();
      const env = { ...process.env, GIT_COMMITTER_DATE: INSTANT, GIT_AUTHOR_DATE: INSTANT };
      const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
      writeFileSync(join(projet, 'a.txt'), 'a\n');
      g('add', '-A');
      g('commit', '-qm', 'base');
      g('tag', 'golden-base');
      return { projet, env, g };
    };
    // Contenu distinct puis supprimé : même sujet, même diff final (vide), seul le contenu du premier commit diffère.
    const historique = (contenu: string) => {
      const { projet, env, g } = base();
      writeFileSync(join(projet, 'x.txt'), contenu);
      g('add', '-A');
      g('commit', '-qm', 'ajoute x');
      g('rm', '-q', 'x.txt');
      g('commit', '-qm', 'retire x');
      return etatGit(projet, env);
    };
    const [un, deux] = [historique('A\n'), historique('B\n')];
    expect(un).not.toContain('== diff');
    expect(un).toMatch(/: ajoute x\ncontenu : [\w-]{22}\n/);
    expect(un).not.toBe(deux);
    expect(historique('A\n')).toBe(un);
    // b indexé, a rétabli dans l'arbre : aucun diff depuis la base, mais l'index diffère.
    const { projet, env, g } = base();
    const propre = etatGit(projet, env);
    expect(propre).toBe('');
    writeFileSync(join(projet, 'a.txt'), 'b\n');
    g('add', 'a.txt');
    writeFileSync(join(projet, 'a.txt'), 'a\n');
    const indexe = etatGit(projet, env);
    expect(indexe).toContain('== status\nMM a.txt');
    expect(indexe).not.toContain('== diff');
  });

  // Revue r4 (corrections-L1032-r4.md, constat 5 Codex) : seuls les sha du dépôt du cas sont masqués ; un nombre hexadécimal écrit par la commande reste.
  it('normaliser : un hexadécimal qui n est pas un objet du dépôt du cas reste tel quel ; un objet (abrégé ou entier) devient <sha>', () => {
    const projet = gitRepo();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, encoding: 'utf8' }).trim();
    writeFileSync(join(projet, 'a.txt'), 'a\n');
    g('add', '-A');
    g('commit', '-qm', 'premier');
    const blob = g('rev-parse', 'HEAD:a.txt');
    const arbre = g('rev-parse', 'HEAD^{tree}');
    const commit = g('rev-parse', 'HEAD');
    const objets = objetsDuDepot(projet, process.env);
    expect(objets).toEqual(expect.arrayContaining([blob, arbre, commit]));
    const ctx = { racine: '/r', pkg: '/r/p', commits: etiquettesCommits(projet, process.env), objets };
    expect(normaliser('count=1234567', ctx)).not.toBe(normaliser('count=2345678', ctx));
    expect(normaliser('count=1234567 abcdef0 0123456789abcdef0123456789abcdef01234567', ctx)).toBe('count=1234567 abcdef0 0123456789abcdef0123456789abcdef01234567');
    expect(normaliser(`index ${blob.slice(0, 7)}..${arbre.slice(0, 9)} ${blob}`, ctx)).toBe('index <sha>..<sha> <sha>');
    expect(normaliser(`${commit.slice(0, 7)} ${commit}`, ctx)).toBe('<commit 1> <commit 1>');
    // Sans objets connus, rien n'est masqué.
    expect(normaliser(blob, { racine: '/r', pkg: '/r/p' })).toBe(blob);
  });

  it('normaliser : un sha de commit connu devient son étiquette (abrégé ou entier), un autre objet du dépôt <sha>, un hexadécimal étranger reste', () => {
    const a = '1111111111111111111111111111111111111111';
    const b = '2222222aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const objets = [a, b, 'abcdef0bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'];
    const ctx = { racine: '/r', pkg: '/r/p', commits: [[a, '<commit 1>'], [b, '<commit 2>']] as [string, string][], objets };
    expect(normaliser(`${a} 2222222 abcdef0 2222222aaaa abcdef1`, ctx)).toBe('<commit 1> <commit 2> <sha> <commit 2> abcdef1');
    // Revue r2 : un instant n'est plus masqué (l'horloge figée ne bouge pas pendant un cas) ; trente secondes de plus restent trente secondes de plus.
    const instants = '{"since":"2026-12-01T10:00:01.063Z","at":"2026-12-01T11:00:30.999+01:00"} 2026-12-01T09:00Z 10:00:05';
    expect(normaliser(instants, ctx)).toBe(instants);
  });

  it('exact : saut de ligne final retiré, son absence dite, lignes vides finales visibles, texte vide dit ; blancsVisibles : fin de ligne seulement', () => {
    expect(exact('a\nb\n')).toBe('a\nb');
    expect(exact('a\nb')).toBe(`a\nb\n${SANS_SAUT_FINAL}`);
    expect(exact('a\n\n\n')).toBe('a\n␤\n␤');
    expect(exact('a\n\nb\n')).toBe('a\n\nb');
    expect(exact('\n')).toBe('␤');
    expect(exact('')).toBe(VIDE);
    expect(new Set(['a\n', 'a', 'a\n\n', '', '\n'].map(exact)).size).toBe(5);
    expect(blancsVisibles('a  \n b\t\nc d\n \n')).toBe('a␠␠\n b␉\nc d\n␠\n');
  });

  // Revue r3 (corrections-L1032-r3.md, constat 1 Claude) : les dates git ne dépendent pas de la version de git (2.43 écrit `+00:00`, 2.53 `Z`).
  it('dates git : format explicite (aucun %aI, %cI ni iso-strict), heure et fuseau d origine gardés', () => {
    const source = readFileSync(join(racine, 'scripts', 'golden-master.mjs'), 'utf8');
    expect(source).not.toMatch(/%[ac]I|iso-strict|%\(taggerdate\)/);
    expect(DATE_GIT).toBe('%Y-%m-%dT%H:%M:%S%z');
    const projet = gitRepo();
    const env = { ...process.env, GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T11:30:05+01:00' };
    const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
    g('commit', '-q', '--allow-empty', '-m', 'base');
    g('tag', 'golden-base');
    g('commit', '-q', '--allow-empty', '-m', 'suivant');
    expect(etatGit(projet, env)).toMatch(/\nauteur : Test <test@example\.com> 2026-12-01T10:00:00\+0000 · commit : Test <test@example\.com> 2026-12-01T11:30:05\+0100\n/);
    g('tag', '-a', 'v1', '-m', 'publication');
    const tag = photographier({ projet, env }).fichiers['tag annoté/refs/tags/v1'].texte;
    expect(tag).toContain('tagger : Test <test@example.com> 2026-12-01T11:30:05+0100\n');
  });

  // Revue r3 (constat 5 Codex) : quatre contenus distincts que le golden confondait ont désormais des rendus distincts.
  it('rendu : ligne vide finale ≠ signe ␤ écrit, espace final ≠ signe ␠ écrit, texte vide ≠ « ␄ vide » écrit, saut final absent ≠ sa mention écrite', () => {
    expect(rendu('a\n\n')).not.toBe(rendu('a\n␤\n'));
    expect(rendu('a \n')).not.toBe(rendu('a␠\n'));
    expect(rendu('a\t\n')).not.toBe(rendu('a␉\n'));
    expect(rendu('')).not.toBe(rendu(`${VIDE}\n`));
    expect(rendu('a')).not.toBe(rendu(`a\n${SANS_SAUT_FINAL}\n`));
    expect(rendu('␛␤\n')).not.toBe(rendu('␤\n'));
    expect(rendu('a\n\n')).toBe('a\n␤');
    expect(rendu('a␠ \n')).toBe('a␛␠␠');
    const contenus = ['a\n\n', 'a\n␤\n', 'a \n', 'a␠\n', 'a', 'a\n', '', '\n', `${VIDE}\n`, '␛\n', '␛␛\n', `a\n${SANS_SAUT_FINAL}\n`, `a\n${SANS_SAUT_FINAL}`];
    expect(new Set(contenus.map(rendu)).size).toBe(contenus.length);
    for (const r of contenus.map(rendu)) expect(r).not.toMatch(/[ \t]$/m);
  });

  it('diff : l espace final de la dernière ligne reste, deux binaires différents de même taille se distinguent (taille et empreinte du contenu)', () => {
    const etat = (contenu: string | Buffer, fichier = 'a.txt') => {
      const projet = gitRepo();
      const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, encoding: 'utf8' });
      writeFileSync(join(projet, fichier), Buffer.from([1, 0, 2]));
      writeFileSync(join(projet, 'a.txt'), 'a\n');
      g('add', '-A');
      g('commit', '-qm', 'base');
      g('tag', 'golden-base');
      writeFileSync(join(projet, fichier), contenu);
      const n = normaliser(etatGit(projet, process.env), { racine: '/nulle-part', pkg: '/nulle-part/p' });
      expect(n).not.toMatch(/[ \t]$/m);
      return n;
    };
    expect(etat('b \n')).not.toBe(etat('b\n'));
    expect(etat('b \n')).toMatch(/\n\+b␠$/);
    const [un, deux] = [Buffer.from([0, 1, 2, 3]), Buffer.from([0, 1, 2, 4])].map((b) => etat(b, 'x.bin'));
    expect(un).not.toBe(deux);
    expect(un).toMatch(/--- binaire : x\.bin \(binaire, 4 octets, empreinte [\w-]{22}\)/);
    // Un binaire non suivi (fichier neuf) et un binaire photographié hors de l'arbre : même rendu, jamais lu comme du texte.
    expect(fichierNeuf('x.bin', { binaire: 'binaire, 2 octets, empreinte E', exec: false })).toBe('--- neuf : x.bin (binaire, 2 octets, empreinte E)');
    expect(fichierNeuf('l', { lien: 'cible', exec: false })).toBe('--- neuf : l (lien vers cible)');
    expect(fichierNeuf('t', { texte: '-> cible\n', exec: false })).toBe('--- neuf : t\n-> cible');
    const projet = gitRepo();
    writeFileSync(join(projet, '.gitignore'), 'cache/\n');
    mkdirSync(join(projet, 'cache'));
    const avant = photographier({ projet });
    writeFileSync(join(projet, 'cache', 'b.bin'), Buffer.from([0, 9]));
    const b1 = ecartsHorsArbre(avant, photographier({ projet }));
    writeFileSync(join(projet, 'cache', 'b.bin'), Buffer.from([0, 8]));
    const b2 = ecartsHorsArbre(avant, photographier({ projet }));
    expect(b1).toMatch(/--- neuf : projet ignoré\/cache\/b\.bin \(binaire, 2 octets, empreinte [\w-]{22}\)$/);
    expect(b1).not.toBe(b2);
  });

  // Revue r3 (constat mineur Claude) : l'horloge figée ne bouge pas avant que le cas ait été tué à son délai.
  it('horloge figée : son pas est dix fois le délai d un cas, le même par défaut et dans l environnement des cas', () => {
    expect(PAS_HORLOGE).toBeGreaterThanOrEqual(10 * DELAI_CAS);
    expect(PAS_DEFAUT).toBe(PAS_HORLOGE);
    expect(readFileSync(join(racine, 'scripts', 'golden-master.mjs'), 'utf8')).toContain('GOLDEN_PAS: String(PAS_HORLOGE)');
  });

  it('hors de l arbre, revue r2 : TMPDIR, dossier parent (projet exclu), noms ignorés avec accent ou guillemet, contenu d un tag annoté', () => {
    const parent = tempDir();
    const tmp = tempDir();
    const projet = gitRepo(parent);
    const env = { ...process.env, GIT_COMMITTER_DATE: INSTANT, GIT_AUTHOR_DATE: INSTANT };
    const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' }).trim();
    writeFileSync(join(projet, '.gitignore'), 'cache/\n');
    writeFileSync(join(projet, 'a.txt'), 'a\n');
    g('add', '-A');
    g('commit', '-qm', 'premier');
    const zones = { projet, tmp, parent, env };
    const avant = photographier(zones);
    expect(ecartsHorsArbre(avant, photographier(zones))).toBe('');
    writeFileSync(join(tmp, 'reste.json'), '{}\n');
    writeFileSync(join(parent, 'cadence.yaml'), 'porte: {}\n');
    writeFileSync(join(projet, 'suivi-non-ignore.txt'), 'x\n');
    mkdirSync(join(projet, 'cache'));
    for (const n of ['a.txt', 'é.txt', 'a"b.txt']) writeFileSync(join(projet, 'cache', n), `${n}\n`);
    const ctx = { racine: '/nulle-part', pkg: '/nulle-part/p', commits: etiquettesCommits(projet, env), objets: [] as string[] };
    const texte = normaliser(ecartsHorsArbre(avant, photographier(zones)), ctx);
    expect(texte).toContain('--- neuf : TMP/reste.json\n{}');
    expect(texte).toContain('--- neuf : dossier parent/cadence.yaml\nporte: {}');
    for (const n of ['a.txt', 'é.txt', 'a"b.txt']) expect(texte, n).toContain(`--- neuf : projet ignoré/cache/${n}\n${n}`);
    expect(texte).not.toContain('suivi-non-ignore');
    expect(texte).not.toContain('dossier parent/depot');
    expect(ecartsHorsArbre(avant, photographier({ projet, env }))).not.toMatch(/TMP\/|dossier parent\//);

    const tag = (message: string) => {
      g('tag', '-f', '-a', 'v1', '-m', message);
      return photographier(zones);
    };
    const un = tag('première publication');
    ctx.objets = objetsDuDepot(projet, env);
    const deux = tag('seconde publication');
    const rendu = (apres: typeof un) => normaliser(ecartsHorsArbre(avant, apres), ctx);
    expect(rendu(un)).toContain('+ refs/tags/v1 <sha> ^<commit 1>');
    expect(rendu(un)).toMatch(/--- neuf : tag annoté\/refs\/tags\/v1\ncible : <commit 1> \(commit\)\ntagger : Test <test@example\.com> 2026-12-01T10:00:00\+0000\n\npremière publication\n/);
    expect(rendu(un)).not.toBe(rendu(deux));
    expect(normaliser(ecartsHorsArbre(un, deux), ctx)).toContain('--- modifié : tag annoté/refs/tags/v1\n');
    const plusTard = { ...env, GIT_COMMITTER_DATE: '2026-12-01T10:00:30Z' };
    execFileSync('git', ['tag', '-f', '-a', 'v1', '-m', 'seconde publication'], { cwd: projet, env: plusTard });
    expect(rendu(photographier(zones))).toContain('2026-12-01T10:00:30+0000\n\nseconde publication');
    g('tag', '-f', 'v1');
    expect(normaliser(ecartsHorsArbre(un, photographier(zones)), ctx)).toContain('--- retiré : tag annoté/refs/tags/v1');
  });
});
