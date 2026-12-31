// L1327, critère 3 : les relecteurs d'une spec sont ceux que le projet déclare (`spec.relecteurs` de cadence.yaml), jamais un nom écrit ici, sauf
// ux-reviewer, livré avec le paquet, quand le projet ne déclare aucun relecteur ux qui vaille pour la fiche. Ce module dit qui relit et où vit sa définition.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { motif } from '../scripts/porte-rapide.mjs';
import { textes } from '../scripts/nouveautes-du-run.mjs';
import type { Relecteur } from './config/spec-keys.js';
import { RafError } from './plan/plan-types.js';
import { type AgentDef, readAgents } from './session-claude/launch.js';
import { AGENTS_DIR, SKILLS_DIR } from './skills.js';

const plat = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const echappe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Le singulier d'un mot au pluriel (ses singuliers possibles : « travaux », de « travail » ou de « traval »), et le pluriel d'un singulier : [fin, remplacements]. */
const SINGULIERS: [RegExp, string[]][] = [[/eaux$/, ['eau']], [/aux$/, ['au', 'al', 'ail']], [/(?<=[eo]u)x$/, ['']], [/ies$/, ['ie', 'y']], [/(?<=x|z|ch|sh|ss)es$/, ['', 'e']], [/(?<!s)s$/, ['']]];
const PLURIELS: [RegExp, string[]][] = [[/(?:al|ail)$/, ['aux']], [/(?<=[aeo]u)$/, ['x']], [/y$/, ['ies']], [/(?<=[sxz]|ch|sh)$/, ['es']], [/(?<![sxz])$/, ['s']]];
/** Un mot et ses formes au singulier et au pluriel. « prix » n'est pas le pluriel de « pri » : un x ne tombe qu'après -eu, -ou, -au. */
function formesDe(m: string): string[] {
  const singulier = m.length > 3 ? SINGULIERS.find(([fin]) => fin.test(m)) : undefined;
  const pluriels = singulier ? [] : PLURIELS.filter(([fin]) => fin.test(m));
  return [m, ...[...(singulier ? [singulier] : []), ...pluriels].flatMap(([fin, par]) => par.map((p) => m.replace(fin, p)))];
}
/** Le mot (ou les mots) de `quand` se lit dans le texte : entier, sans égard à la casse, aux accents ni au pluriel. */
function motLu(mot: string, texte: string): boolean {
  const formes = plat(mot).trim().split(/\s+/).map((m) => `(?:${formesDe(m).map(echappe).join('|')})`);
  return new RegExp(`(?<![\\p{L}\\p{N}])${formes.join('\\s+')}(?![\\p{L}\\p{N}])`, 'u').test(plat(texte));
}
/** Les chemins cités : les mots qui portent un « / » entre deux noms. */
const cheminsCites = (t: string): string[] => (t.match(/[\w@.()[\]/-]+/g) ?? []).map((m) => m.split('/').filter(Boolean).join('/')).filter((m) => m.includes('/'));

/** Ce que `quand` regarde : les valeurs de la fiche, et les chemins (la fiche, sa maquette et ceux qu'elle cite). */
interface Matiere { doc: unknown; fichiers: string[] }
function vautPour(r: Relecteur, texte: string, chemins: string[]): boolean {
  return !r.quand || r.quand.some((q) => {
    const parChemin = /[/*]/.test(q) && chemins.some(motif(q));
    return parChemin || (!q.includes('*') && motLu(q, texte));
  });
}

const PAR_DEFAUT: Relecteur = { role: 'ux', type: 'agent', nom: 'ux-reviewer' };
/** Les relecteurs de cette fiche (ux d'abord) et ce que la sortie dit de ceux qui manquent. `ecran` : faux pour une fiche back seule, sans relecture ux. */
export function relecteursDe(declares: Relecteur[] | null, m: Matiere, ecran: boolean): { retenus: Relecteur[]; dits: string[] } {
  const texte = textes(m.doc).join('\n'), chemins = [...m.fichiers, ...cheminsCites(texte)];
  const pour = (role: Relecteur['role']) => (declares ?? []).filter((r) => r.role === role);
  const metier = pour('metier').filter((r) => vautPour(r, texte, chemins)), ux = ecran ? pour('ux').filter((r) => vautPour(r, texte, chemins)) : [];
  const dits: string[] = [];
  if (!ecran) dits.push('fiche sans écran : pas de relecture ux');
  if (!pour('metier').length) dits.push('aucun relecteur métier déclaré (spec.relecteurs de cadence.yaml)');
  else if (!metier.length) dits.push(`aucun relecteur métier retenu : « quand » ne correspond pas à cette fiche (${pour('metier').map((r) => r.nom).join(', ')})`);
  return { retenus: [...(ecran && !ux.length ? [PAR_DEFAUT] : ux), ...metier], dits };
}

/** Le skill `nom` en agent : son texte entier, et le dossier où ses fichiers se lisent. */
function skillEnAgent(fichier: string, nom: string): AgentDef {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(readFileSync(fichier, 'utf8'));
  const description = (m ? (parse(m[1]!) as { description?: unknown } | null)?.description : undefined) ?? nom;
  return { description: String(description), prompt: `Base directory for this skill: ${dirname(fichier)}\n\n${(m ? m[2]! : readFileSync(fichier, 'utf8')).trim()}` };
}

/**
 * La définition de chaque relecteur, cherchée dans le projet, chez l'utilisateur, puis dans le paquet. Un nom introuvable est refusé avant toute session, avec
 * les dossiers regardés : une relecture sans son expert ne se déclare pas faite.
 */
export function definitions(relecteurs: Relecteur[], repo: string, claudeHome: string): Map<Relecteur, AgentDef> {
  const out = new Map<Relecteur, AgentDef>();
  for (const r of relecteurs) {
    const dossiers = r.type === 'agent' ? [join(repo, '.claude', 'agents'), join(claudeHome, 'agents'), AGENTS_DIR]
      : [join(repo, '.claude', 'skills'), join(claudeHome, 'skills'), SKILLS_DIR];
    const lire = (d: string): AgentDef | undefined => {
      if (r.type === 'agent') return readAgents(d)[r.nom];
      const f = join(d, r.nom, 'SKILL.md');
      return existsSync(f) ? skillEnAgent(f, r.nom) : undefined;
    };
    const def = dossiers.reduce<AgentDef | undefined>((trouve, d) => trouve ?? lire(d), undefined);
    if (!def) throw new RafError(`spec.relecteurs : ${r.type} « ${r.nom} » (${r.role}) introuvable dans ${dossiers.join(', ')} — corriger le nom dans cadence.yaml, ou installer ${r.type === 'agent' ? "l'agent" : 'le skill'}`);
    out.set(r, def);
  }
  return out;
}
