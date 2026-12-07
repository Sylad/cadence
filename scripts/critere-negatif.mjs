#!/usr/bin/env node
// Mesure du critère négatif (D-27) : part des lots spec dont un défaut échappé aurait été pris par un critère négatif.
//   node scripts/critere-negatif.mjs [--plan .cadence/raf.yaml] [--archive .cadence/archive] [--classement <json>] [--since AAAA-MM-JJ] [--json]
// Candidats (calculés) : un lot spec (spec: true ou screen: page) terminé, et un lot qui le cite dans son titre, ouvert le jour de sa fin ou
// après. Classement (jugé, docs/mesures/critere-negatif-l759.json) : pour chaque paire, `echappe` (un défaut du comportement livré par le lot
// spec, vu après sa livraison — pas une suite de revue ni un lot dont il n'est que la victime) et `negatif` (une règle « ce qui ne doit PAS
// arriver » du lot spec, testée, l'aurait pris). Mesure = lots spec dont un défaut échappé est pris par un critère négatif / lots spec à défaut
// échappé. Une paire sans classement est listée « à classer » et n'entre pas dans la mesure. `--since` : lots spec finis ce jour ou après.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const IDS = /\bL\d+\b/g;

/** Les lots d'un fichier de plan (ou d'archive) : la clé `lots`, ou le document s'il est une liste. */
function lotsDe(texte) {
  const d = parse(texte);
  const l = Array.isArray(d) ? d : d?.lots;
  return Array.isArray(l) ? l.filter((x) => x && typeof x.id === 'string') : [];
}

const jour = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' ? v.slice(0, 10) : null);
const estSpec = (l) => l.spec === true || l.screen === 'page';

/** Les paires (lot spec terminé, lot ouvert ensuite qui le cite dans son titre). */
export function candidats(lots) {
  const spec = new Map(lots.filter((l) => estSpec(l) && l.status === 'done' && jour(l.finished)).map((l) => [l.id, l]));
  const out = [];
  for (const s of lots) {
    if (spec.has(s.id) || !jour(s.created)) continue;
    for (const id of new Set(String(s.title ?? '').match(IDS) ?? [])) {
      const l = spec.get(id);
      if (l && jour(s.created) >= jour(l.finished)) out.push({ lot: id, fini: jour(l.finished), suite: s.id });
    }
  }
  return out;
}

/** La mesure : paires classées, lots spec à défaut échappé, ceux qu'un critère négatif aurait pris, et la part. */
export function mesurer(paires, classement, since) {
  const cle = (p) => `${p.lot}>${p.suite}`;
  const retenues = paires.filter((p) => !since || p.fini >= since);
  const aClasser = retenues.filter((p) => !classement[cle(p)]).map(cle);
  const echappes = new Set(), pris = new Set();
  for (const p of retenues) {
    const c = classement[cle(p)];
    if (!c?.echappe) continue;
    echappes.add(p.lot);
    if (c.negatif) pris.add(p.lot);
  }
  const part = echappes.size ? pris.size / echappes.size : null;
  return { paires: retenues.length, aClasser, echappes: [...echappes].sort(), pris: [...pris].sort(), part };
}

export function rendre(m) {
  const pc = m.part === null ? 'n/d' : `${Math.round(m.part * 100)} %`;
  const l = [`critère négatif : ${m.pris.length} lot(s) spec sur ${m.echappes.length} à défaut échappé auraient été pris — ${pc}`];
  l.push(`  pris : ${m.pris.join(', ') || '—'}`, `  défaut échappé : ${m.echappes.join(', ') || '—'}`, `  paires candidates : ${m.paires}`);
  if (m.aClasser.length) l.push(`  à classer (hors mesure) : ${m.aClasser.join(', ')}`);
  return l.join('\n');
}

export function main(argv, cwd = process.cwd()) {
  const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
  const plan = opt('--plan', join(cwd, '.cadence/raf.yaml'));
  const archive = opt('--archive', join(cwd, '.cadence/archive'));
  const lots = lotsDe(readFileSync(plan, 'utf8'));
  if (existsSync(archive)) for (const f of readdirSync(archive).filter((x) => x.endsWith('.yaml')).sort()) lots.push(...lotsDe(readFileSync(join(archive, f), 'utf8')));
  const classement = JSON.parse(readFileSync(opt('--classement', join(cwd, 'docs/mesures/critere-negatif-l759.json')), 'utf8')).classement ?? {};
  const m = mesurer(candidats(lots), classement, opt('--since'));
  return argv.includes('--json') ? JSON.stringify(m, null, 2) : rendre(m);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(main(process.argv.slice(2)));
