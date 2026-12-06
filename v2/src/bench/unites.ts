// L1075 : l'unité systemd installée du minuteur peut diverger de celle du dépôt sans que rien ne le dise (vécu du 05-12 : le dépôt jouait
// « bench cible », l'unité installée encore « bench complet »). `bench statut` compare chaque fichier d'unité de v2/systeme/ à sa copie installée.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Dossier des unités installées (celui où `v2/systeme/installer.sh` copie) ; la variable le remplace pour les tests. */
export const ENV_UNITES = 'CADENCE_UNITES_SYSTEMD';
export const DOSSIER_UNITES = '/etc/systemd/system';

/** Les lignes d'un fichier, sans la ligne vide que laisse son saut de ligne final. */
const lignesDe = (t: string): string[] => (t.endsWith('\n') ? t.slice(0, -1) : t).split('\n');
const court = (l: string | undefined): string => l === undefined ? 'fin du fichier' : `« ${l.length > 100 ? `${l.slice(0, 100)}…` : l} »`;

/** Les lignes de `bench statut` sur les unités du minuteur : rien si chaque unité installée est identique à celle du dépôt ; une ligne ⚠ par
 * unité qui diffère (fichier, première ligne qui diffère, commande d'installation) ; une ligne d'info par unité absente. */
export function lignesUnites(repo: string, env: NodeJS.ProcessEnv): string[] {
  const src = join(repo, 'v2', 'systeme');
  if (!existsSync(src)) return [];
  const dest = env[ENV_UNITES] || DOSSIER_UNITES;
  const installer = `bash ${join(src, 'installer.sh')}`;
  const unites = readdirSync(src).filter((f) => /\.(service|timer)$/.test(f)).sort();
  const absentes: string[] = [], lignes: string[] = [];
  for (const f of unites) {
    const installe = join(dest, f);
    if (!existsSync(installe)) {
      absentes.push(installe);
      continue;
    }
    const a = readFileSync(installe, 'utf8');
    const b = readFileSync(join(src, f), 'utf8');
    if (a === b) continue;
    const la = lignesDe(a), lb = lignesDe(b);
    let i = 0;
    while (i < Math.max(la.length, lb.length) && la[i] === lb[i]) i++;
    const ecart = i < Math.max(la.length, lb.length) ? `dès la ligne ${i + 1} (installé ${court(la[i])}, dépôt ${court(lb[i])})` : 'par le saut de ligne final';
    lignes.push(`⚠ minuteur du banc : ${installe} diffère de v2/systeme/${f} ${ecart} ; réinstaller : ${installer}`);
  }
  if (absentes.length) lignes.push(`ℹ minuteur du banc non installé (${absentes.join(', ')} absent${absentes.length > 1 ? 's' : ''}) ; pour l'installer : ${installer}`);
  return lignes;
}
