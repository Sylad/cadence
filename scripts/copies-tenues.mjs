// L1389 : quelle copie de cadence un processus vivant a chargée. Un run lancé par le lien (`~/.local/bin/cadence` → `<root>/service` → une copie) charge
// la copie servie à son départ ; après une bascule, le même chemin désigne la copie neuve, et /proc ne dit plus laquelle il a chargée. Vécu du 01-01,
// 14 h 07 : la copie c85c1b6f4a99 effacée sous un run de 54 min (ENOENT …/v2/briefs/bras-A.md). La mise en service note donc, à chaque bascule, les
// processus passés par le lien et leur copie : `<root>/tenues/<pid>-<départ>-<boot>.json`, `{ copies }`. Le nom est l'identité du processus : un pid
// repris, ou le même pid après un redémarrage, a un autre nom. La note finit avec lui, tué compris, et la purge la retire.
// Rien à déclarer dans les commandes : run, verify --gate, moteur, salle… sont vus par leur ligne de commande.
import { mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bootId } from './verrou-banc.mjs';

/** Un processus plus jeune a pu lire le lien avant ou après la bascule (node démarre lentement sous charge) : il tient les deux copies. */
const JEUNE_S = 60;
/** Tops par seconde du champ 22 de /proc/<pid>/stat (USER_HZ, 100 sur Linux). */
const TOPS = 100;

const ou = (f, sinon) => { try { return f(); } catch { return sinon; } };
const dossier = (root) => join(root, 'tenues');

/** Le départ (tops depuis le démarrage de la machine) d'un processus vivant ; null s'il est mort, zombie compris (tué, pas encore relevé par son parent). */
function departDe(pid) {
  const stat = ou(() => readFileSync(`/proc/${pid}/stat`, 'utf8'), '');
  const champs = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return !stat || champs[0] === 'Z' || champs[0] === 'X' ? null : champs[19];
}

/** Le nom de la copie de `releases` où mène `chemin` par un lien ; null s'il n'y mène pas, ou s'il la nomme lui-même (la purge le lit alors tout seul). */
function copieParLien(chemin, racines) {
  if (racines.some((r) => chemin.startsWith(`${r}/`))) return null;
  const vrai = ou(() => realpathSync(chemin), '');
  const racine = racines.find((r) => vrai.startsWith(`${r}/`));
  return racine ? vrai.slice(racine.length + 1).split('/')[0] : null;
}

/** Les processus vivants dont un argument mène à une copie par un lien : `{ pid, depart }`. */
function passesParLeLien(releases) {
  const racines = [...new Set([resolve(releases), ou(() => realpathSync(releases), resolve(releases))])];
  return ou(() => readdirSync('/proc'), []).filter((n) => /^\d+$/.test(n)).flatMap((pid) => {
    const args = ou(() => readFileSync(`/proc/${pid}/cmdline`, 'utf8'), '').split('\0').filter((a) => a.includes('/'));
    if (!args.length) return [];
    const cwd = ou(() => readlinkSync(`/proc/${pid}/cwd`), '/');
    if (!args.some((a) => copieParLien(resolve(cwd, a), racines))) return [];
    const depart = departDe(pid);
    return depart === null ? [] : [{ pid, depart }];
  });
}

/**
 * Note, pour chaque processus passé par le lien et pas encore noté, les copies qu'il a pu charger. À appeler juste avant la bascule, puis juste après
 * (`apres`) pour celui qui est parti entre les deux. `servieDepuis` : l'heure (ms) où `ancienne` a été mise en service ; un processus plus vieux, jamais
 * noté (bascule faite par une version d'avant L1389), a chargé une copie inconnue : il les tient toutes.
 */
export function noterTenues({ root, releases, ancienne, nouvelle, servieDepuis, apres = false }) {
  const boot = bootId(), deja = new Set(ou(() => readdirSync(dossier(root)), []));
  const uptime = Number(ou(() => readFileSync('/proc/uptime', 'utf8'), '0').split(' ')[0]);
  for (const { pid, depart } of passesParLeLien(releases)) {
    const nom = `${pid}-${depart}-${boot}.json`, age = uptime - Number(depart) / TOPS;
    if (deja.has(nom)) continue;
    let copies = apres || age < JEUNE_S ? [ancienne, nouvelle] : [ancienne];
    if (!apres && Date.now() - age * 1000 < servieDepuis - 1000) copies = readdirSync(releases);
    mkdirSync(dossier(root), { recursive: true });
    const tmp = join(dossier(root), `.${nom}.${process.pid}`);
    writeFileSync(tmp, JSON.stringify({ copies: [...new Set(copies)] }));
    renameSync(tmp, join(dossier(root), nom));
  }
}

/** Les copies tenues par un processus encore vivant ; la note d'un mort est retirée. La note illisible d'un vivant lève : la purge ne retire alors rien. */
export function copiesTenues(root) {
  const tenues = new Set(), boot = bootId();
  for (const nom of ou(() => readdirSync(dossier(root)), [])) {
    const m = /^(\d+)-(\d+)-(.*)\.json$/.exec(nom), f = join(dossier(root), nom);
    if (!m) continue;
    if (m[3] !== boot || departDe(m[1]) !== m[2]) {
      rmSync(f, { force: true });
      continue;
    }
    let copies;
    try {
      ({ copies } = JSON.parse(readFileSync(f, 'utf8')));
      copies.forEach((c) => tenues.add(c));
    } catch (e) {
      throw new Error(`note illisible du processus vivant ${m[1]} : ${f} (${e.message})`);
    }
  }
  return tenues;
}

/** L'heure (ms) de la dernière mise en service d'une copie, lue de son marqueur ; 0 sans marqueur (rien n'en est déduit). */
export const servieLe = (marqueur) => ou(() => statSync(marqueur).mtimeMs, 0);
