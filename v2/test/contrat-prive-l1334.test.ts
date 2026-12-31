// L1334 (défaut 4 de la revue de L1322, .cadence/revues/cadence-L1322.md du lead) : le seuil d'une citation se mesurait une fois ses tirets retirés ;
// « git am --3way » (13 caractères, vrai point 2 du contrat de L1127) passait à 11 et restait dans la raison du point 11 d'un contrat privé.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contratCommis, ecartsPrives, fuitesPassees, normaliser, pointsCommis, sansRecopies, type ContratEntier } from '../../scripts/contrat-prive.mjs';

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

  // Les contrats commités le 31-12-2026, tous rendus : une liste fixe, pour qu'un contrat ajouté par un autre lot ne change pas ce test.
  const LOTS = [1125, 1127, 1200, 1250, 1266, 1275, 1283, 1297, 1298, 1301, 1307, 1308, 1312, 1322, 1328];

  it('les 15 vrais contrats convertis : la seule citation, hors chemins, qui reste dans un rendu est sous le seuil (« changelog.d », 11 caractères, L1298)', () => {
    expect(LOTS.flatMap((n) => restes(lire(`L${n}.json`))).filter((t) => !t.includes('/'))).toEqual(['changelog.d']);
  });

  /** Le refus au contrôle de fin : un contrat d'un point masqué, dont le rendu dit `raison`. */
  function refuse(citation: string, raison: string): boolean {
    const points = [{ n: 1, texte: 'a', source: 'demande', ou: '', citation }], c = { lot: 'L1', demande: '', points, alertes: [], empreinte: 'x' };
    const rendu = { fait: false, raison }, commis = pointsCommis(c);
    return ecartsPrives({ lot: 'L1', empreinte: 'x', points: [{ n: 1, source: 'demande', rendu }] }, { ...c, commis }).length > 0;
  }

  it('au contrôle de fin : la citation est refusée en code en ligne ou en gras, pas ses mots seuls ni un mot qui la prolonge', () => {
    for (const r of [`après ${CITATION} sur main`, 'après `git am --3way`, rien', 'après `git am` **--3way**', 'après  git  am --3way.']) expect(refuse(CITATION, r), r).toBe(true);
    // La casse compte, comme les signes : « --grep=^Fix: » n'est pas « --grep=^fix: ».
    for (const r of ['après git am sur main', 'git am, puis 3way', 'git am --3ways', 'legit am --3way', 'Git am --3WAY']) expect(refuse(CITATION, r), r).toBe(false);
    expect(refuse('`git am` --3way', 'après git am --3way')).toBe(true);
  });

  it('le seuil reste à 12 caractères, tirets compris', () => {
    expect(refuse('git a --3way', 'après git a --3way')).toBe(true); // 12
    expect(refuse('git --3way x', 'après git --3way x')).toBe(true); // 12
    expect(refuse('gi a --3way', 'après gi a --3way')).toBe(false); // 11
  });

  it('les tirets d\'une option en tête de citation comptent aussi, pas le tiret d\'une liste', () => {
    expect(refuse('--verify-only', 'joué avec `--verify-only` ici')).toBe(true); // 13
    expect(refuse('--verify-only', 'verify only')).toBe(false);
    expect(refuse('--no-verify', 'joué avec --no-verify ici')).toBe(false); // 11
    expect(refuse('- git am --3way', 'après git am --3way')).toBe(true);
    expect(refuse('- gi a --3way', 'liste : - gi a --3way')).toBe(false); // 11 sans la puce
  });

  it('une citation faite surtout de signes ne refuse que son texte exact ; un chemin seul ne refuse rien', () => {
    expect(refuse('=== FINI ===', 'le travail est fini')).toBe(false);
    expect(refuse('=== FINI ===', 'la ligne === FINI === est là')).toBe(true);
    expect(refuse('→ → → → → → →', 'rien à dire')).toBe(false);
    expect(refuse('docs/config-privee.md', 'voir docs/config-privee.md')).toBe(false);
  });
});

