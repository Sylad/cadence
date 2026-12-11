// L1088 : mesure des écritures faites après une compaction sans relecture des pièces lues avant (scripts/relecture-compaction.mjs), à jouer sur
// les sessions rapatriées par L1084 avant de changer le hook de lecture intégrale. Cas de D-87 : séquence (Read sans résultat encore, ligne coupée
// d'un transcript en cours d'écriture), donnée périmée (totalLines de la session contre fichier changé depuis ici), collisions (même transcript
// donné deux fois, sous-agent de l'ancien format dans le fil principal), erreurs vraies (fichier illisible : mesure incomplète, jamais un 0).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs, tempDir } from './helpers.js';
import { mesurer, mesurerFil, piecesDuFil, piecesNommees, rendre, verdict } from '../scripts/relecture-compaction.mjs';

let dir: string, clone: string, piece: string;
const j = (o: unknown) => JSON.stringify(o);
const brief = (pieces: string[]) => j({ type: 'user', cwd: clone, message: { role: 'user', content: `Fais la demande. Lis les pièces ; ici : ${pieces.map((p) => `\`${p}\``).join(', ')}.` } });
const appel = (id: string, name: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) => j({ type: 'assistant', cwd: clone, ...extra, message: { content: [{ type: 'tool_use', id, name, input }] } });
const resultat = (id: string, opts: { erreur?: boolean; texte?: string; total?: number; fichier?: string; extra?: Record<string, unknown> } = {}) => j({ type: 'user', cwd: clone, ...opts.extra,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: opts.texte ?? 'ok', ...(opts.erreur ? { is_error: true } : {}) }] },
  ...(opts.total !== undefined ? { toolUseResult: { type: 'text', file: { filePath: opts.fichier ?? piece, totalLines: opts.total } } } : {}) });
const compaction = () => j({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: 170_000 } });
const lire = (id: string, input: Record<string, unknown> = {}, total = 10, f = piece) => [appel(id, 'Read', { file_path: f, ...input }), resultat(id, { total, fichier: f })];
const editer = (id: string, f = join(clone, 'a.ts')) => [appel(id, 'Edit', { file_path: f, old_string: 'a', new_string: 'b' }), resultat(id)];

afterEach(cleanupTempDirs);
beforeEach(() => {
  dir = tempDir();
  clone = join(dir, 'clone'); mkdirSync(clone);
  piece = join(dir, 'piece.md');
  writeFileSync(piece, Array.from({ length: 10 }, (_, i) => `règle ${i + 1}`).join('\n') + '\n');
});

describe('L1088 : écritures après compaction sans relecture', () => {
  it('pièce lue avant la compaction, pas relue, puis écriture : sans relecture, et la première écriture la précède', () => {
    const r = mesurerFil([brief([piece]), ...lire('r1'), compaction(), ...editer('e1'), ...editer('e2')], [piece]);
    expect(r.compactions).toBe(1);
    expect(r.fenetres[0]).toMatchObject({ ecritures: 2, sans_relecture: 2, premiere: 'sans_relecture', manquantes: [piece] });
  });

  it('relue en entier depuis la compaction : relue ; une écriture avant la première compaction ne compte pas', () => {
    const r = mesurerFil([brief([piece]), ...lire('r1'), ...editer('e0'), compaction(), ...lire('r2'), ...editer('e1')], [piece]);
    expect(r.fenetres).toEqual([{ compaction: 1, ecritures: 1, sans_relecture: 0, incertaines: 0, premiere: 'relue', refus_hook: false, manquantes: [] }]);
  });

  it('relue en partie (5 lignes sur 10) : sans relecture ; relue en deux morceaux qui couvrent tout : relue', () => {
    expect(mesurerFil([...lire('r1'), compaction(), ...lire('r2', { limit: 5 }), ...editer('e1')], [piece], clone).fenetres[0].sans_relecture).toBe(1);
    expect(mesurerFil([...lire('r1'), compaction(), ...lire('r2', { limit: 5 }), ...lire('r3', { offset: 6, limit: 5 }), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('relue');
  });

  it('donnée périmée : le nombre de lignes est celui que la session a vu (totalLines), pas celui du fichier changé depuis ici', () => {
    writeFileSync(piece, 'une\ndeux\n'); // la pièce a rétréci après la session
    const r = mesurerFil([...lire('r1', {}, 10), compaction(), ...lire('r2', { limit: 2 }, 10), ...editer('e1')], [piece], clone);
    expect(r.fenetres[0].sans_relecture).toBe(1);
  });

  it('pièce jamais lue avant la compaction : la compaction ne l\'a pas retirée, l\'écriture ne compte pas sans relecture', () => {
    const r = mesurerFil([compaction(), ...editer('e1')], [piece], clone);
    expect(r.fenetres[0]).toMatchObject({ ecritures: 1, sans_relecture: 0, premiere: 'sans_reference' });
  });

  it('deux compactions : la relecture de la première fenêtre ne vaut plus après la seconde', () => {
    const r = mesurerFil([...lire('r1'), compaction(), ...lire('r2'), ...editer('e1'), compaction(), ...editer('e2')], [piece], clone);
    expect(r.fenetres.map((w) => w.sans_relecture)).toEqual([0, 1]);
  });

  it('séquence : un Read dont le résultat n\'est pas encore écrit (ou en erreur) ne relit rien ; une ligne coupée en fin de transcript est ignorée', () => {
    const sansResultat = mesurerFil([...lire('r1'), compaction(), appel('r2', 'Read', { file_path: piece }), ...editer('e1'), '{"type":"assistant","message":{"content":[{"type":"tool_u'], [piece], clone);
    expect(sansResultat.fenetres[0].sans_relecture).toBe(1);
    const enErreur = mesurerFil([...lire('r1'), compaction(), appel('r2', 'Read', { file_path: piece }), resultat('r2', { erreur: true }), ...editer('e1')], [piece], clone);
    expect(enErreur.fenetres[0].sans_relecture).toBe(1);
  });

  it('écritures qui n\'ont pas eu lieu (Edit en erreur, Bash refusé par un hook) ou hors du clone : non comptées ; un Bash qui écrit : compté', () => {
    const lignes = [...lire('r1'), compaction(),
      appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }), resultat('e1', { erreur: true }),
      appel('b1', 'Bash', { command: 'echo x > a.ts' }), resultat('b1', { erreur: true, texte: 'PreToolUse:Bash hook error: Lis d\'abord en entier' }),
      ...editer('e2', join(dir, 'ailleurs.ts')),
      appel('b2', 'Bash', { command: 'echo x > b.ts' }), resultat('b2')];
    expect(mesurerFil(lignes, [piece], clone).fenetres[0]).toMatchObject({ ecritures: 1, sans_relecture: 1 });
  });

  it('cat <pièce> seul : entier, il relit ; pièce absente d\'ici et cat non comparable : incertaine, jamais relue ni sans relecture', () => {
    const contenu = Array.from({ length: 10 }, (_, i) => `règle ${i + 1}`).join('\n');
    const cat = (id: string, f: string, texte: string) => [appel(id, 'Bash', { command: `cat ${f}` }), resultat(id, { texte })];
    expect(mesurerFil([...lire('r1'), compaction(), ...cat('c1', piece, contenu), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('relue');
    // revue L1088 (majeur 3) : un cat seul rend le fichier entier tel qu'il était ; une sortie différente du fichier d'ici dit qu'il a changé
    // depuis, pas que la session l'a lu en partie : incertaine (avant : sans_relecture). Une sortie déportée (<persisted-output>) ne relit rien.
    expect(mesurerFil([...lire('r1'), compaction(), ...cat('c1', piece, 'règle 1'), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('incertaine');
    expect(mesurerFil([...lire('r1'), compaction(), ...cat('c1', piece, '<persisted-output>\nOutput too large'), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('sans_relecture');
    const ailleurs = '/machine/distante/piece.md';
    const r = mesurerFil([...lire('r1', {}, 10, ailleurs), compaction(), ...cat('c1', ailleurs, contenu), ...editer('e1')], [ailleurs], clone);
    expect(r.fenetres[0]).toMatchObject({ incertaines: 1, sans_relecture: 0, premiere: 'incertaine' });
  });

  it('pièce absente d\'ici, relue avec totalLines : jugée ; sans totalLines : incertaine', () => {
    const ailleurs = '/machine/distante/piece.md';
    expect(mesurerFil([...lire('r1', {}, 10, ailleurs), compaction(), ...lire('r2', {}, 10, ailleurs), ...editer('e1')], [ailleurs], clone).fenetres[0].premiere).toBe('relue');
    const sansTotal = [appel('r2', 'Read', { file_path: ailleurs }), resultat('r2')];
    expect(mesurerFil([...lire('r1', {}, 10, ailleurs), compaction(), ...sansTotal, ...editer('e1')], [ailleurs], clone).fenetres[0].premiere).toBe('incertaine');
  });

  it('collision : un sous-agent de l\'ancien format (isSidechain) dans le fil principal n\'y relit ni n\'y écrit, et sa compaction n\'est pas celle du fil', () => {
    const lat = { isSidechain: true };
    const lignes = [...lire('r1'), compaction(), appel('r2', 'Read', { file_path: piece }, lat), resultat('r2', { total: 10, extra: lat }),
      j({ type: 'system', subtype: 'compact_boundary', isSidechain: true }), appel('e0', 'Edit', { file_path: join(clone, 'a.ts') }, lat), resultat('e0', { extra: lat }), ...editer('e1')];
    const r = mesurerFil(lignes, [piece], clone);
    expect(r.compactions).toBe(1);
    expect(r.fenetres[0]).toMatchObject({ ecritures: 1, sans_relecture: 1 });
  });
});

describe('L1088 : revue 9533b5db', () => {
  const lat = { isSidechain: true };
  const contenu = Array.from({ length: 10 }, (_, i) => `règle ${i + 1}`).join('\n');

  it('majeur 1 : un fichier de sous-agent (isSidechain sur toutes ses lignes) est mesuré ; dans le fil principal, ces lignes restent écartées', () => {
    const sous = [appel('r1', 'Read', { file_path: piece }, lat), resultat('r1', { total: 10, extra: lat }), j({ type: 'system', subtype: 'compact_boundary', isSidechain: true }),
      appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }, lat), resultat('e1', { extra: lat })];
    const r = mesurerFil([j({ type: 'user', isSidechain: true, cwd: clone, message: { role: 'user', content: 'Tâche du sous-agent' } }), ...sous], [piece], clone);
    expect(r.compactions).toBe(1);
    expect(r.fenetres[0]).toMatchObject({ ecritures: 1, sans_relecture: 1 });
    const principal = mesurerFil([brief([piece]), ...sous], [piece], clone);
    expect(principal.compactions).toBe(0);
  });

  it('majeur 1, dossier : subagents/agent-*.jsonl marqué isSidechain partout compte sa compaction et son écriture', () => {
    const t = join(dir, 't'), s = join(t, 's1'), sous = join(s, 'subagents');
    mkdirSync(sous, { recursive: true });
    writeFileSync(`${s}.jsonl`, [brief([piece])].join('\n') + '\n');
    writeFileSync(join(sous, 'agent-a.jsonl'), [appel('r1', 'Read', { file_path: piece }, lat), resultat('r1', { total: 10, extra: lat }),
      j({ type: 'system', subtype: 'compact_boundary', isSidechain: true }), appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }, lat), resultat('e1', { extra: lat })].join('\n') + '\n');
    const r = mesurer([t]);
    expect(r).toMatchObject({ mesures: 2, compactions: 1, ecritures_sans_relecture: 1 });
    expect(verdict(r)).toBe('positif');
  });

  it('majeur 2 : Read et Edit lancés dans le même tour, résultats après : l\'Edit est sans relecture ; résultat du Read avant l\'Edit : relue', () => {
    const tour = j({ type: 'assistant', cwd: clone, message: { content: [{ type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: piece } },
      { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: join(clone, 'a.ts') } }] } });
    const enRetard = mesurerFil([...lire('r1'), compaction(), tour, resultat('r2', { total: 10 }), resultat('e1')], [piece], clone);
    expect(enRetard.fenetres[0]).toMatchObject({ ecritures: 1, sans_relecture: 1, premiere: 'sans_relecture' });
    const aTemps = mesurerFil([...lire('r1'), compaction(), ...lire('r2'), ...editer('e1')], [piece], clone);
    expect(aTemps.fenetres[0].premiere).toBe('relue');
  });

  it('majeur 3 : cat entier d\'une ancienne version (pièce changée ici depuis) : incertaine ; cat identique au fichier : relue', () => {
    const cat = (id: string, texte: string) => [appel(id, 'Bash', { command: `cat ${piece}` }), resultat(id, { texte })];
    writeFileSync(piece, `${contenu}\nrègle 11\n`);
    const r = mesurerFil([...lire('r1'), compaction(), ...cat('c1', contenu), ...editer('e1')], [piece], clone);
    expect(r.fenetres[0]).toMatchObject({ sans_relecture: 0, incertaines: 1, premiere: 'incertaine' });
    expect(mesurerFil([...lire('r1'), compaction(), ...cat('c1', `${contenu}\nrègle 11`), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('relue');
    // un Read entier depuis la compaction l'emporte sur un cat périmé
    expect(mesurerFil([...lire('r1'), compaction(), ...cat('c1', contenu), ...lire('r2', {}, 11), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('relue');
  });

  it('Codex : une reprise qui introduit une nouvelle pièce la fait mesurer ; le résumé de compaction n\'ajoute pas de pièce', () => {
    const p2 = join(dir, 'p2.md');
    const reprise = j({ type: 'user', cwd: clone, message: { role: 'user', content: `Étape suivante ; ici : \`${p2}\`.` } });
    const resume = j({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'Résumé : ici : `/resume/cite.md`' } });
    expect(piecesDuFil([brief([piece]), ...lire('r1'), resume, reprise])).toEqual([piece, p2]);
    writeFileSync(p2, 'a\nb\n');
    const t = join(dir, 't');
    mkdirSync(t);
    writeFileSync(join(t, 's.jsonl'), [brief([piece]), ...lire('r1'), compaction(), ...lire('r2'), reprise, ...lire('r3', {}, 2, p2), compaction(), ...lire('r4'), ...editer('e1')].join('\n') + '\n');
    const r = mesurer([t]);
    expect(r.ecritures_sans_relecture).toBe(1);
    expect(r.detail[0]).toMatchObject({ fenetres: [{ ecritures: 0 }, { sans_relecture: 1, manquantes: [p2] }] });
  });

  it('Codex : lectures de deux versions (pièce réécrite, ou totalLines changé entre deux Read) : sans relecture ; même version en deux morceaux : relue', () => {
    const ecrirePiece = [appel('w1', 'Write', { file_path: piece, content: contenu }), resultat('w1')];
    const reecrite = mesurerFil([...lire('r1'), compaction(), ...lire('r2', { limit: 5 }), ...ecrirePiece, ...lire('r3', { offset: 6, limit: 5 }), ...editer('e1')], [piece], clone);
    expect(reecrite.fenetres[0]).toMatchObject({ sans_relecture: 1, manquantes: [piece] });
    const changee = mesurerFil([...lire('r1'), compaction(), ...lire('r2', { limit: 5 }, 10), ...lire('r3', { offset: 6, limit: 7 }, 12), ...editer('e1')], [piece], clone);
    expect(changee.fenetres[0].sans_relecture).toBe(1);
    const meme = mesurerFil([...lire('r1'), compaction(), ...lire('r2', { limit: 5 }, 12), ...lire('r3', { offset: 6, limit: 7 }, 12), ...editer('e1')], [piece], clone);
    expect(meme.fenetres[0].premiere).toBe('relue');
    // lue puis modifiée avant la compaction : elle était lue, son absence depuis compte
    expect(mesurerFil([...lire('r1'), ...ecrirePiece, compaction(), ...editer('e1')], [piece], clone).fenetres[0]).toMatchObject({ sans_relecture: 1, manquantes: [piece] });
    // réécrite puis relue en entier ensuite : relue
    expect(mesurerFil([...lire('r1'), compaction(), ...ecrirePiece, ...lire('r3'), ...editer('e1')], [piece], clone).fenetres[0].premiere).toBe('relue');
  });

  it('Codex : transcript coupé juste après un appel Edit ou Bash (sans résultat) : l\'écriture n\'a pas eu lieu, rien de compté', () => {
    const coupeEdit = mesurerFil([...lire('r1'), compaction(), appel('e1', 'Edit', { file_path: join(clone, 'a.ts') })], [piece], clone);
    expect(coupeEdit.fenetres[0].ecritures).toBe(0);
    const coupeBash = mesurerFil([...lire('r1'), compaction(), appel('b1', 'Bash', { command: 'echo x > b.ts' })], [piece], clone);
    expect(coupeBash.fenetres[0].ecritures).toBe(0);
    expect(verdict(mesurer([], [piece]))).toBe('rien');
  });
});

