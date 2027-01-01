// L1274 (issue #100 du compte pro) : sans commande Bash en cours, le battement d'un run --fond nomme ce que fait sa session (sous-agent ouvert, sinon son
// dernier outil) et les étapes passées. Source des données : trois vraies transcriptions de cadence run de ce dépôt (Claude Code 2.1.358), L1283 du 30-12
// (relecture par sous-agent, en arrière-plan puis au premier plan), L1322 du 31-12 (sous-agent fini) et L1304 du 31-12 (Write puis Edit), mises bout à bout
// dans fixtures/transcription-run-l1274.jsonl, textes et entrées d'outils retirés ; le sous-agent de L1283 : transcription-sous-agent-l1274.jsonl.
// Les états (`etapes`, `portes`) ont la forme de l'état réel cluster-sante-20261212131148-3589927.json (porte rouge, correction, porte verte).
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { battre, heureBattement, ligneBattement } from '../../scripts/battement-run.mjs';
import { fichiersTranscription, type Suivi } from '../../scripts/transcription-run.mjs';
import { derniereEcriture } from '../src/inactif.js';
import { jouerPorte } from '../src/run/porte-run.js';
import { attendre, depot, etats } from './run-outils.js';
import { dossierTemp } from './temp.js';

const lire = (f: string) => readFileSync(join(import.meta.dirname, 'fixtures', f), 'utf8').trimEnd().split('\n');
const L = lire('transcription-run-l1274.jsonl'), SOUS = lire('transcription-sous-agent-l1274.jsonl');
const VIDE = 'aucune commande en cours', SESSION = 'session-l1274', MIN = 60_000;
const heure = (l: string) => Date.parse((JSON.parse(l) as { timestamp: string }).timestamp);
const claude = { pid: 20, ppid: 11, comm: 'claude', cmdline: `claude -p --session-id ${SESSION}`, age: 0 };
const bash = { pid: 22, ppid: 20, comm: 'bash', cmdline: "bash -c eval 'npx vitest run'", age: 200_000 };
const outil = (id: string, name: string, quand: number, input: object = {}) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(quand).toISOString(), message: { content: [{ type: 'tool_use', id, name, input }] } });

/** Un run factice : son état, et sa transcription sous un dossier Claude Code d'essai. */
function run(etat: object = {}) {
  const d = dossierTemp('battement-l1274-'), env = { CLAUDE_CONFIG_DIR: join(d, 'claude') }, fichier = join(d, 'r.json');
  const e = { id: 'x', repo: d, worktree: join(d, 'wt'), branche: 'b', cible: 'HEAD', base: 'HEAD', debut: '', etat: 'en-cours', session: SESSION, ...etat };
  const poserEtat = (x: object = {}) => writeFileSync(fichier, JSON.stringify({ ...e, ...x }));
  poserEtat();
  const { principale } = fichiersTranscription(e.worktree, SESSION, env), sous = join(dirname(principale), SESSION, 'subagents');
  mkdirSync(sous, { recursive: true });
  const ecrire = (lignes: string[], f = principale) => writeFileSync(f, lignes.map((l) => `${l}\n`).join(''));
  const memoire = new Map<string, Suivi>();
  const ligne = (maintenant: number, procs: object[] = [claude], o: object = {}) =>
    ligneBattement(fichier, 11, { maintenant: new Date(maintenant), procs: procs as never, git: () => '', env, ...o });
  /** La fin de la ligne, après l'état et le commit. */
  const fin = (...a: Parameters<typeof ligne>) => ligne(...a).split(' ; aucun commit du run ; ')[1] ?? ligne(...a);
  return { e, env, fichier, principale, sous, ecrire, memoire, ligne, fin, poserEtat };
}

