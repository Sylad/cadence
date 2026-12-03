import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAS, CITATIONS_HORS_COMMANDE, COMMANDES_DOCUMENTEES } from '../scripts/golden-master-cas.mjs';
import { INSTANT, bilanRejeu, construirePaquet, ecarts, jouer, lireGolden, main, normaliser } from '../scripts/golden-master.mjs';
import { delaiSousCharge, tempDir } from './helpers.js';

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

describe('L1032 — golden master des commandes documentées', () => {
  let paquet = '';
  let joues: Record<string, string> = {};
  beforeAll(async () => {
    paquet = construirePaquet(tempDir());
    joues = await jouer({ pkg: paquet });
  }, delaiSousCharge(240_000));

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
    const ecritures = ['add', 'start', 'done', 'drop', 'note', 'move', 'archive', 'ignore', 'docs-ok', 'estimate', 'title', 'public', 'visible', 'screen'];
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
  }, delaiSousCharge(60_000));

  it('R6 — l environnement est figé : date du plan, horloge de Node, aucune variable de l appelant', () => {
    expect(joues['lecture--now']).toContain(`projet-golden — ${INSTANT.slice(0, 10)}`);
    expect(joues['ecriture--news-new']).toContain('2026-12-01');
    expect(joues['lecture--session-context']).toContain('<RACINE>/home/.cadence/hud-context absent');
    expect(Object.values(joues).join('\n')).not.toContain(racine);
  });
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
    expect(normaliser('commit 0123abc et 0123456789abcdef0123456789abcdef01234567', ctx)).toBe('commit <sha> et <sha>');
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
});