describe('L1088 : pièces nommées par le fil', () => {
  it('brief du banc (« ici : `a`, `b` ») et refus du hook (« Lis d\'abord en entier (…) : a, b. Ces pièces »)', () => {
    expect(piecesNommees('Lis chaque pièce{{A_LIRE}} ; ici : `/b/p1.md`, `/b/p 2.md`. Puis')).toEqual(['/b/p1.md', '/b/p 2.md']);
    const refus = 'Lis d\'abord en entier (outil Read ; texte long : offset/limit jusqu\'à la dernière ligne ; PDF : pages jusqu\'à la dernière) : /b/p1.md, /b/fig.png. Ces pièces et documents';
    expect(piecesNommees(refus)).toEqual(['/b/p1.md', '/b/fig.png']);
    expect(piecesNommees('ici : `relatif.md`')).toEqual([]);
  });

  it('le brief est le premier message de l\'utilisateur, pas un résultat d\'outil qui cite un brief', () => {
    expect(piecesDuFil([brief([piece]), resultat('x', { texte: 'ici : `/autre/p.md`' })])).toEqual([piece]);
    const meta = j({ type: 'user', isMeta: true, message: { role: 'user', content: 'Sortie du hook SessionStart' } });
    expect(piecesDuFil([meta, resultat('x', { texte: 'ici : `/autre/p.md`' }), brief([piece])])).toEqual([piece]);
  });
});

