// Horloge figée des cas du golden master (L1032), chargée par NODE_OPTIONS=--import dans chaque processus node d'un cas (hooks git compris).
// `new Date()` et `Date.now()` rendent GOLDEN_INSTANT, à la milliseconde, pendant tout le premier pas du processus : GOLDEN_PAS (ms), que
// scripts/golden-master.mjs fixe à PAS_HORLOGE, dix fois le délai d'un cas (DELAI_CAS) ; sans GOLDEN_PAS, PAS_DEFAUT, le même. Un cas tué à son
// délai n'a donc jamais vu l'horloge bouger : tout instant écrit par un cas est exact et se compare sans masque (une échéance décalée d'une seconde
// est un écart). Passé un pas, l'horloge avance par pas entiers : une attente bornée par l'horloge finit encore.
export const PAS_DEFAUT = 600_000;
const fige = Date.parse(process.env.GOLDEN_INSTANT ?? '');
if (Number.isFinite(fige)) {
  const Reelle = Date;
  const depart = Reelle.now();
  const pas = Number(process.env.GOLDEN_PAS) || PAS_DEFAUT;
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
