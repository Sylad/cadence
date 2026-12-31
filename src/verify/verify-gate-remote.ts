import { configuredCap } from '../registre/status.js';
import { testWorkersFrom } from '../porte/workers.js';
import { ConnectionLost, GATE_TIMEOUT_MS, isSha, openRemoteGate, type Ran } from '../porte/remote-gate.js';
import { machineDePorte, machineLines, raisonAttente, type MachineDePorte } from '../lead/lancement.js';
import { suivreHorloge, type SuiviHorloge } from '../../scripts/horloge-machine.mjs';
import { chronometrer, type Temps } from './verify-gate-delai.js';
import type { GateCtx } from './verify-gate.js';

/**
 * L1030 : la destination de la porte quand `porte.gate.host` est absent, d'après la clé `lancement:` (machines qui déclarent `porte`) ; null : la porte
 * joue sur cette machine. Les lignes disent la machine retenue et pourquoi, avec le détail par machine ; sans machine déclarant `porte`, rien n'est dit.
 */
function hoteSelonLancement(ctx: GateCtx, short: string, env: NodeJS.ProcessEnv): string | null {
  const m: MachineDePorte | null = (ctx.machineDePorte ?? machineDePorte)(ctx.repo, env);
  if (!m) return null;
  const tete = `verify --gate ${short} : lancement: (${m.file})`;
  if (m.porte === null) ctx.out(`${tete} — ${raisonAttente(m)} pour la porte : porte jouée sur cette machine`);
  else if (m.porte === 'local') ctx.out(`${tete} retient ${m.choix}, cette machine : porte jouée ici`);
  else ctx.out(`${tete} retient ${m.choix} : porte jouée sur ${m.porte}`);
  for (const l of machineLines(m)) ctx.out(l);
  return m.porte === null || m.porte === 'local' ? null : m.porte;
}

/**
 * L'hôte de la porte : `porte.gate.host` l'emporte (les sondes ne sont lues que sans lui), sinon la machine que retient `lancement:` ; null : sur cette
 * machine, dont `verify.inPlace: true` qui impose l'arbre principal (R9).
 */
function hoteDeLaPorte(ctx: GateCtx, short: string, base: Record<string, string | undefined>): string | null {
  const fixe = ctx.config.gate?.host;
  if (ctx.verify?.inPlace === true) {
    if (fixe) ctx.out(`verify --gate : verify.inPlace demande l'arbre principal, l'hôte ${fixe} est ignoré`);
    return null;
  }
  return fixe ?? hoteSelonLancement(ctx, short, base as NodeJS.ProcessEnv);
}

/**
 * La porte de `cadence verify --gate` sur l'hôte `porte.gate.host`, sinon sur la machine que retient la clé `lancement:` (L1030) : sha poussé, cache
 * de dépendances, worktree jetable distant ; les mêmes étapes que la porte locale (`play` est son `runSteps`), le même verdict. Rend le code de la
 * porte, ou null quand elle doit être jouée en local : pas d'hôte, `verify.inPlace: true` qui impose l'arbre principal (R9), hôte injoignable, push
 * ou cache impossible (R4, R5, jamais un rouge), ou connexion perdue pendant une commande (R6, la porte entière est rejouée en local). Un autre code
 * non nul d'une commande reste son verdict (R8). Le worktree distant est retiré dans tous les cas, au signal compris (R10, R19).
 */
export async function tryRemote(
  ctx: GateCtx, short: string,
  play: (exec: (cmd: string) => Promise<Ran & { temps: Temps }>, emit: (line: string) => void, horloge: SuiviHorloge) => Promise<{ code: number; summary: string }>,
): Promise<number | null> {
  const { repo, sha, config, out } = ctx;
  const { install, refs } = config.gate ?? {};
  const base = ctx.env ?? process.env;
  const host = hoteDeLaPorte(ctx, short, base);
  if (!host) return null;
  if (!isSha(sha)) {
    out('verify --gate : sha invalide pour la porte déportée (hexadécimal attendu)');
    return 2;
  }
  const timeout = ctx.timeoutMs ?? GATE_TIMEOUT_MS;
  const opened = await openRemoteGate({
    host, install, refs, repo, sha, depsFrom: repo, worktreeDeps: config.worktreeDeps, env: base, timeoutMs: timeout,
    workers: (cores) => testWorkersFrom(base, cores, configuredCap(base)),
  });
  if (!opened.ok) {
    out(opened.stage !== 'cache' ? `verify --gate : porte déportée indisponible sur ${host} (${opened.cause}) — repli sur la porte locale` : `verify --gate : cache de dépendances impossible sur ${host} (${opened.cause}) — repli sur la porte locale`);
    return null;
  }
  const gate = opened.gate;
  out(`verify --gate ${short} : porte jouée sur l'hôte ${host} (sha ${short}, ${gate.cache})`);
  // L789 : les fichiers ignorés nommés (souvent privés) ne partent pas sur l'hôte ; la porte le dit plutôt qu'un rouge sans cause.
  if (config.worktreeFiles) out(`⚠ porte.worktreeFiles non copiés sur l'hôte ${host} (seulement dans la copie jetable locale) : ${config.worktreeFiles.join(', ')} — un test qui les lit peut y être rouge`);
  // Les lignes des étapes sont tenues jusqu'au bout : une connexion perdue en cours de porte la fait rejouer en local,
  // les ✓ de l'hôte ne seraient pas ceux du verdict.
  const lines: string[] = [];
  const horloge = suivreHorloge(`verify --gate ${short}, hôte ${host}`, await gate.veillerHorloge()); // L1127 : l'horloge de l'hôte, pas celle d'ici
  try {
    await horloge.mesurer();
    const jouer = chronometrer((cmd) => gate.run(cmd, timeout), timeout, ctx.chrono); // L1331 : le délai de l'hôte, sans la mesure de l'horloge
    const { code, summary } = await play(async (cmd) => {
      const r = await jouer(cmd);
      if (r.lost) throw new ConnectionLost();
      await horloge.mesurer(); // revue L1127 : l'hôte ne mesure qu'à son pas (0,5 s) ou à la demande ; lue ensuite par `avant` et `rouge`
      return r;
    }, (l) => lines.push(l), { ...horloge, avant: () => horloge.avant(out) }); // revue L1127 : l'alerte part avant la commande suivante, pas avec les lignes tenues
    for (const l of [...lines, summary]) out(l);
    return code;
  } catch (e) {
    if (!(e instanceof ConnectionLost)) throw e;
    out(`verify --gate : connexion perdue avec ${host} pendant la porte — rejouée en local`);
    return null;
  } finally {
    horloge.fin();
    const orphan = gate.close();
    if (orphan) out(`verify --gate : nettoyage de l'hôte ${host} en échec (${orphan}) — le worktree orphelin y sera retiré au prochain appel`);
  }
}
