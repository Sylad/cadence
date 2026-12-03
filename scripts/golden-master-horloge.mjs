// Horloge figée des cas du golden master (L1032), chargée par NODE_OPTIONS=--import dans chaque processus node d'un cas (hooks git compris).
// `new Date()` et `Date.now()` rendent GOLDEN_INSTANT, à la milliseconde, pendant toute la première minute du processus : c'est le délai d'un cas
// (DELAI_CAS de scripts/golden-master.mjs), donc tout instant écrit par un cas est exact et se compare sans masque (une échéance décalée d'une
// seconde est un écart). Passé la minute, l'horloge avance par minutes entières : une attente bornée par l'horloge finit encore.
// GOLDEN_PAS (ms) remplace la minute : seul le test de cette horloge s'en sert.
const fige = Date.parse(process.env.GOLDEN_INSTANT ?? '');
if (Number.isFinite(fige)) {
  const Reelle = Date;
  const depart = Reelle.now();
  const pas = Number(process.env.GOLDEN_PAS) || 60_000;
  const maintenant = () => fige + Math.floor((Reelle.now() - depart) / pas) * pas;
  class DateFigee extends Reelle {
    constructor(...args) {
      if (args.length === 0) super(maintenant());
      else super(...args);
    }
    static now() {
      return maintenant();
    }
  }
  globalThis.Date = DateFigee;
}
