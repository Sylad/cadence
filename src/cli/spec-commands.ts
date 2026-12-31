// Les commandes de la spec : check|qa de la fiche, spec on|off, green et reseal de l'acceptation.
import { dirtyPaths } from '../git.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import { readPorteConfig } from '../porte/porte-config.js';
import { readPlanConfig } from '../plan/plan-config.js';
import { type Day } from '../dates.js';
import { commitRefusal, PLAN_ACTIONS, planCommitMessage, resealCommitMessage } from '../plan/plan-commit.js';
import { gitRoot } from '../git.js';
import { RUN_SESSION_VAR } from '../proc.js';
import { Plan, RafError } from '../plan/plan.js';
import { localHolding } from '../repo/repo-busy.js';
import { type Acceptation, findAcceptation, modeSpecGreen, parseAcceptation, resealAcceptation, resealForGreen, runAcceptation, setVert } from '../acceptation/accept.js';
import { checkFiche, critereNegatifManquant, deriveQa, readFiche, summary } from '../spec.js';
import { ecartsSpecPrete, ficheAvantCritereNegatif, SEUIL_CRITERE_NEGATIF, SEUIL_SPEC_PRETE } from '../spec-montee.js';
import { sansCritereNegatif } from '../acceptation/accept-regles.js';
import { readSpecConfig } from '../config/spec-keys.js';
import { specPret } from '../spec-pret.js';
import { readLanguage } from '../language.js';
import { type Ctx, type EarlyCtx, type Io } from './context.js';
import { gitSync } from '../../scripts/git-tampon.mjs';

