// L1349 : la liaison avec le serveur de la salle : ses vues, son signe de vie toutes les 5 s, et la coupure quand plus rien n'arrive depuis 20 s, que la
// connexion soit tombée ou restée ouverte et muette. Page cachée : le flux est fermé, puis rouvert au retour.
const SILENCE_MS = 20_000, REESSAI_MS = 5_000;

/** `vue(v)` à chaque vue ; `vie()` à chaque message, vue comprise ; `coupure()` une fois, quand le silence dure. */
export function suivreLeFlux({ vue, vie, coupure }) {
  let source = null, entendu = Date.now(), essai = Date.now(), coupe = false;
  const recu = () => { entendu = Date.now(); coupe = false; vie(); };
  const fermer = () => { source?.close(); source = null; };
  // adresse relative : la page marche aussi derrière un relais qui lui donne un préfixe
  function ouvrir() {
    fermer();
    essai = Date.now();
    source = new EventSource('../flux');
    source.onmessage = (m) => { const v = JSON.parse(m.data); recu(); vue(v); };
    source.addEventListener('vie', recu);
  }
  setInterval(() => {
    if (!source) return;
    const muet = Date.now() - entendu >= SILENCE_MS;
    if (muet && !coupe) { coupe = true; essai = Date.now(); coupure(); return; }
    // le navigateur réessaie seul une connexion tombée, mais ni un flux ouvert et muet, ni un refus (readyState 2)
    if ((muet || source.readyState === EventSource.CLOSED) && Date.now() - essai >= REESSAI_MS) ouvrir();
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { fermer(); return; }
    entendu = Date.now();
    ouvrir();
  });
  if (!document.hidden) ouvrir();
}
