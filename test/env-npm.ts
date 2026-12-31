// L1200 (revue) : l'environnement d'un vrai npm dans un test. Les réglages de qui lance la suite changent ce que npm installe (ignore-scripts, include,
// omit, install-links, os, lockfile-version, lus dans les variables npm_config_* et les npmrc ; NODE_ENV=production vaut omit=dev) : ils sont écartés.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Des réglages qui, hérités, font échouer les tests d'un vrai npm : posés pendant ces tests, ils prouvent qu'envNpm les écarte. `os` : un autre système. */
export const reglagesHostiles = (os: string) => ({ npm_config_ignore_scripts: 'true', npm_config_include: 'optional', npm_config_install_links: 'true',
  npm_config_lockfile_version: '1', npm_config_os: os, NODE_ENV: 'production' });

/** L'environnement de la suite sans ses réglages npm, hors ligne ; `plus` : ceux que le test veut. Le cache reste : il ne change pas ce qui est installé. */
export function envNpm(plus: Record<string, string> = {}): Record<string, string | undefined> {
  const herites = Object.entries(process.env).filter(([k]) => k !== 'NODE_ENV' && (!/^npm_config_/i.test(k) || k.toLowerCase() === 'npm_config_cache'));
  const absent = (qui: string) => join(tmpdir(), `cadence-npmrc-absent-${qui}`);
  return { ...Object.fromEntries(herites), npm_config_userconfig: absent('utilisateur'), npm_config_globalconfig: absent('global'),
    npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', ...plus };
}
