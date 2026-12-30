// L1061, revue du 11-12 (cadence-L1061.md, second avis compris) :
// (M1) Ctrl-C pendant le script d'installation d'une dépendance : npm attrape SIGINT, écrit « npm error signal SIGINT » et sort en code 1, sans signal ;
//      le garde de npm ci (scripts/npm-ci-garde.mjs), qui a reçu le signal, le dit : « interrompu », jamais « a échoué », et CADENCE_PORTE_ENV=jouer
//      ne lance ni ne reprend la session ;
// (C2) le lanceur tué seul : son npm ci est arrêté par le garde, et qui arrive ensuite attend la fin de ce garde avant de toucher au dossier ;
// (C5) --liste : un état « en-cours » sans porteur est relu avant d'être dit interrompu ;
// (C6) nvm : chaque ensemble d'une engines.node « a || b || c » donne une version candidate ;
// (m1) la salle ne propose plus --reponse pour un run arrêté avant toute session.
import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { environnementPerime, marqueGarde, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { demarrerOuRefuser, etatFrais, gesteSansSession, perimeALaReprise, perimeAuLancement, refusTenuSansSession } from '../scripts/environnement-run.mjs';
import { runDeEtat, statutDuRun, type EtatBrut } from '../src/salle/salle-etapes.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const GARDE = fileURLToPath(new URL('../scripts/npm-ci-garde.mjs', import.meta.url));
const verrou = (deps: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, '*'])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });
const installe = (d: string, nom: string, v: string) => { mkdirSync(join(d, 'node_modules', nom), { recursive: true }); writeFileSync(join(d, 'node_modules', nom, 'package.json'), JSON.stringify({ name: nom, version: v })); };

/** Monorepo : la racine installe yaml 2.8.2 ; frontend, sans node_modules, verrouille yaml 2.9.0 : npm ci y est joué. */
function monorepo(): { racine: string; front: string } {
  const racine = tempDir(), front = join(racine, 'frontend');
  writeFileSync(join(racine, 'package-lock.json'), verrou({ yaml: '2.8.2' }));
  installe(racine, 'yaml', '2.8.2');
  mkdirSync(front);
  writeFileSync(join(front, 'package-lock.json'), verrou({ yaml: '2.9.0' }));
  return { racine, front };
}

/** Un faux npm sur le PATH ; rend l'environnement qui le trouve. */
function fauxNpm(script: string): Record<string, string | undefined> {
  const bin = tempDir();
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, 'npm'), 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
}

/**
 * Le npm de la mesure du relecteur : pendant le script d'installation, il attrape SIGINT, écrit « npm error signal SIGINT » et sort en code 1.
 * Le Ctrl-C est simulé par un SIGINT au garde ($PPID), qui est dans le groupe du lanceur ; npm, dans son propre groupe, le reçoit du garde.
 */
const NPM_QUI_ATTRAPE = 'trap \'echo "npm error signal SIGINT" >&2; exit 1\' INT\nmkdir -p node_modules && touch node_modules/partiel\nkill -INT $PPID\nsleep 5 &\nwait $!';

