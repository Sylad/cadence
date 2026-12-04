// La décision d'une revue sur un constat, que lisent cadence perf et cadence corrections.
/** Décision d'une revue sur un constat : compté, écarté comme majeur « inchangé », ou écarté comme attente hors règle de la sonde. */
export type DecisionConstat = 'compte' | 'ecarte-inchange' | 'ecarte-hors-regle' | 'ecarte-deja-note';
