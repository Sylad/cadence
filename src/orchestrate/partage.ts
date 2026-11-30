

/** Un fichier de test scellé par un autre lot que le lot risque de toucher, et le fichier d'acceptation qui le scelle. */
export interface SealedRisk {
  fichier: string;
  lot: string;
  acceptation: string;
  /** Le fichier de code cité que ce test importe (L628) ; absent quand le test, ou la fiche, est cité lui-même. */
  via?: string;
}

/** Un fichier que le lot risque de toucher et que touche aussi `avec` (« projet:lot (vague en cours) » ou « projet:lot (worktree conservé) »). */
export interface SharedFile {
  fichier: string;
  avec: string;
}

/** Ce que le précheck de partage a trouvé pour un lot ; absent de l'état quand les deux listes sont vides. */
export interface Partage {
  scelles: SealedRisk[];
  fichiers: SharedFile[];
}
