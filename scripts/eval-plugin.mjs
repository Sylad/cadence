// L'éval du plugin (étape de `cadence release`, `npm run eval:plugin`) avec un rejeu. Sans lui, un cas sous le seuil sur un seul run sur six
// arrête la release pour un aléa du modèle ou du juge (un cas à 0,83 sur un run, sans défaut du plugin). Règle :
// un cas sous le seuil est rejoué une fois, ses runs « with » seuls ; il ne fait échouer l'éval que s'il est sous le seuil au rejeu (ou premier rouge, rejeu sans jugement).
// Le rapport (rejeu.md, rejeu.json et un bandeau dans report.html) dit « rejoué » et garde les deux mesures.
// Usage : node scripts/eval-plugin.mjs npm run eval:plugin -- --trust-plugin (l'étape de `cadence release`), ou
// node scripts/eval-plugin.mjs claude plugin eval . --max-cost-usd 5 --no-publish [options] : la commande enveloppée reçoit en plus
// --output-dir, et pour le rejeu --case, --ablation none et le reste du plafond de coût. package.json n'est pas touché : ses scripts
// sont une config que le cliquet qualité refuse de voir changer dans un lot de code (docs/qualite.md).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Les options de `claude plugin eval` que le rejeu remplace : elles ne sont jamais recopiées telles quelles. */
const REMPLACEES = ['--case', '--ablation', '--output-dir', '--max-cost-usd', '--report', '--json'];

/** La valeur d'une option (`--x v` ou `--x=v`), ou undefined. */
export function option(args, nom) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === nom) return args[i + 1];
    if (args[i].startsWith(`${nom}=`)) return args[i].slice(nom.length + 1);
  }
  return undefined;
}

/** Les arguments sans les options nommées (et leur valeur). */
export function sans(args, noms) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (noms.includes(args[i])) { i++; continue; }
    if (noms.some((n) => args[i].startsWith(`${n}=`))) continue;
    out.push(args[i]);
  }
  return out;
}

/** Sous `npm run`, ce qui suit doit passer après `--`, sinon npm le prend pour lui. */
export function avecSeparateur(cmd, args) {
  return cmd === 'npm' && args[0] === 'run' && !args.includes('--') ? [...args, '--'] : args;
}

/** Le plafond de coût de la commande : son option, ou sous `npm run <script>` celle du script de package.json. */
export function plafondDe(cmd, args, racine = '.') {
  const ici = option(args, '--max-cost-usd');
  if (ici !== undefined || cmd !== 'npm' || args[0] !== 'run') return ici === undefined ? undefined : Number(ici);
  const f = join(racine, 'package.json');
  const script = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).scripts?.[args[1]] : undefined;
  const v = typeof script === 'string' ? /--max-cost-usd[= ](\S+)/.exec(script)?.[1] : undefined;
  return v === undefined ? undefined : Number(v);
}

/** Le rapport d'un passage ; null quand il manque ou ne se lit pas. */
export const lireAgregat = (dir) => {
  try {
    const doc = JSON.parse(readFileSync(join(dir, 'aggregate-result.json'), 'utf8'));
    return Array.isArray(doc?.cases) ? doc : null;
  } catch {
    return null;
  }
};

const seuilDe = (agregat) => agregat.suite?.threshold ?? 1;

/** Les cas sous le seuil d'un agrégat de `claude plugin eval`, avec leur score « with ». */
export function casSousLeSeuil(agregat) {
  const seuil = seuilDe(agregat);
  return agregat.cases.filter((c) => c.aggregates.score < seuil).map((c) => ({ name: c.name, score: c.aggregates.score }));
}

/** Code de sortie d'une éval qui n'a pas pu juger (ni 0, vert, ni 1, rouge) : connexion, limite d'usage, délai (L1287). */
export const CODE_NON_JUGEE = 3;

/**
 * La mesure d'un cas dans un rapport : ses essais « with » sans erreur et ceux en erreur ; null quand le rapport ne le porte pas. Une erreur se
 * lit dans le champ `error` de l'essai (la session), dans « grader threw: … » de graders[].explanation (le juge, `error` nul), puis dans
 * `partialReason`, jamais dans le texte de la réponse. L'essai en erreur n'entre ni dans le
 * score ni dans `taux` (part des essais réussis). `sousLeSeuil` : sous le seuil même en créditant 1 à chaque essai en erreur, un rouge sûr.
 */
