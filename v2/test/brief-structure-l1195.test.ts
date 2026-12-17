import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { origineRapport } from '../src/rapport.js';
import { rendreBrief } from '../../scripts/echanges-ia.mjs';
import { cmdRun } from '../src/run/cli.js';
import { executerRun } from '../src/run/run.js';
import { depot, fauxClaude } from './run-outils.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

// L1195 (D-97) : `cadence run --brief <fichier>` (brief à champs fixes) et la ligne de fin qui dit ce que le rapport JSON affirme.

describe('cadence run --brief', () => {
  it('un brief invalide est refusé avant tout le reste (code 2, une ligne ✗ par écart, rien lancé)', async () => {
    const d = dossierTemp('brief-l1195-'), io = { ...ioTest(), cwd: d };
    writeFileSync(join(d, 'b.yaml'), 'but: x\ncriteres: []\nautre: 1\n');
    expect(await run(['run', '--brief', 'b.yaml', '--fond'], io)).toBe(2);
    expect(io.erreurs.join('\n')).toMatch(/brief b\.yaml refusé, rien n'est lancé :\n {2}✗ champ inconnu : autre/);
    expect(io.sortie).toEqual([]);
  });

  it('un brief valide arrive à cadence run comme demande, avec les autres options (ici refusées par la règle de --sans-integration)', async () => {
    const d = dossierTemp('brief-l1195-'), io = { ...ioTest(), cwd: d };
    writeFileSync(join(d, 'b.yaml'), 'but: x\ncriteres: [c]\n');
    expect(await run(['run', '--brief', 'b.yaml', '--sans-integration', '--relire'], io)).toBe(2);
    expect(io.erreurs.join('\n')).toMatch(/--relire/);
  });

  it('l\'aide de cadence run cite --brief', async () => {
    const io = ioTest();
    await run(['help'], io);
    expect(io.sortie.join('\n')).toContain('cadence run --brief <fichier.yaml|json>');
  });
});

describe('revue L1195, D2 : cadence run --liste nomme un run lancé par --brief par son but', () => {
  it('deux briefs aux buts différents : deux lignes différentes, chacune avec son but ; une demande libre garde sa première ligne', async () => {
    let n = 0;
    const repo = depot(), lancer = (demande: string) => executerRun({ id: `20261217073000-${++n}`, repo, demande, exec: fauxClaude([() => {}]), out: () => {}, attendre: null });
    const a = lancer(rendreBrief({ but: 'Ajouter --sec', criteres: ['c'] })), b = lancer(rendreBrief({ but: 'Retirer --vieux', criteres: ['c'] }));
    const libre = lancer('Corrige le bug\nBut : autre');
    const io = { ...ioTest(), cwd: repo };
    expect(await cmdRun(['--liste'], io)).toBe(0);
    const t = io.sortie.join('\n');
    expect(t).toMatch(new RegExp(`^${a.id}  .*  But : Ajouter --sec`, 'm'));
    expect(t).toMatch(new RegExp(`^${b.id}  .*  But : Retirer --vieux`, 'm'));
    expect(t).toMatch(new RegExp(`^${libre.id}  .*  Corrige le bug`, 'm'));
    expect(t).not.toContain('Brief (cadence.brief/1)');
  });
});

describe('ligne de fin : le rapport JSON contre les critères du brief', () => {
  const demande = rendreBrief({ but: 'b', criteres: ['x', 'y'] });
  const bloc = (criteres: unknown[]) => `=== FINI ===\n\`\`\`json\n${JSON.stringify({ schema: 'cadence.rapport/1', criteres })}\n\`\`\``;
  const preuve = { commande: 'npx vitest run', sortie: '2 passed' };

  it('dit les critères tenus, ce qui manque, ou rien sans brief ni bloc', () => {
    expect(origineRapport({ rapport_tour: 1, demande, rapport: bloc([{ id: 'C1', tenu: true, preuve }, { id: 'C2', tenu: false }]) }))
      .toBe('rapport marqué, tour 1 · rapport JSON : 1/2 critères tenus (non tenus : C2)');
    expect(origineRapport({ rapport_tour: 2, demande, rapport: '=== FINI ===\nfait' })).toBe('rapport marqué, tour 2 · rapport JSON absent (cadence.rapport/1, 2 critères au brief)');
    expect(origineRapport({ rapport_tour: 1, demande: 'corrige', rapport: '=== FINI ===' })).toBe('rapport marqué, tour 1');
    expect(origineRapport({ rapport_tour: 1, rapport_sans_marqueur: true })).toBe('rapport sans marqueur : à vérifier dans le journal');
  });
});