describe('L1274 : le battement nomme ce que fait la session hors Bash', () => {
  it('C1 : une commande Bash en cours : la ligne d\'avant, au caractère près, même avec un sous-agent ouvert et des étapes passées', () => {
    const r = run({ etapes: [{ nom: 'session' }, { nom: 'porte' }, { nom: 'session' }], portes: [{ ok: false }] });
    r.ecrire(L.slice(0, 27));
    expect(r.fin(heure(L[26]), [claude, bash])).toBe('commande en cours : npx vitest run (depuis 3 min 20 s)');
  });

  it('C2 : l\'appel Agent sans résultat est nommé avec son âge ; rendu, il ne l\'est plus', () => {
    const r = run();
    r.ecrire(L.slice(0, 43));
    expect(r.fin(heure(L[26]) + 13 * MIN)).toBe('sous-agent en cours : Relecture neuve du lot L1283 (depuis 13 min)');
    r.ecrire(L.slice(0, 44));
    expect(r.fin(heure(L[43]) + 5_000)).toBe('dernier geste : Agent il y a 16 min 21 s');
  });

  it('C2 : un sous-agent en arrière-plan (résultat « async_launched » rendu aussitôt) reste en cours jusqu\'à la notification de sa tâche', () => {
    const r = run();
    r.ecrire(L.slice(0, 59)); // la session a fini son tour (« J'attends la relecture »), l'agent travaille
    expect(r.fin(heure(L[45]) + 5 * MIN)).toBe('sous-agent en cours : Relecture unique du lot L1322 (depuis 5 min)');
    r.ecrire(L.slice(0, 60)); // notification mise en file
    expect(r.fin(heure(L[59]))).toMatch(/^dernier geste : Bash il y a 3 min/);
    r.ecrire([...L.slice(0, 59), L[62]]); // la même, seulement en message
    expect(r.fin(heure(L[62]))).toMatch(/^dernier geste : Bash /);
    r.ecrire([...L.slice(0, 59), L[18]]); // la notification d'un AUTRE agent ne le ferme pas
    expect(r.fin(heure(L[59]))).toContain('sous-agent en cours : Relecture unique du lot L1322');
  });

  it('C2, relecture (D1) : un sous-agent en arrière-plan arrêté par TaskStop, sans notification, n\'est plus en cours', () => {
    // toolUseResult d'un vrai arrêt (session 907e4026 du 24-11, Claude Code 2.1.330), au nom de tâche près
    const r = run(), arret = (task_id: string, task_type = 'local_agent') => JSON.stringify({ type: 'user', timestamp: '2026-12-31T08:12:00.000Z',
      message: { role: 'user', content: [{ tool_use_id: 'k', type: 'tool_result', content: '…' }] }, toolUseResult: { message: '…', task_id, task_type, command: '…' } });
    r.ecrire([...L.slice(0, 59), arret('a1f5df95b6f197e27')]);
    expect(r.fin(heure(L[59]))).toMatch(/^dernier geste : Bash /);
    r.ecrire([...L.slice(0, 59), arret('a1f5df95b6f197e2')]); // une autre tâche, au nom voisin
    expect(r.fin(heure(L[59]))).toMatch(/^sous-agent en cours : /);
  });

  it('C2 : l\'appel d\'un sous-agent, écrit dans le fichier principal (isSidechain), n\'est pas celui de la session ; un appel sans heure le dit', () => {
    const r = run(), a = JSON.parse(L[26]) as object;
    r.ecrire([JSON.stringify({ ...a, isSidechain: true })]);
    expect(r.fin(heure(L[26]))).toBe('dernier geste : Agent il y a 0 s');
    r.ecrire([JSON.stringify({ ...a, timestamp: undefined })]);
    expect(r.fin(heure(L[26]))).toBe('sous-agent en cours : Relecture neuve du lot L1283 (depuis un temps inconnu)');
  });

  it('C2 : session tuée pendant un sous-agent puis reprise (nouveau message de claude -p) : l\'agent du processus mort n\'est plus en cours', () => {
    const r = run();
    r.ecrire([...L.slice(0, 43), L[44]]);
    expect(r.fin(heure(L[44]))).toMatch(/^dernier geste : Agent /);
    r.ecrire([...L.slice(0, 43), JSON.stringify({ type: 'user', isCompactSummary: true, message: { role: 'user', content: '…' } })]); // un résumé de compaction, lui, ne tue rien
    expect(r.fin(heure(L[44]))).toMatch(/^sous-agent en cours : /);
  });

  it('C2 : plusieurs sous-agents : le plus ancien d\'abord, trois nommés puis « +N » ; Task compte comme Agent', () => {
    const r = run(), t = heure(L[44]), a = (n: number) => outil(`t${n}`, n === 2 ? 'Task' : 'Agent', t + n * MIN, { description: `agent ${n}` });
    r.ecrire([1, 2, 3].map(a));
    expect(r.fin(t + 5 * MIN)).toBe('sous-agent en cours : agent 1 (depuis 4 min), agent 2 (depuis 3 min), agent 3 (depuis 2 min)');
    r.ecrire([1, 2, 3, 4, 5].map(a));
    expect(r.fin(t + 5 * MIN)).toBe('sous-agent en cours : agent 1 (depuis 4 min), agent 2 (depuis 3 min), agent 3 (depuis 2 min), +2');
  });

  it('C3 : le dernier outil et son âge ; le plus récent des deux entre la session et ses sous-agents', () => {
    const r = run();
    r.ecrire(L.slice(0, 73));
    expect(r.fin(heure(L[72]) + 40_000)).toBe('dernier geste : Edit il y a 40 s');
    r.ecrire(L.slice(0, 44));
    r.ecrire(SOUS, join(r.sous, 'agent-a.jsonl')); // son dernier outil : Bash à 09:01:26, après l'appel Agent de 08:45:38
    expect(r.fin(Date.parse('2026-12-30T09:02:26.872Z'))).toBe('dernier geste : Bash il y a 1 min');
    r.ecrire(L.slice(0, 73)); // l'Edit du 31 est plus récent que le sous-agent du 30
    expect(r.fin(heure(L[72]) + 40_000)).toBe('dernier geste : Edit il y a 40 s');
  });

  it('C4 : transcription absente, vide, illisible, coupée ou sans geste : « aucune commande en cours », jamais une exception', () => {
    const t = heure(L[72]);
    expect(run().fin(t)).toBe(VIDE);
    for (const texte of ['', '\n', 'pas du json\n', 'null\n[]\n3\n', `${L[72]}`, L[72].slice(0, 80), `${L[0]}\n${L[72].slice(0, 80)}`, '{"type":"assistant","message":{"content":[null,{"type":"tool_use"}]}}\n',
      `${outil('x', 'Edit', t).replace('"name":"Edit",', '')}\n`]) {
      const r = run();
      writeFileSync(r.principale, texte);
      expect(r.fin(t), texte.slice(0, 40)).toBe(VIDE);
    }
    const dossier = run();
    mkdirSync(dossier.principale); // un dossier à la place du fichier : la lecture échoue vraiment (EISDIR)
    expect(dossier.fin(t)).toBe(VIDE);
    dossier.ecrire(SOUS, join(dossier.sous, 'agent-a.jsonl'));
    mkdirSync(join(dossier.sous, 'agent-b.jsonl'));
    expect(dossier.fin(t)).toMatch(/^dernier geste : Bash /); // un fichier illisible n'efface pas ce que disent les autres
    const sansWorktree = run();
    sansWorktree.poserEtat({ worktree: undefined });
    expect(sansWorktree.fin(t, [claude], { git: () => null })).toContain(VIDE);
  });

  it('C4 : une ligne coupée après des lignes entières ne cache pas ce qu\'elles disent', () => {
    const r = run();
    writeFileSync(r.principale, `${L.slice(0, 71).join('\n')}\n${L[72].slice(0, 90)}`);
    expect(r.fin(heure(L[70]) + 2000)).toBe('dernier geste : Edit il y a 2 s');
  });

  it('C6 et fuite : une description sur plusieurs lignes ou très longue tient en une ligne ; jamais l\'entrée d\'un outil', () => {
    const r = run(), t = heure(L[0]);
    r.ecrire([outil('a', 'Agent', t, { description: `relire\n  le\r\nlot\u001b[31m\u2028i\u202eci\u200b ${'🚀'.repeat(200)}`, prompt: 'ENTREE-SECRETE' })]);
    const l = r.ligne(t + 1000);
    expect(l).not.toMatch(/[\n\r\u2028\u001b\u202e\u200b]/);
    expect(l).toMatch(/sous-agent en cours : relire le lot \[31m ici 🚀+… \(depuis 1 s\)$/u);
    expect([.../en cours : (.*) \(depuis/u.exec(l)![1]].length).toBe(120);
    expect(heureBattement(l)).toBe(t - (t % 1000) + 1000);
    r.ecrire([outil('a', 'Agent', t, { prompt: 'ENTREE-SECRETE' })]);
    expect(r.fin(t)).toBe('sous-agent en cours : sans description (depuis 0 s)');
    for (let n = 1; n <= L.length; n++) { r.ecrire(L.slice(0, n)); expect(r.ligne(t)).not.toContain('SECRETE'); }
  });

  it('C7, mesure du lot : le run rejoué ligne à ligne (sous-agents ouverts, puis Edit) : 0 battement vide après le premier outil', () => {
    const r = run(), dits: string[] = [];
    writeFileSync(r.principale, '');
    let t = heure(L[0]);
    for (const l of L) {
      appendFileSync(r.principale, `${l}\n`);
      t = Math.max(t, heure(l) || 0);
      dits.push(r.fin(t, [claude], { memoire: r.memoire }));
      expect(dits.at(-1)).toBe(r.fin(t)); // lu par morceaux ou d'un coup : la même chose
    }
    expect(dits.slice(0, 3)).toEqual([VIDE, VIDE, VIDE]); // la session n'a encore rien fait
    expect(dits.slice(3).filter((x) => x.includes(VIDE))).toEqual([]);
    expect(dits.filter((x) => x.startsWith('sous-agent en cours')).length).toBeGreaterThan(30);
    expect(dits.some((x) => x.startsWith('dernier geste : Edit'))).toBe(true);
  });
});

describe('L1274, C8 : lecture bornée', () => {
  it('un agent ouvert depuis plus de 200 lignes est trouvé, et un battement ne lit que ce qui a été ajouté', () => {
    const r = run(), t = heure(L[26]), lus = () => r.memoire.get(r.principale)!.lus, taille = () => readFileSync(r.principale).length;
    const bruit = Array.from({ length: 3000 }, () => L[31].replace('}', `,"x":"${'é'.repeat(500)}"}`)); // 3 Mo : plusieurs blocs, coupés au milieu d'un « é »
    r.ecrire([...L.slice(0, 27), ...bruit]);
    expect(taille()).toBeGreaterThan(3_000_000);
    expect(r.fin(t + MIN, [claude], { memoire: r.memoire })).toContain('Relecture neuve du lot L1283 (depuis 1 min)');
    const avant = lus(), suivi = r.memoire.get(r.principale);
    expect(avant).toBe(taille());
    appendFileSync(r.principale, `${L[31]}\n`);
    expect(r.fin(t + 2 * MIN, [claude], { memoire: r.memoire })).toContain('Relecture neuve du lot L1283 (depuis 2 min)');
    expect(lus() - avant).toBe(L[31].length + 1);
    expect(r.memoire.get(r.principale)).toBe(suivi); // le même suivi continué : relire tout donnerait le même écart de `lus`, sur un suivi neuf
  });

  it('relecture (D3) : le veilleur (battre) garde sa mémoire d\'un battement à l\'autre', async () => {
    const repo = depot(), config = dossierTemp('battement-memoire-'), worktree = join(config, 'wt'), id = 'mem', dits: string[] = [], memoire = new Map<string, Suivi>();
    const etat = join(dirname(repo), '.cadence-run', `${basename(repo)}-${id}.json`), { principale } = fichiersTranscription(worktree, SESSION, { CLAUDE_CONFIG_DIR: config });
    mkdirSync(dirname(etat), { recursive: true });
    mkdirSync(dirname(principale), { recursive: true });
    writeFileSync(etat, JSON.stringify({ id, repo, worktree, branche: 'main', cible: 'HEAD', base: '', etat: 'en-cours', session: SESSION }));
    writeFileSync(principale, `${L[26]}\n`);
    // le processus du run, enfant du veilleur (ici ce test), et sa session claude
    const pr = spawn(process.execPath, ['-e', `require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', '${SESSION}'], { stdio: 'ignore' }).unref(); setTimeout(() => {}, 60000)`],
      { stdio: 'ignore', detached: true });
    const n = battre(repo, { CADENCE_RUN_ID: id, CADENCE_RUN_JOURNAL: 'j', CADENCE_RUN_BATTEMENT_MS: '200', CLAUDE_CONFIG_DIR: config }, (l) => dits.push(l), memoire);
    try {
      const vus = () => dits.filter((l) => l.includes('sous-agent en cours : Relecture neuve')).length;
      await attendre(() => vus() || undefined, 30_000, dits.join('\n'));
      const suivi = memoire.get(principale), deja = vus();
      expect(suivi).toBeDefined();
      await attendre(() => (vus() > deja || undefined), 30_000, dits.join('\n'));
      expect(memoire.get(principale)).toBe(suivi);
      expect(suivi!.lus).toBe(L[26].length + 1 + (Buffer.byteLength(L[26]) - L[26].length)); // lu une seule fois
    } finally { clearInterval(n!); process.kill(-pr.pid!); }
  }, 90_000);

  it('une ligne coupée au battement d\'avant est lue entière au suivant', () => {
    const r = run(), o = { memoire: r.memoire };
    writeFileSync(r.principale, `${L[70]}\n${L[26].slice(0, 100)}`);
    expect(r.fin(heure(L[70]), [claude], o)).toMatch(/^dernier geste : Edit/);
    appendFileSync(r.principale, `${L[26].slice(100)}\n`);
    expect(r.fin(heure(L[70]), [claude], o)).toMatch(/^sous-agent en cours : Relecture neuve/);
  });

  it('même chemin, autre contenu (fichier raccourci, ou réécrit plus long) : relu du début, rien de l\'ancien ne reste', () => {
    for (const suite of [[L[70]], [L[70], ...L.slice(27, 44)]]) {
      const r = run(), o = { memoire: r.memoire };
      r.ecrire([L[26]]);
      expect(r.fin(heure(L[26]), [claude], o)).toMatch(/^sous-agent en cours/);
      r.ecrire(suite);
      expect(r.fin(heure(L[70]), [claude], o)).toBe('dernier geste : Edit il y a 0 s');
    }
  });
});

describe('L1274 : qui travaille, et les étapes passées', () => {
  it('porte ou intégration (aucune session vivante) : pas de « dernier geste » d\'une session finie, ni de sous-agent', () => {
    const r = run({ etapes: [{ nom: 'session' }, { nom: 'porte' }] }), sh = { pid: 30, ppid: 11, comm: 'sh', cmdline: 'sh -c npx vitest run', age: MIN };
    r.ecrire(L.slice(0, 43));
    expect(r.fin(heure(L[26]), [])).toBe(`${VIDE} ; étapes passées : session`);
    expect(r.fin(heure(L[26]), [sh])).toBe('commande en cours : sh -c npx vitest run (depuis 1 min) ; étapes passées : session');
    expect(r.fin(heure(L[26]), [{ ...claude, cmdline: 'claude -p --session-id une-autre-session' }])).not.toMatch(/geste|sous-agent/);
  });

  it('l\'id de session change dans l\'état (reprise) : le battement suivant lit la nouvelle transcription', () => {
    const r = run(), o = { memoire: r.memoire }, autre = fichiersTranscription(r.e.worktree, 'session-2', r.env).principale;
    r.ecrire(L.slice(0, 43));
    r.ecrire([L[70]], autre);
    expect(r.fin(heure(L[26]), [claude], o)).toMatch(/^sous-agent en cours/);
    r.poserEtat({ session: 'session-2' });
    expect(r.fin(heure(L[70]), [{ ...claude, cmdline: 'claude -p --resume session-2' }], o)).toBe('dernier geste : Edit il y a 0 s');
  });

  it('deux worktrees voisins (L11 et L118) ne partagent pas leur transcription', () => {
    const env = { CLAUDE_CONFIG_DIR: '/c' }, f = (w: string) => fichiersTranscription(w, 's', env).principale;
    expect(f('/p/.bb-x-L11')).toBe('/c/projects/-p--bb-x-L11/s.jsonl');
    expect(f('/p/.bb-x-L118')).not.toBe(f('/p/.bb-x-L11'));
    expect(fichiersTranscription('/p', 's', { HOME: '/h' }).principale).toBe('/h/.claude/projects/-p/s.jsonl');
  });

  it('derniereEcriture (--liste) lit les mêmes fichiers, sous-agents compris', () => {
    const r = run();
    expect(derniereEcriture(r.e.worktree, SESSION, r.env)).toBeUndefined();
    // dates de fichier posées, celles des vraies dernières lignes : la session à 08:45:38, son sous-agent à 09:01:26 ; le plus récent des deux, dans les deux sens
    const agent = join(r.sous, 'agent-a.jsonl'), tot = new Date('2026-12-30T08:45:38Z'), tard = new Date('2026-12-30T09:01:26Z');
    r.ecrire(L);
    r.ecrire(SOUS, agent);
    utimesSync(r.principale, tot, tot);
    utimesSync(agent, tard, tard);
    expect(derniereEcriture(r.e.worktree, SESSION, r.env)).toBe(tard.getTime());
    utimesSync(r.principale, tard, tard);
    utimesSync(agent, tot, tot);
    expect(derniereEcriture(r.e.worktree, SESSION, r.env)).toBe(tard.getTime());
  });

  it('C5 : étapes de l\'état, chacune une fois ; la dernière porte avec son verdict et son heure ; sans heure à l\'état, ni heure ni verdict (L1373)', () => {
    const t = new Date(2026, 11, 31, 17, 40), fin = new Date(2026, 11, 31, 9, 5).toISOString(), noms = (...n: string[]) => n.map((nom) => ({ nom }));
    const dit = (etat: object) => run(etat).fin(t.getTime()).replace(VIDE, '');
    const etapes = noms('session', 'porte', 'session', 'porte', 'revue');
    expect(dit({ etapes, portes: [{ ok: false, duree_s: 449.4 }, { ok: true, duree_s: 327.5, fin }] })).toBe(' ; étapes passées : session, porte verte à 09:05');
    expect(dit({ etapes, portes: [{ ok: true, duree_s: 327.5, fin }, { ok: false, duree_s: 449.4 }] })).toBe(' ; étapes passées : session, porte');
    expect(dit({ etapes, portes: [{ ok: false }, { ok: true, duree_s: 327.5 }] })).toBe(' ; étapes passées : session, porte');
    expect(dit({ etapes, portes: [{ ok: false }, { ok: true, fin: 'hier' }] })).toBe(' ; étapes passées : session, porte');
    expect(dit({ etapes, portes: [{ ok: true, fin: new Date(2026, 11, 30, 23, 50).toISOString() }] })).toBe(' ; étapes passées : session, porte verte le 30-12 à 23:50');
    expect(dit({ etapes })).toBe(' ; étapes passées : session, porte'); // --sans-porte : aucun verdict à dire
    expect(dit({ etapes: noms('session', 'porte', 'revue', 'integration', 'qa') })).toBe(' ; étapes passées : session, porte, revue, intégration');
    expect(dit({ etapes: noms('session') })).toBe('');
    expect(dit({})).toBe('');
  });

  it('C5, relecture (D2) : une étape interrompue, refusée ou rejouée n\'est pas « passée » ; une porte sans verdict ne prend pas celui d\'avant', () => {
    const t = new Date(2026, 11, 31, 17, 40), a = (h: number) => new Date(2026, 11, 31, h).toISOString();
    const dit = (noms: string[], etat: object = {}) => run({ etapes: noms.map((nom, i) => ({ nom, depuis: a(8 + i) })), ...etat }).fin(t.getTime()).replace(VIDE, '');
    expect(dit(['session', 'fin', 'session'])).toBe(''); // session interrompue, reprise : 9 états réels du dossier des runs commencent ainsi
    expect(dit(['session', 'fin'])).toBe('');
    expect(dit(['session', 'porte', 'integration', 'porte'])).toBe(' ; étapes passées : session'); // intégration refusée (la cible a avancé), porte rejouée
    expect(dit(['session', 'porte', 'integration', 'session'])).toBe(' ; étapes passées : porte');
    expect(dit(['session', 'porte', 'revue', 'session'])).toBe(' ; étapes passées : porte'); // la revue a renvoyé à la session
    const portes = [{ ok: true, fin: a(10) }];
    expect(dit(['session', 'porte', 'revue'], { portes })).toBe(' ; étapes passées : session, porte verte à 10:00'); // porte entrée à 9 h, finie à 10 h
    expect(dit(['session', 'porte', 'session', 'porte', 'session'], { portes })).toBe(''); // porte entrée à 11 h, sans verdict noté (régénération en échec) : elle n'est pas « passée »
    expect(dit(['session', 'porte'], { portes })).toBe(' ; étapes passées : session'); // la porte se rejoue
    expect(dit([], { etapes: [null, 3, { nom: 'session' }, { nom: 'porte' }], portes: [null] })).toBe(' ; étapes passées : session');
    expect(dit([], { etapes: 'x', portes: {} })).toBe(''); // état abîmé : rien d'inventé, aucune exception
  });

  // Revue de L1274 : la porte de l'état réel cluster-sante-20261212131148-3589927.json (deux portes, leurs deux verdicts sans heure), arrêtée puis reprise.
  it('une porte arrêtée sans verdict n\'est pas « passée » ; un verdict sans heure, d\'une porte qu\'on ne sait pas nommer, n\'est jamais dit', () => {
    const t = new Date(2026, 11, 31, 17, 40), a = (h: number) => new Date(2026, 11, 31, h).toISOString();
    const dit = (noms: string[], portes?: object[]) => run({ etapes: noms.map((nom, i) => ({ nom, depuis: a(8 + i) })), portes }).fin(t.getTime()).replace(VIDE, '');
    const reprise = ['session', 'porte', 'fin', 'session'], deux = ['session', 'porte', 'session', 'porte', 'session'];
    expect(dit(reprise)).toBe('');
    expect(dit(reprise, [{ ok: false, fin: a(10) }])).toBe(' ; étapes passées : porte rouge à 10:00');
    expect(dit(['session', 'porte', 'integration', 'porte', 'session'], [{ ok: true, fin: a(10) }])).toBe(''); // la seconde porte, arrêtée, n'hérite pas de la première
    expect(dit(['session', 'fin', 'session'], [{ ok: true, fin: a(10) }])).toBe(''); // verdict d'avant les étapes (266 états réels en ont sans étape) : aucune exception
    expect(dit(deux, [{ ok: true }])).toBe(''); // l'ancien verdict peut être celui de la première porte
    expect(dit(deux, [{ ok: false }, { ok: false }])).toBe('');
    // avatar-pandora-20261206182021-1930591.json : un verdict rouge, sans heure, d'avant que l'état note ses étapes ; repris, sa nouvelle porte est arrêtée
    expect(dit(reprise, [{ ok: false }])).toBe('');
    expect(dit(['session', 'porte', 'session', 'porte', 'integration'], [{ ok: false }])).toBe(' ; étapes passées : session, porte'); // passée, verdict inconnu
  });

  it('C5 : la porte du run note l\'heure de sa fin dans l\'état, verte ou rouge', () => {
    for (const [cmd, ok] of [['true', true], ['false', false]] as const) {
      const cwd = depot(), e = { id: 'x', repo: cwd, worktree: cwd, cible: 'main', base: '', etat: 'en-cours' } as unknown as Parameters<typeof jouerPorte>[1], avant = Date.now();
      jouerPorte([cmd], e, () => {});
      expect(e.portes).toHaveLength(1);
      expect(e.portes![0].ok).toBe(ok);
      expect(Date.parse(e.portes![0].fin!)).toBeGreaterThanOrEqual(avant);
      expect(Date.parse(e.portes![0].fin!)).toBeLessThanOrEqual(Date.now());
    }
  });
});

describe('L1274 : un vrai run --fond', { timeout: 120_000 }, () => {
  it('le veilleur lit la transcription de sa session vivante : le sous-agent, puis l\'Edit, sont au journal', async () => {
    const repo = depot(), d = dossierTemp('battement-fond-'), config = join(d, 'config'), go = join(d, 'go'), bin = join(d, 'bin', 'claude'), FOND = join(import.meta.dirname, 'fond');
    // un faux claude (processus node, comme le vrai : pas un shell) qui vit jusqu'à `go`, dans le worktree du run, puis commite
    mkdirSync(dirname(bin));
    writeFileSync(bin, `#!${process.execPath}
const { existsSync, writeFileSync } = require('node:fs'), { execSync } = require('node:child_process'), a = process.argv;
const sid = a[a.indexOf('--session-id') + 1], n = setInterval(() => {
  if (!existsSync(${JSON.stringify(go)})) return;
  clearInterval(n);
  writeFileSync('fait.txt', 'ok');
  execSync("git add -A && git -c user.email=t@t -c user.name=t commit -qm 'ajoute fait.txt'");
  console.log(JSON.stringify({ session_id: sid, total_cost_usd: 0, result: 'fini', subtype: 'success' }));
}, 100);
setTimeout(() => process.exit(1), 90000).unref();
`);
    chmodSync(bin, 0o755);
    const r = spawnSync(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', 'Crée fait.txt', '--fond'], { cwd: repo, encoding: 'utf8',
      env: { ...process.env, PATH: `${dirname(bin)}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: config, CADENCE_RUN_BATTEMENT_MS: '500' } });
    const journal = /journal : (\S+) ;/.exec(r.stdout)?.[1];
    expect(journal, r.stdout + r.stderr).toBeTruthy();
    const lu = () => readFileSync(journal!, 'utf8'), vu = (m: RegExp) => attendre(() => (m.test(lu()) || undefined), 60_000, `${m} absent :\n${existsSync(journal!) ? lu() : ''}`);
    try {
      await vu(/^battement .* : run en-cours ; .* ; aucune commande en cours$/m); // l'état est écrit : une ligne d'avant dit « état du run pas encore écrit »
      const e = etats(repo)[0], { principale } = fichiersTranscription(e.worktree, e.session, { CLAUDE_CONFIG_DIR: config });
      mkdirSync(dirname(principale), { recursive: true });
      writeFileSync(principale, `${L[26]}\n`);
      await vu(/^battement .* ; aucun commit du run ; sous-agent en cours : Relecture neuve du lot L1283 \(depuis .*\)$/m);
      appendFileSync(principale, `${L[43]}\n${L[72]}\n`);
      await vu(/^battement .* ; dernier geste : Edit il y a .*$/m);
    } finally {
      writeFileSync(go, '');
      await attendre(() => (etats(repo)[0]?.etat !== 'en-cours' || undefined), 60_000, 'le run ne finit pas');
    }
  });
});