export function mesureDuCas(agregat, nom) {
  const cas = agregat?.cases.find((c) => c.name === nom);
  if (!cas) return null;
  const seuil = seuilDe(agregat);
  const essais = cas.arms?.with ?? [];
  const sains = essais.filter((e) => !erreurDe(e));
  const erreurs = essais.length - sains.length;
  const { score, auMieux } = scores(cas.aggregates?.score ?? null, sains, erreurs);
  return {
    total: essais.length, sains: sains.length, erreurs, score,
    taux: sains.length ? sains.filter((e) => e.score >= seuil).length / sains.length : score,
    sousLeSeuil: auMieux !== null && auMieux < seuil,
    cause: causeDe(essais, agregat),
    incomplet: incompletude(sains.length, erreurs, essais, agregat),
  };
}

/** Pourquoi l'essai n'est pas jugé : la session est tombée, ou un juge a échoué ; null quand il l'est. */
function erreurDe(essai) {
  return essai.error || essai.graders?.find((g) => String(g.explanation ?? '').startsWith('grader threw:'))?.explanation || null;
}

/** Ce qui manque à un passage pour juger (« 2 essais jugés sur 3 : timeout »), null quand il est complet. */
function incompletude(sains, erreurs, essais, agregat) {
  const cause = causeDe(essais, agregat);
  if (erreurs > 0) return `${sains} ${sains > 1 ? 'essais jugés' : 'essai jugé'} sur ${sains + erreurs} : ${cause}`;
  return agregat.partial ? `rapport partiel : ${cause}` : null;
}

/** Le score sans les essais en erreur, et le meilleur possible si chacun d'eux avait réussi ; sans erreur, ceux du rapport. */
function scores(agrege, sains, erreurs) {
  if (erreurs === 0) return { score: agrege, auMieux: agrege };
  const somme = sains.reduce((a, e) => a + e.score, 0);
  return { score: sains.length ? somme / sains.length : null, auMieux: (somme + erreurs) / (sains.length + erreurs) };
}

/** La première ligne de la première erreur d'un essai, sinon la raison du rapport partiel, sinon null. */
function causeDe(essais, agregat) {
  const erreur = essais.map(erreurDe).find(Boolean);
  if (erreur) return String(erreur).split('\n')[0];
  return agregat.partial ? String(agregat.partialReason ?? 'rapport partiel') : null;
}

/**
 * Jugeable ou non, et pourquoi : « vert », « rouge » ou « non-jugee » (avec sa cause) pour un passage. Avec un essai en erreur ou un rapport
 * partiel, seul un rouge sûr est rouge ; le reste n'est pas jugé. `echec` : claude plugin eval a rendu ce passage rouge (code non nul).
 */
export function jugerPassage(agregat, nom, echec = false) {
  const m = mesureDuCas(agregat, nom);
  if (!m || (m.total === 0 && m.score === null)) return { etat: 'non-jugee', cause: 'pas de rapport', score: null, taux: null };
  const mesure = { score: m.score, taux: m.taux, incomplet: m.incomplet };
  if (m.erreurs > 0 || agregat.partial) {
    return m.sousLeSeuil && (m.total === 0 || m.sains > 0)
      ? { etat: 'rouge', ...mesure }
      : { etat: 'non-jugee', cause: m.cause, ...mesure };
  }
  return { etat: m.sousLeSeuil || echec ? 'rouge' : 'vert', ...mesure };
}

/**
 * Le verdict d'un cas rejoué (L740) : celui du rejeu quand il juge. Un rejeu qui ne juge pas laisse au premier passage son rouge sûr
 * (rejeu impossible : le cas échoue) et dit ce qui a manqué au rejeu (`suite`) ; sinon le cas n'est pas jugé.
 */
export function combiner(premier, rejeu) {
  if (!rejeu) return premier;
  if (rejeu.etat !== 'non-jugee') return rejeu;
  return premier.etat === 'rouge' ? { ...premier, suite: rejeu.incomplet ?? rejeu.cause } : rejeu;
}

/** Les arguments du rejeu d'un cas : ce cas seul, le bras avec le plugin seul, son dossier, le reste du plafond de coût. */
export function argsDuRejeu(args, cas, dossier, plafond) {
  return [...sans(args, REMPLACEES), '--case', cas, '--ablation', 'none', '--output-dir', dossier,
    ...(plafond === undefined ? [] : ['--max-cost-usd', String(plafond)])];
}

const virgule = (n) => (typeof n === 'number' ? n.toFixed(2).replace('.', ',') : '—');

/** Un rejeu sans score : « incomplet » quand ses essais joués suffisent au rouge, « impossible » sinon ; la cause est dite. */
function sansScore(r) {
  const rougeAuRejeu = !r.passe && !r.nonJuge && r.tenu !== 'premier';
  return `rejeu ${rougeAuRejeu ? 'incomplet' : 'impossible'} (${r.raison ?? r.rejeuIncomplet ?? 'aucun essai jugé'})`;
}