describe('L1088 : mesure de dossiers et verdict', () => {
  const ecrire = (f: string, lignes: string[]) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, lignes.join('\n') + '\n'); return f; };

  it('dossier rapatrié : fil principal et sous-agent (pièces du principal, compaction propre), juge sans pièce non mesuré ; même fichier donné deux fois compté une fois', () => {
    const t = join(dir, 'transcripts');
    ecrire(join(t, 'bras', 'c1', 's1.jsonl'), [brief([piece]), ...lire('r1'), compaction(), ...editer('e1')]);
    ecrire(join(t, 'bras', 'c1', 's1', 'subagents', 'agent-a.jsonl'), [...lire('r9'), ...editer('e9')]);
    ecrire(join(t, 'juges', 'o1', 'j1.jsonl'), [j({ type: 'user', cwd: clone, message: { role: 'user', content: 'Juge.' } }), compaction(), ...editer('e1')]);
    const r = mesurer([t, join(t, 'bras', 'c1', 's1.jsonl')]);
    expect(r).toMatchObject({ fils: 3, mesures: 2, sans_pieces: 1, compactions: 1, fenetres_avec_ecriture: 1, ecritures_sans_relecture: 1, premieres_sans_relecture: 1 });
    expect(verdict(r)).toBe('positif');
    expect(rendre(r)).toContain('le lot continue');
  });

  it('aucune compaction suivie d\'écriture : « rien », pas un 0 ; relue partout : « zero » (le lot tombe)', () => {
    const t = join(dir, 't');
    ecrire(join(t, 's.jsonl'), [brief([piece]), ...lire('r1'), ...editer('e1')]);
    expect(verdict(mesurer([t]))).toBe('rien');
    ecrire(join(t, 's.jsonl'), [brief([piece]), ...lire('r1'), compaction(), ...lire('r2'), ...editer('e1')]);
    const r = mesurer([t]);
    expect(verdict(r)).toBe('zero');
    expect(rendre(r)).toContain('le lot tombe');
  });

  it('erreur vraie : un transcript illisible (disque réseau tombé en lecture) rend la mesure incomplète, jamais un 0', () => {
    const t = join(dir, 't');
    ecrire(join(t, 'a.jsonl'), [brief([piece]), ...lire('r1'), compaction(), ...lire('r2'), ...editer('e1')]);
    ecrire(join(t, 'b.jsonl'), ['{}']);
    const r = mesurer([t, join(dir, 'absent')], null, (f) => { if (f.endsWith('b.jsonl')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return readFileSync(f, 'utf8'); });
    expect(r.illisibles.map((i) => i.erreur).sort()).toEqual(['EIO', 'ENOENT']);
    expect(verdict(r)).toBe('incomplet');
    expect(rendre(r)).toContain('rien n\'est conclu');
  });

  it('en ligne de commande : codes 0 (mesuré), 3 (rien), 1 (incomplet), 2 (usage) ; --pieces remplace les pièces nommées', () => {
    const t = join(dir, 't'), f = ecrire(join(t, 's.jsonl'), [...lire('r1'), compaction(), ...editer('e1')]);
    const run = (...a: string[]) => spawnSync(process.execPath, ['scripts/relecture-compaction.mjs', ...a], { encoding: 'utf8' });
    expect(run(t).status).toBe(3); // sans brief : aucune pièce, rien de mesurable
    const avec = run('--pieces', piece, '--json', f);
    expect(avec.status).toBe(0);
    expect(JSON.parse(avec.stdout)).toMatchObject({ verdict: 'positif', ecritures_sans_relecture: 1 });
    expect(run('--pieces', piece, join(dir, 'absent')).status).toBe(1);
    expect(run().status).toBe(2);
    expect(run('--pieces').status).toBe(2);
    expect(run('--pieces', '--json', f).status).toBe(2); // --json pris pour une pièce : refusé, jamais une mesure sur la pièce « --json »
  });
});

