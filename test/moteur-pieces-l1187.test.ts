import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { lireEtat } from '../src/lead/moteur-etat.js';
import { piecesDuLot } from '../src/lead/moteur-pieces.js';
import { Plan } from '../src/plan/plan.js';
import { avecFigures, piecesALire } from '../scripts/pieces-run.mjs';
import { tempDir } from './helpers.js';

// L1187 : un lot dont le plan cite des pièces hors de son dépôt (maquette, spec) part avec elles en `--piece`, ou n'est pas tiré. Vécu le 14-12 : L284
// lancé sans maquette ni spec, arrêté sur une question. Les textes sont ceux du plan de cadence (.cadence/raf.yaml, lots L889, L1218, L1295, L1299, L1310),
// copiés tels quels au 31-12 ; seul `~/projects/developpeur` y est le dossier du lead du test (`lead`).

const L889 = '26-11 : maquette B (onglet Registre) VALIDÉE par Sylvain (« Validée »). Pièces : ~/projects/developpeur/maquettes/cadence-L889/maquette-B.html et criteres.md (B1-B8 ; 3 chiffres illustratifs de la maquette corrigés : les compteurs sont calculés et testés). Après L888 (même pane, 2e onglet).';
const L1218 = 'Suite de L1205 (défaut Codex rejoué vrai, détail ~/projects/developpeur/tmp/patchs/rejeu-codex-17-12.md, bloc cadence / L1205) : plugins/cadence-hud/hooks/lots.ts:492 — /hud lots sur 16 lignes';
const L1295 = 'Lot à part de l\'arbitrage de L1125 (.cadence/decisions/cadence-L1125.txt) : le vrai rapport du 18-12 n\'est pas dans le dépôt';
const L1299 = 'fiche : tmp/fiches/cadence-L1299.md du dossier parent ; demande D-131';
const L1310 = 'défauts, scénarios et preuves rejouables : /home/sylvain_ladoire/projects/developpeur/.cadence/revues/cadence-L1266.md';

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
const T0 = new Date('2026-12-14T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-14', HOME: home, CADENCE_HOME: home }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => now });
  return { code, out: out.join('\n') };
}
const poser = (f: string): string => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, 'x\n');
  return f;
};
const LANCER = 'cadence run "Lot {lot}" --lot {lot} {pieces} --fond';

/** Le dossier du lead et un projet `alpha`, un lot par note de `notes` (`LEAD` y vaut le dossier du lead) ; `lancer` écrit la commande qu'il jouerait. */
async function lead(notes: string[], machines: Record<string, string> = { dark: LANCER }): Promise<string> {
  const p = tempDir();
  writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  parDepot: 9', '  machines:', ...Object.entries(machines).flatMap(([id, cmd]) => [
    `    - id: ${id}`, `      lancer: 'echo ${id} ${cmd} >> ${p}/lances.log'`, "      etat: 'echo []'"]), ''].join('\n'));
  const dir = join(p, 'alpha');
  mkdirSync(dir);
  await cad(dir, T0, 'init', '--project', 'alpha', '--no-hook');
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const [i, n] of notes.entries()) plan.note(plan.add(`Lot ${i + 1}`, '2026-12-14', { estimate: 1 }), n.replaceAll('LEAD', p), '2026-12-14');
  plan.save();
  execFileSync('sh', ['-c', 'git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm init --no-verify'], { cwd: dir });
  return p;
}
const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
const passe = (p: string, min = 0) => cad(p, plus(min), 'moteur', 'passe');
const L889_ICI = L889.replace('~/projects/developpeur', 'LEAD');