const git = (cwd: string, args: string[]): string => gitSync(args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * D-27 : un jeu rouge qui passe au vert porte au moins un critère négatif (le test d'une règle `negatif: true`) ; un lot vert clos avant le
 * scellement n'est pas rejugé. Sur une fiche d'avant la règle (aucune règle `negatif: true`), un avertissement sur la sortie d'erreur, pas un refus.
 */
function exigeCritereNegatif(repo: string, json: string, doc: Acceptation, partage: { dir: string; refsOf: Plan['refs'] }, io: Io): void {
  const negatif = doc.vert ? null : sansCritereNegatif(repo, json, doc, partage);
  if (negatif?.montee) io.err(`⚠ ${doc.lot} : ${negatif.message} — avertissement : marquer « negatif: true » la règle qui dit ce qui ne doit PAS arriver`);
  else if (negatif) throw new RafError(`${doc.lot} : ${negatif.message} ; ${json} reste à vert: false`);
}

/**
 * `cadence spec green <lot>` : un lot mené ou clos à la main (raf done) dont l'acceptation est restée à `vert: false` :
 * raf done des lots suivants le refuse. Lance la commande dédiée (`porte.accept`) comme le cycle ; verte, rescelle les
 * tests mis au point depuis le commit rouge (`resealForGreen`), pose `vert: true` et commite le seul fichier, en citant
 * le lot. Refuse d'abord un jeu rouge sans critère négatif (`sansCritereNegatif`). Rouge : rien n'est changé, code 1.
 */
function specGreen(args: string[], ctx: { root: string; loadPlan: () => Plan; configPath: string; today: Day }, io: Io): number {
  if (args.length !== 1) throw new RafError('usage : cadence spec green <lot>');
  if (io.env[RUN_SESSION_VAR]) throw new RafError(`spec green refusé dans une session de run (${io.env[RUN_SESSION_VAR]}) : c'est le travail du lead, hors session`);
  localHolding(ctx.root, 'spec green'); // une tâche locale du lead tient le dépôt : refusé, avec le geste qui la finit
  const lotId = args[0]!;
  const plan = ctx.loadPlan();
  const lot = plan.lot(lotId);
  if (lot.status === 'todo') throw new RafError(`${lotId} n'est pas commencé (todo) : il n'a rien livré dont l'acceptation puisse passer au vert`);
  const repo = gitRoot(ctx.root) ?? ctx.root;
  const config = readPorteConfig(ctx.configPath);
  if (!config.accept) throw new RafError(`porte.accept absent de ${ctx.configPath} : sans la commande dédiée, il n'y a rien à lancer pour ${lotId}`);
  const json = findAcceptation(repo, config.spec.dir, lotId);
  if (!json) throw new RafError(`${lotId} : aucune acceptation sous ${config.spec.dir} (le lot n'a pas passé l'étape accept)`);
  const doc = parseAcceptation(readFileSync(join(repo, json), 'utf8'));
  if (typeof doc === 'string') throw new RafError(`${json} : ${doc}`);
  // Vert mais sans empreintes (issue #20) : clos avant le scellement, il tient le verrou total sans qu'aucun chemin ne le scelle.
  // On rejoue l'acceptation et, verte, on pose les empreintes.
  const mode = modeSpecGreen(doc);
  if (mode.deja) {
    io.out(`${lotId} : ${json} est déjà vert, rien à faire`);
    return 0;
  }
  exigeCritereNegatif(repo, json, doc, { dir: config.spec.dir, refsOf: plan.refs }, io);
  const dirty = git(repo, ['status', '--porcelain', '-z', '--', ...doc.fichiers]).split('\0').filter(Boolean).map((l) => l.slice(3));
  if (dirty.length) throw new RafError(`${lotId} : test(s) listé(s) modifié(s) sans être commités : ${dirty.join(', ')} — les commiter (en citant ${lotId}) avant de poser vert: true`);
  const { runs, orphans } = runAcceptation(repo, json, config.accept);
  if (orphans.length) throw new RafError(`fichiers listés dans ${json} sous la racine d'aucune commande de porte.accept : ${orphans.join(', ')}`);
  const failed = runs.filter((r) => r.code !== 0);
  if (failed.length) {
    io.err(`${lotId} : tests d'acceptation encore rouges (${failed.map((r) => `${r.command}, code ${r.code}`).join(' ; ')}), ${json} ${mode.reste}`);
    for (const r of failed) io.err(r.output.trim().split('\n').slice(-40).join('\n'));
    return 1;
  }
  const before = readFileSync(join(repo, json), 'utf8');
  let sealed: ReturnType<typeof resealForGreen>;
  try {
    sealed = resealForGreen(repo, json, ctx.today);
  } catch (e) {
    throw new RafError(`${lotId} : ${(e as Error).message}`);
  }
  const resceles = sealed.refaits;
  setVert(repo, json); // déjà vrai pour un lot vert sans empreintes : le fichier garde ce qu'il avait
  try {
    git(repo, ['add', '--', json]);
    // Le sujet reste court et fixe (le gabarit `plan.commit` du projet s'il y en a un, comme tout commit écrit par cadence) ;
  // les tests rescellés, sans borne, vont dans le corps, une ligne chacun.
    const template = readPlanConfig(join(repo, 'cadence.yaml'), repo)?.commit;
    const subject = template ? planCommitMessage(template, { lot: lotId, action: mode.action }) : `chore(${lotId}): ${mode.action}`;
    const body = resceles.length ? ['empreintes rescellées (tests mis au point depuis le commit rouge) :', ...resceles.map((f) => `- ${f}`)].join('\n') : null;
    git(repo, ['commit', '-q', '-m', subject, ...(body ? ['-m', body] : []), '--', json]);
  } catch (e) {
    // Atomique, comme le rescellé : un commit refusé (hook pre-commit, ...) laisse le fichier tel qu'avant.
    writeFileSync(join(repo, json), before);
    try {
      git(repo, ['reset', '-q', '--', json]);
    } catch {
      // rien d'indexé : rien à défaire
    }
    throw new RafError(`spec green : le commit a échoué, ${json} est revenu tel qu'avant la commande — ${commitRefusal(e)}`);
  }
  const scellesNote = sealed.scelles.length ? ` (${sealed.scelles.join(', ')})` : '';
  const rescelesNote = resceles.length ? ` ; empreintes rescellées (tests mis au point depuis le commit rouge) : ${resceles.join(', ')}` : '';
  io.out(`${lotId} : ${json} → ${mode.fait}${scellesNote}, commit ${git(repo, ['rev-parse', '--short', 'HEAD']).trim()}${rescelesNote}`);
  return 0;
}

/**
 * `cadence spec reseal <lot> <test>… --reason texte` : le chemin du lead quand un test d'acceptation scellé du lot EN COURS contredit la fiche.
 * Les tests (un ou plusieurs) sont corrigés dans l'arbre de travail (fiche inchangée, ou amendée et commitée par des commits du lot) ;
 * la commande refait l'empreinte des seuls tests nommés, journalise la raison dans acceptation.json, commite tests + acceptation en UN commit
 * au sujet court et fixe, chemins et raison dans le corps (le nouveau commit rouge), et note la raison au lot. Le verrou garde tout le reste.
 */
function specReseal(
  args: string[], reason: string | undefined, porteur: string | undefined, ctx: { root: string; loadPlan: () => Plan; configPath: string; today: Day },
  io: Io,
): number {
  if (args.length < 2 || !reason?.trim()) throw new RafError('usage : cadence spec reseal <lot> <test>… --reason "pourquoi le test contredit la fiche" [--porteur <lot en cours>, pour un lot livré]');
  if (io.env[RUN_SESSION_VAR]) throw new RafError(`spec reseal refusé dans une session de run (${io.env[RUN_SESSION_VAR]}) : c'est le travail du lead, hors session`);
  localHolding(ctx.root, 'spec reseal');
  const [lotId, ...tests] = args as [string, ...string[]];
  const plan = ctx.loadPlan();
  const lot = plan.lot(lotId);
  const repo = gitRoot(ctx.root) ?? ctx.root;
  const dir = readPorteConfig(ctx.configPath).spec.dir;
  const json = findAcceptation(repo, dir, lotId);
  // Un lot livré (acceptation verte) se rescelle pour un test instable dont le contrat ne change pas : le lot en cours
  // qui porte la correction est nommé (--porteur) et cité dans le commit.
  const livre = lot.status !== 'doing' && !!json && ((a) => typeof a !== 'string' && a.vert)(parseAcceptation(readFileSync(join(repo, json), 'utf8')));
  if (lot.status !== 'doing' && !livre) throw new RafError(`${lotId} n'est pas en cours (${lot.status}) : le rescellé vaut pour le lot en cours, ou pour un lot livré dont l'acceptation est verte (vert: true) avec --porteur <lot en cours>`);
  if (porteur && lot.status === 'doing') throw new RafError(`--porteur n'a de sens que pour un lot livré : ${lotId} est en cours, son rescellé est cité sous son propre id`);
  if (livre && !porteur?.trim()) throw new RafError(`${lotId} est livré : --porteur <lot en cours> est obligatoire (le lot dont le commit porte la correction du test)`);
  if (livre && porteur) {
    if (porteur === lotId) throw new RafError(`--porteur doit être un autre lot que ${lotId} (le lot livré est clos)`);
    const carrier = plan.lot(porteur);
    if (carrier.status !== 'doing') throw new RafError(`--porteur ${porteur} n'est pas en cours (${carrier.status}) : le lot porteur est celui dont le commit porte la correction`);
  }
  const cite = livre ? (porteur as string) : lotId;
  if (!json) throw new RafError(`${lotId} : aucune acceptation sous ${dir} (le lot n'a pas passé l'étape accept)`);
  const norms = [...new Set(tests.map((t) => posix.normalize(t)))];
  const before = {
    json: readFileSync(join(repo, json), 'utf8'),
    tests: norms.map((n) => ({ norm: n, text: existsSync(join(repo, n)) ? readFileSync(join(repo, n), 'utf8') : '' })),
  };
  let r: ReturnType<typeof resealAcceptation>;
  try {
    r = resealAcceptation(repo, json, norms, reason, ctx.today, livre ? porteur : undefined, plan.refs,
      { etats: Object.fromEntries(plan.lots().map((l) => [l.id, l.status])), acquittes: plan.acknowledged });
  } catch (e) {
    throw new RafError((e as Error).message);
  }
  const paths = [json, ...norms];
  try {
    git(repo, ['add', '--', ...paths]);
    const [subject, body] = resealCommitMessage({
      cite, livre: livre ? lotId : undefined, tests: norms, reason, ficheAmendee: r.ficheAmendee, amendements: r.amendements,
    });
    git(repo, ['commit', '-q', '-m', subject, '-m', body, '--', ...paths]);
  } catch (e) {
    // Atomique : un commit refusé (hook pre-commit, ...) ne laisse ni empreinte refaite ni index à moitié prêt ; le test retrouve le texte du lead.
    writeFileSync(join(repo, json), before.json);
    for (const t of before.tests) writeFileSync(join(repo, t.norm), t.text);
    try {
      git(repo, ['reset', '-q', '--', ...paths]);
    } catch {
      // rien d'indexé : rien à défaire
    }
    throw new RafError(`spec reseal : le commit du rescellé a échoué, ${paths.join(', ')} sont revenus tels qu'avant la commande (rien n'est rescellé) — ${commitRefusal(e)}`);
  }
  const sha = git(repo, ['rev-parse', '--short', 'HEAD']).trim();
  const detail = r.resceles.map((x) => `${x.test} (${x.avant.slice(0, 7)} → ${x.apres.slice(0, 7)})`).join(', ');
  // Un plan tenu par un autre outil ne se modifie pas d'ici : la raison est déjà dans acceptation.json et dans le commit, la note reste à la main du lead.
  if (plan.readonly) {
    io.out(`${lotId} : ${detail} rescellé(s), commit ${sha}${r.ficheAmendee ? `, fiche amendée en ${r.ficheAmendee}` : ''} ; raison dans ${json} et dans le commit — note à ajouter au lot ${cite} avec l'outil du projet (plan en lecture seule)`);
    return 0;
  }
  plan.note(cite, `test d'acceptation rescellé${livre ? ` (lot livré ${lotId}, ` : ' ('}${norms.join(', ')}, ${r.ficheAmendee ? `fiche amendée en ${r.ficheAmendee}` : 'fiche inchangée'}) : ${reason.trim()}`, ctx.today);
  try {
    plan.save();
  } catch (e) {
    // Le rescellé est commité (sha) : seul le plan est refusé (plan.onWrite en échec), il reste inchangé et la note
    // n'est pas écrite ; dire « écriture refusée » seul laisserait croire que rien n'a été fait.
    throw new RafError(`spec reseal : le rescellé a eu lieu (commit ${sha}) mais la note du lot n’a pas été écrite, le plan est inchangé — ${(e as Error).message} — relancer la commande dit « rien à resceller » : ajouter la note à la main (raf note ${cite}) une fois le plan réparé`);
  }
  // La note du lot rejoint le dépôt dans la foulée (sinon elle resterait non commitée dans l'arbre) ; un plan hors du
  // dépôt ou non suivi reste à la main du lead.
  const planRel = relative(repo, plan.path);
  const produced = plan.produced;
  const tracked = !planRel.startsWith('..') && git(repo, ['ls-files', '--', planRel]).trim() !== '';
  if (tracked) {
    try {
      // Les fichiers de plan.onWrite partent avec la note : la commande a tourné à l'écriture du plan.
      const withPlan = [planRel, ...dirtyPaths(repo, produced)];
      git(repo, ['add', '--', ...withPlan]);
      git(repo, ['commit', '-q', '-m', planCommitMessage(readPlanConfig(join(repo, 'cadence.yaml'), repo)?.commit, { lot: cite, action: PLAN_ACTIONS.resealed }), '--', ...withPlan]);
    } catch (e) {
      // Le rescellé est fait (commit ${sha}) : on ne le défait pas, on dit où en est la note, au lieu d'une pile d'appels.
      throw new RafError(`spec reseal : le rescellé a eu lieu (commit ${sha}) mais le commit de la note du lot a échoué — la note est écrite dans ${planRel}, à commiter à la main — ${commitRefusal(e)}`);
    }
  }
  io.out(`${lotId} : ${detail} rescellé(s), commit ${sha}${r.ficheAmendee ? `, fiche amendée en ${r.ficheAmendee}` : ''} ; raison dans ${json} et en note du lot ${cite}${tracked ? '' : ' (plan à commiter)'}`);
  return 0;
}

const MONTEE = `fiche commitée avant le ${SEUIL_CRITERE_NEGATIF}, d'avant le critère négatif : avertissement, pas encore un refus — marquer « negatif: true » la règle qui dit ce qui ne doit PAS arriver`;

/**
 * `cadence spec check|qa <fiche>` : code 0 valide, 1 écarts, 2 usage ou fichier illisible. `qa` imprime la section expectations.md de l'écran.
 * Le critère négatif manquant (`critereNegatifManquant`) est un écart sur une fiche neuve, un avertissement « ⚠ » sur une fiche d'avant la règle
 * (`ficheAvantCritereNegatif`) ; `qa` ne fait que le signaler sur la sortie d'erreur (la section ne dépend pas de lui).
 * `configPath` : le cadence.yaml du dépôt, dont la clé `language:` donne les noms des états requis.
 */
function spec(rest: string[], io: Io, configPath: string): number {
  const sub = rest[0];
  if ((sub !== 'check' && sub !== 'qa') || rest.length !== 2) throw new RafError('usage : cadence spec check|qa <fiche.yaml>');
  const lang = readLanguage(configPath);
  const path = resolve(io.cwd, rest[1]!);
  const doc = readFiche(path);
  const problems = checkFiche(doc, lang);
  const manque = critereNegatifManquant(doc);
  if (sub === 'qa') {
    // les écarts vont sur la sortie d'erreur : la sortie standard est la section, qu'on redirige vers le fichier
    for (const m of problems) io.err(`✗ ${m}`);
    if (problems.length > 0) return 1;
    if (manque) io.err(`⚠ ${manque}`);
    io.out(deriveQa(doc, lang).trimEnd());
    return 0;
  }
  return direCheck({ path, doc, manque, configPath }, problems, io);
}

/** `check` : les écarts et leur nombre (code 1), sinon les avertissements d'une fiche d'avant une règle et le résumé. */
function direCheck(f: { path: string; doc: unknown; manque: string | null; configPath: string }, problems: string[], io: Io): number {
  const { path, doc, manque, configPath } = f;
  const avant = manque !== null && ficheAvantCritereNegatif(path);
  if (manque && !avant) problems.push(manque);
  // L1327 : ce qui manque pour coder l'écran sans question, et les formulations douteuses
  const prete = ecartsSpecPrete(path, readFileSync(path, 'utf8'), doc, readSpecConfig(configPath).formulations);
  problems.push(...prete.refus);
  for (const m of problems) io.out(`✗ ${m}`);
  if (problems.length > 0) {
    io.out(`${problems.length} écart(s)`);
    return 1;
  }
  if (avant) io.out(`⚠ ${manque} (${MONTEE})`);
  for (const m of prete.avertissements) io.out(`⚠ ${m}`);
  if (prete.avertissements.length) io.out(`  (fiche commitée avant le ${SEUIL_SPEC_PRETE} : avertissement, pas un refus)`);
  io.out(summary(doc as Record<string, unknown>));
  return 0;
}

/** raf spec <id> on|off, spec green <lot>, spec reseal <lot> <test> : le verbe de raf et les deux chemins du lead. */
export function cmdSpec(c: Ctx): number | Promise<number> {
  const { rest, values, io, today, root, configPath, loadPlan } = c;
  if (rest[0] === 'green') return specGreen(rest.slice(1), { root, loadPlan, configPath, today }, io);
  if (rest[0] === 'reseal') return specReseal(rest.slice(1), values.reason, values.porteur, { root, loadPlan, configPath, today }, io);
  if (rest.length !== 2 || (rest[1] !== 'on' && rest[1] !== 'off')) throw new RafError('usage : raf spec <id> on|off (ou cadence spec check|qa <fiche.yaml>)');
  const plan = loadPlan();
  if (!plan.setSpec(rest[0], rest[1] === 'on')) {
    io.out(`${rest[0]} a déjà screen: page — l'écran implique la spec, rien à changer`);
    return 0;
  }
  plan.save();
  return 0;
}

/** `spec` est aussi un verbe de raf (raf spec <id> on|off) : seuls check, qa et pret vont à la fiche, sans lire le plan ; null pour les autres. */
export function cmdSpecChecks(c: EarlyCtx): number | Promise<number> | null {
  const { rest, values, io, root } = c, configPath = resolve(io.cwd, values.config ?? join(root, 'cadence.yaml'));
  if (values.tranche !== undefined && rest[0] !== 'pret') throw new RafError('--tranche ne va qu\'avec cadence spec pret');
  if (rest[0] === 'pret') return specPret(rest.slice(1), { io, root, configPath, tranche: values.tranche, check: () => spec(['check', rest[1]!], io, configPath) });
  return rest[0] === 'check' || rest[0] === 'qa' ? spec(rest, io, configPath) : null;
}