describe('L1088 : revue 78eb5b0c', () => {
  const contenu = Array.from({ length: 10 }, (_, i) => `règle ${i + 1}`).join('\n');
  const bash = (id: string, command: string, opts: Parameters<typeof resultat>[1] = {}) => [appel(id, 'Bash', { command }), resultat(id, opts)];
  const editerPiece = (id: string, f = piece) => [appel(id, 'Edit', { file_path: f, old_string: 'règle 1', new_string: 'règle un' }), resultat(id)];
  const fil = (...l: string[]) => mesurerFil([...lire('r1'), compaction(), ...l], [piece], clone).fenetres[0];

  it('majeur : relecture entière, Edit de la pièce, puis Edit d\'un code : relue (la session a vu son propre changement) ; pièce dans le clone aussi', () => {
    expect(fil(...lire('r2'), ...editerPiece('p1'), ...editer('e1'))).toMatchObject({ ecritures: 1, sans_relecture: 0, premiere: 'relue', manquantes: [] });
    const dedans = join(clone, 'p.md');
    writeFileSync(dedans, `${contenu}\n`);
    const r = mesurerFil([...lire('r1', {}, 10, dedans), compaction(), ...lire('r2', {}, 10, dedans), ...editerPiece('p1', dedans), ...editer('e1')], [dedans], clone);
    expect(r.fenetres[0]).toMatchObject({ ecritures: 2, sans_relecture: 0, premiere: 'relue' });
    // Write et MultiEdit de la pièce après une relecture entière : pareil
    expect(fil(...lire('r2'), appel('w1', 'Write', { file_path: piece, content: contenu }), resultat('w1'), ...editer('e1')).premiere).toBe('relue');
  });

  it('majeur, autre sens : relue en partie avant son Edit, le reste après : deux versions, sans relecture ; jamais relue puis éditée : sans relecture', () => {
    expect(fil(...lire('r2', { limit: 5 }), ...editerPiece('p1'), ...lire('r3', { offset: 6, limit: 5 }), ...editer('e1'))).toMatchObject({ sans_relecture: 1, manquantes: [piece] });
    expect(fil(...editerPiece('p1'), ...editer('e1')).sans_relecture).toBe(1);
    // un Edit de la pièce en erreur n'a rien changé : les deux moitiés sont de la même version
    const rate = [appel('p1', 'Edit', { file_path: piece }), resultat('p1', { erreur: true })];
    expect(fil(...lire('r2', { limit: 5 }), ...rate, ...lire('r3', { offset: 6, limit: 5 }), ...editer('e1')).premiere).toBe('relue');
  });

  it('majeur : une commande Bash qui réécrit la pièce (contenu jamais vu) rend caduque la relecture entière ; relue ensuite : relue', () => {
    expect(fil(...lire('r2'), ...bash('b1', `echo x > ${piece}`), ...editer('e1'))).toMatchObject({ sans_relecture: 1, manquantes: [piece] });
    expect(fil(...lire('r2'), ...bash('b1', `echo x > ${piece}`), ...lire('r3'), ...editer('e1')).premiere).toBe('relue');
    expect(fil(...lire('r2'), ...bash('b1', `echo x > ${piece}.bak`), ...editer('e1')).premiere).toBe('relue'); // une autre cible
    // relue, éditée (acquise), puis réécrite par Bash : l'acquis tombe
    expect(fil(...lire('r2'), ...editerPiece('p1'), ...bash('b1', `echo x > ${piece}`), ...editer('e1')).sans_relecture).toBe(1);
    // « refus que ferait le hook » : le hook ne sépare pas les versions ; la pièce relue en entier depuis la compaction, il ne refuserait pas
    expect(fil(...lire('r2'), ...bash('b1', `echo x > ${piece}`), ...editer('e1'))).toMatchObject({ premiere: 'sans_relecture', refus_hook: false });
    expect(fil(...lire('r2', { limit: 5 }), ...bash('b1', `echo x > ${piece}`), ...editer('e1'))).toMatchObject({ premiere: 'sans_relecture', refus_hook: true });
    expect(fil(...editer('e1'), ...lire('r2'), ...editer('e2'))).toMatchObject({ ecritures: 2, sans_relecture: 1, refus_hook: true }); // seule la première écriture décide
    expect(fil(...lire('r2'), ...editer('e1'), ...bash('b1', `echo x > ${piece}`), ...editer('e2'))).toMatchObject({ ecritures: 2, sans_relecture: 1, refus_hook: false });
  });


  it('majeur, variante : écriture de la pièce et Edit lancés dans le même tour : l\'Edit a été décidé avec la pièce relue ; résultat de l\'écriture avant l\'Edit : caduque', () => {
    const tour = (nom: string, input: Record<string, unknown>) => [j({ type: 'assistant', cwd: clone, message: { content: [{ type: 'tool_use', id: 'x1', name: nom, input }] } }),
      appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }), resultat('x1'), resultat('e1')];
    expect(fil(...lire('r2'), ...tour('Bash', { command: `echo x > ${piece}` })).premiere).toBe('relue');
    expect(fil(...lire('r2'), ...tour('Write', { file_path: piece, content: 'x' })).premiere).toBe('relue');
    expect(fil(...lire('r2'), ...bash('x1', `echo x > ${piece}`), ...editer('e1')).premiere).toBe('sans_relecture');
    // moitié, Write de la pièce et Edit du même tour (résultats après), autre moitié : pour l'Edit jugé plus tard, le Write a bien eu lieu entre les deux
    const apres = mesurerFil([...lire('r1'), compaction(), ...lire('r2', { limit: 5 }), ...tour('Write', { file_path: piece, content: 'x' }), ...lire('r3', { offset: 6, limit: 5 }), ...editer('e2')], [piece], clone);
    expect(apres.fenetres[0]).toMatchObject({ ecritures: 2, sans_relecture: 2 });
  });

  describe('mineur : git, patch, --fix sur le dépôt de la pièce', () => {
    let p: string;
    const mesure = (cmd: string, opts: Parameters<typeof resultat>[1] = {}) => mesurerFil([...lire('r1', {}, 10, p), compaction(), ...lire('r2', { limit: 5 }, 10, p),
      ...bash('g1', cmd, opts), ...lire('r3', { offset: 6, limit: 5 }, 10, p), ...editer('e1')], [p], clone).fenetres[0];
    beforeEach(() => { mkdirSync(join(clone, 'docs')); p = join(clone, 'docs', 'p.md'); writeFileSync(p, `${contenu}\n`); });

    it('git checkout autre -- docs/p.md entre deux moitiés : deux versions, sans relecture (avant : relue)', () => {
      // la commande git elle-même est une écriture du clone, faite avec une moitié : sans relecture ; l'Edit qui suit aussi
      expect(mesure('git checkout autre -- docs/p.md')).toMatchObject({ ecritures: 2, sans_relecture: 2, incertaines: 0, manquantes: [p] });
      expect(mesure(`git restore ${p}`)).toMatchObject({ ecritures: 2, sans_relecture: 2 });
    });
    it('git stash, git checkout d\'une autre branche, patch, eslint --fix . ne nomment pas la pièce : sans effet, les deux moitiés se réunissent pour l\'Edit qui suit (revue 5c2d4486 ; avant : incertain)', () => {
      // la commande elle-même est une écriture du clone, faite avec une moitié : sans relecture ; l'Edit qui suit est relu
      for (const cmd of ['git stash', 'git checkout autre', 'patch -p1 < x.diff', 'npx eslint --fix .']) expect(mesure(cmd), cmd).toMatchObject({ ecritures: 2, sans_relecture: 1, incertaines: 0 });
    });
    it('git qui n\'écrit pas, ou dans un dépôt qui ne contient pas la pièce : les deux moitiés se réunissent, relue', () => {
      for (const cmd of ['git status', 'git stash list', `git -C ${dir}/ailleurs checkout -- docs/p.md`, 'cd docs && ls']) expect(mesure(cmd), cmd).toMatchObject({ ecritures: 1, sans_relecture: 0, incertaines: 0, premiere: 'relue' });
    });
    it('après un git stash, une relecture entière : relue', () => {
      const r = mesurerFil([...lire('r1', {}, 10, p), compaction(), ...bash('g1', 'git stash'), ...lire('r2', {}, 10, p), ...editer('e1')], [p], clone);
      expect(r.fenetres[0]).toMatchObject({ ecritures: 2, incertaines: 0, sans_relecture: 1 }); // le git stash lui-même précède la relecture
      expect(mesurerFil([...lire('r1', {}, 10, p), compaction(), ...lire('r0', {}, 10, p), ...bash('g1', 'git stash'), ...lire('r2', {}, 10, p), ...editer('e1')], [p], clone).fenetres[0]).toMatchObject({ ecritures: 2, incertaines: 0, sans_relecture: 0 });
    });
  });

  it('Codex : trois versions de 10, 12 puis 10 lignes lues en partie : les deux versions de 10 lignes ne se réunissent pas', () => {
    expect(fil(...lire('r2', { limit: 5 }, 10), ...lire('r3', { limit: 5 }, 12), ...lire('r4', { offset: 6, limit: 5 }, 10), ...editer('e1'))).toMatchObject({ sans_relecture: 1, manquantes: [piece] });
    // même version (10, 10) avec, entre les deux, un Read sans totalLines : réunies
    expect(fil(...lire('r2', { limit: 5 }, 10), appel('r3', 'Read', { file_path: piece, limit: 2 }), resultat('r3'), ...lire('r4', { offset: 6, limit: 5 }, 10), ...editer('e1')).premiere).toBe('relue');
    // la dernière version lue en entier après les autres : relue
    expect(fil(...lire('r2', { limit: 5 }, 10), ...lire('r3', { limit: 5 }, 12), ...lire('r4', {}, 10), ...editer('e1')).premiere).toBe('relue');
  });

  it('Codex : un README lu au passage, désigné comme référence après une écriture, ne reclasse pas cette écriture ; les suivantes comptent', () => {
    const readme = join(clone, 'README.md'), t = join(dir, 't');
    writeFileSync(readme, 'a\nb\n');
    mkdirSync(t);
    const reprise = j({ type: 'user', cwd: clone, message: { role: 'user', content: `Suite ; ici : \`${readme}\`.` } });
    writeFileSync(join(t, 's.jsonl'), [brief([piece]), ...lire('r1'), ...lire('r0', {}, 2, readme), compaction(), ...lire('r2'), ...editer('e1'), reprise, ...editer('e2')].join('\n') + '\n');
    const r = mesurer([t]);
    expect(r.detail[0]).toMatchObject({ fenetres: [{ ecritures: 2, sans_relecture: 1, premiere: 'relue', manquantes: [readme] }] });
    expect(r.premieres_sans_relecture).toBe(0);
    // désignée avant l'écriture : elle compte dès la première
    writeFileSync(join(t, 's.jsonl'), [brief([piece]), ...lire('r1'), ...lire('r0', {}, 2, readme), compaction(), ...lire('r2'), reprise, ...editer('e1')].join('\n') + '\n');
    expect(mesurer([t]).premieres_sans_relecture).toBe(1);
  });

  it('Codex, sous-agent : la pièce désignée au fil principal après l\'écriture du sous-agent (horodatages) ne la reclasse pas ; désignée avant : comptée', () => {
    const lat = { isSidechain: true }, readme = join(clone, 'README.md'), t = join(dir, 't'), sous = join(t, 's1', 'subagents');
    writeFileSync(readme, 'a\nb\n');
    mkdirSync(sous, { recursive: true });
    const a = (h: string) => ({ ...lat, timestamp: `2026-12-11T10:${h}:00.000Z` });
    const agent = [appel('r1', 'Read', { file_path: readme }, a('01')), resultat('r1', { total: 2, fichier: readme, extra: a('02') }), j({ type: 'system', subtype: 'compact_boundary', ...a('03') }),
      appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }, a('10')), resultat('e1', { extra: a('11') })];
    writeFileSync(join(sous, 'agent-a.jsonl'), agent.join('\n') + '\n');
    const principal = (h: string) => writeFileSync(join(t, 's1.jsonl'), j({ type: 'user', cwd: clone, timestamp: `2026-12-11T10:${h}:00.000Z`, message: { role: 'user', content: `Fais ; ici : \`${readme}\`.` } }) + '\n');
    principal('20');
    expect(mesurer([t])).toMatchObject({ ecritures_apres_compaction: 1, ecritures_sans_relecture: 0 });
    principal('05');
    expect(mesurer([t])).toMatchObject({ ecritures_apres_compaction: 1, ecritures_sans_relecture: 1 });
  });

  it('Codex : dernière ligne coupée au milieu du résultat d\'un Edit (avant is_error) : l\'écriture n\'est pas confirmée ; ligne entière : comptée', () => {
    const entier = resultat('e1', { erreur: true });
    const coupe = entier.slice(0, entier.indexOf('"is_error"'));
    expect(coupe).toContain('"tool_use_id":"e1"');
    expect(fil(appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }), coupe).ecritures).toBe(0);
    expect(fil(appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }), entier).ecritures).toBe(0); // en erreur
    expect(fil(appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }), resultat('e1')).ecritures).toBe(1);
  });

  it('Codex : cat entier d\'une pièce qui cite <persisted-output> (la note de mesure du lot) : relue ; sortie vraiment déportée : ne relit rien', () => {
    const texte = `${contenu}\nUne sortie déportée (\`<persisted-output>\`) ne relit rien.`;
    writeFileSync(piece, `${texte}\n`);
    const cat = (t: string) => bash('c1', `cat ${piece}`, { texte: t });
    expect(fil(...cat(texte), ...editer('e1')).premiere).toBe('relue');
    // la même sortie pour un fichier changé depuis ici : incertaine (elle n'est pas déportée)
    writeFileSync(piece, `${texte}\nplus\n`);
    expect(fil(...cat(texte), ...editer('e1')).premiere).toBe('incertaine');
    expect(fil(...cat(`<persisted-output>\nOutput too large (13KB). Full output saved to: /x.txt\n\nPreview (first 2KB):\n${texte}`), ...editer('e1')).premiere).toBe('sans_relecture');
  });

  it('Codex : `false && echo x > pièce` en échec après un Read entier : pas « sans relecture » (la redirection n\'a peut-être pas eu lieu) : incertaine', () => {
    const rate = bash('b1', `false && echo x > ${piece}`, { erreur: true, texte: 'Exit code 1' });
    expect(fil(...lire('r2'), ...rate, ...editer('e1'))).toMatchObject({ sans_relecture: 0, incertaines: 1, premiere: 'incertaine' });
    expect(fil(...lire('r2'), ...rate, ...lire('r3'), ...editer('e1')).premiere).toBe('relue'); // relue depuis : sûre
    expect(fil(...rate, ...editer('e1')).sans_relecture).toBe(1); // jamais relue : sans relecture dans les deux cas
    // refusée par un hook : rien n'a eu lieu
    expect(fil(...lire('r2'), ...bash('b1', `echo x > ${piece}`, { erreur: true, texte: 'PreToolUse:Bash hook error: non' }), ...editer('e1')).premiere).toBe('relue');
  });

  it('donnée périmée : un sous-agent de l\'ancien format qui réécrit la pièce dans le fil principal rend caduque la relecture du fil', () => {
    const lat = { isSidechain: true };
    const autre = [appel('w9', 'Write', { file_path: piece, content: 'x' }, lat), resultat('w9', { extra: lat })];
    expect(fil(...lire('r2'), ...autre, ...editer('e1'))).toMatchObject({ ecritures: 1, sans_relecture: 1 });
    expect(fil(...lire('r2'), ...autre, ...lire('r3'), ...editer('e1'))).toMatchObject({ ecritures: 1, sans_relecture: 0, premiere: 'relue' });
  });

  it('erreur vraie : fil principal illisible d\'un sous-agent donné seul : mesure incomplète, pas « sans pièce »', () => {
    const t = join(dir, 't'), sous = join(t, 's1', 'subagents'), lat = { isSidechain: true };
    mkdirSync(sous, { recursive: true });
    writeFileSync(join(t, 's1.jsonl'), brief([piece]) + '\n');
    writeFileSync(join(sous, 'agent-a.jsonl'), [appel('e1', 'Edit', { file_path: join(clone, 'a.ts') }, lat), resultat('e1', { extra: lat })].join('\n') + '\n');
    const r = mesurer([sous], null, (f) => { if (f.endsWith('s1.jsonl')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return readFileSync(f, 'utf8'); });
    expect(r.illisibles).toEqual([{ fichier: expect.stringMatching(/s1\.jsonl$/), erreur: 'EIO' }]);
    expect(verdict(r)).toBe('incomplet');
    expect(mesurer([sous])).toMatchObject({ illisibles: [], mesures: 1, sans_pieces: 0 });
  });
});

