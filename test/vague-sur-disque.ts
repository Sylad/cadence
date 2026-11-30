// L854 (retrait des vagues R5) : plus rien dans src/ ne lit ni n'écrit `.cadence/runs/<vague>/` (RunStore retiré). Les tests qui prouvent qu'un état de
// vague laissé sur disque n'est plus lu (verify --gate, spec green, pre-push, ressources libres, reseal, lead tour) l'écrivent avec ce montage, au format
// qu'écrivait RunStore : `wave.json` et un `<projet>--<lot>.json` par lot dans le dossier de la vague.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lotSlug, type LotState, type WaveState } from './etat-de-vague.js';

export class VagueSurDisque {
  readonly dir: string;

  constructor(
    readonly launchDir: string,
    readonly id: string,
  ) {
    this.dir = join(launchDir, '.cadence', 'runs', id);
    mkdirSync(this.dir, { recursive: true });
  }

  /** Une vague neuve `id` sous `launchDir` (null si le dossier existe déjà, comme la réservation exacte de RunStore). */
  static reserve(launchDir: string, id: string): VagueSurDisque | null {
    mkdirSync(join(launchDir, '.cadence', 'runs'), { recursive: true });
    try {
      mkdirSync(join(launchDir, '.cadence', 'runs', id));
    } catch {
      return null;
    }
    return new VagueSurDisque(launchDir, id);
  }

  writeWave(w: WaveState): void {
    writeFileSync(join(this.dir, 'wave.json'), `${JSON.stringify(w, null, 2)}\n`);
  }

  writeLot(l: LotState): void {
    writeFileSync(join(this.dir, `${lotSlug(l.project, l.lot)}.json`), `${JSON.stringify(l, null, 2)}\n`);
  }
}
