import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { construirePaquet, ecarts, entreeDe, fichierNeuf, jouer, lireGolden, normaliser, normaliseur } from '../scripts/golden-master.mjs';
import { delaiSousCharge, tempDir } from './helpers.js';

// L1106 (note du 08-12) : le commit de version 3.1.0 a rompu le golden master dans le clone de release — « retiré (3.1.0) », « depuis 3.1.0 »,
// versions de retrait écrites dans le code, étaient masquées comme la version du paquet (corrigé à la main, 35ebf030 et fcce4c8f). La casse ne se
// voyait que 5 min dans le clone. Ici, le golden master est rejoué sur un paquet dont la version est celle que la prochaine release écrira : la
// casse se voit au commit qui écrit la version en dur, dans la porte du lot.

const racine = join(import.meta.dirname, '..');
const actuelle = JSON.parse(readFileSync(join(racine, 'package.json'), 'utf8')).version as string;

/** Les versions que la prochaine release peut écrire : x.y.z+1, x.y+1.0, x+1.0.0. */
export function versionsSuivantes(v: string): string[] {
  const [M, m, p] = v.split('.').map(Number) as [number, number, number];
  return [`${M}.${m}.${p + 1}`, `${M}.${m + 1}.0`, `${M + 1}.0.0`];
}

/** Monte la version d'un paquet jetable comme le commit de version : package.json et les manifestes du plugin. */
function monter(paquet: string, de: string, vers: string): void {
  for (const f of ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
    const chemin = join(paquet, f);
    const texte = readFileSync(chemin, 'utf8');
    const monte = texte.replace(`"version": "${de}"`, `"version": "${vers}"`);
    expect(monte, `${f} porte la version ${de}`).not.toBe(texte);
    writeFileSync(chemin, monte);
  }
}