const attendre = async (quoi: () => boolean, ms: number, sinon: string) => {
  for (const fin = Date.now() + ms; !quoi(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > fin) throw new Error(sinon);
};
const fin = (p: ReturnType<typeof spawn>) => new Promise<{ code: number | null; sig: NodeJS.Signals | null; err: string }>((f) => {
  let err = '';
  p.stderr?.on('data', (d) => { err += String(d); });
  p.on('close', (code, sig) => f({ code, sig, err }));
});

describe('L1061 (M1) : npm qui attrape SIGINT et sort en code 1 est « interrompu », pas « a échoué »', () => {
  it('au lancement ou à la reprise (nodeDAbord) : cause « interrompu », la ligne de npm gardée, installation partielle retirée', () => {
    const { racine, front } = monorepo(), lignes: string[] = [];
    const r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, out: (l) => lignes.push(l), env: fauxNpm(NPM_QUI_ATTRAPE) });
    expect(r.problemes[0]).toMatchObject({ interrompu: true });
    expect(r.problemes[0].probleme).toContain('npm ci interrompu dans frontend (code 130');
    expect(r.problemes[0].probleme).not.toContain('a échoué');
    expect(r.problemes[0].probleme).toContain('npm error signal SIGINT'); // ce que npm a dit reste lisible
    expect(r.problemes[0].probleme).toContain('npm ci interrompu (SIGINT)');
    expect(lignes[0]).toMatch(/^q : npm ci interrompu dans frontend \(code 130/);
    expect(existsSync(join(front, 'node_modules'))).toBe(false);
    expect(existsSync(marqueGarde(front))).toBe(false); // le garde retire sa marque
  });

  it('le même npm sans signal (code 1, même ligne écrite) reste un échec : le garde juge le signal reçu, pas le texte', () => {
    const { racine } = monorepo();
    const r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, env: fauxNpm('echo "npm error signal SIGINT" >&2; exit 1') });
    expect(r.problemes[0].interrompu).toBeUndefined();
    expect(r.problemes[0].probleme).toContain('npm ci a échoué dans frontend (code 1');
  });

  it('CADENCE_PORTE_ENV=jouer ou non, au lancement : refusé « interrompu », geste « relancer », aucune session', () => {
    for (const jouer of [true, false]) {
      const { racine } = monorepo(), dits: string[] = [];
      const e: Record<string, unknown> = { id: '20261211-1', worktree: racine, repo: racine };
      const refus = perimeAuLancement(e as never, (l) => dits.push(l), { ...fauxNpm(NPM_QUI_ATTRAPE), ...(jouer ? { CADENCE_PORTE_ENV: 'jouer' } : {}) });
      expect(refus, `jouer=${jouer} : ${dits.join('\n')}`).toContain('cadence run 20261211-1 (lancement) : npm ci interrompu pendant la vérification de l\'environnement : aucune session lancée (0 $), worktree et branche retirés :');
      expect(refus).toContain('  ensuite : relance la même commande cadence run');
      expect(e.interrompu_au_lancement).toBe(true);
      expect(dits.join('\n')).not.toContain('session lancée quand même');
    }
  });

  it('CADENCE_PORTE_ENV=jouer ou non, à la reprise : refusé « interrompu », la même reprise à rejouer, pas « reprise quand même »', () => {
    for (const jouer of [true, false]) {
      const { racine } = monorepo(), dits: string[] = [];
      const e: Record<string, unknown> = { id: '20261211-2', etat: 'environnement-perime', worktree: racine };
      const refus = perimeALaReprise(e as never, (l) => dits.push(l), 'reprends', { ...fauxNpm(NPM_QUI_ATTRAPE), ...(jouer ? { CADENCE_PORTE_ENV: 'jouer' } : {}) });
      expect(refus, `jouer=${jouer} : ${dits.join('\n')}`).toContain('cadence run 20261211-2 (reprise) : npm ci interrompu pendant la vérification de l\'environnement : aucune session lancée (0 $), le run reste environnement-perime :');
      expect(refus).toContain("  ensuite, la même reprise : cadence run --reponse 20261211-2 'reprends'");
      expect(dits.join('\n')).not.toContain('session reprise quand même');
    }
  });
});