/** La ligne d'un cas rejoué : les deux mesures, ce qui a manqué à l'une ou l'autre, et la raison du verdict. */
function ligneRejeu(r) {
  const manque = (texte) => (texte ? ` (${texte})` : '');
  const premier = `- ${r.name} : ${virgule(r.premier)} au premier passage${manque(r.premierIncomplet)}`;
  if (r.nonJuge) return `${premier}, non jugée : ${r.nonJuge}`;
  if (r.rejeu === null) return `${premier}, ${sansScore(r)} — ${r.passe ? 'passe' : 'échoue'}`;
  const tenu = r.tenu === 'premier' ? ' : le rejeu ne juge pas, le rouge du premier passage reste' : '';
  return `${premier}, rejoué : ${virgule(r.rejeu)}${manque(r.rejeuIncomplet)} — ${r.passe ? 'passe' : 'échoue'}${tenu}`;
}

/** Le verdict de l'éval en fin de rapport : un échec dit de quel passage il vient, un score au seuil n'est jamais dit dessous. */
function bilanRejeu(rejoues) {
  const noms = (liste) => liste.map((r) => r.name).join(', ');
  const echecs = rejoues.filter((r) => !r.passe && !r.nonJuge);
  const dessous = echecs.filter((r) => r.tenu !== 'premier');
  const tenus = echecs.filter((r) => r.tenu === 'premier');
  const nonJuges = rejoues.filter((r) => r.nonJuge);
  const lignes = [];
  if (dessous.length > 0) lignes.push('', `Éval rouge : ${noms(dessous)} est sous le seuil au rejeu.`);
  if (tenus.length > 0) lignes.push('', `Éval rouge : ${noms(tenus)} échoue sur son premier passage, le rejeu n'ayant pas jugé.`);
  if (nonJuges.length > 0) lignes.push('', `Éval non jugée : ${nonJuges.map((r) => `${r.name} (${r.nonJuge})`).join(', ')}.`);
  if (echecs.length + nonJuges.length === 0) lignes.push('', 'Éval verte après rejeu.');
  return lignes;
}

/** Le rapport du rejeu, en Markdown : chaque cas rejoué avec ses deux mesures et son verdict, puis le verdict de l'éval. */
export function rapportRejeu(seuil, rejoues) {
  const lignes = [`# Éval du plugin : rejeu (L740)`, '', `Seuil : ${virgule(seuil)}. Un cas sous le seuil ou non concluant est rejoué une fois (runs « with ») ;`
    + ' il fait échouer l\'éval s\'il est sous le seuil au rejeu, ou si le rejeu ne juge pas un premier passage rouge.', '',
  ...rejoues.map(ligneRejeu), ...bilanRejeu(rejoues)];
  return `${lignes.join('\n')}\n`;
}

const echapper = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Écrit rejeu.md et rejeu.json dans le dossier du premier passage, et met le rapport en tête de son report.html. */
function ecrireRapport(dossier, seuil, rejoues) {
  const md = rapportRejeu(seuil, rejoues);
  writeFileSync(join(dossier, 'rejeu.md'), md);
  writeFileSync(join(dossier, 'rejeu.json'), `${JSON.stringify({ seuil, rejoues }, null, 2)}\n`);
  const html = join(dossier, 'report.html');
  if (existsSync(html)) {
    const bandeau = `<section id="rejeu-l740" style="border:2px solid #b45309;padding:8px;margin:8px"><pre>${echapper(md)}</pre></section>`;
    const page = readFileSync(html, 'utf8');
    const m = /<body[^>]*>/i.exec(page);
    writeFileSync(html, m ? page.slice(0, m.index + m[0].length) + bandeau + page.slice(m.index + m[0].length) : bandeau + page);
  }
  return md;
}

const lancer = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status ?? 1;

/** Rejoue un cas et dit sa mesure ; null avec la raison quand le rejeu n'a pas de résultat complet. */
function rejouer({ cmd, args, dossier, run }, cas, plafond) {
  if (plafond !== undefined && plafond <= 0) return { rejeu: null, raison: 'plafond de coût atteint', verdict: null };
  const sortie = join(dossier, 'rejeu', cas.name);
  mkdirSync(sortie, { recursive: true });
  const code = run(cmd, argsDuRejeu(args, cas.name, sortie, plafond));
  const agregat = lireAgregat(sortie);
  const mesure = agregat?.cases.find((c) => c.name === cas.name);
  const verdict = agregat ? jugerPassage(agregat, cas.name) : null;
  if (!mesure || agregat.partial) return { rejeu: null, raison: `pas de résultat complet (code ${code})`, cout: agregat?.costUsd ?? 0, verdict };
  return { rejeu: verdict.score, cout: agregat.costUsd ?? 0, verdict };
}

/** Ce qu'on dit avant de rejouer : « sous le seuil » seulement quand les essais jugés le sont. */
function motifDuRejeu(premier, seuil) {
  if (premier.score !== null && premier.score < seuil) return `sous le seuil (${virgule(premier.score)})`;
  return `non concluant au premier passage (${premier.incomplet})`;
}

