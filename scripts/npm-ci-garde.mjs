// Le garde d'un `npm ci` joué par la porte, le lancement ou la reprise d'un run (scripts/environnement-porte.mjs, npmCi) : `node npm-ci-garde.mjs
// <pid du lanceur> <marque> [commande…]`, dans le dossier à installer (L1377 : `commande`, celle de porte.gate.install ; absente, `npm ci`).
// Le lanceur attend dans spawnSync, boucle d'événements bloquée : il ne voit aucun signal.
// Le garde, lui, les voit (revue du 11-12, L1061) :
// - Ctrl-C (SIGINT au groupe du lanceur, dont le garde) : npm l'attrape pendant le script d'installation d'une dépendance, écrit « npm error signal
//   SIGINT » et sort en code 1, sans signal (mesuré) ; lu sur le seul code de npm, c'était « npm ci a échoué » et, avec CADENCE_PORTE_ENV=jouer, la
//   session payante partait malgré l'arrêt demandé. Le garde rend 130 (SIGINT) ou 143 (SIGTERM, SIGHUP) dès qu'il a reçu le signal, quoi qu'en dise npm.
// - le lanceur tué seul (kill <pid>, kill -9) : npm continuait d'écrire dans le dossier, et la reprise suivante remettait node_modules en place sous
//   lui puis lançait un second npm ci. Le garde voit son parent changer et tue le groupe de npm.
// npm a son propre groupe (detached) : le garde lui passe les signaux et peut l'arrêter entier, scripts d'installation compris. La marque (pid du
// garde, hors du dossier) dit à qui arrive ensuite qu'un npm ci s'arrête encore ici (attendreLesGardes). JavaScript sans dépendance.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { noterEcrits } from './fichiers-suivis.mjs';

/** Ce que npm a pour finir après un signal passé, avant d'être tué. */
const GRACE_MS = 5000;
/** L'écart entre deux regards sur le parent. */
const REGARD_MS = 50;

const [lanceur, marque, ...donnee] = process.argv.slice(2);
const [bin, ...args] = donnee.length ? donnee : ['npm', 'ci'];
let npm = null, recu = null;

const auGroupe = (s) => { try { process.kill(-npm.pid, s); } catch { /* npm et les siens sont finis */ } };
/** Le code d'une interruption demandée. */
const interrompu = () => (recu === 'SIGINT' ? 130 : 143);
/** La marque n'est retirée que si elle est encore celle de ce garde (un autre garde du même dossier a pu écrire la sienne). */
const finir = (code) => {
  // L1377 : ce que porte.gate.install laisse des fichiers suivis, noté avant de rendre la marque : une reprise ne remettra au commit que cela
  try { if (donnee.length) noterEcrits(process.cwd()); } catch { /* pas de note : la reprise garde tout et le dit */ }
  try { if (readFileSync(marque, 'utf8') === String(process.pid)) rmSync(marque, { force: true }); } catch { /* pas de marque */ }
  process.exit(code);
};

// L1301 : les signaux d'abord, puis la marque, puis npm. Posés après, un signal reçu entre-temps tuait le garde par sa disposition par défaut : ni
// 130 ni 143, la marque restée et npm orphelin (vécu en CI le 30-12).
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(s, () => {
    const premier = !recu;
    recu ??= s;
    if (!npm) return; // lu plus bas, avant de lancer npm
    if (premier) setTimeout(() => auGroupe('SIGKILL'), GRACE_MS);
    auGroupe(s === 'SIGHUP' ? 'SIGTERM' : s);
  });
}

if (marque) writeFileSync(marque, String(process.pid));
await new Promise((r) => { setImmediate(r); }); // un signal déjà reçu n'est remis à son écouteur qu'au tour de boucle suivant
if (recu) finir(interrompu());

npm = spawn(bin, args, { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
npm.on('error', (e) => {
  process.stderr.write(`${bin} ${args[0]} n'a pas pu être lancé : ${e.message}\n`);
  setImmediate(() => finir(recu ? interrompu() : 127)); // L1318 : un signal reçu pendant le lancement n'est lu, lui aussi, qu'au tour suivant
});
npm.on('exit', (code, signal) => {
  if (recu || donnee.length) auGroupe('SIGKILL'); // un script d'installation resté derrière npm ; L1377 : rien de porte.gate.install ne tourne plus pendant la porte
  finir(recu ? interrompu() : signal ? 128 + (constants.signals[signal] ?? 0) : code ?? 1);
});

// Le lanceur mort (son pid n'est plus le parent) : personne ne lira ce npm ci, il ne doit plus rien écrire.
setInterval(() => {
  if (process.ppid === Number(lanceur)) return;
  auGroupe('SIGKILL');
  finir(137);
}, REGARD_MS);
