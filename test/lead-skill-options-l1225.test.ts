import { describe, expect, it } from 'vitest';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { OPTIONS_RAF } from '../scripts/options-raf.mjs';
import { tempDir } from './helpers.js';

// L1225 (issue #88) : la skill lead (mode salon) citait `cadence lead tour --court`, que la CLI publiée (3.2.1) refusait
// (« Unknown option '--court' ») : la skill part de main avec le greffon, la CLI avec npm. Chaque option d'une sous-commande
// `cadence lead` que citent les skills doit exister dans la CLI de ce dépôt : connue de la table des options, listée dans l'aide
// sur la ligne de sa sous-commande, et (pour lead tour) acceptée par la commande elle-même.

const root = join(import.meta.dirname, '..');
const SOUS = ['tour', 'release', 'hold', 'priority', 'plafond', 'jour'] as const;

/** Les textes que lit un agent : chaque SKILL.md des skills et chaque agent du greffon. */
function textes(): { fichier: string; texte: string }[] {
  const skills = readdirSync(join(root, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => join('skills', d.name, 'SKILL.md'));
  const agents = readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => join('agents', f));
  return [...skills, ...agents].flatMap((fichier) => {
    try { return [{ fichier, texte: readFileSync(join(root, fichier), 'utf8') }]; } catch { return []; }
  });
}

/** Les citations `cadence lead <sous> …` (ou `lead <sous> …`) entre accents graves, et les options `--x` de chacune. */
function optionsCitees(texte: string): { sous: string; option: string; citation: string }[] {
  const out: { sous: string; option: string; citation: string }[] = [];
  for (const m of texte.matchAll(/`(?:cadence )?lead (tour|release|hold|priority|plafond|jour)\b([^`]*)`/g)) {
    for (const o of m[2].matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)) out.push({ sous: m[1], option: o[1], citation: m[0] });
  }
  return out;
}

const LEAD = /^(?:cadence )?lead (tour|release|hold|priority|plafond|jour)\b/;
const COMMANDE = /^(?:cd \S+ && )?(?:cadence|raf|npm|npx|git|node|claude) \S/;

/** Les options citées à part, hors d'une citation `cadence lead …` (`--json`, `moteur : lu → … --lu <n>`, `Unknown option '--court'`),
 * dans un paragraphe ou un point de liste qui cite une sous-commande `cadence lead` : `sous` les sous-commandes lead citées par ce
 * paragraphe, `ailleurs` vrai s'il cite aussi une autre commande (`cadence run`, `raf done`…) à qui l'option peut revenir. */
function optionsVoisines(texte: string): { sous: string[]; ailleurs: boolean; option: string; citation: string }[] {
  const out: { sous: string[]; ailleurs: boolean; option: string; citation: string }[] = [];
  for (const para of texte.split(/\n(?=[ \t]*\n|[ \t]*(?:[-*]|\d+\.)[ \t])/)) {
    const spans = [...para.matchAll(/`([^`\n]*)`/g)].map((m) => m[1]);
    const sous = [...new Set(spans.flatMap((x) => x.match(LEAD)?.[1] ?? []))];
    if (!sous.length) continue;
    const ailleurs = spans.some((x) => !LEAD.test(x) && COMMANDE.test(x));
    for (const x of spans) {
      if (LEAD.test(x) || COMMANDE.test(x)) continue;
      for (const o of x.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)) out.push({ sous, ailleurs, option: o[1], citation: `\`${x}\`` });
    }
  }
  return out;
}

