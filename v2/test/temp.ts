import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

// Dossiers temporaires des tests v2, supprimés à la fin du fichier de test (droits rendus : réglages des bras en lecture seule).
// La suite de cadence échoue sur tout dossier laissé dans sa racine temporaire (test/global-setup.ts).
const crees: string[] = [], rediriges: Record<string, string | undefined>[] = [];
/** Ce que fait la fin du fichier de test : TMPDIR, TEMP et TMP rendus (redirigerTmp), puis chaque dossier créé supprimé. */
export function nettoyerTemp(): void {
  for (const avant of rediriges.splice(0).reverse()) for (const [n, v] of Object.entries(avant)) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
  for (const d of crees.splice(0)) {
    if (!existsSync(d)) continue; // créé sous un dossier redirigé déjà supprimé avec lui
    try { execFileSync('chmod', ['-R', 'u+rwx', d]); } catch { /* déjà parti */ }
    rmSync(d, { recursive: true, force: true });
  }
}
afterAll(nettoyerTemp);
export function dossierTemp(prefixe: string): string {
  const d = mkdtempSync(join(tmpdir(), prefixe));
  crees.push(d);
  return d;
}

/** Revue L1086 : TMPDIR, TEMP et TMP du fichier de test pointent sur un dossierTemp() à lui (ce qu'un Chromium lancé par le test y écrit — profils,
 *  artefacts Playwright — part avec lui), et reprennent leur valeur à la fin du fichier, absente comprise. Vaut dans les deux configs : ce module
 *  nettoie lui-même, sans le setup de la suite racine (test/setup-env.ts), que v2/vitest.config.ts ne charge pas. */
export function redirigerTmp(prefixe: string): string {
  const d = dossierTemp(prefixe), avant: Record<string, string | undefined> = {};
  for (const n of ['TMPDIR', 'TEMP', 'TMP']) { avant[n] = process.env[n]; process.env[n] = d; }
  rediriges.push(avant);
  return d;
}