// Correction de revue (pièce du lot : la revue cadence-L1334.md du lead, « Second avis Codex » et « Cas voisins prouvés », vus rouges au sha 820391c471) :
// la citation cherchée « telle quelle » l'était par un motif à bords de mot, qui la trouvait au début d'un mot plus long (« --allow-empty » dans
// « --allow-empty-message »). Les données sont celles des preuves de cette revue ; `ecriture--ux` et `ecriture--ux-enable` sont deux vrais cas de
// scripts/golden-master-cas.mjs, `git am --3way` le vrai point 2 du contrat de L1127.
describe('contrat privé : un mot plus long que la citation n\'est pas la citation (L1334, revue)', () => {
  const P = { n: 1, source: 'demande' };
  /** Les refus du contrôle de fin pour un rendu, comme dans les preuves de la revue. */
  const ecarts = (demande: string, citation: string, rendu: object) => ecartsPrives({ empreinte: 'x', points: [{ ...P, rendu }] } as never,
    { empreinte: 'x', demande, points: [{ ...P, citation }], commis: [P] } as never).map((e) => e.pourquoi);
  const REFUS = ['son rendu recopie la demande : contrat privé (run.privateContract), à dire autrement'];

  it('défaut majeur 1 : la demande cite `--allow-empty`, le rendu qui dit n\'avoir testé que `--allow-empty-message` passe ; l\'option citée reste refusée', () => {
    const joue = (raison: string) => ecarts('Tester --allow-empty', '--allow-empty', { fait: false, raison });
    for (const r of ['Seul git commit --allow-empty-message a été testé', 'Testé : `--allow-empty-message` seulement', 'le test passe --allow-empty-message, pas l\'autre option',
      '--allow-empty=oui', '--no-allow-empty', 'x--allow-empty']) expect(joue(r), r).toEqual([]);
    for (const r of ['Seul git commit --allow-empty a été testé', 'Testé : `--allow-empty`.', 'option (--allow-empty), puis --allow-empty-message', '« --allow-empty » non joué',
      '**--allow-empty**: non']) expect(joue(r), r).toEqual(REFUS);
  });

  it('cas voisin 1 : `ecriture--ux` cité, le rendu « seul ecriture--ux-enable a été rejoué » reste à la conversion (deux vrais cas du golden master)', async () => {
    const { CAS } = await import('../../scripts/golden-master-cas.mjs') as { CAS: { nom: string }[] };
    const [a, b] = CAS.filter((c) => c.nom === 'ecriture--ux' || c.nom === 'ecriture--ux-enable');
    expect([a.nom, b.nom]).toEqual(['ecriture--ux', 'ecriture--ux-enable']);
    const converti = (raison: string) => sansRecopies({ demande: `Rejouer ${a.nom}`, points: [{ n: 1, source: 'demande', citation: a.nom, rendu: { fait: false, raison } }] } as never);
    expect(converti(`Seul ${b.nom} a été rejoué`).retires).toBe(0);
    expect(converti(`Seul ${a.nom} a été rejoué`).retires).toBe(1);
  });

  it('cas voisin 2 : `git log --all` cité, la preuve commentée par `git log --all-match` passe', () => {
    const joue = (commentaire: string) => ecarts('Retrouver le correctif dans git log --all', 'git log --all', { fait: true, preuve: `scripts/contrat-prive.mjs:105 (${commentaire})` });
    expect(joue('retrouvé avec git log --all-match --grep=fix --grep=L1334')).toEqual([]);
    expect(joue('retrouvé avec git log --all --grep=fix')).toEqual(REFUS);
    expect(joue('retrouvé avec git log --all')).toEqual(REFUS); // la parenthèse qui ferme n'est pas du mot
  });

  it('cas voisin 3 : `--prefix=app` cité par le point 1, la raison du point 2 sur `--prefix=app_v2` reste à la conversion', () => {
    const converti = (raison: string) => {
      const points = ['--prefix=app', 'Tester aussi le second dossier'].map((citation, i) => ({ n: i + 1, source: 'demande', citation, rendu: null as object | null }));
      points[1].rendu = { fait: false, raison };
      return sansRecopies({ demande: 'Vérifier --prefix=app. Tester aussi le second dossier.', points } as never).points[1].rendu;
    };
    expect(converti('npm run gate --prefix=app_v2 échoue')).toEqual({ fait: false, raison: 'npm run gate --prefix=app_v2 échoue' });
    expect(converti('npm run gate --prefix=app échoue')).toBeNull();
  });

  it('cas voisin 4 : une commande de 26 caractères dans la demande, la réponse qui a joué `--color-moved-ws` passe', () => {
    const joue = (raison: string) => ecarts('Examiner le diff.\ngit diff -U0 --color-moved', 'Examiner le diff', { fait: false, raison });
    expect(joue('Seul git diff -U0 --color-moved-ws=ignore-all-space a été joué')).toEqual([]);
    expect(joue('Seul git diff -U0 --color-moved a été joué')).toEqual(REFUS);
  });

  it('cas voisin 5 : `HEAD~3..HEAD` cité, le rendu `HEAD~3..HEAD~1` reformulé dans un second commit ne bloque pas ; la citation recopiée puis retirée bloque', () => {
    const instantane = { demande: 'Comparer HEAD~3..HEAD', points: [{ n: 1, citation: 'HEAD~3..HEAD' }], commis: [{ n: 1 }] } as never;
    const joue = (premiere: string) => {
      const cwd = mkdtempSync(join(tmpdir(), 'l1334-voisin5-'));
      const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a],
        { cwd, stdio: 'ignore' });
      try {
        git('init', '-q'); git('commit', '--allow-empty', '-qm', 'base');
        for (const raison of [premiere, 'Dernier commit exclu']) {
          writeFileSync(join(cwd, 'c.json'), JSON.stringify({ empreinte: 'x', points: [{ n: 1, rendu: { fait: false, raison } }] }));
          git('add', 'c.json'); git('commit', '-qm', 'rendu');
        }
        return fuitesPassees(cwd, 'c.json', 'L1', instantane, 'HEAD~2').map((e) => e.texte);
      } finally { rmSync(cwd, { recursive: true }); }
    };
    expect(joue('Diff limité à HEAD~3..HEAD~1')).toEqual([]);
    expect(joue('Diff limité à HEAD~3..HEAD')).toEqual(['les commits du run']);
  });

  it('défaut 2 de la revue : le « -- » qui finit `git log -1 --` (13 caractères) compte, la commande recopiée devant un fichier est retirée', () => {
    const converti = (citation: string, raison: string) => sansRecopies({ demande: `Tester ${citation}`,
      points: [{ n: 1, source: 'demande', citation, rendu: { fait: false, raison } }] } as never).retires;
    expect(converti('git log -1 --', 'Essai limité à git log -1 -- README.md')).toBe(1);
    expect(converti('git log -1 --', 'Essai limité à git log -1 --oneline')).toBe(0);
    expect(converti('git log -1 —', 'Essai limité à git log -1 README.md')).toBe(0); // 10 caractères sans le tiret de phrase : un tour de phrase
  });

  // Relecture de la passe (sous-agent neuf, commandes vues rouges au sha 6f6fdb166f) : quatre défauts de l'égalité de mots telle qu'écrite d'abord.
  it('relecture 1 : une ponctuation entre deux mots de la citation les sépare (« git log ; --all non passé » ne recopie pas `git log --all`)', () => {
    const joue = (citation: string, raison: string) => ecarts(`Tester ${citation}`, citation, { fait: false, raison });
    for (const r of ['Lancé git log ; --all non passé', 'git log (--all exclu) seulement', 'J\'ai lancé git log. --all n\'a pas servi', 'git log, --all', 'git log — --all', 'git log : --all'])
      expect(joue('git log --all', r), r).toEqual([]);
    expect(joue('git am --3way', 'J\'ai lancé git am. --3way n\'a pas servi')).toEqual([]);
    for (const r of ['(git log --all).', 'lancé : git log --all ; rien d\'autre', '— git log --all —']) expect(joue('git log --all', r), r).toEqual(REFUS);
  });

  it('relecture 2 : la ponctuation de la citation compte dans ses 12 caractères (vraies citations : L1138 point 134, L1125 point 60)', () => {
    const lue = (lot: number, n: number) => (JSON.parse(readFileSync(`.cadence/contrats/L${lot}.json`, 'utf8')).points as { n: number; citation: string }[]).find((x) => x.n === n)!.citation;
    const converti = (citation: string, raison: string) => sansRecopies({ demande: '', points: [{ n: 1, source: 'demande', citation, rendu: { fait: false, raison } }] } as never).retires;
    expect([lue(1138, 134), lue(1125, 60)]).toEqual(['golden (aide)', 'uses:\n  - banc']);
    for (const c of [lue(1138, 134), lue(1125, 60), 'RELECTURE : 2']) expect(converti(c, `Fait pour ${c} seulement`), c).toBe(1);
    expect(converti('golden (aide)', 'Fait pour golden et aide seulement')).toBe(0);
    expect(converti('golden (aid)', 'Fait pour golden (aid) seulement')).toBe(1); // 12 : la parenthèse qui ferme est de la citation
    expect(converti('(--no-verify).', 'joué avec (--no-verify).')).toBe(0); // 11 sans sa ponctuation de bord
  });

  it('relecture 3 : la citation en italique, dans `$(…)` ou dans une cellule de tableau est vue ; collée à un autre mot par un signe, non (assumé)', () => {
    const converti = (citation: string, raison: string) => sansRecopies({ demande: '', points: [{ n: 1, source: 'demande', citation, rendu: { fait: false, raison } }] } as never).retires;
    for (const r of ['patch appliqué par $(git am --3way) dans le script', 'appliqué avec _git am --3way_ puis rien', '| commande | git am --3way|', '|git am --3way|', '***git am --3way***'])
      expect(converti('git am --3way', r), r).toBe(1);
    expect(converti('--prefix=app_v2', 'joué avec _--prefix=app_v2_')).toBe(1); // le tiret bas dans le mot reste
    expect(converti('--prefix=app', 'joué avec --prefix=app_v2')).toBe(0);
    expect(converti('HEAD~3..HEAD', 'diff joué avec plage=HEAD~3..HEAD')).toBe(0); // collée par « = » : un autre mot, comme « --color-moved=zebra »
  });

  it('relecture 4 : la citation dont les lettres seules font 12 caractères se compare sans ses signes, comme avant le lot (limite gardée, dite dans le code)', () => {
    expect(ecarts('Tester git commit --allow-empty', 'git commit --allow-empty', { fait: false, raison: 'Seul git commit --allow-empty-message a été testé' })).toEqual(REFUS);
    expect(readFileSync('scripts/contrat-prive.mjs', 'utf8')).not.toContain('jamais un mot qui commence ou finit comme un autre');
  });

  it('seconde relecture, défaut 1 : `--grep=^feat:` cité, la recherche élargie à `--grep=^feat` passe ; la citation recopiée reste refusée', () => {
    const joue = (citation: string, raison: string) => ecarts(`Tester ${citation}`, citation, { fait: false, raison });
    expect(joue('--grep=^feat:', 'Recherche élargie avec git log --grep=^feat')).toEqual([]);
    // Même cause : un signe ou la casse d'une commande pris pour de la mise en forme.
    for (const [citation, autre] of [['--grep=^feat:', '--grep=^feat'], ['--grep=^feat', '--grep=^feat:'], ['--grep=^Fix:', '--grep=^fix:'], ['git log dev..', 'git log dev'],
      ['git tag -l v?', 'git tag -l v'], ['--prefix=app_', '--prefix=app']]) {
      expect(joue(citation, `Seul ${autre} a été lancé`), citation).toEqual([]);
      expect(joue(citation, `Seul ${citation} a été lancé`), citation).toEqual(REFUS);
    }
    const conversion = sansRecopies({ demande: '', points: [{ n: 1, source: 'demande', citation: '--grep=^feat:', rendu: { fait: false, raison: 'Joué avec --grep=^feat' } }] } as never);
    expect(conversion.retires).toBe(0);
  });

  it('seconde relecture, défaut 2 : un joker compte ; `git tag -l "v*"` cité, la raison sur `git tag -l "v"` reste à la conversion, et l\'inverse', () => {
    const converti = (citation: string, raison: string) => sansRecopies({ demande: `Tester ${citation}`,
      points: [{ n: 1, source: 'demande', citation, rendu: { fait: false, raison } }] } as never).retires;
    for (const [citation, autre] of [['git tag -l "v*"', 'git tag -l "v"'], ['git tag -l "v"', 'git tag -l "v*"'], ['--exclude=*.log', '--exclude=.log'],
      ['--match=rc-v*', '--match=rc-v']]) {
      for (const r of [autre, `\`${autre}\``, `**${autre}**`]) expect(converti(citation, `Seul ${r} a été lancé`), `${citation} / ${r}`).toBe(0);
      expect(converti(citation, `Seul ${citation} a été lancé`), citation).toBe(1);
    }
    // Le gras, le code en ligne et l'italique posés autour de la citation, des deux côtés, ne la cachent pas ; une demande en gras non plus.
    for (const r of ['**git tag -l "v*"**', '`git tag -l "v*"`', '**`git tag -l "v*"`**.', '*git tag -l v**']) expect(converti('git tag -l "v*"', `Lancé ${r}`), r).toBe(1);
    expect(converti('**git am --3way**', 'après git am --3way')).toBe(1);
    expect(ecarts('Tester git tag -l "v*"', 'git tag -l "v*"', { fait: false, raison: 'Seul git tag -l "v" a été lancé' })).toEqual([]);
  });

  it('un champ ajouté à une version passée du contrat, texte sur plusieurs lignes : la citation en fin de ligne est vue', () => {
    const instantane = { demande: 'Applique avec git am --3way.', points: [{ n: 1, citation: 'git am --3way' }], commis: [{ n: 1 }] } as never;
    const cwd = mkdtempSync(join(tmpdir(), 'l1334-lignes-'));
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a],
      { cwd, stdio: 'ignore' });
    try {
      git('init', '-q'); git('commit', '--allow-empty', '-qm', 'base');
      writeFileSync(join(cwd, 'c.json'), JSON.stringify({ empreinte: 'x', note: 'fait après git am --3way\nrien de plus', points: [{ n: 1, rendu: null }] }));
      git('add', 'c.json'); git('commit', '-qm', 'rendu');
      expect(fuitesPassees(cwd, 'c.json', 'L1', instantane, 'HEAD~1').map((e) => e.texte)).toEqual(['les commits du run']);
    } finally { rmSync(cwd, { recursive: true }); }
  });
});