describe('L1106 — le golden master tient quand la version du paquet monte', () => {
  let paquet = '';
  beforeAll(() => {
    paquet = construirePaquet(tempDir());
  }, delaiSousCharge(240_000));

  it('les versions suivantes de 3.2.1 sont 3.2.2, 3.3.0 et 4.0.0', () => {
    expect(versionsSuivantes('3.2.1')).toEqual(['3.2.2', '3.3.0', '4.0.0']);
  });

  it('le contrôle : une version de retrait écrite « retiré (x.y.z) » reste lisible, la version du paquet seule est masquée', () => {
    const ctx = { racine: '/r', pkg: '/p', version: '3.3.0' };
    expect(normaliser('cadence 3.3.0 ; clé retirée (3.3.0), plus lue depuis 3.3.0', ctx)).toBe('cadence <version> ; clé retirée (3.3.0), plus lue depuis 3.3.0');
  });

  it('le contrôle : un numéro de critère WCAG, seul ou dans une liste, reste lisible ; la version du paquet à côté est masquée (L1264)', () => {
    const norme = (version: string) => (t: string) => normaliser(t, { racine: '/racine-absente', pkg: '/paquet-absent', version });
    for (const t of ['(WCAG 3.3.1);', 'SC 3.3.1', 'WCAG 2.2 SC 3.3.1', 'WCAG 2.2, 3.3.1', 'WCAG 4.1.2, 3.3.1, 1.3.1', 'WCAG 4.1.2 and 3.3.1', 'WCAG 4.1.2/3.3.1']) expect(norme('3.3.1')(t)).toBe(t);
    expect(norme('3.3.1')('WCAG 2.2, cadence 3.3.1 ; v3.3.1 ; WCAG 2.2 (3.3.1)')).toBe('WCAG 2.2, cadence <version> ; v<version> ; WCAG 2.2 (<version>)');
  });

  // La courante et les versions publiées (titres de CHANGELOG.md) : aucune release à venir ne les écrira. La courante écrite en dur dans un fichier que
  // le golden master lit n'a pas besoin de ce contrôle : les trois rejeux la voient (elle n'y est plus masquée à la version suivante).
  const publiees = new Set([actuelle, ...[...readFileSync(join(racine, 'CHANGELOG.md'), 'utf8').matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1])]);

  /**
   * Les numéros x.y.z de ce texte qu'un paquet à la version `courante` pourrait porter un jour et que le golden master masquerait alors : jamais ceux
   * d'une majeure close (un outil tiers 1.x, un critère 2.x), jamais ceux de `publiees`.
   */
  const masquables = (t: string, courante = actuelle) => {
    const ctx = { racine: '/racine-absente', pkg: '/paquet-absent' };
    return t.split('\n').flatMap((l) => [...l.matchAll(/(?<![\d.])\d+\.\d+\.\d+(?!\.?\d)/g)].map((m) => m[0])
      .filter((version) => parseInt(version, 10) >= parseInt(courante, 10) && !publiees.has(version) && normaliser(l, { ...ctx, version }) !== normaliser(l, ctx)));
  };

  // L1294 : la sélection des lignes ne reprend plus les mots que le masquage épargne (« WCAG », « SC ») : un numéro écrit sans eux ne se voyait pas.
  it('agents/, skills/ et templates/ : aucun numéro n\'est pris pour la version du paquet qui l\'atteindrait (L1264)', () => {
    const textes = ['agents', 'skills', 'templates'].flatMap((d) => readdirSync(join(racine, d), { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).map((f) => ({ f, t: readFileSync(f, 'utf8') })).filter(({ t }) => !t.includes('\0'));
    for (const lu of ['agents/ux-reviewer.md', 'templates/salle/salle.js']) expect(textes.map(({ f }) => f)).toContain(join(racine, lu));
    expect(textes.flatMap(({ f, t }) => masquables(t).map((version) => ({ f, version }))),
      'numéro masqué le jour où le paquet le porte : écrire « WCAG x.y.z » pour un critère, « x.y » pour un outil, ou citer une version publiée').toEqual([]);
  });

  // L1294 (revue du 30-12, voisin 7) : un exemple de constat citant le critère 3.3.1 sans répéter la norme sur sa ligne. La version du paquet est celle
  // de la revue, écrite ici : le cas reste le même après une montée de majeure.
  it('un critère cité sans nommer la norme sur sa ligne est nommé (L1294)', () => {
    const agent = readFileSync(join(racine, 'agents/ux-reviewer.md'), 'utf8');
    expect(masquables(`${agent}\nExample: Login form — Error Identification (3.3.1).\n`, '3.3.0')).toEqual([...masquables(agent, '3.3.0'), '3.3.1']);
  });

  // L1294 (revue du 31-12, défaut 2) : la version d'un outil tiers précisée dans un agent, prise pour une future version de cadence.
  it('un numéro d\'une majeure antérieure à celle du paquet n\'est pas refusé : version d\'un outil tiers, critère 1.x (L1294)', () => {
    const agent = readFileSync(join(racine, 'agents/ux-reviewer.md'), 'utf8');
    const precise = agent.replace('Playwright launches', 'Playwright 1.65.2 launches');
    expect(precise).not.toBe(agent);
    expect(masquables(`${precise}\nContrast (Minimum) (1.4.3).\n`)).toEqual(masquables(agent));
  });

  it('le contrôle : version à venir nommée ; version déjà publiée, critère sous sa norme, forme de retrait et adresse, non (L1294)', () => {
    expect(masquables('Status Messages (99.1.3).')).toEqual(['99.1.3']);
    expect(masquables('since 2.0.0, left the help in 3.1.0\n(WCAG 4.1.2, 4.1.3)\nretiré (9.9.9)\nhttp://127.0.0.1:5173')).toEqual([]);
  });

  // L1294 (revue du 31-12, défaut 1) : la version courante en commentaire d'un gabarit que le golden master ne lit pas, refusée par la porte.
  it('la version courante écrite dans un gabarit n\'est pas refusée ; dans un fichier que le golden master lit, les trois rejeux la voient (L1294)', () => {
    const bord = readFileSync(join(racine, 'templates/salle/bord.mjs'), 'utf8');
    expect(masquables(`${bord}\n// cadence ${actuelle} écrit « outil inconnu : salle »\n`)).toEqual(masquables(bord));
    const skill = entreeDe(join(racine, 'skills/lead/SKILL.md')), texte = `${skill.texte}\nInstallé par cadence ${actuelle}.\n`;
    const rendu = (version: string) => fichierNeuf('.claude/skills/cadence-lead/SKILL.md', { ...skill, texte }, { norm: normaliseur({ racine: '/racine-absente', pkg: '/paquet-absent', version }) });
    for (const suivante of versionsSuivantes(actuelle)) expect(rendu(suivante), suivante).not.toBe(rendu(actuelle));
  });

  // L1294 (revue du 30-12) : les trois rejeux avaient été remplacés par une recherche de la version suivante dans le texte de test/golden/. Elle ne
  // voit pas un fichier de plus de 60 lignes, dont le golden ne garde que l'empreinte (scripts/golden-master-rendu.mjs) : la version écrite en dur y est
  // invisible, et l'empreinte change quand même à la release. Le moyen est donc le rejeu, à chacune des trois versions ; la recherche est retirée.
  it('le contrôle : skills/lead/SKILL.md, réduit à son empreinte, change d\'empreinte à la version qu\'il cite en dur, sans que son texte enregistré la montre', () => {
    const [corrective] = versionsSuivantes(actuelle) as [string, string, string], norme = (version: string) => normaliseur({ racine: '/racine-absente', pkg: '/paquet-absent', version });
    const skill = entreeDe(join(racine, 'skills/lead/SKILL.md')), texte = `${skill.texte}\nInstallé par cadence ${corrective}.\n`;
    const rendu = (version: string) => fichierNeuf('.claude/skills/cadence-lead/SKILL.md', { ...skill, texte }, { norm: norme(version) });
    expect(rendu(actuelle)).toContain('empreinte');
    expect(rendu(actuelle)).not.toContain(corrective); // rien à chercher dans le texte enregistré
    expect(norme(corrective).texte(rendu(actuelle))).toBe(rendu(actuelle)); // la recherche de texte : aucun écart
    expect(rendu(corrective)).not.toBe(rendu(actuelle)); // le rejeu : un écart
  });

  // Le rejeu de la version mineure se fait dans l'ordre inverse : chaque cas a son HOME (R9 de L1032), sans un quatrième rejeu.
  it.each(versionsSuivantes(actuelle).map((vers, i) => ({ vers, ordre: i === 1 ? 'inverse' as const : undefined })))('rejoué avec la version $vers : aucun écart avec test/golden/', async ({ vers, ordre }) => {
    monter(paquet, JSON.parse(readFileSync(join(paquet, 'package.json'), 'utf8')).version, vers);
    const joues = await jouer({ pkg: paquet, ordre });
    expect(ecarts(lireGolden(), joues), `le golden master casse à la version ${vers}${ordre ? ', ou selon l\'ordre des cas' : ''} : une version écrite en dur est masquée comme celle du paquet`).toEqual([]);
  }, delaiSousCharge(240_000));
});