describe('L1187 — un lot part avec les pièces que son plan cite, ou n\'est pas tiré', () => {
  it('maquette et spec citées (L889) : les deux partent en --piece ; un lot sans pièce part sans rien', async () => {
    const p = await lead([L889_ICI, 'rien à joindre']);
    const maquette = poser(join(p, 'maquettes/cadence-L889/maquette-B.html'));
    const spec = poser(join(p, 'maquettes/cadence-L889/criteres.md'));
    await passe(p);
    expect(lances(p)).toEqual([`dark cadence run Lot L1 --lot L1 --piece ${maquette} --piece ${spec} --fond`]);
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace('- id: dark', '- id: dark\n      places: 9'));
    await passe(p, 1);
    expect(lances(p)[1]).toBe('dark cadence run Lot L2 --lot L2 --fond');
  });

  it('la commande lancer ne passe pas les pièces : pas tiré, le lot suivant part, la raison dit quoi ajouter ; ajouté, le lot part', async () => {
    const p = await lead([L889_ICI], { dark: 'cadence run "Lot {lot}" --lot {lot} --fond' });
    const maquette = poser(join(p, 'maquettes/cadence-L889/maquette-B.html'));
    const r = await passe(p);
    expect(lances(p)).toEqual([]);
    const raison = `cite des pièces hors de son dépôt (${maquette}) et moteur.machines dark ne les passe pas : ajouter {pieces} à sa commande lancer`;
    expect(r.out).toContain(`L1 ${raison}`);
    expect(lireEtat(home).refus).toEqual({});
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace('--fond', '{pieces} --fond'));
    await passe(p, 2);
    expect(lances(p)).toEqual([`dark cadence run Lot L1 --lot L1 --piece ${maquette} --fond`]);
  });

  it('une machine passe les pièces, l\'autre non : le lot part sur la première, l\'autre prend le suivant', async () => {
    const p = await lead([L889_ICI, 'rien à joindre'], { dark: 'run {lot}', mini: 'run {lot} {pieces}' });
    const maquette = poser(join(p, 'maquettes/cadence-L889/maquette-B.html'));
    await passe(p);
    expect(lances(p)).toEqual(['dark run L2', `mini run L1 --piece ${maquette}`]);
  });

  it('une pièce absolue introuvable : pas tiré, et dit ; posée, le lot part.', async () => {
    const p = await lead(['spec : LEAD/specs/ecran.md', 'spec : LEAD/specs/deux.md'], { dark: LANCER, mini: LANCER });
    expect((await passe(p)).out).toContain(`L1 cite une pièce introuvable : ${join(p, 'specs/ecran.md')}`);
    expect(lances(p)).toEqual([]);
    poser(join(p, 'specs/ecran.md'));
    await passe(p, 1);
    expect(lances(p)).toEqual([`dark cadence run Lot L1 --lot L1 --piece ${join(p, 'specs/ecran.md')} --fond`]);
  });

  it('retirée entre le tirage et le lancement : rien n\'est lancé, la cause est dite', async () => {
    const p = await lead(['spec : LEAD/specs/ecran.md']);
    const spec = poser(join(p, 'specs/ecran.md'));
    // pendant le passage (verrou posé), l'heure est lue avant le tirage (mur de quota), puis au lancement : la pièce disparaît là
    const out: string[] = [];
    let lectures = 0;
    const now = (): Date => {
      if (existsSync(join(home, 'moteur/passage.verrou')) && ++lectures > 1) rmSync(spec, { force: true });
      return T0;
    };
    await run(['moteur', 'passe'], { cwd: p, env: { RAF_TODAY: '2026-12-14', HOME: home, CADENCE_HOME: home }, out: (l) => out.push(l), err: (l) => out.push(l), now });
    expect(lances(p)).toEqual([]);
    expect(out.join('\n')).toContain(`refusé alpha:L1 sur dark (1/2) : cite une pièce introuvable : ${spec}`);
  });

  it('un nom de pièce avec un accent : pas posé dans la commande, dit', async () => {
    const p = await lead(['maquette : LEAD/maquettes/écran.png']);
    poser(join(p, 'maquettes/écran.png'));
    expect((await passe(p)).out).toContain('cite une pièce au nom non sûr dans une commande (espace, accent…)');
    expect(lances(p)).toEqual([]);
  });

  it('une spec avec une image locale : la commande lancée fait lire au run la spec et son image, la liste même du hook de lecture', async () => {
    const p = await lead(['spec : LEAD/maquettes/ecran.md']);
    const spec = poser(join(p, 'maquettes/ecran.md'));
    const image = poser(join(p, 'maquettes/img/ecran.png'));
    writeFileSync(spec, '# Écran\n\n![zones](img/ecran.png)\n');
    await passe(p);
    const donnees = [...lances(p)[0]!.matchAll(/--piece (\S+)/g)].map((m) => m[1]!);
    expect(donnees).toEqual([spec]);
    expect(avecFigures(piecesALire(donnees, (x) => x))).toEqual([spec, image]); // aiguillage.ts (consigne du run) et lecture-obligatoire.mjs (exigence)
  });

  it('la commande reçoit aussi $CADENCE_MOTEUR_PIECES', async () => {
    const p = await lead([L889_ICI], { dark: '"$CADENCE_MOTEUR_PIECES" # {pieces}' });
    const maquette = poser(join(p, 'maquettes/cadence-L889/maquette-B.html'));
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace(/lancer: .*/, `lancer: 'echo "$CADENCE_MOTEUR_PIECES" >> ${p}/lances.log # {pieces}'`));
    await passe(p);
    expect(lances(p)).toEqual([`--piece ${maquette}`]);
  });
});

