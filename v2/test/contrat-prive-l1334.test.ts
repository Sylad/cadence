// L1334 (défaut 4 de la revue de L1322, .cadence/revues/cadence-L1322.md du lead) : le seuil d'une citation se mesurait une fois ses tirets retirés ;
// « git am --3way » (13 caractères, vrai point 2 du contrat de L1127) passait à 11 et restait dans la raison du point 11 d'un contrat privé.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contratCommis, ecartsPrives, normaliser, pointsCommis, sansRecopies, type ContratEntier } from '../../scripts/contrat-prive.mjs';

const DOSSIER = new URL('../../.cadence/contrats/', import.meta.url);
const lire = (f: string) => JSON.parse(readFileSync(new URL(f, DOSSIER), 'utf8')) as ContratEntier;
type Rendu = { preuve?: string; raison?: string } | null | undefined;
const renduDe = (p: unknown) => (p as { rendu?: Rendu }).rendu;
/** Ce qu'un rendu dit, sans le chemin de sa preuve. */
const dit = (r: Rendu) => normaliser(`${r?.raison ?? ''} ${(r?.preuve ?? '').trim().replace(/^\S+/, '')}`);
/** Les citations masquées qui restent, telles quelles, dans un rendu du contrat converti. */
function restes(c: ContratEntier): string[] {
  const { points } = contratCommis({ ...c, ...sansRecopies(c) }, 'x'), rendus = points.map((p) => dit(renduDe(p)));
  return c.points.filter((_, i) => points[i].citation === undefined).map((p) => normaliser(p.citation)).filter((t) => t && rendus.some((r) => r.includes(t)));
}

describe('contrat privé : une citation courte à tirets (L1334)', () => {
  const L1127 = lire('L1127.json'), CITATION = L1127.points[1].citation;

  it('le vrai contrat de L1127 converti ne garde pas « git am --3way » dans la raison du point 11 ; les autres rendus restent', () => {
    expect(CITATION).toBe('git am --3way');
    expect(renduDe(L1127.points[10])?.raison).toContain(CITATION);
    const c = contratCommis({ ...L1127, ...sansRecopies(L1127) }, 'x');
    expect(renduDe(c.points[10])).toBeNull();
    expect(JSON.stringify(c)).not.toContain(CITATION);
    expect(renduDe(c.points[1])).toEqual(renduDe(L1127.points[1]));
  });

  it('les vrais contrats du dépôt convertis : une citation qui reste dans un rendu a moins de 12 caractères (« changelog.d », L1298)', () => {
    const lots = readdirSync(DOSSIER).filter((f) => f.endsWith('.json')).map(lire).filter((c) => typeof c.demande === 'string');
    expect(lots.length).toBeGreaterThanOrEqual(15);
    expect(lots.flatMap(restes).filter((t) => t.length >= 12 && !t.includes('/'))).toEqual([]);
  });

  /** Le refus au contrôle de fin : un contrat d'un point masqué, dont le rendu dit `raison`. */
  function refuse(citation: string, raison: string): boolean {
    const points = [{ n: 1, texte: 'a', source: 'demande', ou: '', citation }], c = { lot: 'L1', demande: '', points, alertes: [], empreinte: 'x' };
    const rendu = { fait: false, raison }, commis = pointsCommis(c);
    return ecartsPrives({ lot: 'L1', empreinte: 'x', points: [{ n: 1, source: 'demande', rendu }] }, { ...c, commis }).length > 0;
  }

  it('au contrôle de fin : la citation est refusée quelle que soit sa mise en forme, pas ses mots seuls ni un mot qui la prolonge', () => {
    for (const r of [`après ${CITATION} sur main`, 'après `git am --3way`, rien', 'après `git am` **--3way**', 'Git  am --3WAY.']) expect(refuse(CITATION, r), r).toBe(true);
    for (const r of ['après git am sur main', 'git am, puis 3way', 'git am --3ways', 'legit am --3way']) expect(refuse(CITATION, r), r).toBe(false);
    expect(refuse('`git am` --3way', 'après git am --3way')).toBe(true);
  });

  it('le seuil reste à 12 caractères, tirets compris', () => {
    expect(refuse('git a --3way', 'après git a --3way')).toBe(true); // 12
    expect(refuse('git --3way x', 'après git --3way x')).toBe(true); // 12
    expect(refuse('gi a --3way', 'après gi a --3way')).toBe(false); // 11
  });

  it('une citation faite surtout de signes ne refuse que son texte exact ; un chemin seul ne refuse rien', () => {
    expect(refuse('=== FINI ===', 'le travail est fini')).toBe(false);
    expect(refuse('=== FINI ===', 'la ligne === FINI === est là')).toBe(true);
    expect(refuse('→ → → → → → →', 'rien à dire')).toBe(false);
    expect(refuse('docs/config-privee.md', 'voir docs/config-privee.md')).toBe(false);
  });
});
