/**
 * Les arguments d'un `npm pack --dry-run` qui liste le paquet sans le construire (L1000).
 * npm 10 (pacote, lib/dir.js) lance le script `prepare` d'un dossier même sous --ignore-scripts, qui ne couvre que prepack et postpack :
 * chaque `npm pack` des tests recompilait dist/ et v2/dist/ dans le dépôt, et un autre fichier de test qui listait le paquet au même moment
 * lisait un .js à moitié écrit (« npm error code EOF … v2/dist/run/aiguillage.js »). Le seul réglage que pacote lit pour ce script est
 * script-shell : `true` l'exécute sans rien faire. La liste des fichiers n'en dépend pas (« files » de package.json).
 */
export const PACK_SANS_PREPARE = ['pack', '--dry-run', '--ignore-scripts', '--script-shell=true'];