async function aide(): Promise<string> {
  const out: string[] = [];
  await run(['--help'], { cwd: root, env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-12-17T12:00:00Z') });
  return out.join('\n');
}

/** La ligne d'aide d'une sous-commande `cadence lead <sous>` (lead release est sur celle de lead hold). */
function ligneAide(help: string, sous: string): string {
  const lignes = help.split('\n');
  return lignes.find((l) => l.trimStart().startsWith(`cadence lead ${sous}`))
    ?? lignes.find((l) => l.includes(`cadence lead `) && l.includes(`lead ${sous}`)) ?? '';
}

const citees = textes().flatMap(({ fichier, texte }) => optionsCitees(texte).map((c) => ({ ...c, fichier })));
const voisines = textes().flatMap(({ fichier, texte }) => optionsVoisines(texte).map((c) => ({ ...c, fichier })));

/** Une option citée à part est juste si elle est sur la ligne d'aide d'une sous-commande lead de son paragraphe, ou, quand le
 * paragraphe cite aussi une autre commande, si la CLI la connaît (table des options) : `--lot` d'un `cadence run` voisin. */
function voisineConnue(help: string, v: { sous: string[]; ailleurs: boolean; option: string }): boolean {
  return v.sous.some((s) => ligneAide(help, s).includes(`--${v.option}`)) || (v.ailleurs && Object.hasOwn(OPTIONS_RAF, v.option));
}

describe('options de cadence lead citées par les skills (L1225, issue #88)', () => {
  it('le relevé lit les citations : la skill lead cite au moins lead tour --court et lead hold --ttl', () => {
    const vues = new Set(citees.map((c) => `${c.sous} --${c.option}`));
    expect(vues).toContain('tour --court');
    expect(vues).toContain('hold --ttl');
  });

  it('le relevé ne confond pas : une option hors de la citation, ou une citation d’une autre commande, n’est pas prise', () => {
    expect(optionsCitees('`cadence lead tour` puis `raf show --json` et `cadence run --reponse r1`')).toEqual([]);
    expect(optionsCitees('`cadence lead tour --court --lu 42`').map((c) => c.option)).toEqual(['court', 'lu']);
    expect(optionsCitees('`lead hold <label> --ttl <minutes>`').map((c) => `${c.sous} --${c.option}`)).toEqual(['hold --ttl']);
    // un mot à tiret dans la citation n'est pas une option
    expect(optionsCitees('`cadence lead tour --json` et `lead tour sans-option`').map((c) => c.option)).toEqual(['json']);
  });

  it('le relevé lit aussi les options citées à part dans un paragraphe de lead : --lu (ligne du moteur) et --json du tour complet', () => {
    const vues = new Set(voisines.filter((v) => v.sous.includes('tour')).map((v) => v.option));
    expect(vues).toContain('lu');
    expect(vues).toContain('json');
    expect(vues).toContain('court'); // `Unknown option '--court'`
    const para = 'Run `cadence lead tour --court`. Once read, run `moteur : lu → … --lu <n>`; `--json` gives the same.';
    expect(optionsVoisines(para)).toEqual([
      { sous: ['tour'], ailleurs: false, option: 'lu', citation: '`moteur : lu → … --lu <n>`' },
      { sous: ['tour'], ailleurs: false, option: 'json', citation: '`--json`' },
    ]);
    // paragraphe sans sous-commande lead : rien ; un autre paragraphe ou point de liste ne prête pas sa citation lead
    expect(optionsVoisines('`cadence session start` puis `--json`')).toEqual([]);
    expect(optionsVoisines('- `cadence lead tour`\n- `cadence run` et `--lot`')).toEqual([]);
    expect(optionsVoisines('- `cadence lead tour`, le `--lot` d\'un `cadence run`')).toEqual([{ sous: ['tour'], ailleurs: true, option: 'lot', citation: '`--lot`' }]);
    expect(optionsVoisines('`cadence lead tour`\n\n`--json`')).toEqual([]);
    expect(optionsVoisines('`cadence lead hold x` et `raf done --force`')).toEqual([]); // l'option d'une autre commande, dans sa citation
  });

  it('une option citée à part dans un paragraphe de lead existe : sur la ligne d’aide d’une sous-commande lead du paragraphe, ou connue de la CLI si une autre commande y est citée', async () => {
    const help = await aide();
    const fausses = voisines.filter((v) => !voisineConnue(help, v)).map((v) => `${v.fichier} : ${v.citation} (lead ${v.sous.join('/')})`);
    expect(fausses).toEqual([]);
    // la règle tombe dans les deux sens
    expect(voisineConnue(help, { sous: ['tour'], ailleurs: false, option: 'lu' })).toBe(true);
    expect(voisineConnue(help, { sous: ['tour'], ailleurs: false, option: 'lus' })).toBe(false);
    expect(voisineConnue(help, { sous: ['plafond'], ailleurs: false, option: 'json' })).toBe(false); // --json n'est pas sur la ligne de lead plafond
    expect(voisineConnue(help, { sous: ['tour'], ailleurs: false, option: 'lot' })).toBe(false);
    expect(voisineConnue(help, { sous: ['tour'], ailleurs: true, option: 'lot' })).toBe(true);
    expect(voisineConnue(help, { sous: ['tour'], ailleurs: true, option: 'lus' })).toBe(false);
  });

  it('chaque option citée est connue de la table des options (sinon la CLI répond « Unknown option »)', () => {
    const inconnues = citees.filter((c) => !Object.hasOwn(OPTIONS_RAF, c.option)).map((c) => `${c.fichier} : ${c.citation}`);
    expect(inconnues).toEqual([]);
  });

  it('chaque option citée figure dans l’aide, sur la ligne de sa sous-commande', async () => {
    const help = await aide();
    for (const s of SOUS) expect(ligneAide(help, s), `ligne d'aide de cadence lead ${s}`).not.toBe('');
    const absentes = citees.filter((c) => !ligneAide(help, c.sous).includes(`--${c.option}`)).map((c) => `${c.fichier} : ${c.citation}`);
    expect(absentes).toEqual([]);
  });

  it('lead tour accepte chaque option que citent les skills (salon on, moteur déclaré) : ni « Unknown option » ni refus de l’option', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'lead:\n  salon: on\nmoteur:\n  machines:\n    - id: dark\n      lancer: \'true\'\n      etat: \'true\'\n');
    const home = join(tempDir(), 'home');
    mkdirSync(home, { recursive: true });
    const valeurs: Record<string, string> = { lu: '0', idle: '3', depth: '1' };
    // --json --panneau et --court s'excluent : chaque option est jouée seule, avec --court pour --lu (la règle de la CLI)
    // les options des citations `lead tour …`, et celles citées à part que la ligne d'aide de lead tour annonce (--lu, --json)
    const ligneTour = ligneAide(await aide(), 'tour');
    const options = [...new Set([...citees.filter((c) => c.sous === 'tour').map((c) => c.option),
      ...voisines.filter((v) => v.sous.includes('tour') && ligneTour.includes(`--${v.option}`)).map((v) => v.option)])];
    expect(options).toEqual(expect.arrayContaining(['court', 'lu', 'json']));
    for (const o of options) {
      const argv = ['lead', 'tour', `--${o}`, ...(valeurs[o] ? [valeurs[o]] : [])];
      if (o === 'lu') argv.push('--court');
      if (o === 'panneau') argv.push('--json');
      const err: string[] = [];
      let code: number;
      try {
        code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-17', CADENCE_HOME: home }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-12-17T12:00:00Z') });
      } catch (e) { err.push(String(e)); code = 1; }
      expect(err.join('\n'), argv.join(' ')).not.toMatch(/Unknown option|ne va (pas|qu)|invalide|usage/);
      expect(code, argv.join(' ')).toBe(0);
    }
  });

  it('la skill dit quoi faire quand la CLI installée ne connaît pas encore --court (skill partie de main avant la publication)', () => {
    const skill = readFileSync(join(root, 'skills/lead/SKILL.md'), 'utf8');
    const salon = skill.slice(skill.indexOf('## Salon mode'), skill.indexOf('## 1. Tour of the projects'));
    expect(salon).toContain("Unknown option '--court'");
    expect(salon).toMatch(/full `cadence lead tour`/);
  });
});
