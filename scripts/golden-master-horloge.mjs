// Horloge figée des cas du golden master (L1032), chargée par NODE_OPTIONS=--import dans chaque processus node d'un cas (hooks git compris).
// `new Date()` et `Date.now()` partent de GOLDEN_INSTANT et avancent avec le temps réel écoulé depuis le lancement du processus : une attente
// bornée par l'horloge finit encore, et une heure affichée à la minute reste celle de l'instant figé tant que le processus dure moins d'une minute.
const fige = Date.parse(process.env.GOLDEN_INSTANT ?? '');
if (Number.isFinite(fige)) {
  const Reelle = Date;
  const depart = Reelle.now();
  const maintenant = () => fige + (Reelle.now() - depart);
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
