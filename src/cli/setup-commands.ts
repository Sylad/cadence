// Installer et déplacer : init, skills, migrate.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { gitRoot } from '../git.js';
import { installHook } from '../hook/hook.js';
import { holderHere } from '../repo/repo-held.js';
import { Plan, RafError } from '../plan/plan.js';
import { AGENTS_DIR, installAgents, installSkills, SKILLS_DIR } from '../skills.js';
import { applyMigration, applyPorteMigration, candidates, describeMigration, hasPlan, planMigration, porteMigration } from '../migrate/migrate.js';
import { migrationRefusal, porteReaders, porteReadersWarning } from '../migrate/migrate-lecteurs-porte.js';
import { attestMigration, snapshot } from '../migrate/migrate-verdict.js';
import { PLAN_DEFAULT, PLAN_LEGACY } from '../plan/plan-config.js';
import { type Ctx, type EarlyCtx } from './context.js';

/** Ajoute `line` au .gitignore de `root` s'il n'y est pas déjà (avec ou sans `/` initial ou final). Rend vrai si écrit. */
export function ensureGitignore(root: string, line: string): boolean {
  const file = join(root, '.gitignore');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const norm = (l: string) => l.trim().replace(/^\//, '').replace(/\/$/, '');
  if (text.split('\n').some((l) => norm(l) === norm(line))) return false;
  writeFileSync(file, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`);
  return true;
}

/** raf init : crée le plan, le dossier des notes, le .gitignore et le hook. */
export function cmdInit(c: Ctx): number | Promise<number> {
  const { values, io, today, root, configPath, planConfig, planPath, chosen } = c;
  if (planConfig?.settings.format) throw new RafError(`plan en lecture seule : ${configPath} décrit un plan tenu par un autre outil`);
  const plan = Plan.create(planPath, values.project ?? basename(root), values.prefix ?? 'L', today);
  io.out(`plan créé : ${plan.path}`);
  if (chosen === undefined) {
    mkdirSync(join(root, '.cadence/notes'), { recursive: true });
    writeFileSync(join(root, '.cadence/notes/.gitkeep'), '');
  }
  if (ensureGitignore(root, '.playwright-mcp/')) io.out('.gitignore : .playwright-mcp/');
  if (!values['no-hook'] && gitRoot(io.cwd)) io.out(`hook : ${installHook(io.cwd).path}`);
  return 0;
}

/** cadence skills install : skills et agents dans le dossier .claude. */
export function cmdSkills(c: Ctx): number | Promise<number> {
  const { rest, values, io, root } = c;
  if (rest[0] !== 'install') throw new RafError('usage : cadence skills install [--dir .claude] [--force]');
  // --dir désigne le dossier .claude (défaut : celui du dépôt) : skills/ et agents/ dedans.
  const base = resolve(io.cwd, values.dir ?? join(root, '.claude'));
  const label = { installed: 'installé', updated: 'mis à jour', unchanged: 'inchangé' };
  const force = !!values.force;
  // Vérifier les deux avant d'écrire : un conflit d'agent ne doit pas laisser les skills à moitié installés.
  if (!force) {
    installSkills(SKILLS_DIR, join(base, 'skills'), false, true);
    installAgents(AGENTS_DIR, join(base, 'agents'), false, true);
  }
  for (const r of installSkills(SKILLS_DIR, join(base, 'skills'), force)) io.out(`${r.name} : ${label[r.status]}`);
  for (const r of installAgents(AGENTS_DIR, join(base, 'agents'), force)) io.out(`${r.name} (agent) : ${label[r.status]}`);
  io.out(base);
  return 0;
}

/** migrate déplace le plan (et réécrit cadence.yaml) ; sur une branche tenue par un programme, il ne se met pas en attente (il ne se joue pas à blanc). */
function refuseHeldBranch(root: string): void {
  let h;
  try {
    h = holderHere(root);
  } catch {
    h = null; // hors d'un dépôt git : rien ne peut le tenir
  }
  if (h) throw new RafError(`migrate refusé : la branche ${h.branch} est tenue par ${h.label} (pid ${h.pid}) — il déplacerait le plan qu'elle lit ; relancer raf migrate après sa fin (cadence run --liste)`);
}

/**
 * Déplacer le plan ne lit pas le plan : pas d'avertissement « ancien emplacement ». `cadence migrate` (ou `raf migrate`) renomme aussi la clé
 * de la porte de cadence.yaml (nom d'avant 3.0.0) en `porte:` et retire les clés qu'elle ne lit plus ; un dépôt sans plan ne migre que cette clé.
 */
export function cmdMigrate(c: EarlyCtx): number {
  const { rest, values, io, root } = c;
  if (rest.length > 0) throw new RafError('usage : cadence migrate [--dry-run] [--strict]');
  const porte = porteMigration(root);
  const migration = porte && !hasPlan(root) ? null : planMigration(root);
  // Les tests du projet qui lisent encore la clé sous son ancien nom rougiraient après le renommage : nommés (avertissement), refus avec --strict.
  const readers = porte ? porteReaders(root, candidates(root)) : [];
  const refusal = migrationRefusal(migration, readers, !!values.strict);
  // --dry-run décrit ce qui serait fait avant de refuser ; sans lui, un refus n'annonce rien de fait.
  if (values['dry-run'] || !refusal) for (const l of describeMigration(migration, !!values['dry-run'], porte)) io.out(l);
  if (!values.strict) for (const l of porteReadersWarning(readers)) io.err(l);
  if (refusal) throw refusal;
  if (values['dry-run']) return 0;
  refuseHeldBranch(root);
  // Les fichiers que migrate écrit, lus avant et après : leur commit hérite au push du verdict de la porte du sha dessous (L1031), si la porte ne change pas.
  const written = ['cadence.yaml', ...(migration ? [PLAN_LEGACY, PLAN_DEFAULT, ...migration.readers.map((r) => r.file)] : [])];
  const before = snapshot(root, written);
  if (migration) applyMigration(root, migration);
  if (porte) applyPorteMigration(root);
  attestMigration(root, 'cadence.yaml', before, snapshot(root, written));
  return 0;
}