describe('L1061 : le garde de npm ci (scripts/npm-ci-garde.mjs)', { timeout: 30_000 }, () => {
  /** Le garde lancé dans `dossier` pour le lanceur `lanceur` (ce processus par défaut), avec ce faux npm. */
  const garde = (dossier: string, npm: string, lanceur = process.pid) => spawn(process.execPath, [GARDE, String(lanceur), marqueGarde(dossier)], { cwd: dossier, env: fauxNpm(npm), stdio: ['ignore', 'ignore', 'pipe'] });

  it('rend le code de npm tel quel (0, 7), et 127 quand npm n\'est pas sur le PATH', async () => {
    const d = tempDir();
    expect((await fin(garde(d, 'exit 0'))).code).toBe(0);
    expect((await fin(garde(d, 'exit 7'))).code).toBe(7);
    const sans = await fin(spawn(process.execPath, [GARDE, String(process.pid), marqueGarde(d)], { cwd: d, env: { PATH: tempDir() }, stdio: ['ignore', 'ignore', 'pipe'] }));
    expect(sans.code).toBe(127);
    expect(sans.err).toContain('npm ci n\'a pas pu être lancé');
    expect(existsSync(marqueGarde(d))).toBe(false);
  });

  it('npm tué par un signal qu\'il n\'attrape pas : 130 pour SIGINT, 137 pour SIGKILL (qui n\'est pas une interruption demandée)', async () => {
    const d = tempDir();
    expect((await fin(garde(d, 'kill -INT $$; sleep 5'))).code).toBe(130);
    expect((await fin(garde(d, 'kill -KILL $$; sleep 5'))).code).toBe(137);
  });

  it('SIGTERM au garde (le délai de la porte) : passé à npm, qui s\'arrête ; le garde rend 143 et sa marque est retirée', async () => {
    const d = tempDir(), g = garde(d, `touch ${join(d, 'go')}; sleep 20; touch ${join(d, 'fini')}`);
    await attendre(() => existsSync(join(d, 'go')), 10_000, 'npm jamais lancé');
    expect(readFileSync(marqueGarde(d), 'utf8')).toBe(String(g.pid)); // la marque dit le garde vivant
    g.kill('SIGTERM');
    expect((await fin(g)).code).toBe(143);
    expect(existsSync(join(d, 'fini'))).toBe(false);
    expect(existsSync(marqueGarde(d))).toBe(false);
  });

  // L1301, vécu en CI le 30-12 : le cas ci-dessus rendait null au lieu de 143, marque restée ; les écouteurs étaient posés après npm et après la marque.
  it.each([
    ['la marque écrite', 'fs', 'writeFileSync', 'SIGTERM', 143], ['la marque écrite', 'fs', 'writeFileSync', 'SIGINT', 130],
    ['npm sur le point de partir', 'child_process', 'spawn', 'SIGTERM', 143], ['npm sur le point de partir', 'child_process', 'spawn', 'SIGHUP', 143],
  ])('signal reçu avant que npm existe (%s, %s.%s, %s) : %i, npm n\'écrit rien, marque retirée', async (_, module, appel, signal, code) => {
    const d = tempDir(), pre = join(tempDir(), 'pre.mjs');
    // Le signal part du garde lui-même, à l'instant voulu : ni attente ni course.
    writeFileSync(pre, `import m from 'node:${module}';\nimport { syncBuiltinESMExports } from 'node:module';\nconst vrai = m.${appel};\n`
      + `m.${appel} = (...a) => { ${appel === 'spawn' ? '' : 'vrai(...a); '}process.kill(process.pid, '${signal}'); ${appel === 'spawn' ? 'return vrai(...a);' : ''} };\nsyncBuiltinESMExports();\n`);
    const g = spawn(process.execPath, ['--import', pre, GARDE, String(process.pid), marqueGarde(d)], { cwd: d, env: fauxNpm(`echo $$ > ${join(d, 'pid')}; sleep 2; touch ${join(d, 'fini')}`), stdio: ['ignore', 'ignore', 'pipe'] });
    expect((await fin(g)).code).toBe(code);
    expect(existsSync(marqueGarde(d))).toBe(false);
    if (appel === 'writeFileSync') expect(existsSync(join(d, 'pid'))).toBe(false); // npm n'a jamais été lancé
    else if (existsSync(join(d, 'pid'))) await attendre(() => !enVie(Number(readFileSync(join(d, 'pid'), 'utf8'))), 5000, 'npm encore vivant');
    expect(existsSync(join(d, 'fini'))).toBe(false);
  });

  // L1318 (second avis de la revue de L1301) : l'erreur de lancement passait avant le signal déjà reçu, 127 au lieu de l'interruption demandée.
  it.each([['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 143]])('%s reçu au moment de lancer un npm absent du PATH : %i, pas 127, marque retirée', async (signal, code) => {
    const d = tempDir(), pre = join(tempDir(), 'pre.mjs');
    writeFileSync(pre, `import m from 'node:child_process';\nimport { syncBuiltinESMExports } from 'node:module';\nconst vrai = m.spawn;\n`
      + `m.spawn = (...a) => { process.kill(process.pid, '${signal}'); return vrai(...a); };\nsyncBuiltinESMExports();\n`);
    const g = spawn(process.execPath, ['--import', pre, GARDE, String(process.pid), marqueGarde(d)], { cwd: d, env: { PATH: tempDir() }, stdio: ['ignore', 'ignore', 'pipe'] });
    const r = await fin(g);
    expect(r.err).toContain('npm ci n\'a pas pu être lancé : spawn npm ENOENT'); // le lancement a bien échoué : c'est ce cas qui est jugé
    expect(r.code).toBe(code);
    expect(existsSync(marqueGarde(d))).toBe(false);
  });

  it('le lanceur n\'est plus son parent (lanceur tué seul) : npm et ses enfants sont tués, rien n\'est plus écrit dans le dossier', async () => {
    const d = tempDir(), g = garde(d, `(sleep 1; touch ${join(d, 'enfant')}) &\nsleep 1; touch ${join(d, 'fini')}`, 1); // 1 : jamais le parent du garde
    expect((await fin(g)).code).toBe(137);
    await new Promise((r) => setTimeout(r, 1500)); // le temps qu'auraient mis npm et son enfant pour écrire
    expect(existsSync(join(d, 'fini'))).toBe(false);
    expect(existsSync(join(d, 'enfant'))).toBe(false);
    expect(existsSync(marqueGarde(d))).toBe(false);
  });

  it('le lanceur est bien son parent : npm finit', async () => {
    const d = tempDir();
    expect((await fin(garde(d, `sleep 0.3; touch ${join(d, 'fini')}`))).code).toBe(0);
    expect(existsSync(join(d, 'fini'))).toBe(true);
  });
});

/** Le processus tourne encore (ni disparu, ni zombie : ce test, bloqué dans remettreANiveau, ne relève pas ses enfants). */
const enVie = (pid: number) => { try { const s = readFileSync(`/proc/${pid}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2)[0] !== 'Z'; } catch { return false; } };

describe('L1061 (C2) : un garde encore vivant dans un dossier est attendu avant d\'y toucher', { timeout: 30_000 }, () => {
  it('garde vivant 600 ms : npm ci n\'est rejoué qu\'après sa fin ; marque d\'un mort ou marque illisible : aucune attente', async () => {
    const { racine, front } = monorepo(), vivant = spawn('sleep', ['0.6'], { stdio: 'ignore' });
    writeFileSync(marqueGarde(front), String(vivant.pid));
    let vuVivant: boolean | null = null;
    const jouer = (d: string) => { vuVivant ??= enVie(vivant.pid!); installe(d, 'yaml', '2.9.0'); return { code: 0, sortie: '' }; };
    const debut = Date.now(), r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, lancer: jouer });
    expect(r.problemes).toEqual([]);
    expect(Date.now() - debut).toBeGreaterThanOrEqual(400);
    expect(vuVivant, 'npm ci rejoué pendant que l\'autre s\'arrêtait encore').toBe(false);
    rmSync(marqueGarde(front), { force: true });
    for (const marque of [String(vivant.pid), 'pas un pid', '']) { // mort, illisible, vide
      rmSync(join(front, 'node_modules'), { recursive: true, force: true });
      writeFileSync(marqueGarde(front), marque);
      const t = Date.now();
      expect(remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, lancer: jouer }).problemes).toEqual([]);
      expect(Date.now() - t, `marque « ${marque} »`).toBeLessThan(300);
      expect(existsSync(marqueGarde(front)), 'la marque d\'un garde mort (tué net) reste dans le dossier temporaire').toBe(false);
    }
  });

  it('un processus qui ne finit pas (pid repris par un autre) n\'est attendu que le délai : la marque est retirée, npm ci joué', () => {
    const { racine, front } = monorepo(), autre = spawn('sleep', ['20'], { stdio: 'ignore' });
    try {
      writeFileSync(marqueGarde(front), String(autre.pid));
      const debut = Date.now(), r = remettreANiveau({ qui: 'q', racine, node: null, nodeDAbord: true, attenteGardeMs: 300, lancer: (d) => { installe(d, 'yaml', '2.9.0'); return { code: 0, sortie: '' }; } });
      expect(r.problemes).toEqual([]);
      expect(Date.now() - debut).toBeGreaterThanOrEqual(300);
      expect(Date.now() - debut).toBeLessThan(5000);
      expect(existsSync(marqueGarde(front))).toBe(false);
    } finally { autre.kill('SIGKILL'); rmSync(marqueGarde(front), { force: true }); }
  });

  it('deux dossiers différents n\'ont pas la même marque ; le même dossier écrit autrement, si', () => {
    const d = tempDir();
    expect(marqueGarde(join(d, 'a'))).not.toBe(marqueGarde(join(d, 'ab')));
    expect(marqueGarde(join(d, 'a'))).not.toBe(marqueGarde(join(d, 'a', 'b')));
    expect(marqueGarde(join(d, 'a', '..', 'a'))).toBe(marqueGarde(`${join(d, 'a')}/`));
    mkdirSync(join(d, 'a'));
    symlinkSync(join(d, 'a'), join(d, 'lien'));
    expect(marqueGarde(join(d, 'lien'))).toBe(marqueGarde(join(d, 'a'))); // le même dossier atteint par un lien
  });

  it('un garde qui finit ne retire pas la marque d\'un autre garde du même dossier', async () => {
    const d = tempDir(), g = spawn(process.execPath, [GARDE, String(process.pid), marqueGarde(d)], { cwd: d, env: fauxNpm(`touch ${join(d, 'go')}; sleep 0.5`), stdio: ['ignore', 'ignore', 'pipe'] });
    try {
      await attendre(() => existsSync(join(d, 'go')), 10_000, 'npm jamais lancé');
      writeFileSync(marqueGarde(d), '999999999'); // un autre garde a écrit la sienne entre-temps
      expect((await fin(g)).code).toBe(0);
      expect(readFileSync(marqueGarde(d), 'utf8')).toBe('999999999');
    } finally { rmSync(marqueGarde(d), { force: true }); }
  });
});

describe('L1061 (C5) : --liste relit un état « en-cours » sans porteur avant de le dire interrompu', () => {
  type E = { etat: string; lancement?: true };
  /** Les lectures successives de l'état, et le porteur vu entre la première et la seconde. */
  const lecteur = (etats: E[], porteur: unknown) => { let n = 0; return { lire: () => etats[Math.min(n++, etats.length - 1)]!, occupant: () => porteur, lus: () => n }; };

  it('chargé « en-cours » en lancement, intégré et verrou rendu entre-temps : « integre », pas « interrompu » ni « arrêté pendant son lancement »', () => {
    const l = lecteur([{ etat: 'en-cours', lancement: true }, { etat: 'integre' }], null);
    expect(etatFrais('f', l.lire, l.occupant)).toEqual({ e: { etat: 'integre' }, vu: 'integre' });
  });

  it('toujours « en-cours » à la relecture, sans porteur : interrompu (l\'état relu est rendu)', () => {
    const l = lecteur([{ etat: 'en-cours' }, { etat: 'en-cours', lancement: true }], null);
    expect(etatFrais('f', l.lire, l.occupant)).toEqual({ e: { etat: 'en-cours', lancement: true }, vu: 'interrompu' });
  });

  it('« en-cours » tenu par un porteur vivant : en-cours, lu une fois ; un autre état : tel quel, sans lire le verrou', () => {
    const tenu = lecteur([{ etat: 'en-cours' }, { etat: 'integre' }], { pid: 1 });
    expect(etatFrais('f', tenu.lire, tenu.occupant)).toEqual({ e: { etat: 'en-cours' }, vu: 'en-cours' });
    expect(tenu.lus()).toBe(1);
    const rendu = lecteur([{ etat: 'porte-rouge' }], null);
    expect(etatFrais('f', rendu.lire, () => { throw new Error('verrou lu pour rien'); })).toEqual({ e: { etat: 'porte-rouge' }, vu: 'porte-rouge' });
    expect(rendu.lus()).toBe(1);
  });
});

/** Un dépôt qui demande `.nvmrc` et engines.node ; le geste de chaque problème vu sous Node v18.0.0. */
function gestes(nvmrc: string | null, engines: string): string[] {
  const racine = tempDir();
  if (nvmrc) writeFileSync(join(racine, '.nvmrc'), `${nvmrc}\n`);
  writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: 'x', engines: { node: engines } }));
  return environnementPerime(racine, process.env, 'v18.0.0').map((x) => x.remede.split(', puis relancer')[0]!.replace(`cd ${racine} && `, ''));
}

describe('L1061 (C6) : chaque ensemble d\'une engines.node « a || b || c » donne une version à nvm', () => {
  it('.nvmrc 22 et « ^20.19.0 || ^22.12.0 || ^24.0.0 » (Node 18) : nvm install 22 sous les deux problèmes, plus « les accorder dans le dépôt »', () => {
    expect(gestes('22', '^20.19.0 || ^22.12.0 || ^24.0.0')).toEqual(Array(2).fill('nvm install 22 && nvm use 22'));
  });

  it.each([
    ['20', '^20.19.0 || ^22.12.0 || ^24.0.0', 'nvm install 20 && nvm use 20'], // le premier ensemble, que .nvmrc désigne
    ['22', '^20.19.0 || >=22.12.0 <22.15 || ^24.0.0', 'nvm install 22.12.0 && nvm use 22.12.0'], // le plus récent de 22 sortirait de la plage
    ['24', '^20.19.0 || ^22.12.0 || ^24.0.0', 'nvm install 24 && nvm use 24'],
  ])('.nvmrc %s et « %s » : %s', (nvmrc, engines, geste) => {
    expect(gestes(nvmrc, engines)).toEqual([geste, geste]);
  });

  it('aucun ensemble ne tient .nvmrc (22 contre « ^20.19.0 || ^24.0.0 ») : toujours « les accorder dans le dépôt »', () => {
    expect(gestes('22', '^20.19.0 || ^24.0.0')).toEqual(Array(2).fill('aucune version de Node ne tient à la fois .nvmrc (22) et package.json (engines.node) (^20.19.0 || ^24.0.0) : les accorder dans le dépôt'));
  });

  it('sans .nvmrc, le dernier ensemble reste le premier choix (24), comme avant', () => {
    expect(gestes(null, '^20.19.0 || ^22.12.0 || ^24.0.0')).toEqual(['nvm install 24 && nvm use 24']);
  });
});

describe('L1061 (m1) : la salle ne propose pas --reponse pour un run arrêté avant toute session', () => {
  const base: EtatBrut = { id: 'r1', repo: '/p/projet', etat: 'en-cours', debut: '2026-12-11T08:00:00Z' };
  const signaux = (vivant: boolean) => ({ vivant, dernier: '2026-12-11T08:01:00Z', maintenant: new Date('2026-12-11T08:02:00Z'), bloqueApresMin: 20, machine: 'mini' });

  it('npm ci interrompu au lancement : « relancer la même commande », la raison le dit', () => {
    const e: EtatBrut = { ...base, etat: 'environnement-perime', perime_au_lancement: true, interrompu_au_lancement: true };
    expect(runDeEtat(e, signaux(false))).toMatchObject({ statut: 'bloque', raison: 'npm ci interrompu au lancement, aucune session', reprendre: 'relancer la même commande cadence run' });
  });

  it('lanceur mort pendant son lancement : --clore puis relancer ; encore vivant : en vol, aucun geste', () => {
    const mort = runDeEtat({ ...base, lancement: true }, signaux(false))!;
    expect(mort).toMatchObject({ statut: 'bloque', raison: 'arrêté pendant son lancement, avant toute session', reprendre: 'cadence run --clore r1, puis relancer la même commande cadence run' });
    const vivant = runDeEtat({ ...base, lancement: true }, signaux(true))!;
    expect(vivant.statut).toBe('vol');
    expect(vivant.reprendre).toBeUndefined();
  });

  it('refusé au lancement pour son environnement : remettre à niveau puis relancer', () => {
    const r = runDeEtat({ ...base, etat: 'environnement-perime', perime_au_lancement: true }, signaux(false))!;
    expect(r.reprendre).toBe('remettre l\'environnement à niveau (cadence run --liste), puis relancer la même commande cadence run');
    expect(r.raison).toBe('environnement périmé (npm ci refusé)');
  });

  it('les runs qui ont une session gardent --reponse : environnement périmé à la porte, session interrompue, question posée', () => {
    for (const e of [{ ...base, etat: 'environnement-perime' }, base, { ...base, etat: 'attente' }]) {
      expect(runDeEtat(e, signaux(false))!.reprendre, e.etat).toBe('cadence run --reponse r1 "…"');
    }
    expect(statutDuRun(base, signaux(false)).raison).toBe('processus du run arrêté');
  });

  it('gesteSansSession : null pour un run qui se reprend ou dont le lancement vit encore', () => {
    expect(gesteSansSession({ id: 'r1' }, true)).toBeNull();
    expect(gesteSansSession({ id: 'r1', lancement: true }, false)).toBeNull();
  });
});

describe('L1061 (C3) : --clore tient le verrou du run, et le refus le dit', () => {
  it('rôle « cloture » : « un cadence run --clore … est en cours » ; un autre rôle garde le texte de l\'appelant', () => {
    expect(refusTenuSansSession('r1', { pid: 42, role: 'cloture' })).toBe('un cadence run --clore de r1 est en cours (processus 42) : attends sa fin');
    expect(refusTenuSansSession('r1', { pid: 42, role: 'session' }, 'une session tourne déjà')).toBe('une session tourne déjà');
    expect(refusTenuSansSession('r1', { pid: 42, role: 'session' })).toBeNull();
  });
});

describe('L1061 (C5) : au lancement, le verrou est pris avant que l\'état paraisse', () => {
  it('verrouiller (rôle lancement) puis sauver : jamais d\'état « en-cours » sans porteur, que --liste dirait arrêté pendant son lancement', () => {
    const gestes: string[] = [], e = { id: 'r1', worktree: tempDir(), repo: tempDir(), fichier: 'f', etat: 'en-cours' } as { id: string; worktree: string; repo: string; fichier: string; lancement?: true };
    const refus = demarrerOuRefuser(e, {
      sauver: (x) => { gestes.push(`sauver${x.lancement ? ' (lancement)' : ''}`); return x; }, verrouiller: (_, role) => { gestes.push(`verrouiller ${role}`); },
      rendre: () => { gestes.push('rendre'); }, retirer: () => { gestes.push('retirer'); }, out: () => {},
    });
    expect(refus).toBeNull();
    expect(gestes).toEqual(['verrouiller lancement', 'sauver (lancement)', 'sauver']); // le verrou reste à l'appelant pour la session
  });

  it('l\'écriture de l\'état échoue : le verrou pris est rendu', () => {
    const gestes: string[] = [], e = { id: 'r1', worktree: tempDir(), repo: tempDir(), fichier: 'f' };
    expect(() => demarrerOuRefuser(e, { sauver: () => { throw new Error('disque plein'); }, verrouiller: () => { gestes.push('verrouiller'); }, rendre: () => { gestes.push('rendre'); }, retirer: () => {}, out: () => {} })).toThrow('disque plein');
    expect(gestes).toEqual(['verrouiller', 'rendre']);
  });
});
