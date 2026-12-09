import type { PorteConfig } from '../porte/porte-config.js';
import { reportCiParity } from '../porte/ci-parity.js';
import { acceptationsScelleesParLaSession, lignesRefus } from '../acceptation/acceptation-scellee.js';

/**
 * Ce que `cadence verify --gate` dit avant de jouer quoi que ce soit : rien à rejouer (2), la parité porte ↔ CI (L499, une ligne, sans effet sur le code),
 * puis une acceptation scellée par la session qui code dans les commits que le push enverrait (L990 : rouge, 1, noté par l'appelant, aucune étape jouée).
 * Rend le code de la porte quand elle s'arrête là, null quand elle doit jouer ses étapes.
 */
export function avantLaPorte(o: { repo: string; sha: string; config: PorteConfig; steps: number; out: (line: string) => void }): number | null {
  const { repo, sha, out } = o;
  if (o.steps === 0) {
    out('verify --gate : ni porte.test ni porte.build déclarés dans cadence.yaml — rien à rejouer');
    return 2;
  }
  reportCiParity(repo, out);
  const ecarts = acceptationsScelleesParLaSession(repo, sha, o.config.spec.dir);
  if (!ecarts.length) return null;
  const short = sha.slice(0, 7);
  for (const l of lignesRefus(short, ecarts)) out(l);
  out(`verify --gate ${short} : rouge (acceptation scellée par la session qui code)`);
  return 1;
}