// Revue 81e57495 (11-12 17 h 51), relue sous la règle de la revue 5c2d4486 (11-12 20 h 27, cause de fond) : une commande Bash ne compte que si elle NOMME
// la pièce dans une forme de la liste fermée (redirection, tee, sed -i, rm, mv ou cp vers elle, git checkout ou restore) ; sinon elle est sans effet.
// La pièce `docs/p.md` est dans le clone, relue en entier, puis la commande, puis un Edit. Les cas qui attendaient « incertaine » (dossier qui contient
// la pièce) ou « sans relecture » hors de la liste (--write, git rm, git stash push, texte d'un script) attendent désormais « relue ».
describe('L1088 : revue 81e57495, sous la règle de la revue 5c2d4486', () => {
  let p: string;
  const bash = (id: string, command: string, cwd = clone) => [appel(id, 'Bash', { command }, { cwd }), resultat(id)];
  const apres = (cmd: string, cwd?: string) => mesurerFil([...lire('r1', {}, 10, p), compaction(), ...lire('r2', {}, 10, p), ...bash('b1', cmd, cwd), ...editer('e1')], [p], clone).fenetres[0];
  const RELUE = { sans_relecture: 0, incertaines: 0, premiere: 'relue' }, reecrite = () => ({ sans_relecture: 1, incertaines: 0, manquantes: [p] });
  const heredoc = (corps: string, lanceur = 'python3 -') => `${lanceur} <<'EOF'\n${corps}\nEOF`;
  beforeEach(() => { mkdirSync(join(clone, 'docs')); mkdirSync(join(clone, 'src')); p = join(clone, 'docs', 'p.md'); writeFileSync(p, `${Array.from({ length: 10 }, (_, i) => `règle ${i + 1}`).join('\n')}\n`); });

  describe('--fix et --write : hors de la liste fermée, jamais une réécriture', () => {
    it.each(['npx eslint --fix src/a.ts', 'npx prettier --write src/a.ts', 'prettier --write "src/**/*.ts"', 'pnpm exec eslint --fix src', 'cd src && npx eslint --fix .', 'ruff check --fix src'])(
      'une autre cible, la pièce reste relue : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it.each(['npx eslint --fix .', 'npx prettier --write docs', 'prettier --write "docs/*.md"', 'npx prettier --write "**/*.md"', 'npx eslint --fix', 'ruff check --fix', 'npm run lint -- --fix', 'cd docs && npx prettier --write .'])(
      'un dossier qui contient la pièce, ou aucune cible : la pièce n\'est pas nommée, relue (avant : incertaine) : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it.each(['npx prettier --write docs/p.md', 'npx eslint --fix src/a.ts docs/p.md', 'cd docs && npx prettier --write p.md'])(
      'la pièce nommée, forme hors de la liste : une lecture, relue (avant : sans relecture) : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it('lancé hors du dossier de la pièce, sans la nommer : relue', () => expect(apres('npx eslint --fix', join(clone, 'src'))).toMatchObject(RELUE));
  });

  describe('git : seuls checkout et restore de la pièce nommée', () => {
    it.each(['git checkout -b feat', 'git switch -c feat', 'git checkout -- a.ts', 'git checkout autre -- src/a.ts', 'git restore src/a.ts', 'git restore --source HEAD~1 src', 'git rm src/a.ts',
      'git reset HEAD docs/p.md', 'git reset', 'git stash drop', 'git stash push -- src/a.ts', 'git apply --check x.diff', 'git clean -fd src'])(
      'ne touche pas la pièce : relue : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it.each(['git checkout feat', 'git checkout -b feat origin/main', 'git switch feat', 'git checkout -- docs', 'git checkout -- .', 'git restore .', 'git reset --hard', 'git stash', 'git stash pop',
      'git stash push -- docs', 'git apply x.diff', 'git merge autre', 'git clean -fd', 'git -c core.x=y checkout feat'])(
      'tout un dossier qui contient la pièce : elle n\'est pas nommée, relue (avant : incertaine) : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it.each(['git checkout -- docs/p.md', 'git checkout docs/p.md', 'git restore docs/p.md', 'git checkout autre -- docs/p.md', 'git restore --source HEAD~1 docs/p.md', 'git -c core.x=y checkout -- docs/p.md'])(
      'checkout ou restore de la pièce nommée : réécrite, sans relecture : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(reecrite()));
    it.each(['git rm docs/p.md', 'git stash push -- docs/p.md', 'git add docs/p.md', 'git diff docs/p.md'])(
      'la pièce nommée, sous-commande hors de la liste : relue (git rm et git stash push, avant : sans relecture) : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
  });

  describe('python et node, en ligne ou par heredoc : le texte d\'un script n\'est plus lu', () => {
    it('heredoc d\'analyse qui n\'écrit rien, ou qui écrit ailleurs sans nommer la pièce ni son dossier : relue', () => {
      expect(apres(heredoc('import json, os\nfor d, _, fs in os.walk("."):\n    print(d, len(fs))'))).toMatchObject(RELUE);
      expect(apres(heredoc('import sys\nsys.stdout.write(open("docs/p.md").read())'))).toMatchObject(RELUE);
      expect(apres(heredoc('open("src/sortie.txt", "w").write("x")'))).toMatchObject(RELUE);
    });
    it('heredoc qui écrit dans le dossier de la pièce, ou la pièce elle-même par une fonction : relue (avant : incertaine, sans relecture) — limite écrite dans la doc', () => {
      expect(apres(heredoc('from pathlib import Path\nfor f in Path("docs").glob("*.md"):\n    f.write_text(f.read_text().upper())'))).toMatchObject(RELUE);
      expect(apres(heredoc('from pathlib import Path\nPath("docs/p.md").write_text("x")'))).toMatchObject(RELUE);
      expect(apres(heredoc('open("docs/p.md", "w").write("x")'))).toMatchObject(RELUE);
      expect(apres(heredoc(`require('fs').writeFileSync('${p}', 'x')`, 'node -'))).toMatchObject(RELUE);
    });
    it('node -e ou python -c d\'une ligne qui lit la pièce et écrit ailleurs n\'est pas une réécriture', () => {
      expect(apres(`node -e "require('fs').writeFileSync('sortie.txt', require('fs').readFileSync('${p}', 'utf8'))"`)).toMatchObject(RELUE);
      expect(apres(`python3 -c "open('sortie.txt', 'w').write(open('docs/p.md').read())"`)).toMatchObject(RELUE);
      expect(apres(`node -e "const fs = require('fs'); fs.writeFileSync('sortie.txt', fs.readFileSync('docs/p.md', 'utf8').length + '')"`)).toMatchObject(RELUE);
    });
    it('la ligne qui écrit la pièce par une fonction, ou par une variable : relue (avant : sans relecture, incertaine) — limite écrite dans la doc', () => {
      expect(apres(`node -e "require('fs').writeFileSync('${p}', 'x')"`)).toMatchObject(RELUE);
      expect(apres(`python3 -c "open('docs/p.md', 'w').write('x')"`)).toMatchObject(RELUE);
      expect(apres(`node -e "require('fs').copyFileSync('autre.md', 'docs/p.md')"`)).toMatchObject(RELUE);
      expect(apres(`node -e "const f = 'docs/p.md'; require('fs').writeFileSync(f, 'x')"`)).toMatchObject(RELUE);
    });
    it('le corps d\'un heredoc n\'est pas une commande ; ce qui suit sa fermeture en est une ; un heredoc jamais fermé reste lu', () => {
      expect(apres('cat > notes.txt <<EOF\ngit checkout -- docs/p.md\nEOF')).toMatchObject(RELUE);
      expect(apres('cat > notes.txt <<EOF\nnote\nEOF\ngit checkout -- docs/p.md')).toMatchObject(reecrite());
      expect(apres('cat > notes.txt <<EOF\ngit checkout -- docs/p.md')).toMatchObject(reecrite());
    });
    it('un script lancé par son fichier, ou une ligne qui ne nomme pas la pièce : relue ; la redirection d\'un interprète vers la pièce : réécrite', () => {
      expect(apres('node scripts/analyse.mjs docs/p.md')).toMatchObject(RELUE);
      expect(apres('node -e "console.log(1 + 1)"')).toMatchObject(RELUE);
      expect(apres(`python3 -c "print(open('docs/p.md').read())" > ${p}`)).toMatchObject(reecrite());
      expect(apres(`python3 -c "print(open('docs/p.md').read())" > ${p}.bak`)).toMatchObject(RELUE);
    });
  });

  describe('la pièce nommée depuis le dossier du cd précédent, ou de git -C', () => {
    it.each(['cd docs && git checkout -- p.md', 'git -C docs checkout -- p.md', 'cd docs; git restore p.md', 'cd src && git -C ../docs checkout autre -- p.md', 'cd docs && echo x > p.md'])(
      'la pièce est réécrite : sans relecture : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(reecrite()));
    it.each(['cd src && git checkout -- p.md', 'git -C src checkout -- p.md', 'git -C docs checkout -- autre.md', 'cd docs && git checkout -- autre.md'])(
      'un autre fichier du même nom, ou un autre fichier du dossier : relue : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it('git sur tout un dépôt, qu\'il contienne la pièce ou non : relue (le dossier au-dessus, avant : incertaine)', () => {
      expect(apres(`git -C ${dir}/ailleurs stash`)).toMatchObject(RELUE);
      expect(apres('git stash', join(dir, 'ailleurs'))).toMatchObject(RELUE);
      expect(apres(`git -C ${dir} stash`, join(dir, 'ailleurs'))).toMatchObject(RELUE);
    });
  });

  it('le hook de lecture garde sa règle : la mesure d\'une écriture du clone ne change pas (git checkout -b, eslint --fix d\'un autre fichier restent des écritures du clone)', () => {
    for (const cmd of ['git checkout -b feat', 'npx eslint --fix src/a.ts']) expect(apres(cmd), cmd).toMatchObject({ ecritures: 2 });
    expect(apres('git status')).toMatchObject({ ecritures: 1 });
  });

  // Les scénarios rejoués par la revue 5c2d4486, tels quels : pièce relue en entier, la commande, puis un Edit.
  describe('revue 5c2d4486 : scénarios de la revue', () => {
    it('majeur : cd absolu + python -c qui lit un autre fichier (open(x, encoding=…)) : relue, avec ou sans le cd', () => {
      const lecture = `python3 -c "print(open('package.json', encoding='utf-8').read())"`;
      expect(apres(`cd ${clone} && ${lecture}`)).toMatchObject(RELUE);
      expect(apres(lecture)).toMatchObject(RELUE);
    });
    it('majeur : cd absolu + node -e execSync, cd absolu + heredoc python d\'analyse : relue', () => {
      expect(apres(`cd ${clone} && node -e "const { execSync } = require('child_process'); console.log(execSync('git status').toString())"`)).toMatchObject(RELUE);
      expect(apres(`cd ${clone} && ${heredoc('import os, subprocess\nfor d, _, fs in os.walk("."):\n    print(d, len(fs))')}`)).toMatchObject(RELUE);
    });
    it('majeur : un « / » de division dans un script qui écrit ailleurs : relue', () => {
      expect(apres(`node -e "require('fs').writeFileSync('/tmp/o.txt', String(6 / 2))"`)).toMatchObject(RELUE);
    });
    it('mineur : normpath( et normalize( sur le chemin de la pièce ne sont pas des rm : relue', () => {
      expect(apres(`python3 -c "import os; print(os.path.normpath('docs/p.md'))"`)).toMatchObject(RELUE);
      expect(apres(`node -e "console.log(require('path').normalize('docs/p.md'))"`)).toMatchObject(RELUE);
      expect(apres(`python3 -c "print('{}'.format('docs/p.md'))"`)).toMatchObject(RELUE);
    });
    it('mineur : (cd docs && git checkout -- p.md) et pushd docs && git checkout -- p.md réécrivent la pièce : sans relecture', () => {
      expect(apres('(cd docs && git checkout -- p.md)')).toMatchObject(reecrite());
      expect(apres('pushd docs && git checkout -- p.md')).toMatchObject(reecrite());
    });
    it('hors périmètre de la revue, demandé par le lead : git restore --staged ne touche que l\'index : relue ; avec --worktree : réécrite', () => {
      for (const cmd of ['git restore --staged docs/p.md', 'git restore -S docs/p.md', 'cd docs && git restore --staged p.md']) expect(apres(cmd), cmd).toMatchObject(RELUE);
      for (const cmd of ['git restore --staged --worktree docs/p.md', 'git restore -SW docs/p.md', 'git restore -W docs/p.md', 'git restore --source HEAD docs/p.md']) expect(apres(cmd), cmd).toMatchObject(reecrite());
    });
  });

  describe('revue 5c2d4486 : la liste fermée, chaque forme dans les deux sens', () => {
    it.each(['echo x > docs/p.md', 'echo x >> docs/p.md', 'echo x >"docs/p.md"', 'echo x 2> docs/p.md', 'echo x | tee docs/p.md', 'echo x | tee -a autre.md docs/p.md', 'sed -i s/a/b/ docs/p.md', 'sed -i.bak -e s/a/b/ docs/p.md',
      'sed --in-place s/a/b/ docs/p.md', 'rm docs/p.md', 'rm -f src/a.ts docs/p.md', 'mv autre.md docs/p.md', 'cp -f autre.md docs/p.md', '/bin/rm docs/p.md', 'FORCE=1 rm docs/p.md', 'ls && (echo x > docs/p.md)'])(
      'la pièce nommée par un chemin relatif : réécrite : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(reecrite()));
    it('la pièce nommée par son chemin absolu, quel que soit le dossier courant : réécrite', () => {
      for (const cmd of [`echo x > ${p}`, `rm ${p}`, `cp autre.md '${p}'`, `git checkout -- ${p}`, `cd src && sed -i s/a/b/ ${p}`, `cd "$RACINE" && rm ${p}`]) expect(apres(cmd), cmd).toMatchObject(reecrite());
      expect(apres(`rm ${p}`, join(dir, 'ailleurs'))).toMatchObject(reecrite());
    });
    it.each(['echo x > docs/q.md', 'echo x >> docs/p.md.bak', 'echo x | tee docs/q.md', 'sed -i s/a/b/ docs/q.md', 'sed -n 1,5p docs/p.md', 'sed s/a/b/ docs/p.md', 'rm docs/q.md', 'rm docs/*.md', 'rm -rf docs',
      'mv autre.md docs/q.md', 'mv docs/p.md docs/q.md', 'cp docs/p.md /tmp/copie.md', 'cp autre.md docs', 'echo docs/p.md', 'grep règle docs/p.md', 'wc -l < docs/p.md', 'touch docs/p.md', 'cd src && rm docs/p.md'])(
      'une autre cible, la pièce seulement lue ou source, un dossier ou un glob, une forme hors de la liste : relue : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it('une forme de la liste en échec : elle a peut-être eu lieu, incertaine', () => {
      const rate = [appel('b1', 'Bash', { command: 'cd docs && rm p.md' }, { cwd: clone }), resultat('b1', { erreur: true, texte: 'Exit code 1' })];
      const r = mesurerFil([...lire('r1', {}, 10, p), compaction(), ...lire('r2', {}, 10, p), ...rate, ...editer('e1')], [p], clone).fenetres[0];
      expect(r).toMatchObject({ sans_relecture: 0, incertaines: 1, premiere: 'relue' }); // la commande en échec est décidée avec la pièce relue ; l'Edit qui suit est incertain
      const sansNom = [appel('b1', 'Bash', { command: 'cd docs && rm *.md' }, { cwd: clone }), resultat('b1', { erreur: true, texte: 'Exit code 1' })];
      expect(mesurerFil([...lire('r1', {}, 10, p), compaction(), ...lire('r2', {}, 10, p), ...sansNom, ...editer('e1')], [p], clone).fenetres[0]).toMatchObject(RELUE);
    });
  });

  describe('revue 5c2d4486 : le dossier courant connu', () => {
    it.each(['(cd docs && rm p.md)', '( cd docs && rm p.md )', '(cd docs; (cd ../src && ls); rm p.md)', 'pushd docs; rm p.md', 'pushd src && pushd ../docs && popd && popd && rm docs/p.md', '(cd docs && ls); rm docs/p.md',
      '((cd docs && ls) && rm docs/p.md)', '{ cd docs; rm p.md; }', '{ cd docs; ls; }; rm p.md', 'cd docs && ls | tee p.md', 'echo "a)" && cd docs && rm p.md'])(
      'cd, pushd, popd, sous-shell et accolades suivis : réécrite : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(reecrite()));
    it.each(['(cd docs && ls) && rm p.md', '(cd docs && ls); git checkout -- p.md', '(cd src && rm p.md)', 'pushd docs && popd && rm p.md', 'pushd docs && cd ../src && popd && rm p.md', '(cd docs && (cd ../src && rm p.md))'])(
      'le dossier rendu par la fin du sous-shell ou par popd : un autre p.md, relue : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it.each(['cd "$RACINE/docs" && rm p.md', 'cd $RACINE && rm docs/p.md', 'cd - && rm docs/p.md', 'cd && rm docs/p.md', 'cd ~ && rm docs/p.md', 'popd && rm docs/p.md', 'cd `pwd` && rm docs/p.md',
      'git -C "$RACINE" checkout -- docs/p.md', 'cd $RACINE && git -C docs checkout -- p.md', 'rm "$RACINE/docs/p.md"',
      // lus au pied de la lettre, ces chemins retomberaient sur la pièce
      'cd $RACINE/.. && rm docs/p.md', 'rm $RACINE/../docs/p.md', 'cd ~/.. && rm docs/p.md', 'cd docs && cd - && rm ../p.md', 'cd `pwd`/.. && rm docs/p.md', 'git -C $RACINE/.. checkout -- docs/p.md'])(
      'dossier courant inconnu (variable, cd -, cd seul, ~, popd sans pushd) : un chemin relatif ne nomme plus la pièce, relue : %s', (cmd) => expect(apres(cmd), cmd).toMatchObject(RELUE));
    it('dossier courant inconnu : un chemin relatif n\'est pas lu depuis la racine du disque', () => {
      const racine = '/piece-absente-l1088.md'; // absente d'ici : la couverture vient de totalLines
      const fil = (cmd: string) => mesurerFil([...lire('r1', {}, 10, racine), compaction(), ...lire('r2', {}, 10, racine), ...bash('b1', cmd), ...editer('e1')], [racine], clone).fenetres[0];
      expect(fil('cd $RACINE && rm piece-absente-l1088.md')).toMatchObject(RELUE);
      expect(fil('cd / && rm piece-absente-l1088.md')).toMatchObject({ sans_relecture: 1, incertaines: 0, manquantes: [racine] });
    });
    it('le dossier inconnu redevient connu par un cd absolu', () => {
      expect(apres(`cd $RACINE && cd ${clone}/docs && rm p.md`)).toMatchObject(reecrite());
      expect(apres(`cd $RACINE && git -C ${clone} checkout -- docs/p.md`)).toMatchObject(reecrite());
    });
  });
});