describe('L1187 — ce qui est une pièce, sur les textes du plan de cadence', () => {
  const lot = (...textes: string[]) => ({ title: textes[0]!, notes: textes.slice(1).map((text) => ({ date: '2026-12-14', text })) });
  /** Un dossier de lead avec un dépôt `cadence` qui suit README.md. */
  const depot = (): { l: string; d: string } => {
    const l = tempDir();
    const d = join(l, 'cadence');
    poser(join(d, 'README.md'));
    execFileSync('sh', ['-c', 'git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm init'], { cwd: d });
    return { l, d };
  };

  it('chemin du dossier parent, relatif ou absolu ; un chemin de code et un fichier du dépôt n\'en sont pas', () => {
    const { l, d } = depot();
    const ici = (t: string): string => t.replace('~/projects/developpeur', l).replace('/home/sylvain_ladoire/projects/developpeur', l);
    const fiches = ['tmp/patchs/rejeu-codex-17-12.md', '.cadence/decisions/cadence-L1125.txt', 'tmp/fiches/cadence-L1299.md', '.cadence/revues/cadence-L1266.md'].map((f) => poser(join(l, f)));
    expect(piecesDuLot(lot(ici(L1218), L1295, L1299, ici(L1310), 'voir README.md'), d, l)).toEqual({ chemins: fiches, absentes: [] });
  });

  it('relatif introuvable, URL, motif, dépôt voisin d\'une autre machine : ignorés ; un fichier du dépôt que git ne suit pas est une pièce', () => {
    const { l, d } = depot();
    const local = poser(join(d, 'tmp/capture.png'));
    const t = lot('écrire docs/neuf.md, voir https://x.org/a/spec.html et docs/*.md, dark:/home/x/spec.md, $HOME/x.md', 'capture : tmp/capture.png:12, README.md#titre.', `le même : ${local}`, `à créer : ${d}/docs/neuf.md`);
    expect(piecesDuLot(t, d, l)).toEqual({ chemins: [local], absentes: [] });
    // le dossier absent est sous le dossier du lead : à la racine (« /nulle/… »), c'est la route d'un site (revue L1303)
    expect(piecesDuLot(lot('x', `spec:${l}/nulle/part.md et ${l}/nulle/ailleurs.md.`), d, l)).toEqual({ chemins: [], absentes: [`${l}/nulle/ailleurs.md`] });
  });

  // revue de la fournée L1303 (31-12) : un texte du plan n'est pas une liste de fichiers ; ce qui n'en désigne pas un ne retient pas le lot
  it.each([
    ['route d\'un site (claude-code-codex, « vrai 404 »)', 'servir un vrai 404 (/404.html en 200)'],
    ['route HTTP à tester', 'Tester la route HTTP GET /p.html'],
    ['route à plusieurs dossiers', 'le logo servi en /assets-du-site/img/logo.svg répond 404'],
    ['motif (docs/etudes/prompt-audit-L1092.md)', 'Auditer skills/*/SKILL.md'],
    ['motif sous un dossier qui existe', 'lire /tmp/*/SKILL.md puis /tmp/L??.md'],
    ['variable du shell', 'Tester la lecture de ${HOME}/.claude/CLAUDE.md et de ${TMPDIR}/tmp/essai.md'],
    ['paramètre d\'une URL', 'https://exemple.org/login?next=/tmp/aide.html'],
    ['paramètre d\'une route', 'ouvrir /connexion?next=/tmp/aide.html'],
    ['sortie d\'une commande (golden-master-l1032.md)', 'node scripts/appels-reels.mjs ~/.claude/projects <dossier projects du compte pro> > /tmp/appels.md'],
    ['sortie ajoutée, erreurs, collée', 'jouer >> /tmp/a-l1303.md 2> /tmp/b-l1303.txt &> /tmp/c-l1303.txt puis >/tmp/d-l1303.md'],
    ['sortie par tee', 'jouer | tee /tmp/tee-l1303.txt | tee -a /tmp/tee2-l1303.txt'],
    ['dossier à remplir', 'le run écrit <dossier du lead>/tmp/essai-l1303.md et /tmp/<lot>/revue.md'],
    ['chemin abrégé', 'voir /tmp/.../essai-l1303.md et …/tmp/essai-l1303.md'],
  ])('ni pièce ni absente : %s', (_quoi, texte) => {
    const { l, d } = depot();
    expect(piecesDuLot(lot(texte), d, l)).toEqual({ chemins: [], absentes: [] });
  });

  it('une plage de lignes, une ligne et sa colonne, une ancre de lignes : la pièce part', () => {
    const { l, d } = depot();
    const spec = poser(join(l, 'spec.md'));
    for (const suite of [':12', ':12-20', ':12–20', ':12:5', ':L12-L20', ':12-20.', '#L12-L20', ':12-20,', ':12,20']) {
      expect([suite, piecesDuLot(lot(`voir ${spec}${suite}`), d, l)]).toEqual([suite, { chemins: [spec], absentes: [] }]);
    }
    expect(piecesDuLot(lot('voir spec.md:12-20'), d, l).chemins).toEqual([spec]);
    rmSync(spec);
    expect(piecesDuLot(lot(`voir ${spec}:12-20`), d, l).absentes).toEqual([spec]);
  });

  it('un vrai chemin qui manque est toujours dit : gras, chevrons, points de suspension, après un >, en tête d\'une citation', () => {
    const { l, d } = depot();
    const manque = join(l, 'specs/ecran.md');
    for (const t of [`**${manque}**`, `**spec : ${manque}**`, `<${manque}>`, `${manque}…`, `spec -> ${manque}`, `> ${manque}`, `(${manque}).`]) {
      expect([t, piecesDuLot(lot(t), d, l).absentes]).toEqual([t, [manque]]);
    }
    // et posé sous l'une de ces formes, il part
    poser(manque);
    for (const t of [`**${manque}**`, `--piece=${manque}`, `jouer > ${manque}`, `{${manque}}`]) {
      expect([t, piecesDuLot(lot(t), d, l)]).toEqual([t, { chemins: [manque], absentes: [] }]);
    }
  });

  it('un chemin relatif n\'est pas cherché au-dessus du dossier du lead', () => {
    const { l, d } = depot();
    poser(join(l, 'fiche.md'));
    expect(piecesDuLot(lot('voir fiche.md'), d, l).chemins).toEqual([join(l, 'fiche.md')]);
    expect(piecesDuLot(lot('voir fiche.md'), d, d).chemins).toEqual([]);
    rmSync(join(l, 'fiche.md'));
  });

  it('refusé par une machine sans {pieces} pendant que celle qui les passe est pleine : cadence suivant ne dit pas que le moteur ne le tirera pas', async () => {
    const p = await lead([L889_ICI], { dark: 'run {lot}', mini: 'run {lot} {pieces}' });
    const maquette = poser(join(p, 'maquettes/cadence-L889/maquette-B.html'));
    const yaml = readFileSync(join(p, 'cadence.yaml'), 'utf8');
    writeFileSync(join(p, 'cadence.yaml'), yaml.replace(/(- id: mini[\s\S]*)echo \[\]/, `$1cat ${p}/mini.json`));
    writeFileSync(join(p, 'mini.json'), JSON.stringify([{ id: 'z', projet: 'autre', lot: 'L9' }]));
    expect((await passe(p)).out).toContain('ajouter {pieces} à sa commande lancer'); // le trou de dark le dit
    expect((await cad(p, plus(1), 'suivant')).out).not.toContain('ne tirera pas');
    writeFileSync(join(p, 'mini.json'), '[]');
    await passe(p, 2);
    expect(lances(p)).toEqual([`mini run L1 --piece ${maquette}`]);
  });
});
