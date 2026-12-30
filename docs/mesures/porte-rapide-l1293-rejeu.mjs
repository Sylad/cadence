// Rejeu des portes rouges passées contre la sélection de la porte rapide (L1293) : la preuve de docs/mesures/porte-rapide-l838.md.
// usage, depuis la racine du dépôt : node docs/mesures/porte-rapide-l1293-rejeu.mjs <dossier des états de run> <sortie.json> [--large]
// Pour chaque porte rouge d'un état `cadence-*.json` ou `.bb-cadence-*.json` (run lancé depuis un worktree), du 08 au 30-12-2026, l'arbre du commit intégré (sinon de la branche du run) est
// extrait sous un dossier `.cadence-run/` (un dossier pointé, comme le worktree d'un vrai run : vitest n'y relance rien pour package.json),
// `choisir` est appelé avec le cadence.yaml du dépôt courant, et vitest dit si chaque fichier de test rouge serait joué.
// Fichiers du lot : ceux des commits qui citent le lot entre `base` et le commit intégré. Sans --large, les fichiers de la correction de
// la porte et des suivantes en sont retirés (borne étroite : le lot avant sa correction, moins tout fichier que la correction a aussi
// touché) ; avec --large, seuls ceux des corrections suivantes le sont (borne large). Aucun test n'est joué.
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const LARGE = args.includes('--large');
const [ETATS, SORTIE] = args.filter((a) => a !== '--large');
if (!ETATS || !SORTIE) { console.error('usage : node docs/mesures/porte-rapide-l1293-rejeu.mjs <dossier des états> <sortie.json> [--large]'); process.exit(2); }
const W = process.cwd();
const charge = (f) => import(pathToFileURL(path.join(W, f)).href);
const p = await charge('scripts/porte-rapide.mjs');
const { failedTests } = await charge('scripts/rouges-porte.mjs');
const yaml = (await import('yaml')).parse(fs.readFileSync(path.join(W, 'cadence.yaml'), 'utf8'));
const { createVitest } = await import('vitest/node');
const cfg = p.lirePorteRapide(yaml.run, yaml.porte, '');
const toujours = new Set(yaml.bounds.find((b) => b.paths.includes('**')).tests);
const git = (...a) => cp.spawnSync('git', a, { cwd: W, encoding: 'utf8', maxBuffer: 1 << 28 });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rejeu-l1293-'));
const res = [];

for (const f of fs.readdirSync(ETATS).filter((x) => /^(\.bb-)?cadence-.*\.json$/.test(x)).sort()) {
  let s; try { s = JSON.parse(fs.readFileSync(path.join(ETATS, f), 'utf8')); } catch { continue; }
  const jour = s.debut?.slice(0, 10); if (!jour || jour < '2026-12-08' || jour > '2026-12-30') continue;
  const rouges = (s.portes ?? []).map((x, i) => ({ ...x, i })).filter((x) => !x.ok); if (!rouges.length) continue;
  const lot = String(s.lot).split('/')[0];
  // le commit jugé : celui qui est intégré, sinon la branche du run, sinon sa référence d'archive (refs/cadence/archive/…<id du run>)
  const sommet = s.integre || git('rev-parse', '--verify', '--quiet', String(s.branche)).stdout.trim()
    || git('for-each-ref', '--format=%(objectname) %(refname)', 'refs/cadence/archive/').stdout.split('\n').find((l) => l.includes(String(s.id)))?.split(' ')[0];
  const base = { run: f, lot: s.lot, etat: s.etat, sommet: sommet?.slice(0, 9) };
  if (!sommet || git('cat-file', '-e', `${sommet}^{commit}`).status) {
    for (const r of rouges) res.push({ ...base, porte: r.i + 1, resultat: 'non rejouable', cause: 'commit introuvable' });
    continue;
  }
  const commits = git('log', '--format=%H %s', `${s.base}..${sommet}`).stdout.trim().split('\n')
    .filter((l) => l.includes(`(${lot}`) || !s.integre).map((l) => l.split(' ')[0]);
  const etat = new Map();
  for (const c of commits.reverse()) {
    for (const l of git('diff-tree', '--no-commit-id', '--name-status', '-r', '--no-renames', c).stdout.trim().split('\n').filter(Boolean)) {
      const [k, n] = l.split('\t'); etat.set(n, k);
    }
  }
  const root = path.join(TMP, '.cadence-run', String(s.id ?? f.replace(/\.json$/, ''))); fs.mkdirSync(root, { recursive: true });
  cp.execSync(`git archive ${sommet} | tar -xC "${root}"`, { cwd: W }); fs.symlinkSync(path.join(W, 'node_modules'), path.join(root, 'node_modules'));
  cp.execSync('git init -q && git add -A . >/dev/null 2>&1', { cwd: root });
  for (const [k, r] of rouges.entries()) {
    const c = (s.corrections ?? [])[k]; const out = { ...base, porte: r.i + 1, commits: commits.length };
    if (!c) { res.push({ ...out, resultat: 'non rejouable', cause: 'rouge non gardé dans l’état' }); continue; }
    const apres = new Set((s.corrections ?? []).slice(LARGE ? k + 1 : k).flatMap((x) => x.fichiers ?? []));
    const fichiers = [...new Set(failedTests(c.rouge).map((t) => t.replace(/^\|[^|]*\| /, '').split(' > ')[0]))];
    out.rouges = fichiers;
    if (!fichiers.length) {
      const l = String(c.rouge).split('\n');
      res.push({ ...out, resultat: l[0].startsWith('$ npx tsc') ? 'build ou cliquet' : 'sans test nommé', cause: l.slice(0, 3).join(' ¦ ').slice(0, 200) });
      continue;
    }
    const touches = [...etat].filter(([n, x]) => x !== 'D' && !apres.has(n)).map(([n]) => n).filter((n) => fs.existsSync(path.join(root, n)));
    const retires = [...etat].filter(([n, x]) => x === 'D' && !apres.has(n)).map(([n]) => n);
    out.touches = touches.length;
    const sel = p.choisir(root, touches, retires, cfg, yaml);
    if (sel.motif) { res.push({ ...out, resultat: 'suite entière', cause: sel.motif.slice(0, 120) }); continue; }
    const related = sel.fichiers ?? touches;
    const vus = []; let err; process.chdir(root);
    try {
      const v = await createVitest('test', { configLoader: 'runner', watch: false, cache: false, root, related });
      try { for (const t of fichiers) if ((await v.getRelevantTestSpecifications([t])).length) vus.push(t); } finally { await v.close(); }
    } catch (e) { err = String(e).slice(0, 200); }
    process.chdir(W);
    const resultat = err ? 'non rejouable' : !vus.length ? 'manqué' : vus.every((t) => toujours.has(t)) ? 'vu par la règle **' : 'vu par la sélection';
    res.push({ ...out, vus, resultat, cause: err, pkg: touches.includes('package.json') });
  }
  fs.rmSync(root, { recursive: true, force: true });
  console.log(s.lot, res.filter((x) => x.run === f).map((x) => x.resultat).join(', '));
}
fs.rmSync(TMP, { recursive: true, force: true });
fs.writeFileSync(SORTIE, JSON.stringify(res, null, 1));
const compte = {}; for (const x of res) compte[x.resultat] = (compte[x.resultat] ?? 0) + 1;
console.log(res.length, 'portes rouges :', Object.entries(compte).map(([k, n]) => `${k} ${n}`).join(', '));
