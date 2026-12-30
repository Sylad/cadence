// Garde-fous de qualité du code : mesure (ESLint + typescript-eslint + sonarjs, knip, jscpd) et cliquet.
// Le cliquet compare la mesure à qualite-baseline.json : l'existant passe, rien ne peut empirer, ce qui baisse se fige.
// Exception (L1308, D-136) : la longueur d'une ligne ou d'un fichier qui monte est signalée (« À surveiller »), elle ne refuse rien.
// Lancé par `npm run qualite` (porte.build et CI) ; la recette est dans docs/qualite.md.
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeDeSignal, signalDit } from './signal-porte.mjs';
import { configChangee, declarationsEnChemin, differences, ecartsALaMesure, fichiersDifferents, haussesDeConfig, lireSiPresent, lotDeConfigQuiMonte, lotsDeConfig, mesurerAuCommit } from './lot-de-config.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { direTestsDeLot } from './tests-de-lot.mjs';

export const BASELINE = 'qualite-baseline.json';

/** Où lire le chiffre d'une règle ESLint dans son message (« Maximum allowed is 400 » donne le seuil, pas la mesure). */
const MESURE = {
  'max-lines': /too many lines \((\d+)\)/,
  'max-lines-per-function': /too many lines \((\d+)\)/,
  'max-params': /too many parameters \((\d+)\)/,
  'max-depth': /nested too deeply \((\d+)\)/,
  complexity: /complexity of (\d+)/,
  'sonarjs/cognitive-complexity': /from (\d+) to the/,
};

// une règle sans chiffre dans son message (erreur d'analyse, directive inutile) pèse 1 par occurrence
const chiffre = (regle, message) => {
  const m = MESURE[regle]?.exec(message);
  return m ? Number(m[1]) : 1;
};

const ajouter = (mesure, cle, n) => { mesure[cle] = (mesure[cle] ?? 0) + n; };
const chemin = (racine, fichier) => relative(racine, fichier).split('\\').join('/');

/** Sortie JSON d'ESLint → par fichier et par règle : le nombre de dépassements et la somme des chiffres mesurés (`|total`). */
export function lireEslint(json, racine) {
  const mesure = {};
  for (const f of json) {
    for (const m of f.messages) {
      // ruleId nul : erreur d'analyse, ou directive eslint-disable inutile ; comptée, jamais ignorée
      const regle = m.ruleId ?? 'analyse';
      const base = `eslint|${chemin(racine, f.filePath)}|${regle}`;
      ajouter(mesure, base, 1);
      // la somme, pas le pire : une fonction qui grossit sans dépasser la pire du fichier fait monter le total
      ajouter(mesure, `${base}|total`, chiffre(regle, m.message));
    }
  }
  return mesure;
}

const TYPES_KNIP = ['dependencies', 'devDependencies', 'optionalPeerDependencies', 'unlisted', 'binaries', 'unresolved', 'exports', 'types', 'duplicates', 'catalog'];

/** Sortie JSON de knip → par fichier et par sorte de code mort : le nombre d'éléments. */
export function lireKnip(json, racine) {
  const mesure = {};
  for (const f of json.files ?? []) ajouter(mesure, `knip|${chemin(racine, f)}|files`, 1);
  for (const i of json.issues ?? []) {
    for (const t of TYPES_KNIP) if (i[t]?.length) ajouter(mesure, `knip|${i.file}|${t}`, i[t].length);
    // enumMembers est un objet { enum: [membres] }, pas une liste
    const membres = Object.values(i.enumMembers ?? {}).reduce((n, l) => n + l.length, 0);
    if (membres) ajouter(mesure, `knip|${i.file}|enumMembers`, membres);
  }
  return mesure;
}

/** Rapport JSON de jscpd → par fichier, le nombre de blocs dupliqués qui le touchent et leur total de lignes (`|lignes`). */
export function lireJscpd(rapport) {
  const mesure = {};
  for (const d of rapport.duplicates ?? []) {
    for (const nom of [d.firstFile.name, d.secondFile.name]) {
      ajouter(mesure, `jscpd|${nom}`, 1);
      ajouter(mesure, `jscpd|${nom}|lignes`, d.lines ?? 0);
    }
  }
  return mesure;
}

