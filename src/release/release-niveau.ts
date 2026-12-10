import { RafError } from '../plan/plan.js';

/**
 * Le niveau d'une release suit le CHANGELOG (L1041) : 2.0.0 → 2.0.22 est sorti tout en patch malgré 14 sections Added. Les entrées
 * en attente (fragments de changelog.d/ et ce que [Unreleased] porte encore) dictent un niveau plancher : « ### Removed », ou une entrée
 * marquée `**Breaking**` (une rupture d'une surface garantie de docs/stabilite.md) → major ; « ### Added » → minor ; sinon patch.
 * Un niveau plus haut est toujours permis ; plus bas, seulement avec `--force-niveau <raison>`, que la section de la version dit.
 */
export const BUMPS = ['patch', 'minor', 'major'] as const;
export type Bump = (typeof BUMPS)[number];

/** Une source des entrées en attente : son nom (`changelog.d/L1.md`, `CHANGELOG.md [Unreleased]`) et son texte. */
interface SourceEntrees {
  file: string;
  text: string;
}

/** Une raison du niveau attendu : ce qui le dicte (« ### Added », « **Breaking** ») et les sources qui le portent. */
interface Motif {
  niveau: Exclude<Bump, 'patch'>;
  quoi: string;
  /** Le même motif en anglais, pour la note de la section de la version (le CHANGELOG est en anglais). */
  en: string;
  sources: string[];
}

interface NiveauAttendu {
  niveau: Bump;
  /** Les motifs du niveau attendu seul (ceux d'un niveau plus bas ne sont pas rappelés). */
  motifs: Motif[];
}

/** Une entrée qui rompt une surface garantie : `- **Breaking**…` (casse indifférente, « **Breaking change** » compris). */
const BREAKING = /^[-*] +\*\*breaking/i;

/** Les entrées (lignes `- ` ou `* ` sous un `###`) d'un texte, avec la rubrique qui les porte. */
function entrees(text: string): Array<{ rubrique: string; ligne: string }> {
  const out: Array<{ rubrique: string; ligne: string }> = [];
  let rubrique: string | null = null;
  for (const ligne of text.replace(/\r\n/g, '\n').split('\n')) {
    const head = /^###\s(.*)$/.exec(ligne);
    if (head) rubrique = head[1].trim().toLowerCase();
    else if (/^##?\s/.test(ligne)) rubrique = null;
    else if (rubrique !== null && /^[-*] +\S/.test(ligne.trimStart())) out.push({ rubrique, ligne: ligne.trimStart() });
  }
  return out;
}

const RANG: Record<Bump, number> = { patch: 0, minor: 1, major: 2 };

/** Le niveau que dictent les entrées en attente, et pourquoi. */
function niveauAttendu(sources: SourceEntrees[]): NiveauAttendu {
  const motifs: Motif[] = [
    { niveau: 'major', quoi: '« ### Removed »', en: 'Removed', sources: [] },
    { niveau: 'major', quoi: 'une entrée « **Breaking** » (rupture d\'une surface garantie de docs/stabilite.md)', en: 'Breaking', sources: [] },
    { niveau: 'minor', quoi: '« ### Added »', en: 'Added', sources: [] },
  ];
  for (const s of sources) {
    const e = entrees(s.text);
    const porte = (i: number, oui: boolean) => { if (oui && !motifs[i].sources.includes(s.file)) motifs[i].sources.push(s.file); };
    porte(0, e.some((x) => x.rubrique === 'removed'));
    porte(1, e.some((x) => BREAKING.test(x.ligne)));
    porte(2, e.some((x) => x.rubrique === 'added'));
  }
  const presents = motifs.filter((m) => m.sources.length > 0);
  const niveau: Bump = presents.reduce<Bump>((n, m) => (RANG[m.niveau] > RANG[n] ? m.niveau : n), 'patch');
  return { niveau, motifs: presents.filter((m) => m.niveau === niveau) };
}

/** Ce que la release dit et écrit de son niveau : la ligne de la sortie et, niveau forcé, la note de la section de la version. */
interface DecisionNiveau {
  ligne: string;
  /** La note écrite sous le titre de la version, ligne blanche en tête (niveau forcé seulement ; vide sinon). */
  note: string;
}

const sourcesDe = (motifs: Motif[]): string => motifs.map((m) => `${m.quoi} dans ${m.sources.join(', ')}`).join(' ; ');

/**
 * Compare le niveau demandé à celui des entrées : refus (RafError) sous le niveau attendu sans `force`, ou d'un `force` sans objet
 * (vide, ou niveau demandé déjà suffisant : la note mentirait). Rend la ligne à afficher et la note de la section.
 */
function deciderNiveau(bump: Bump, attendu: NiveauAttendu, force: string | undefined): DecisionNiveau {
  const raison = force?.trim();
  if (force !== undefined && !raison) throw new RafError('release : --force-niveau demande sa raison (« --force-niveau "<pourquoi ce niveau>" »), écrite dans la section de la version');
  if (RANG[bump] >= RANG[attendu.niveau]) {
    if (raison) throw new RafError(`release : --force-niveau sans objet — ${bump} est au moins le niveau que dicte le CHANGELOG (${attendu.niveau}) ; relancer sans l'option`);
    const pourquoi = attendu.motifs.length > 0 ? ` (${sourcesDe(attendu.motifs)})` : ' (ni « ### Added », ni « ### Removed », ni entrée « **Breaking** »)';
    const rang = bump === attendu.niveau ? 'celui que dicte le CHANGELOG' : `au-dessus du ${attendu.niveau} que dicte le CHANGELOG`;
    return { ligne: `  niveau : ${bump}, ${rang}${pourquoi}`, note: '' };
  }
  const motifs = sourcesDe(attendu.motifs);
  if (!raison) {
    throw new RafError(`release : ${bump} refusé — le CHANGELOG dicte ${attendu.niveau} : ${motifs} (docs/stabilite.md, docs/releasing.md#the-level-follows-the-changelog) ; `
      + `lancer cadence release ${attendu.niveau}, ou passer outre avec --force-niveau "<raison>" (la raison est écrite dans la section de la version)`);
  }
  const quoi = attendu.motifs.map((m) => m.en).join(', ');
  return {
    ligne: `  niveau : ${bump} forcé sous ${attendu.niveau} (${motifs}) — raison : ${raison} ; écrite dans la section de la version`,
    note: `\n> Released as a ${bump} although its entries call for a ${attendu.niveau} (${quoi}): ${raison}\n`,
  };
}

/** Le niveau de la release préparée, lu sur les entrées en attente (`pendingSources`) : refus, ou la ligne à afficher et la note de la section. */
export const niveauDeLaRelease = (bump: Bump, sources: SourceEntrees[], force: string | undefined): DecisionNiveau =>
  deciderNiveau(bump, niveauAttendu(sources), force);
