// L902 : chaque processus joué en même temps (banc, répétition d'une séquence) a sa plage de ports, donnée aux bras et aux juges.
// Sans import : bras.ts et juges.ts le lisent sans cycle avec verdict.ts.

/** Ports d'une voie : chaque processus joué en même temps (banc ou répétition) a sa plage, donnée aux bras et aux juges. */
export const VARIABLE_PORTS = 'CADENCE_BANC_PORTS', VARIABLE_PORT_BASE = 'CADENCE_BANC_PORT_BASE';
export const PORT_BASE = 41000, PORTS_PAR_VOIE = 20;

/** La plage `début-fin` de la voie `voie` (0, 1, 2…) ; `CADENCE_BANC_PORT_BASE` déplace la base. */
export function plagePorts(voie: number, env: NodeJS.ProcessEnv = process.env): string {
  const lue = Number(env[VARIABLE_PORT_BASE]), base = Number.isInteger(lue) && lue > 1024 ? lue : PORT_BASE, d = base + voie * PORTS_PAR_VOIE;
  return `${d}-${d + PORTS_PAR_VOIE - 1}`;
}

/** L'environnement d'un processus enfant de la voie `voie` : sa plage de ports. */
export const avecPorts = (env: NodeJS.ProcessEnv, voie: number): NodeJS.ProcessEnv => ({ ...env, [VARIABLE_PORTS]: plagePorts(voie, env) });

/** La consigne ajoutée au brief d'un bras ou d'un juge joué en parallèle (hors de l'empreinte du bras, comme les chemins du clone) ; vide en série. */
export function consignePorts(env: NodeJS.ProcessEnv = process.env): string {
  const p = env[VARIABLE_PORTS];
  return p ? `\n\nPorts : d'autres bancs tournent en même temps sur cette machine. Tout serveur que tu lances (application, API, ng serve, vite, serveur de test) écoute sur un port de la plage ${p} (variable ${VARIABLE_PORTS}), jamais sur son port par défaut ni sur celui d'une consigne ; arrête-le avant de finir.\n` : '';
}