// Les directives qui éteignent un contrôle au lieu de corriger le code : un fichier qui en gagne une empire, comme pour une règle.
// (ESLint les ignore déjà : eslint.config.mjs pose noInlineConfig ; on les compte aussi, pour que la tentative se voie.)
// Chaque motif exige le commentaire qui porte la directive : le même texte dans une chaîne, une regex ou une phrase n'éteint rien.
const DIRECTIVES = {
  'eslint-disable': /\/[/*][ \t]*eslint-disable/g,
  'jscpd-ignore': /\/[/*][ \t]*jscpd:ignore-(?:start|end)/g,
  'knip-tag': /(?:\/\*\*|^[ \t]*\*)[^\n]*?@(?:public|internal|beta|alpha|alias|lintignore|knipignore)\b/gm,
};

/**
 * Par fichier et par sorte de directive (`directive|fichier|nom`), le nombre d'occurrences — dans les seuls fichiers que
 * l'outil concerné analyse (`perimetres[nom]` : chemins relatifs à `racine`). Une directive dans un fichier qu'ESLint ne
 * lint pas, ou que .jscpd.json ignore, n'éteint rien : elle n'est pas comptée.
 */
export function lireDirectives(racine, perimetres) {
  const mesure = {};
  for (const [nom, re] of Object.entries(DIRECTIVES)) {
    for (const f of new Set(perimetres[nom] ?? [])) {
      const n = readFileSync(join(racine, f), 'utf8').match(re)?.length ?? 0;
      if (n) ajouter(mesure, `directive|${f}|${nom}`, n);
    }
  }
  return mesure;
}

/** Ce qui empire (une clé neuve ou plus haute que la base), ce qui baisse (plus bas ou disparu). */
export function comparer(base, courant) {
  const pires = [];
  const mieux = [];
  for (const cle of new Set([...Object.keys(base), ...Object.keys(courant)])) {
    const avant = base[cle] ?? 0;
    const apres = courant[cle] ?? 0;
    if (apres > avant) pires.push({ cle, avant, apres });
    else if (apres < avant) mieux.push({ cle, avant, apres });
  }
  return { pires, mieux };
}

/**
 * « outil|chemin|règle[|total ou lignes] » (jscpd : « jscpd|chemin[|lignes] ») : le chemin peut contenir « | », il se lit entre l'outil et la fin,
 * qui n'en contient pas. Tout lecteur du chemin ou de la règle d'une clé passe par ici (L1330).
 * « total » ou « lignes » n'est la mesure finale qu'après le chemin et la règle : sinon c'est le nom d'une règle (libre en SARIF, PMD…).
 */
function partiesDeCle(cle) {
  const p = cle.split('|');
  const regle = p[0] === 'jscpd' ? 0 : 1;
  const mesure = /^(total|lignes)$/.test(p.at(-1)) && p.length > 2 + regle ? 1 : 0;
  const fin = p.length - mesure - regle;
  return { outil: p[0], chemin: p.slice(1, fin).join('|'), fin: p.slice(fin) };
}
export const cheminDeCle = (cle) => partiesDeCle(cle).chemin;

const sansTotal = (cle) => cle.replace(/\|total$/, '');
// L1308 : les règles de longueur (ligne, fichier). La longueur d'une fonction n'en est pas : elle refuse comme la complexité.
const LONGUEURS = new Set(['max-lines', 'cadence/max-len']);
/** Vrai pour une clé `eslint|fichier|règle` (ou son `|total`) qui mesure la longueur d'une ligne ou d'un fichier : sa hausse est signalée, jamais refusée. */
export function estLongueur(cle) {
  // la règle se lit par la fin : un nom de fichier peut contenir « | »
  const p = sansTotal(cle).split('|');
  return p[0] === 'eslint' && p.length > 2 && LONGUEURS.has(p.at(-1));
}
const garder = (mesure, voulue) => Object.fromEntries(Object.entries(mesure).filter(([cle]) => voulue(cle)));
const longueurs = (mesure) => garder(mesure, estLongueur);
const bloquantes = (mesure) => garder(mesure, (cle) => !estLongueur(cle));

/** Les hausses de longueur à dire, une par fichier et par règle : la clé `|total` quand elle monte, le départ le plus bas et l'arrivée la plus haute des hausses reçues. */
function haussesDites(hausses) {
  const parCle = new Map();
  for (const h of hausses.filter((x) => estLongueur(x.cle))) {
    const deja = parCle.get(h.cle);
    parCle.set(h.cle, deja ? { cle: h.cle, avant: Math.min(h.avant, deja.avant), apres: Math.max(h.apres, deja.apres), note: h.note ?? deja.note } : h);
  }
  return [...parCle.values()].filter((h) => h.cle !== sansTotal(h.cle) || !parCle.has(`${h.cle}|total`)).sort((a, b) => (a.cle < b.cle ? -1 : 1));
}

const SURVEILLER = 'À surveiller : ', FIN_SIGNAL = ' hausse(s) de longueur (ligne ou fichier), signalée(s) sans refuser :';
/** Le signal des hausses de longueur (« À surveiller »), vide sans hausse : il s'ajoute au verdict sans changer son code. */
export function aSurveiller(hausses) {
  const dites = haussesDites(hausses);
  return dites.length ? `\n${SURVEILLER}${dites.length}${FIN_SIGNAL}\n${dites.map(ligne).join('\n')}` : '';
}
// la note d'une hausse que le lot n'a pas faite : la base ne suit pas une longueur qui monte, la porte de chaque lot suivant la redit
const HORS_LOT = 'fichier que ce lot ne touche pas';
const PAS_MONTEE = 'pas plus long qu\'au départ du lot';
/**
 * Les hausses du signal d'aSurveiller dont l'en-tête est `lignes[i]`, chacune sur une ligne qui se lit seule (le journal de cadence run), sans celles
 * notées HORS_LOT ou PAS_MONTEE ; [] si cette ligne n'en est pas un.
 */
export function haussesDuSignal(lignes, i) {
  const l = lignes[i];
  if (!l.startsWith(SURVEILLER) || !l.endsWith(FIN_SIGNAL)) return [];
  const n = Number(l.slice(SURVEILLER.length, -FIN_SIGNAL.length));
  const duLot = (h) => ![HORS_LOT, PAS_MONTEE].some((note) => h.endsWith(` — ${note}`));
  return lignes.slice(i + 1, i + 1 + n).filter(duLot).map((h) => `${SURVEILLER}${h.trim()}`);
}
/** Les lignes d'un détail de run, hausses de longueur à la fin : la ligne de fin d'un run n'en montre que le début (v2/src/run/relais.ts). */
export const haussesEnDernier = (lignes) => [false, true].flatMap((hausse) => lignes.filter((l) => l.startsWith(SURVEILLER) === hausse));

/** La mesure à écrire dans la base : une longueur qui a monté (`hausses`) y garde sa valeur d'avant (absente si elle n'y était pas) et reste signalée tant qu'elle dépasse. */
function sansHausseDeLongueur(mesure, base, hausses) {
  const montees = new Set(hausses.filter((h) => estLongueur(h.cle)).map((h) => sansTotal(h.cle)));
  const valeur = (cle, n) => (montees.has(sansTotal(cle)) ? Math.min(n, base[cle] ?? 0) : n);
  return Object.fromEntries(Object.entries(mesure).map(([cle, n]) => [cle, valeur(cle, n)]).filter(([, n]) => n > 0));
}

/**
 * La mesure à écrire par `--migrer` : les longueurs au-delà de leur crédit retirées d'abord (`empire(longueurs)` les rend, voir comparerMigration) ; si le
 * total d'une règle monte encore, sans fichier fautif, ce sont toutes ses hausses : la base d'une longueur ne remonte jamais, même sous celle du départ.
 */
function longueursMigrees(mesure, base, empire) {
  const montees = empire(longueurs(mesure));
  const sansFautifs = sansHausseDeLongueur(mesure, base, montees);
  const totauxEnHausse = new Set(empire(longueurs(sansFautifs)).map((h) => h.cle));
  const restantes = comparer(base, sansFautifs).pires.filter((h) => totauxEnHausse.has(`${regleDeCle(`${sansTotal(h.cle)}|total`)}${TOUS_FICHIERS}`));
  return sansHausseDeLongueur(sansFautifs, base, restantes);
}

/**
 * Les hausses de longueur à signaler, quel que soit le verdict : la mesure au-dessus de la base (telle que la commande la laisse), et ce que le lot a écrit
 * dans sa base au-dessus du départ ou, pour un fichier neuf, au-dessus de sa mesure (il pourrait grossir jusque-là sans signal au lot suivant).
 * Une hausse que le lot n'a pas faite et n'a pas écrite le dit : fichier qu'il ne touche pas (HORS_LOT) ou pas plus long qu'au départ (PAS_MONTEE).
 */
function haussesDeLongueur(racine, mesure, ref) {
  if (!existsSync(join(racine, BASELINE))) return [];
  const base = longueurs(lireBase(racine));
  const courante = longueurs(mesure);
  const reelles = comparer(base, courante).pires;
  if (!ref?.base) return reelles;
  const existe = existeAuDepart(ref);
  const ecrites = [
    ...remontees(longueurs(ref.base), base, courante, existe, lienDe(racine, ref)),
    ...neufsAuDessus(base, courante, existe).map(({ cle, avant, apres }) => ({ cle, avant: apres, apres: avant })),
  ];
  const note = (h) => (h.apres > (courante[h.cle] ?? 0) ? `écrit dans ${BASELINE}, la mesure est ${courante[h.cle] ?? 0}` : h.note);
  return [...ecrites.map((h) => ({ ...h, note: note(h) })), ...reelles.map(attributionAuLot(racine, ref, ecrites))];
}
/**
 * La règle d'attribution, pour la porte et la fusion : la hausse réelle `h` (mesure au-dessus de la base) revient telle quelle si elle est du lot
 * (`ecrites` : il a relevé la base de ce fichier ; ou il le touche et l'a allongé), sinon avec en `note` la raison qui l'en écarte.
 */
export function attributionAuLot(racine, ref, ecrites) {
  const ecrits = new Set(ecrites.map((h) => cheminDeCle(h.cle)));
  const touches = ref.touches && new Set(ref.touches());
  const montee = monteeDepuisLeDepart(racine, ref);
  return (h) => {
    const fichier = cheminDeCle(h.cle);
    if (ecrits.has(fichier)) return h;
    if (touches && !touches.has(fichier)) return { ...h, note: HORS_LOT };
    return montee(h) ? h : { ...h, note: PAS_MONTEE };
  };
}
/**
 * Vrai pour une hausse (mesure au-dessus de la base) qui dépasse aussi la mesure du fichier au départ du lot : la base ne suit pas une longueur qui
 * monte, un fichier raccourci ou inchangé peut rester au-dessus d'elle. Sans mesure au départ (fichier absent alors, `ref` sans contenu, contenu ou
 * ESLint en échec), la hausse reste au lot. Chaque fichier n'est mesuré qu'une fois.
 */
function monteeDepuisLeDepart(racine, ref) {
  const departs = new Map();
  const mesurerAuDepart = (fichier) => {
    try {
      const texte = ref.contenu?.(fichier) ?? null;
      return texte === null ? {} : longueursLues(racine, ['--stdin', '--stdin-filename', fichier], texte);
    } catch {
      return {};
    }
  };
  return ({ cle, apres }) => {
    const fichier = cheminDeCle(cle);
    if (!departs.has(fichier)) departs.set(fichier, mesurerAuDepart(fichier));
    return apres > (departs.get(fichier)[cle] ?? 0);
  };
}
// le délai d'un `git show` du contenu d'une source (R16) : un git bloqué (clone partiel) sort en code 2 au lieu d'attendre sans fin ; QUALITE_GIT_DELAI_MS le règle (tests)
const DELAI_GIT = Number(process.env.QUALITE_GIT_DELAI_MS) || 60000;
// les clés `eslint|fichier|règle` et `jscpd|fichier` comptent des occurrences ; les autres portent le chiffre à additionner
const estCompteur = (cle) => { const { outil, fin } = partiesDeCle(cle); return (outil === 'eslint' && fin.length === 1) || (outil === 'jscpd' && !fin.length); };

/** Le total de chaque mesure (outil, règle) sur tous les fichiers : ce que la ligne de base pèse en tout. */
function totaux(mesure) {
  const t = {};
  for (const [cle, n] of Object.entries(mesure)) {
    if (!estCompteur(cle)) ajouter(t, regleDeCle(cle), n);
  }
  return t;
}

/** Les lignes non vides d'un texte (espaces de bord retirés), comptées par multiensemble. */
function lignesDe(texte) {
  const m = new Map();
  for (const l of texte.split('\n')) { const t = l.trim(); if (t) m.set(t, (m.get(t) ?? 0) + 1); }
  return m;
}

/**
 * Le lien d'un fichier neuf à sa source (R14, R18) : `lien(chemin)` rend, parmi les fichiers de `base` (la base du point de départ), la
 * source dont le fichier neuf tient le plus de lignes que la source avait au départ ET a perdues depuis, à condition qu'elles fassent 50 %
 * des lignes non vides du fichier neuf ; null sinon. `lien.proche(chemin)` rend cette source la plus proche même sous le seuil, avec la part
 * des lignes du fichier neuf qui en viennent (`{ source, part }`, null si aucune source n'en a perdu une seule) : le refus la nomme (R15).
 * `lecture` : `depart(chemin)` (contenu au point de départ, null si le fichier n'y était pas, lève si git échoue), `courant(chemin)` (la
 * source aujourd'hui, null si elle a disparu : elle a tout perdu) et `neuf(chemin)`. Le contenu d'une source se lit une fois (cache), au
 * premier fichier neuf qui en a besoin, jamais sans fichier neuf à relier ; le résultat d'un fichier neuf aussi.
 */
export function creerLien(base, lecture) {
  const sources = [...new Set(Object.keys(base).map(cheminDeCle))].sort();
  const pertes = new Map(); // source → ses lignes perdues depuis le départ (ligne → nombre)
  const perdues = (source) => {
    if (!pertes.has(source)) {
      const avant = lecture.depart(source);
      if (avant === null) pertes.set(source, null); // absente de l'arbre du départ : pas une source
      else {
        const apres = lignesDe(lecture.courant(source) ?? '');
        const perte = new Map();
        for (const [l, n] of lignesDe(avant)) if (n > (apres.get(l) ?? 0)) perte.set(l, n - (apres.get(l) ?? 0));
        pertes.set(source, perte);
      }
    }
    return pertes.get(source);
  };
  const proches = new Map(); // fichier neuf → { source, part } ou null
  const proche = (neuf) => {
    if (proches.has(neuf)) return proches.get(neuf);
    const lignes = lignesDe(lecture.neuf(neuf) ?? '');
    const total = [...lignes.values()].reduce((a, n) => a + n, 0);
    let meilleure = { source: null, part: 0 };
    for (const source of total ? sources : []) { // rien à lire pour un fichier vide ou illisible
      const perte = perdues(source);
      if (!perte) continue;
      let liees = 0;
      for (const [l, n] of lignes) liees += Math.min(n, perte.get(l) ?? 0);
      if (liees / total > meilleure.part) meilleure = { source, part: liees / total };
      if (liees === total) break; // aucune autre source ne peut en lier davantage
    }
    proches.set(neuf, meilleure.part > 0 ? meilleure : null);
    return proches.get(neuf);
  };
  const lien = (neuf) => { const p = proche(neuf); return p && p.part * 2 >= 1 ? p.source : null; };
  return Object.assign(lien, { proche });
}

const regleDeCle = (cle) => { const { outil, fin } = partiesDeCle(cle); return [outil, ...fin].join('|'); };
const TOUS_FICHIERS = ' (total, tous fichiers)';
const MENTION = 'fichier neuf : au-delà de ce que sa source a perdu';
// ce que le refus dit de la source d'un fichier neuf : la source liée, sinon la plus proche et la part de ses lignes (sous les 50 % du lien), sinon aucune
const sourceDuRefus = (source, fichier, lien) => {
  const p = source === null ? lien?.proche?.(fichier) : null;
  return source !== null ? `source la plus proche : ${source}` : p ? `source la plus proche : ${p.source}, ${Math.floor(p.part * 100)} % de ses lignes en viennent (lien à partir de 50 %)` : 'aucune source';
};

/** Les fichiers neufs qui portent un chiffre positif, groupés par source (null : aucune) et par outil-règle, avec la somme de leurs mesures. */
function groupesDeNeufs(apres, existe, lien) {
  const groupes = new Map();
  const liens = new Map();
  for (const [cle, n] of Object.entries(apres)) {
    const fichier = cheminDeCle(cle);
    if (estCompteur(cle) || n <= 0 || existe(fichier)) continue;
    if (!liens.has(fichier)) liens.set(fichier, lien ? lien(fichier) : null);
    const source = liens.get(fichier);
    const regle = regleDeCle(cle);
    // la clé distingue « aucune source » (null) d'un fichier du départ qui s'appellerait « null »
    const id = `${source === null ? '-' : `+${source}`}\0${regle}`;
    const groupe = groupes.get(id) ?? { source, regle, cles: [], somme: 0 };
    groupe.cles.push([cle, n]);
    groupe.somme += n;
    groupes.set(id, groupe);
  }
  return [...groupes.values()];
}

/** Ce que `source` a perdu sur `regle` depuis `depart` : la somme, sur ses clés qui portent un chiffre, de la valeur du départ moins la mesure courante, bornée à 0. */
const perteDeSource = (depart, apres, source, regle) => Object.entries(depart).reduce((t, [k, v]) => (!estCompteur(k) && cheminDeCle(k) === source && regleDeCle(k) === regle ? t + Math.max(0, v - (apres[k] ?? 0)) : t), 0);

/**
 * Le passage de `avant` (la base du lot) à `apres` quand des fichiers ont été déplacés ou découpés : une clé d'un fichier qui existait
 * (`existe(chemin)`) ne peut pas monter, le total de chaque mesure sur tous les fichiers non plus, et un fichier neuf qui porte un chiffre
 * n'est crédité que par la source du départ dont `lien(chemin)` le dit issu : pour chaque source et chaque outil-règle, la somme de ses
 * fichiers neufs est au plus ce que la source a perdu depuis `depart` (la base du départ du lot, `avant` pour la porte). Un fichier neuf
 * sans source ne reçoit aucun crédit. Rend ce qui empire.
 */
export function comparerMigration(avant, apres, existe, lien, depart = avant) {
  const pires = comparer(avant, Object.fromEntries(Object.entries(apres).filter(([cle]) => existe(cheminDeCle(cle))))).pires;
  const ta = totaux(avant);
  const tb = totaux(apres);
  for (const cle of Object.keys(tb)) if (tb[cle] > (ta[cle] ?? 0)) pires.push({ cle: `${cle}${TOUS_FICHIERS}`, avant: ta[cle] ?? 0, apres: tb[cle] });
  for (const { source, regle, cles, somme } of groupesDeNeufs(apres, existe, lien)) {
    if (source !== null && somme <= perteDeSource(depart, apres, source, regle)) continue;
    for (const [cle, n] of cles) pires.push({ cle, avant: 0, apres: n, note: `${MENTION} (${sourceDuRefus(source, cheminDeCle(cle), lien)})` });
  }
  return pires;
}

/**
 * La base du lot telle que la porte la juge contre le départ : une clé d'un fichier neuf (absent du départ, `existe`) dont le fichier ne mesure plus rien
 * (morceau migré puis renommé, supprimé ou ramené à 0) ne couvre rien et sort du jugement : elle ne donne rien à personne (un fichier qui reparaît sous
 * ce nom est jugé par son contenu), et la refuser coincerait la base jusqu'au prochain --ecrire (R10, R11). Tant que le fichier mesure quelque chose, sa
 * clé est jugée à la VALEUR écrite dans la base, pas à la mesure : gonflée à la main au-dessus de ce que sa source a perdu, elle est refusée (R3, R11),
 * sinon elle deviendrait au lot suivant la clé d'un fichier « qui existait » et le laisserait grossir. Un gain non figé d'un morceau migré reste couvert :
 * sa clé a été acceptée dans la perte de sa source, qui ne fait que grandir.
 */
const baseJugee = (base, mesure, existe) => Object.fromEntries(Object.entries(base).filter(([k]) => existe(cheminDeCle(k)) || (mesure[k] ?? 0) > 0));

const trier = (mesure) => Object.fromEntries(Object.entries(mesure).sort(([a], [b]) => (a < b ? -1 : 1)));

export const lireBase = (racine) => JSON.parse(readFileSync(join(racine, BASELINE), 'utf8'));
/** Le texte de la ligne de base : trié par clé, JSON indenté de 2 espaces, terminé par un saut de ligne. */
export const serialiser = (mesure) => `${JSON.stringify(trier(mesure), null, 2)}\n`;
const ecrireBase = (racine, mesure) => writeFileSync(join(racine, BASELINE), serialiser(mesure));

function lancer(racine, bin, args, accepte, input) {
  // un outil absent ferait sortir node avec 1 et rien sur stdout, que le JSON.parse d'après lirait comme « Unexpected end of JSON input »
  if (!existsSync(join(racine, 'node_modules', bin))) throw new Error(`${bin.split('/')[0]} est absent de node_modules (${racine}) : lancer « npm install » puis relancer.`);
  // Le bin d'ESLint active le cache de compilation de Node (/tmp/node-compile-cache), clé = chemin du module : chaque worktree de run y laissait
  // ~6 500 fichiers jamais repris, jusqu'à épuiser les inodes de /tmp et rougir la porte sur ENOSPC (L962, 551 370 fichiers le 09-12).
  const env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' };
  const r = spawnSync(process.execPath, [join(racine, 'node_modules', bin), ...args], { cwd: racine, env, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  // un outil qui plante ne doit jamais passer pour « zéro défaut » ; tué par un signal, rien n'est mesuré : le script sort avec 128 + n et la porte
  // de cadence run rejoue la commande entière une fois et le note (L932, L1026) — jamais de rejeu ici, il jetterait le plantage au vert (L851, 299fea53)
  const signal = codeDeSignal(r), plante = signal ? ` — un plantage de l'outil (${signalDit(signal)}), pas une mesure : la porte de cadence run rejoue la commande une fois (L1026)` : '';
  const echec = `${bin} a échoué (code ${r.status}${r.signal ? `, tué par ${r.signal}` : ''})${plante} : ${r.error?.message ?? r.stderr.slice(0, 500)}`;
  if (r.error || !accepte.includes(r.status)) throw Object.assign(new Error(echec), { signal });
  return r.stdout;
}

const lireJson = (racine, f) => JSON.parse(readFileSync(join(racine, f), 'utf8'));

/** Les fichiers que chaque outil a analysés : ESLint et jscpd les listent dans leur sortie, knip se lit dans ses globs `project` moins `ignore`. */
export function perimetres(racine, eslint, jscpd) {
  // le `!` final d'un motif knip le marque pour `knip --production` ; globSync le lirait comme un caractère du nom (L1045, L1046)
  const knip = lireJson(racine, 'knip.json'), motifs = (cle) => (knip[cle] ?? []).map((m) => m.replace(/!$/, ''));
  const sources = Object.values(jscpd.statistics?.formats ?? {}).flatMap((f) => Object.keys(f.sources ?? {}));
  return {
    'eslint-disable': eslint.map((f) => chemin(racine, f.filePath)),
    'jscpd-ignore': sources.map((f) => chemin(racine, f)),
    'knip-tag': globSync(motifs('project'), { cwd: racine, exclude: [...motifs('ignore'), 'node_modules/**'] }).map((f) => f.split('\\').join('/')),
  };
}

/** Les longueurs (estLongueur) des seuls `fichiers` (relatifs à `racine`), par ESLint seul : la fusion de la base les dit avant la porte (L1330). Sans fichier, rien n'est lancé ; un fichier illisible lève une erreur. */
export function mesurerLongueurs(racine, fichiers) {
  return fichiers.length ? longueursLues(racine, ['--', ...fichiers]) : {};
}
// `entree` : le texte jugé par `--stdin`
function longueursLues(racine, args, entree) {
  const json = JSON.parse(lancer(racine, 'eslint/bin/eslint.js', ['-f', 'json', ...args], [0, 1], entree));
  const illisibles = json.flatMap((f) => f.messages.filter((m) => m.fatal).map((m) => `${chemin(racine, f.filePath)} (${m.message})`));
  if (illisibles.length) throw new Error(`ESLint ne peut pas lire ${illisibles.join(', ')}`);
  return longueurs(lireEslint(json, racine));
}

/** Joue les trois outils dans `racine` (qui porte eslint.config.mjs, knip.json et .jscpd.json) et rend la mesure à plat. */
export function mesurer(racine) {
  const eslint = JSON.parse(lancer(racine, 'eslint/bin/eslint.js', ['-f', 'json', '.'], [0, 1]));
  const knip = JSON.parse(lancer(racine, 'knip/bin/knip.js', ['--reporter', 'json'], [0, 1]));
  const sortie = mkdtempSync(join(tmpdir(), 'qualite-jscpd-'));
  try {
    lancer(racine, 'jscpd/bin/jscpd', ['-c', '.jscpd.json', '--output', sortie], [0]);
    const jscpd = lireJson(sortie, 'jscpd-report.json');
    return trier({ ...lireEslint(eslint, racine), ...lireKnip(knip, racine), ...lireJscpd(jscpd), ...lireDirectives(racine, perimetres(racine, eslint, jscpd)) });
  } finally {
    rmSync(sortie, { recursive: true, force: true });
  }
}

/** Le point de départ du lot : au merge-base de HEAD et de `ref`, la ligne de base (null si elle n'y existait pas encore), `existe(chemin)` (vrai pour un fichier qui y était, erreur si git ne rend pas l'arbre), `contenu(chemin)` (son contenu, null s'il n'y était pas, erreur si git échoue) et `config(chemin)` (son contenu, null s'il n'y était pas). */
export function lireRef(racine, ref, { plage = false } = {}) {
  const git = (...args) => gitSpawnSync(args, { cwd: racine, encoding: 'utf8' });
  const mb = git('merge-base', 'HEAD', ref);
  if (mb.status !== 0) throw new Error(`référence « ${ref} » introuvable (git merge-base HEAD ${ref}) : ${mb.stderr?.trim() || mb.error?.message || 'pas de dépôt git ?'}`);
  const sha = mb.stdout.trim();
  const show = git('show', `${sha}:${BASELINE}`);
  // présent dans l'arbre du départ : `ls-tree` lit l'arbre, pas le blob — un blob perdu (clone partiel) ne passe pas pour un fichier absent
  const dansArbre = (chemin, opts = {}) => { const r = gitSpawnSync(['ls-tree', '-z', sha, '--', chemin], { cwd: racine, encoding: 'utf8', ...opts }); return r.error || r.status !== 0 ? undefined : r.stdout !== ''; };
  const config = (chemin) => { const r = git('show', `${sha}:${chemin}`); return r.status === 0 ? r.stdout : null; };
  // le contenu d'un fichier du départ : null s'il n'y était pas, une erreur (code 2) si git ne le rend pas — jamais un faux « pas de lien »
  const illisible = (chemin) => new Error(`Qualité : le contenu de ${chemin} au point de départ ${ref} est illisible (git show a échoué) : le lien des fichiers neufs ne peut pas être établi.`);
  // l'arbre du départ illisible n'est pas « fichier absent » : un fichier du départ passerait pour neuf, et son refus serait celui de git
  const existe = (chemin) => { const present = dansArbre(chemin); if (present === undefined) throw illisible(chemin); return present; };
  const contenu = (chemin) => {
    const opts = { timeout: DELAI_GIT, maxBuffer: 64 * 1024 * 1024 };
    const present = dansArbre(chemin, opts);
    if (present === undefined) throw illisible(chemin);
    if (!present) return null;
    const r = gitSpawnSync(['show', `${sha}:${chemin}`], { cwd: racine, encoding: 'utf8', ...opts });
    if (r.error || r.status !== 0) throw illisible(chemin);
    return r.stdout;
  };
  const fichiers = () => git('ls-tree', '-r', '-z', '--name-only', sha).stdout.split('\0').filter(Boolean);
  // ce que le lot a touché depuis son départ : commits, modifications suivies (sans détection de renommage : un renommage src → test remonte ses deux chemins)
  // et fichiers neufs non ignorés — hors liens symboliques non suivis, que la vague orchestrate pose elle-même dans un worktree (evals/results, plugins/…/types)
  const nonSymbolique = (f) => !lstatSync(join(racine, f)).isSymbolicLink();
  const touches = () => [...new Set([
    ...git('diff', '--name-only', '--no-renames', '-z', sha).stdout.split('\0').filter(Boolean),
    ...git('ls-files', '-z', '--others', '--exclude-standard').stdout.split('\0').filter(Boolean).filter(nonSymbolique),
  ])];
  // les commits du lot depuis son départ, avec les fichiers de chacun : la porte d'intégration n'a pas de branche de lot, elle juge la config à ses commits
  // `plage` (CI) : chacun avec les lots `config: true` du plan qu'il voit (declarationsEnChemin),
  // ceux du départ ou ceux qu'un commit de plan d'avant lui a déclarés
  const contenuA = (commit, chemin) => { const r = git('show', `${commit}:${chemin}`); return r.status === 0 ? r.stdout : null; };
  const annoter = (liste) => (plage ? declarationsEnChemin(liste, lots, contenuA) : liste);
  const commits = () => annoter(git('log', '--topo-order', '--no-renames', '--name-only', '--format=%x01%H %s', '-z', `${sha}..HEAD`).stdout.split('\x01').slice(1).map((b) => {
    const [tete, ...fichiers] = b.split(/\n|\0/);
    return { sha: tete.slice(0, tete.indexOf(' ')), sujet: tete.slice(tete.indexOf(' ') + 1), fichiers: fichiers.filter(Boolean) };
  }));
  // ce qui n'est pas commité (modifié depuis HEAD, ou neuf et non ignoré, hors liens symboliques) : un lot de config ne monte la base que sur un sommet commité
  const nonCommites = () => [...new Set([
    ...git('diff', '--name-only', '--no-renames', '-z', 'HEAD').stdout.split('\0').filter(Boolean),
    ...git('ls-files', '-z', '--others', '--exclude-standard').stdout.split('\0').filter(Boolean).filter(nonSymbolique),
  ])];
  const lots = lotsDeConfig(config);
  // `plage` (r2) : la mesure de l'arbre d'un commit, pour la hausse de base d'un lot de config de la plage (haussesDeConfig)
  const mesureA = plage ? (commit) => mesurerAuCommit(racine, commit, mesurer) : undefined;
  const slug = /--([^/]+)$/.exec(git('branch', '--show-current').stdout.trim())?.[1];
  return { nom: `${ref} (${sha.slice(0, 7)})`, base: show.status === 0 ? JSON.parse(show.stdout) : null, existe, contenu, config, fichiers, touches, commits, contenuA, nonCommites, mesureA, plage, lotsConfig: lots, lotConfig: (slug && [...lots].find((id) => id.split('/').join('__') === slug)) || undefined };
}

// Les seuils et les exclusions des trois outils : les relever ferait baisser la mesure sans corriger le code. Tout ce que les
// outils lisent est comparé, pas seulement le fichier que ce dépôt utilise : ESLint 9 charge eslint.config.js AVANT .mjs, knip
// lit huit noms et package.json#knip, jscpd lit package.json#jscpd, et knip comme jscpd respectent .gitignore.
const CONFIGS = [
  ...['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((e) => `eslint.config.${e}`),
  'knip.json', 'knip.jsonc', '.knip.json', '.knip.jsonc', 'knip.ts', 'knip.js', 'knip.config.ts', 'knip.config.js',
  '.jscpd.json',
  '.gitignore',
  // knip lit la config de vitest (ses entrées, son plugin) et tsconfig.json (ses chemins, son périmètre) ; vitest se rabat sur vite.config.*
  ...['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].flatMap((e) => [`vitest.config.${e}`, `vitest.workspace.${e}`, `vite.config.${e}`]),
  'tsconfig.json',
];
// package.json : knip y lit ses points d'entrée (scripts, main, bin, exports) ; jscpd et knip leur config
const CLES_PACKAGE = ['knip', 'jscpd', 'scripts', 'main', 'bin', 'exports'];

// la valeur d'une clé de package.json, sérialisée pour la comparer ; null si le fichier manque, est illisible ou n'a pas la clé
const section = (texte, cle) => {
  if (texte === null) return null;
  try { const v = JSON.parse(texte)[cle]; return v === undefined ? null : JSON.stringify(v); } catch { return null; }
};

// les .gitignore imbriqués (src/.gitignore…), ceux du départ comme ceux d'aujourd'hui ; node_modules et .git ne sont pas parcourus
const gitignoresImbriques = (racine, ref) => {
  const ici = [];
  const parcourir = (rel) => {
    for (const e of readdirSync(join(racine, rel), { withFileTypes: true })) {
      const chemin = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') parcourir(chemin); } else if (e.name === '.gitignore') ici.push(chemin);
    }
  };
  parcourir('');
  // un .gitignore posé dans un dossier ignoré par une règle d'AILLEURS (généré, non suivi) ne change rien à ce que knip et jscpd
  // mesurent ; celui qui s'ignore lui-même (`*`) est une vraie règle neuve et reste compté. check-ignore -v cite aussi le chemin
  // qu'un motif de négation (`!.gitignore`) remet dans le dépôt : lui n'est PAS ignoré, il reste compté
  const ignores = ici.length ? gitSpawnSync(['check-ignore', '-v', '-z', '--stdin'], { cwd: racine, input: ici.join('\0'), encoding: 'utf8' }) : null;
  const exclus = new Set();
  if (ignores?.status === 0) {
    const champs = ignores.stdout.split('\0'); // source, ligne, motif, chemin
    for (let i = 0; i + 3 < champs.length; i += 4) if (champs[i] !== champs[i + 3] && !champs[i + 2].startsWith('!')) exclus.add(champs[i + 3]);
  }
  const depart = (ref.fichiers?.() ?? []).filter((f) => basename(f) === '.gitignore');
  return [...new Set([...ici.filter((f) => !exclus.has(f)), ...depart])].filter((f) => f !== '.gitignore').sort();
};

const fichiersChanges = (racine, ref) => fichiersDifferents(racine, ref, [...CONFIGS, ...gitignoresImbriques(racine, ref)]);

function clesPackageChangees(racine, ref) {
  const depart = ref.config('package.json');
  const actuel = lireSiPresent(racine, 'package.json');
  return differences(CLES_PACKAGE.map((cle) => [`package.json#${cle}`, section(depart, cle), section(actuel, cle)]));
}

// Ce que la porte de ce dépôt (ESLint, knip, jscpd) juge : actif dès qu'une base existait au départ (sans elle, le lot qui adopte les outils les introduit librement)
const jeuQualite = (racine, ref) => ({
  actif: Boolean(ref?.base),
  changees: () => [...fichiersChanges(racine, ref), ...clesPackageChangees(racine, ref)],
  estConfig: (f) => CONFIGS.includes(f) || f === 'package.json' || basename(f) === '.gitignore' || f === BASELINE,
  raison: 'un seuil ou une exclusion ne se change pas dans un lot qui est jugé par eux (corriger le code ; changer une config est une décision du plan, livrée seule)',
});

/** Les motifs actifs de .git/info/exclude (hors commentaires et lignes vides) ; vide hors dépôt git ou sans ce fichier. */
function exclusLocaux(racine) {
  const r = gitSpawnSync(['rev-parse', '--git-path', 'info/exclude'], { cwd: racine, encoding: 'utf8' });
  const chemin = r.status === 0 ? resolve(racine, r.stdout.trim()) : null;
  if (!chemin || !existsSync(chemin)) return [];
  return readFileSync(chemin, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

export const ligne = ({ cle, avant, apres, note }) => `  ${cle} : ${avant} → ${apres}${note ? ` — ${note}` : ''}`;

const existeAuDepart = (ref) => ref.existe ?? (() => true);

// le contenu d'un fichier de l'arbre de travail (suivi ou non par git), null s'il n'y est pas
const lireLocal = (racine, chemin) => { const f = join(racine, chemin); return existsSync(f) && lstatSync(f).isFile() ? readFileSync(f, 'utf8') : null; };

/** Le lien des fichiers neufs à leurs sources du départ (creerLien) ; sans moyen de lire le départ (`ref.contenu`), aucun lien : un fichier neuf paie son défaut. */
const lienDe = (racine, ref) => (ref?.base && ref.contenu ? creerLien(ref.base, { depart: ref.contenu, courant: (c) => lireLocal(racine, c), neuf: (c) => lireLocal(racine, c) }) : () => null);

/**
 * Refus (code 1) quand `ref` est `origin/<b>` et que la branche locale `<b>` a des commits que `origin/<b>` n'a pas : le départ du lot vient de `<b>`,
 * le merge-base avec un `origin/<b>` en retard est plus ancien, et le cliquet refuserait alors des configs et des mesures que le lot n'a pas touchées, après
 * six minutes de suite. Null sans branche locale du même nom (clone de la CI), sans la référence ou pour une autre forme de référence.
 */
export function retardSurBranche(racine, ref) {
  const local = /^origin\/(.+)$/.exec(ref)?.[1];
  const git = (...args) => gitSpawnSync(args, { cwd: racine, encoding: 'utf8' });
  if (!local || git('rev-parse', '--verify', '--quiet', `refs/heads/${local}`).status !== 0) return null;
  const n = Number(git('rev-list', '--count', `${ref}..refs/heads/${local}`).stdout);
  if (!n) return null;
  return { code: 1, texte: `${ref} est en retard de ${n} commit${n > 1 ? 's' : ''} sur ${local} : le cliquet le comparerait à un départ plus ancien que celui du lot (faux refus). Pousser ${local} (git push origin ${local}), ou comparer au départ du lot : node scripts/qualite.mjs --contre ${local}.` };
}

/** La référence à laquelle un test compare le lot : `origin/main` (comme la CI) quand il est à jour, sinon `main`, le départ du lot (comme la porte).
 * Aussi `main` quand `origin/main` n'existe pas (clone d'un paquet git dont le remote porte un autre nom, comme un banc détaché sur mini-blue). */
export const refDepartLot = (racine, branche = 'main') => {
  const existe = gitSpawnSync(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branche}`], { cwd: racine, encoding: 'utf8' }).status === 0;
  return !existe || retardSurBranche(racine, `origin/${branche}`) ? branche : `origin/${branche}`;
};

/** La base du lot contre celle du départ : refus (code 1) si elle monte, null sinon. Une clé d'un fichier neuf qui ne mesure plus rien sort du jugement, les
 * autres sont jugées à leur valeur (`baseJugee`). Une longueur qui monte dans la base n'est pas refusée (haussesDeLongueur la dit). */
function baseRemonte(racine, base, mesure, ref) {
  if (!ref?.base) return null;
  // une plage mêlée (CI) : la base du départ créditée de ce que ses lots de config ont monté, un fichier d'avant leur passage « existait »
  const config = haussesDeConfig(ref, BASELINE, estLongueur);
  // une hausse créditée est la mesure exacte de l'arbre au sommet de son lot de config, sinon elle n'est qu'écrite dans la base
  if (config?.ecarts.length) return { code: 1, texte: `${BASELINE} remonte par rapport à ${ref.nom} : un lot de config ne la relève qu'à la mesure EXACTE de son sommet (L824), mesurée ici dans l'arbre de ce commit ; ${config.ecarts.length} clé(s) créditée(s) en diffèrent (base → mesure) :\n${config.ecarts.map(ligne).join('\n')}` };
  const depuisConfig = (chemin) => config?.avant.some((c) => ref.contenuA(c, chemin) !== null) ?? false;
  const vus = new Map(); // un ls-tree par fichier, pas un par passage
  const existe = (chemin) => vus.get(chemin) ?? (vus.set(chemin, existeAuDepart(ref)(chemin) || depuisConfig(chemin)), vus.get(chemin));
  const depart = config?.depart ?? ref.base;
  const remonte = remontees(bloquantes(depart), bloquantes(base), bloquantes(mesure), existe, lienDe(racine, ref));
  return !remonte.length ? null : { code: 1, texte: `${BASELINE} remonte par rapport à ${ref.nom} (elle ne peut que baisser : corriger le code, pas la base) :\n${remonte.map(ligne).join('\n')}` };
}

/** La hausse de la base d'un lot de config : acceptée (null) si la base est exactement la mesure du sommet (hors longueurs), refusée (code 1) sinon, écarts nommés. */
function hausseDeConfig(base, mesure, lot, ref) {
  const ecarts = ecartsALaMesure(bloquantes(base), bloquantes(mesure));
  if (!ecarts.length) return null;
  return { code: 1, texte: `${BASELINE} remonte par rapport à ${ref.nom} : le lot de config ${lot} le peut, mais seulement à la mesure EXACTE du sommet (aucune marge) ; ${ecarts.length} clé(s) en diffèrent (base → mesure). Écrire la mesure : « npm run qualite:cliquet -- --contre ${ref.nom.split(' ')[0]} ».\n${ecarts.map(ligne).join('\n')}` };
}

/**
 * La base qui monte : refusée (baseRemonte), sauf pour un lot de config dont la base est exactement la mesure ; null si rien ne monte. Dans un lot de
 * config, `--ecrire` pose la mesure telle quelle (et rend son résultat) ; pour un autre lot il ne fait que baisser.
 */
function jugerHausse(racine, mode, { base, mesure }, ref) {
  const lot = lotDeConfigQuiMonte(ref, BASELINE);
  if (lot && mode === 'ecrire') return (ecrireBase(racine, mesure), { code: 0, texte: `${BASELINE} écrite à la mesure du sommet (lot de config ${lot}) : ${Object.keys(mesure).length} mesures.` });
  const refus = baseRemonte(racine, base, mesure, ref);
  return refus && lot ? hausseDeConfig(base, mesure, lot, ref) : refus;
}

/**
 * Ce qui remonte dans la base d'un lot (`base`) par rapport à celle de son départ (`depart`) : `existe(chemin)` dit un fichier du départ, `lien` relie un
 * fichier neuf à sa source. Une clé d'un fichier neuf qui ne mesure plus rien sort du jugement, les autres sont jugées à leur valeur (`baseJugee`).
 */
export function remontees(depart, base, mesure, existe, lien) {
  const remonte = comparerMigration(depart, baseJugee(base, mesure, existe), existe, lien);
  // les clés sorties du jugement (fichier neuf qui ne mesure plus rien) pèsent encore dans le total de la base : une clé restante légitime a été acceptée
  // sous ce total, une clé fabriquée au-dessus est refusée (elle deviendrait au lot suivant la clé d'un fichier « qui existait »)
  remonte.push(...comparer(totaux(depart), totaux(base)).pires.map((p) => ({ ...p, cle: `${p.cle}${TOUS_FICHIERS}` })).filter((p) => !remonte.some((q) => q.cle === p.cle)));
  return remonte;
}

/**
 * La porte (`--contre`) : une clé d'un fichier neuf (absent du départ) au-dessus de sa mesure est refusée. Gain non figé d'un morceau migré ou clé
 * fabriquée sous le total du départ, rien ne les distingue et rien n'est stocké (D1) ; une fois intégrée, elle deviendrait au lot suivant
 * la clé d'un fichier « qui existait » et le laisserait grossir jusqu'à elle. Un fichier neuf entre donc dans main à sa mesure :
 * --ecrire ou --migrer la ramène, la base n'est pas coincée.
 */
export const neufsAuDessus = (base, mesure, existe) => Object.entries(base).filter(([k, n]) => !existe(cheminDeCle(k)) && n > (mesure[k] ?? 0)).map(([cle, avant]) => ({ cle, avant, apres: mesure[cle] ?? 0 }));
const neufsNonFiges = (base, mesure, ref) => (ref?.base ? neufsAuDessus(bloquantes(base), bloquantes(mesure), existeAuDepart(ref)) : []);
const nonFige = (hautes, ref) => ({ code: 1, texte: `Qualité : ${hautes.length} clé(s) de fichier neuf au-dessus de la mesure (gain non figé) : un fichier neuf entre dans ${ref.nom} à sa mesure, sinon il pourrait regrossir jusqu'à sa clé au lot suivant. Figer : « npm run qualite:cliquet -- --contre ${ref.nom.split(' ')[0]} » (ou --migrer si des fichiers ont été déplacés).\n${hautes.map(ligne).join('\n')}` });

/** `--migrer` : réécrit la base pour une mesure où des fichiers ont été déplacés ou découpés. Une longueur au-delà de son crédit n'est pas écrite, elle reste signalée. */
function migrer(racine, base, mesure, ref) {
  if (!ref) return { code: 2, texte: '--migrer exige --contre <ref> : les fichiers « qui existaient » sont ceux du point de départ du lot.' };
  // sans base au départ, aucun crédit ne se calcule : le lot qui amorce la base n'a rien à découper
  if (!ref.base) return { code: 1, texte: `Qualité : ${ref.nom} n'a pas de ${BASELINE} au point de départ : --migrer n'a aucun crédit à calculer. Versionner la base avec « node scripts/qualite.mjs --init » avant de découper.` };
  const lien = lienDe(racine, ref);
  const empire = comparerMigration(bloquantes(base), bloquantes(mesure), existeAuDepart(ref), lien, bloquantes(ref.base));
  if (empire.length) return { code: 1, texte: `Qualité : la migration empire ${empire.length} mesure(s) (ni un fichier qui existait ni le total ne peuvent monter) :\n${empire.map(ligne).join('\n')}` };
  const ecrite = longueursMigrees(mesure, base, (m) => comparerMigration(longueurs(base), m, existeAuDepart(ref), lien, longueurs(ref.base)));
  ecrireBase(racine, ecrite);
  return { code: 0, texte: `${BASELINE} migrée : ${Object.keys(ecrite).length} mesures, aucun total en hausse hors longueurs.` };
}

/** Refus (code 1) qui nomme ce qui empire ; sans base au point de départ, il propose la voie d'amorçage plutôt que de corriger le code des autres. */
function empire(pires, ref) {
  // la base locale date d'alors d'avant les commits de main : --init --contre la re-mesure (docs/qualite.md)
  const voie = ref && !ref.base ? `\n${ref.nom} n'a pas encore de ${BASELINE} : si ces hausses viennent de ses commits (merge ou rebase), « node scripts/qualite.mjs --init --contre ${ref.nom.split(' ')[0]} » re-mesure la base au sommet courant.` : '';
  return { code: 1, texte: `Qualité : ${pires.length} mesure(s) empirent (hors longueurs, rien ne peut empirer : un fichier touché ne peut que baisser) :\n${pires.map(ligne).join('\n')}${voie}` };
}

/**
 * Compare la mesure à la base. mode : 'verifier' (défaut), 'init' (crée la base), 'ecrire' (la baisse) ou 'migrer'
 * (réécrit la base après un déplacement ou un découpage de fichiers, voir comparerMigration ; exige `ref`). Rend { code, texte }.
 * `ref` (voir lireRef) : la base du point de départ du lot ; la base du lot ne peut pas la dépasser, sinon une session
 * « réparerait » la base au lieu du code et la porte comme la CI resteraient vertes. Une hausse de longueur (estLongueur) s'ajoute
 * au texte sans changer le code (L1308) : après un verdict vert, avant un refus (L1330).
 */
export function appliquer(racine, mode, mesure = mesurer(racine), ref = null) {
  const { code, texte, vert } = decider(racine, mode, mesure, ref);
  const signal = mode === 'init' ? '' : aSurveiller(haussesDeLongueur(racine, mesure, ref));
  // L1330 : un refus se lit par la fin (verify --gate, la cause d'un run rouge) : le signal passe devant, la cause reste la dernière chose dite
  const resultat = { code, texte: code ? `${signal.slice(1)}${signal && '\n'}${texte}` : `${vert ? vert(signal !== '') : texte}${signal}` };
  const exclus = exclusLocaux(racine);
  return exclus.length ? { ...resultat, texte: `${resultat.texte}\nAvertissement : .git/info/exclude n'est pas vide (${exclus.slice(0, 3).join(', ')}${exclus.length > 3 ? `, … ${exclus.length - 3} autre(s)` : ''}) ; il n'est pas versionné et ESLint, knip et jscpd ne le comparent pas au départ : ces chemins échappent peut-être à la mesure (docs/qualite.md).` } : resultat;
}

/** Le verdict, longueurs mises à part : { code, texte }, ou { code: 0, vert } quand la phrase verte dépend du signal (`vert(signale)`). */
function decider(racine, mode, mesure, ref) {
  const existe = existsSync(join(racine, BASELINE));
  const config = configChangee(racine, ref, jeuQualite(racine, ref));
  if (config) return config;
  if (mode === 'init') {
    if (ref?.base) return { code: 2, texte: `${BASELINE} existe déjà dans ${ref.nom} : --init ne la recrée pas (elle ne peut que baisser, utiliser --ecrire).` };
    // sans base au départ (main n'en a pas encore), il n'y a rien à ne pas dépasser : on l'amorce, y compris pour re-mesurer après un rebase
    if (existe && !ref) return { code: 2, texte: `${BASELINE} existe déjà : --init ne la recrée pas (elle ne peut que baisser, utiliser --ecrire).` };
    ecrireBase(racine, mesure);
    return { code: 0, texte: `${BASELINE} créée : ${Object.keys(mesure).length} mesures figées.` };
  }
  if (!existe) return { code: 2, texte: `${BASELINE} absente : lancer « node scripts/qualite.mjs --init » une fois, puis la versionner.` };
  const base = lireBase(racine);
  const refus = jugerHausse(racine, mode, { base, mesure }, ref);
  if (refus) return refus;
  if (mode === 'migrer') return migrer(racine, base, mesure, ref);
  return jugerMesure(racine, mode, { base, mesure }, ref);
}

/** La mesure contre la base du lot ('verifier' et 'ecrire') : refus si une clé bloquante monte. */
function jugerMesure(racine, mode, { base, mesure }, ref) {
  const { pires, mieux } = comparer(base, mesure);
  const refusees = pires.filter((p) => !estLongueur(p.cle));
  if (refusees.length) return empire(refusees, ref);
  const hautes = mode === 'verifier' ? neufsNonFiges(base, mesure, ref) : [];
  if (hautes.length) return nonFige(hautes, ref);
  if (mode === 'ecrire') {
    ecrireBase(racine, sansHausseDeLongueur(mesure, base, pires));
    return { code: 0, texte: `${BASELINE} baissée : ${mieux.length} mesure(s) en moins.` };
  }
  const reste = mieux.length ? `\n${mieux.length} mesure(s) ont baissé : « npm run qualite:cliquet » fige le gain.` : '';
  const n = Object.keys(mesure).length;
  return { code: 0, vert: (signale) => `Qualité : ${signale ? `aucune hausse ne refuse (${n} mesures)` : `rien n'empire (${n} mesures sous la ligne de base)`}.${reste}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), i = args.indexOf('--contre');
  const ref = i >= 0 ? args.splice(i, 2)[1] : null;
  // --plage (la CI) : `--contre` est le départ d'une plage poussée où le lead déclare et intègre des lots, chacun passé par sa porte (docs/qualite.md)
  const plage = args.includes('--plage') && Boolean(args.splice(args.indexOf('--plage'), 1));
  const mode = { '--init': 'init', '--ecrire': 'ecrire', '--migrer': 'migrer' }[args[0] ?? ''];
  if ((args[0] && !mode) || args.length > 1 || (i >= 0 && !ref) || (plage && (!ref || mode))) { console.error('usage : node scripts/qualite.mjs [--init | --ecrire | --migrer] [--contre <ref>] | --contre <ref> --plage'); process.exit(2); }
  try {
    const retard = ref ? retardSurBranche(process.cwd(), ref) : null;
    if (retard) { console.error(retard.texte); process.exit(retard.code); }
    const depart = ref ? lireRef(process.cwd(), ref, { plage }) : null;
    const { code, texte } = appliquer(process.cwd(), mode ?? 'verifier', undefined, depart);
    direTestsDeLot(console.log, process.cwd(), { mode: mode ?? 'verifier' }, depart);
    (code ? console.error : console.log)(texte);
    process.exit(code);
  } catch (e) {
    console.error(e.message);
    process.exit(e.signal ?? 2); // 128 + n quand un outil a été tué par un signal (L1026)
  }
}
