// L709 : charge les sources TypeScript de v2 sans build, pour un test qui lance cadence dans un vrai processus (node --import ts.mjs) :
// un import relatif « x.js » absent pointe sur « x.ts », dont Node efface les types.
// L1301 : la porte jouée par ce processus ne dit rien de l'horloge de la machine (test/horloge-stable.mjs).
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { moduleStable } from '../../../test/horloge-stable.mjs';

const HORLOGE = new URL('../../../scripts/horloge-machine.mjs', import.meta.url).href;
const HORLOGE_STABLE = `data:text/javascript,${encodeURIComponent(moduleStable(HORLOGE, new URL('../../../test/horloge-stable.mjs', import.meta.url).href))}`;

registerHooks({
  resolve(spec, ctx, suite) {
    if (/^\.\.?\//.test(spec) && spec.endsWith('.js') && ctx.parentURL) {
      const ts = new URL(spec.replace(/\.js$/, '.ts'), ctx.parentURL);
      if (!existsSync(fileURLToPath(new URL(spec, ctx.parentURL))) && existsSync(fileURLToPath(ts))) return suite(ts.href, ctx);
    }
    const vu = suite(spec, ctx);
    return vu.url === HORLOGE && ctx.parentURL !== HORLOGE_STABLE ? suite(HORLOGE_STABLE, ctx) : vu;
  },
});
