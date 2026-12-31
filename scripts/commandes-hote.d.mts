/** L897 : une commande refusée dans une session de cadence run — par motif (pkill, killall, pgrep|pidof → kill), vers un groupe (kill 0, -1, -<pgid>),
 * ou qui change l'hôte (sudo, systemctl start…, systemd-analyze --user). */
export interface Refus { commande: string; raison: 'motif' | 'groupe' | 'hote' }
export function commandeRefusee(texte: string): Refus | null;
export function messageRefus(r: Refus, texte?: string): string;
/** Les appels d'outil d'une ligne de flux ou de transcription, hors sous-agent d'un flux. */
export function appelsOutil(e: unknown): { type: 'tool_use'; id: string; name: string; input?: Record<string, unknown> }[];
/** La dernière commande Bash d'un flux stream-json quand elle a pu tuer la session (kill, pkill, killall…), sinon null. */
export function commandeTueuse(flux: string): string | null;
/** cadence run : pose `e.tuee_par` quand la session s'est arrêtée avant son result sur sa propre commande, le retire sinon ; `dire` reçoit la cause. */
export function noterTueuse(e: { tuee_par?: string }, arretee: unknown, flux: string, dire: (texte: string) => void): void;
/** La note de --liste d'un run en echec dont la session s'est tuée elle-même ; '' sinon. */
export function noteTueuse(e: { id: string; tuee_par?: string }, vu: string): string;