/** Le code quand rien n'est rejoué : 3 quand aucun cas n'est rouge et qu'au moins un n'a pas pu être jugé, le code reçu sinon. */
function codeSansRejeu(agregat, code, log) {
  const juges = agregat.cases.map((c) => ({ name: c.name, ...jugerPassage(agregat, c.name) }));
  const nonJuges = juges.filter((j) => j.etat === 'non-jugee');
  if (nonJuges.length === 0 || juges.some((j) => j.etat === 'rouge')) return code;
  for (const j of nonJuges) log(`eval:plugin : ${j.name} : non jugée : ${j.cause}`);
  return CODE_NON_JUGEE;
}

/** Un cas sous le seuil : rejoué une fois, sauf quand tous ses essais sont en erreur (le rejeu échouerait pareil). */
function reprendre(contexte, agregat, cas, plafond, log) {
  const premier = jugerPassage(agregat, cas.name);
  const mesure = mesureDuCas(agregat, cas.name);
  if (mesure.total > 0 && mesure.sains === 0) {
    log(`eval:plugin : ${cas.name} : non jugée : ${premier.cause}`);
    const { cause, incomplet } = premier;
    return { cout: 0, ligne: { name: cas.name, premier: null, premierIncomplet: incomplet, rejeu: null, raison: cause, passe: false, nonJuge: cause } };
  }
  log(`eval:plugin : ${cas.name} ${motifDuRejeu(premier, seuilDe(agregat))}, rejoué une fois (runs « with »)`);
  const r = rejouer(contexte, cas, plafond);
  return { cout: r.cout ?? 0, ligne: ligneDuCas(cas.name, premier, r) };
}

/** Ce que le rapport garde d'un cas rejoué ; les champs de ce qui a manqué n'y sont que quand quelque chose a manqué. */
function ligneDuCas(name, premier, r) {
  const verdict = combiner(premier, r.verdict);
  const tenu = verdict.etat === 'rouge' && r.verdict?.etat !== 'rouge';
  return {
    name, premier: premier.score, rejeu: r.rejeu, passe: verdict.etat === 'vert',
    ...(r.raison ? { raison: r.raison } : {}),
    ...(premier.incomplet ? { premierIncomplet: premier.incomplet } : {}),
    ...(r.verdict?.incomplet ? { rejeuIncomplet: r.verdict.incomplet } : {}),
    ...(tenu ? { tenu: 'premier' } : {}),
    ...(verdict.etat === 'non-jugee' ? { nonJuge: verdict.cause } : {}),
  };
}

/**
 * Lance l'éval, puis rejoue une fois chaque cas sous le seuil. Code de sortie : 0 vert, 1 si un cas est rouge après rejeu, 3 si aucun
 * n'est rouge mais qu'un au moins n'a pas pu être jugé (L1287) ; sinon celui du premier passage quand il n'est ni 0 ni 1 (plafond de coût,
 * panne : rien n'est rejoué).
 */
export function evalAvecRejeu(argv, { run = lancer, maintenant = new Date(), log = console.log } = {}) {
  const [cmd, ...donnes] = argv;
  const brut = avecSeparateur(cmd, donnes);
  const dossier = resolve(option(brut, '--output-dir')
    ?? join(option(brut, '--eval-dir') ?? 'evals', 'results', maintenant.toISOString().replace(/[:.]/g, '-')));
  const args = [...sans(brut, ['--output-dir']), '--output-dir', dossier];
  const code = run(cmd, args);
  if (code === 0) return 0;
  const agregat = lireAgregat(dossier);
  if (!agregat) return code;
  if (code !== 1 || agregat.partial) return codeSansRejeu(agregat, code, log);
  const sous = casSousLeSeuil(agregat);
  if (sous.length === 0) return code;
  const max = plafondDe(cmd, brut);
  let plafond = max === undefined ? undefined : max - (agregat.costUsd ?? 0);
  const seuil = seuilDe(agregat);
  const rejoues = sous.map((cas) => {
    const r = reprendre({ cmd, args: brut, dossier, run }, agregat, cas, plafond, log);
    if (plafond !== undefined) plafond -= r.cout;
    return r.ligne;
  });
  log(ecrireRapport(dossier, seuil, rejoues));
  return codeDuRejeu(rejoues);
}

/** 0 tous passent, 1 un est rouge, 3 les autres n'ont pas pu être jugés. */
function codeDuRejeu(rejoues) {
  if (rejoues.every((r) => r.passe)) return 0;
  return rejoues.some((r) => !r.passe && !r.nonJuge) ? 1 : CODE_NON_JUGEE;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(evalAvecRejeu(process.argv.slice(2)));
}
