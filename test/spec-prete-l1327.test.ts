import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { run } from '../src/cli.js';
import { readSpecConfig } from '../src/config/spec-keys.js';
import { exigencesEcran } from '../src/spec-ecran.js';
import { formulationsDouteuses } from '../src/spec-formulations.js';
import { git } from './session-harness.js';
import { gitRepo, tempDir } from './helpers.js';

// L1327, critères 1 à 3 : ce que `cadence spec check` exige d'une fiche d'écran, les formulations qu'il refuse, la clé `spec:` de cadence.yaml.
// Données : le gabarit publié (templates/fiche.yaml) et la fiche réelle de l'écran « bande des lots clos » (docs/specs/bande-lots-clos/fiche.yaml).

const root = join(import.meta.dirname, '..');
const GABARIT = readFileSync(join(root, 'templates/fiche.yaml'), 'utf8');
const REELLE = readFileSync(join(root, 'docs/specs/bande-lots-clos/fiche.yaml'), 'utf8');
const AVANT = '2026-12-20T10:00:00+01:00', APRES = '2027-01-05T10:00:00+01:00';
const FICHE = 'docs/specs/mon-ecran/fiche.yaml';
const CLES = ['interactions', 'donnees', 'etats_donnees', 'hors_perimetre'];

const ecrire = (repo: string, f: string, t: string) => { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), t); };
function commiter(repo: string, date: string) {
  git(repo, 'add', '-A');
  execFileSync('git', ['commit', '-qm', 'docs: fiche'], { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
}
function check(repo: string, ...args: string[]) {
  const l: string[] = [];
  const code = run(['spec', 'check', FICHE, ...args], { cwd: repo, env: { CADENCE_HOME: tempDir() }, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date(APRES) });
  return { code, sortie: l.join('\n') };
}
/** La fiche `source`, retouchée, jugée dans un dépôt neuf ; `date` : commitée ce jour-là avant la retouche. */
function juger(retouche: (f: any) => void, o: { source?: string; avant?: (f: any) => void; date?: string; config?: string } = {}) {
  const repo = gitRepo(), doc = () => parse(o.source ?? GABARIT);
  if (o.config) ecrire(repo, 'cadence.yaml', o.config);
  if (o.date) { const f = doc(); o.avant?.(f); ecrire(repo, FICHE, stringify(f)); commiter(repo, o.date); }
  const f = doc();
  o.avant?.(f); retouche(f);
  ecrire(repo, FICHE, stringify(f));
  return check(repo);
}
const sans = (...cles: string[]) => (f: any) => { for (const k of cles) delete f[k]; };

describe('critère 1 : interactions, donnees, etats_donnees, hors_perimetre', () => {
  it('le gabarit passe tel quel ; chaque clé retirée d une fiche neuve est refusée et nommée', () => {
    expect(juger(() => {})).toMatchObject({ code: 0 });
    for (const cle of CLES) {
      const r = juger(sans(cle));
      expect(r.code).toBe(1);
      expect(r.sortie).toContain(`✗ ${cle} : clé absente`);
      expect(r.sortie).toContain('1 écart(s)');
    }
  });

  it('« sans objet » passe avec sa raison, en français et en anglais ; sans raison, refusé', () => {
    for (const cle of CLES) {
      for (const oui of ['sans objet : écran en lecture seule', 'Sans objet — lecture seule', 'not applicable: read-only screen']) expect(juger((f) => { f[cle] = oui; }), `${cle} ${oui}`).toMatchObject({ code: 0 });
      for (const non of ['sans objet', 'sans objet :', 'not applicable.']) {
        const r = juger((f) => { f[cle] = non; });
        expect(r.code, `${cle} ${non}`).toBe(1);
        expect(r.sortie).toContain('sans raison');
      }
    }
    expect(juger((f) => { f.interactions = 'sans objets particuliers'; }).code).toBe(1); // une autre phrase n'est pas « sans objet »
  });

  it('interactions : souris, clavier, tactile, effet et retour attendus, champ connu', () => {
    for (const k of ['geste', 'souris', 'clavier', 'tactile', 'effet', 'retour']) expect(juger((f) => { delete f.interactions[0][k]; }).sortie).toContain(`✗ interactions[1].${k} : texte attendu`);
    expect(juger((f) => { f.interactions[0].champ = 'fantome'; }).sortie).toContain('champ « fantome » absent de champs');
    expect(juger((f) => { f.interactions = []; }).code).toBe(1);
  });

  it('donnees : une entrée par champ, avec source, unité, format et valeur absente', () => {
    expect(juger((f) => { f.donnees.pop(); }).sortie).toContain('✗ donnees : sans entrée pour bouton-reessayer');
    for (const k of ['source', 'unite', 'format', 'absente']) expect(juger((f) => { delete f.donnees[1][k]; }).sortie).toContain(`✗ donnees « liste-elements » : ${k} : texte attendu`);
    expect(juger((f) => { f.donnees.push(f.donnees[0]); }).sortie).toContain('champ « titre-page » en double');
    expect(juger((f) => { f.donnees[0] = { champ: 'titre-page', sans_objet: '' }; }).sortie).toContain('sans_objet attend sa raison');
  });

  it('etats_donnees : les quatre états, pas un autre ; hors_perimetre : des textes', () => {
    for (const k of ['perimee', 'panne', 'partielle', 'changement_de_jour']) expect(juger((f) => { delete f.etats_donnees[k]; }).sortie).toContain(`✗ etats_donnees.${k} : texte attendu`);
    expect(juger((f) => { f.etats_donnees.lente = 'x'; }).sortie).toContain('clé inconnue lente');
    expect(juger((f) => { f.hors_perimetre = []; }).code).toBe(1);
  });

  it('fiche commitée avant la règle : la clé absente est avertie ; une clé retirée ou mal formée est refusée ; commitée après, refusée', () => {
    const r = juger(() => {}, { avant: sans(...CLES), date: AVANT });
    expect(r.code).toBe(0);
    for (const cle of CLES) expect(r.sortie).toContain(`⚠ ${cle} : clé absente`);
    expect(juger(() => {}, { avant: sans(...CLES), date: APRES }).code).toBe(1);
    expect(juger(sans('donnees'), { date: AVANT }).sortie).toContain('✗ donnees : clé absente');
    const partielle = juger((f) => { f.interactions = [{ geste: 'clic' }]; }, { avant: sans(...CLES), date: AVANT });
    expect(partielle.code).toBe(1);
    expect(partielle.sortie).toContain('✗ interactions[1].souris');
  });

  it('la fiche réelle « bande-lots-clos », d avant la règle, n est pas refusée', () => {
    const r = juger(() => {}, { source: REELLE, date: AVANT });
    expect(r.sortie).toContain('⚠ interactions : clé absente');
    expect(r.code).toBe(0);
  });

  it('fiche mixte : les données D1… du back et celles des champs vivent dans la même liste ; fiche back seule : rien à dire', () => {
    const back = parse(readFileSync(join(root, 'templates/fiche-back.yaml'), 'utf8'));
    expect(exigencesEcran(back)).toEqual([]);
    const ecran = parse(GABARIT);
    const mixte = { ...ecran, sujet: back.sujet, donnees: [...(back.donnees ?? []), ...ecran.donnees] };
    expect(exigencesEcran(mixte)).toEqual([]);
    expect(exigencesEcran({ ...mixte, donnees: [{ id: 'D1' }] })).toMatchObject([{ cle: 'donnees', absente: true }]);
  });
});

/** Une fiche minimale où `valeur` est posée sous `chemin`. */
const trouver = (yaml: string) => formulationsDouteuses(yaml).map((t) => `${t.ligne} ${t.ou} ${t.mot}`);

describe('critère 2 : formulations douteuses', () => {
  it('chaque formulation est refusée par spec check, sa ligne nommée', () => {
    for (const mot of ['etc.', 'si besoin', 'par exemple', 'adapté', 'approprié', 'à voir', 'TODO', 'if needed', 'for example', 'e.g.', 'appropriate', 'TBD']) {
      const texte = GABARIT.replace('affiche le message d\'état vide', `affiche ${mot} le message d'état vide`);
      const repo = gitRepo();
      ecrire(repo, FICHE, texte);
      const ligne = texte.split('\n').findIndex((l) => l.includes(`affiche ${mot}`)) + 1;
      const r = check(repo);
      expect(r.code, mot).toBe(1);
      expect(r.sortie, mot).toMatch(new RegExp(`✗ ligne ${ligne}, R1\\.enonce : « ${mot.replace(/\.$/, '').replace('.', '\\.')} »`));
    }
  });

  it('formes voisines : casse, féminin, pluriel, barre, points de suspension, retour à la ligne', () => {
    const e = (t: string) => trouver(`regles:\n  - id: R1\n    enonce: ${JSON.stringify(t)}\n`);
    for (const t of ['Un message Adaptée', 'des couleurs appropriées', 'tri, filtre, etc…', 'Si  besoin, le bouton', 'texte adapté/lisible', 'TODO: le texte', 'TODO-12', 'p. ex. un tiret', 'Par exemple un tiret']) expect(e(t), t).toHaveLength(1);
    for (const t of ['inadapté', 'lire /etc/hosts', 'le fichier src/etc/x.ts', 'le statut todo', 'l\'id suitable-items', 'le code `TODO` du parseur', 'il a besoin de deux colonnes', 'on verra la liste']) expect(e(t), t).toEqual([]);
    expect(trouver('regles:\n  - id: R1\n    enonce: >\n      Une première ligne\n      puis le tri, etc.\n      et le filtre si\n      besoin.\n')).toEqual(['5 R1.enonce etc', '6 R1.enonce si besoin']);
  });

  it('un fuseau, un libellé cité et un titre de test ne sont pas des formulations ; une énumération qui finit par « /etc. » en est une', () => {
    const e = (t: string) => trouver(`regles:\n  - id: R1\n    enonce: ${JSON.stringify(t)}\n`);
    for (const t of ['l\'heure en Etc/UTC', 'fuseau Etc/GMT+1', 'le bouton « à voir plus tard » reste actif', 'le bouton “À voir” reste actif', 'le bouton "à voir" reste actif']) expect(e(t), t).toEqual([]);
    for (const t of ['couleurs/polices/etc.', 'les couleurs/polices/etc', 'couleurs/polices/etc…', 'clair/lisible/adapté', 'le bouton « Suite », etc.', '« a » puis à voir « b »']) expect(e(t), t).toHaveLength(1);
    expect(trouver('regles:\n  - id: R1\n    tests: ["R1 — appel adapté : accepté"]\n')).toEqual([]);
  });

  it('« par exemple » passe hors d un énoncé ; un texte exact, la source citée d une règle et un commentaire ne sont pas jugés', () => {
    expect(trouver('regles:\n  - id: R1\n    si_faux: par exemple un tiret\n    message: "Vide, etc."\n    source: "le brief : « si besoin »"\n# TODO\n')).toEqual([]);
    expect(trouver('champs:\n  - { id: a, libelle: "À voir", source: "la source appropriée" }\n')).toEqual(['2 a.source appropriée']);
  });

  it('spec.formulations remplace la liste ; [] la vide', () => {
    const f = (x: any) => { x.regles[0].enonce = 'Une ligne chouette, etc.'; };
    expect(juger(f, { config: 'spec:\n  formulations: [chouette]\n' }).sortie).toContain('« chouette »');
    expect(juger(f, { config: 'spec:\n  formulations: [chouette]\n' }).sortie).not.toContain('« etc');
    expect(juger(f, { config: 'spec:\n  formulations: []\n' }).code).toBe(0);
  });

  it('fiche d avant la règle : une formulation déjà commitée est avertie, une neuve refusée', () => {
    const vieille = (x: any) => { x.regles[0].enonce = 'Une liste, etc.'; };
    const r = juger(() => {}, { avant: vieille, date: AVANT });
    expect(r).toMatchObject({ code: 0 });
    expect(r.sortie).toContain('⚠ ligne');
    expect(juger((x) => { x.regles[1].enonce = 'Un message adapté.'; }, { avant: vieille, date: AVANT }).sortie).toContain('✗ ligne');
  });
});

describe('les fiches du dépôt', () => {
  it('chaque fiche de docs/specs passe : avertie au plus, jamais refusée par la règle nouvelle', () => {
    const dossiers = readdirSync(join(root, 'docs/specs')).filter((d) => existsSync(join(root, 'docs/specs', d, 'fiche.yaml')));
    expect(dossiers.length).toBeGreaterThan(40);
    const refusees = dossiers.flatMap((d) => {
      const l: string[] = [];
      const code = run(['spec', 'check', `docs/specs/${d}/fiche.yaml`], { cwd: root, env: { CADENCE_HOME: tempDir() }, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date(APRES) });
      return code === 0 ? [] : [`${d} : ${l.join(' | ')}`];
    });
    expect(refusees).toEqual([]);
  });
});

describe('critère 3 : la clé spec de cadence.yaml', () => {
  const lire = (yaml: string) => { const d = tempDir(); writeFileSync(join(d, 'cadence.yaml'), yaml); return readSpecConfig(join(d, 'cadence.yaml')); };
  it('relecteurs déclarés, avec leur rôle et quand ; sans la clé : null', () => {
    expect(lire('project: x\n').relecteurs).toBeNull();
    expect(lire('spec:\n  relecteurs:\n    - { role: ux, agent: ux-reviewer }\n    - { role: metier, skill: marees, quand: [marée, docs/specs/marees/**] }\n').relecteurs)
      .toEqual([{ role: 'ux', type: 'agent', nom: 'ux-reviewer' }, { role: 'metier', type: 'skill', nom: 'marees', quand: ['marée', 'docs/specs/marees/**'] }]);
  });
  it('clé mal formée : erreur nommée', () => {
    const cas: [string, string][] = [
      ['spec: 3', 'spec doit être un objet'], ['spec: { relecteur: [] }', 'spec.relecteur inconnu'], ['spec: { relecteurs: ux }', 'spec.relecteurs : liste attendue'],
      ['spec: { relecteurs: [{ role: design, agent: a }] }', 'spec.relecteurs[1].role : « design » inconnu'],
      ['spec: { relecteurs: [{ role: ux }] }', 'exactement un de agent ou skill'], ['spec: { relecteurs: [{ role: ux, agent: a, skill: b }] }', 'exactement un de agent ou skill'],
      ['spec: { relecteurs: [{ role: ux, agent: ../x }] }', "n'est pas un nom d'agent"], ['spec: { relecteurs: [{ role: ux, agent: a, quand: [] }] }', 'quand : liste non vide'],
      ['spec: { relecteurs: [{ role: ux, agent: a }, { role: ux, agent: a }] }', 'déclaré deux fois'], ['spec: { formulations: [{ mot: x, ou: titre }] }', 'spec.formulations[1].ou'],
    ];
    for (const [yaml, message] of cas) expect(() => lire(yaml), yaml).toThrow(message);
  });
});
