// L1015 (docs/etudes/temps-mode-complet-2026-12-02.md) : au banc du 01-12, 9 premières étapes sur 12 du mode complet écrivaient le registre avant
// de lire la norme que l'aiguillage ajoute aux pièces (mot de references.run), et le hook les refusait : la session découvrait ce qu'il fallait lire
// par un refus. Le brief nomme désormais ces chemins, et la consigne de lecture vient avant celles du registre.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { lancerBras } from '../src/bench/bras.js';
import type { Executeur } from '../src/session/claude.js';
import { avecPiecesALire } from '../src/run/aiguillage.js';
import { briefEnvoye, executerRun } from '../src/run/run.js';
import { commite, depot, fauxClaude } from './run-outils.js';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const V2D = readFileSync(join(BRIEFS, 'bras-sequence-v2d.md'), 'utf8');
const LECTURE = /^- Avant d'écrire du code, lis en entier/;

function banc(demande: string): { b: Banc; clone: string; piece: string } {
  const r = dossierTemp('l1015-');
  const dir = join(r, 'bancs', '1-t'); mkdirSync(join(dir, 'pieces'), { recursive: true });
  writeFileSync(join(dir, 'demande.md'), demande);
  const piece = join(dir, 'pieces', 'capture.webp'); writeFileSync(piece, 'x');
  const clone = join(r, 'runs', 'x', '1-t', 'c1'); mkdirSync(join(clone, 'docs', 'normes'), { recursive: true });
  writeFileSync(join(clone, 'docs', 'normes', 'centres.md'), '# norme');
  writeFileSync(join(clone, 'cadence.yaml'), 'references:\n  run:\n    - mots: [centres de pression]\n      docs: [docs/normes/centres.md]\n');
  const b: Banc = { id: '1-t', dir, secrets: join(r, 'secrets', '1-t'), projet: 't', source: '/s', base: 'abc1234',
    install: 'true', tests: 'true', visible: false, taille: 'fonction', frais: false, reponses: false };
  return { b, clone, piece };
}
const prompt = (b: Banc, clone: string, pieces: string[]): string => {
  const p: string[] = [];
  const exec: Executeur = (args) => { p.push(args[args.indexOf('-p') + 1]); return { stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} }), code: 0 }; };
  lancerBras(b, { nom: 'cadence-run', modele: 'opus', brief: join(BRIEFS, 'bras-A.md'), aiguillage: true }, clone, exec, () => new Date(), { pieces, racine: '' });
  return p[0];
};

describe('L1015 — le brief complet nomme les pièces et références que le hook exige', () => {
  it('avecPiecesALire : chaque chemin nommé ; sans pièce, la marque s\'efface sans rien laisser', () => {
    const b = 'cités par la demande{{A_LIRE}}. Un hook';
    expect(avecPiecesALire(b, ['/a/capture.webp', '/c/docs/norme.md'])).toBe('cités par la demande ; ici : `/a/capture.webp`, `/c/docs/norme.md`. Un hook');
    expect(avecPiecesALire(b, [])).toBe('cités par la demande. Un hook');
  });

  it('brief v2d : la consigne de lecture porte la marque et précède celles du registre, aussi après le filtre du registre de cadence run', () => {
    const l = V2D.split('\n');
    const lecture = l.findIndex((x) => LECTURE.test(x)), registre = l.findIndex((x) => x.startsWith('- Registre des demandes'));
    expect(lecture).toBeGreaterThan(-1);
    expect(l[lecture]).toContain('{{A_LIRE}}');
    expect(l[lecture]).toContain('quelle qu\'elle soit');
    expect(lecture).toBeLessThan(registre);
    expect(lecture).toBeLessThan(l.findIndex((x) => x.startsWith('- Crée une entrée pour CHAQUE')));
    for (const choix of [undefined, 'humaine', 'D-3']) expect(briefEnvoye(V2D, choix).split('\n').filter((x) => LECTURE.test(x))).toHaveLength(1);
  });

  it('banc : la pièce donnée ET la norme ajoutée par l\'aiguillage sont nommées dans la consigne de lecture, chemins absolus', () => {
    const { b, clone, piece } = banc('oui ajouter ces symboles pour les centres de pression serait bien');
    const p = prompt(b, clone, [piece]);
    const ligne = p.split('\n').find((x) => LECTURE.test(x))!;
    expect(ligne).toContain(`\`${piece}\``);
    expect(ligne).toContain(`\`${join(clone, 'docs', 'normes', 'centres.md')}\``);
    expect(p).not.toContain('{{');
  });

  it('banc : sans mot de référence, seule la pièce est nommée ; sans pièce ni mot, le bras léger (brief de A) ne reçoit aucune liste', () => {
    const { b, clone, piece } = banc('le classement est faux');
    const ligne = prompt(b, clone, [piece]).split('\n').find((x) => LECTURE.test(x))!;
    expect(ligne).toContain(`\`${piece}\``);
    expect(ligne).not.toContain('centres.md');
    const leger = prompt(b, clone, []);
    expect(leger).not.toMatch(LECTURE);
    expect(leger).not.toContain('; ici :');
    expect(leger).not.toContain('{{');
  });

  // L1042 r2 : une pièce relative se lit dans l'arbre principal, d'où part le run (avant : dans le worktree, où un fichier non suivi manquait)
  it('cadence run : le brief envoyé nomme la pièce du run, dans l\'arbre principal', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    executerRun({ repo, demande: 'Crée fait.txt', pieces: ['cadence.yaml'], registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
    const p = appels[0].args[appels[0].args.indexOf('-p') + 1];
    expect(p.split('\n').find((x) => LECTURE.test(x))).toContain(`; ici : \`${join(repo, 'cadence.yaml')}\``);
    expect(p).not.toContain('{{');
  });
});
