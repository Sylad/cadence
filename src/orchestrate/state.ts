// L854 (retrait des vagues R5) : l'état des vagues (son dossier, son magasin, WaveState, LotState) est retiré de src/ ; reste la décision d'une revue
// sur un constat, que lisent cadence perf et cadence corrections. Les types de vague servent encore de montage aux tests : test/etat-de-vague.ts.
/** Décision d'une revue sur un constat : compté, écarté comme majeur « inchangé » (L622), ou écarté comme attente hors règle de la sonde (L625). */
export type DecisionConstat = 'compte' | 'ecarte-inchange' | 'ecarte-hors-regle' | 'ecarte-deja-note';
