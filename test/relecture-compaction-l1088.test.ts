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
    expect(r.fenetres).toEqual([{ compaction: 1, ecritures: 1, sans_relecture: 0, incertaines: 0, premiere: 'relue', manquantes: [] }]);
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
