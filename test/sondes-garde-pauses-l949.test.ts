// L949 : rouge intermittent de la sonde L778 (porte de L865, 29-11) : « petit-fils-clic.wt-debut=CONSTRUIT », un Worker imbriqué qui démarre avec
// WebSocketStream coupé mais WebTransport en place. Le prélude de la garde avait tourné à l'attache (WebTransport n'existe pas encore dans le
// worker : il n'est posé qu'au chargement de son script, vu en navigateur réel), mais pas avant le script : la garde retirait son arrêt à la
// PREMIÈRE pause venue, et reprenait sans rejeu une pause d'une autre raison. Ici, le protocole de pauses joué contre une connexion CDP simulée.
import { describe, expect, it } from 'vitest';
import { gardeSur, PRELUDE_WORKER, type EnvoiCdp } from '../scripts/sondes-garde.mjs';

const URL_WORKER = 'http://127.0.0.1:1/w.js?petit-fils-clic';
const S = 'SESSION-WORKER';

function garde() {
  const envois: string[] = [];
  const envoyer: EnvoiCdp = async (method, params = {}, sessionId) => {
    const prelude = method === 'Runtime.evaluate' && params.expression === PRELUDE_WORKER;
    envois.push(`${sessionId === S ? '' : `${sessionId ?? 'navigateur'} `}${prelude ? 'prélude' : method}`);
    return method === 'Debugger.setInstrumentationBreakpoint' ? { breakpointId: 'arret' } : {};
  };
  const g = gardeSur({ envoyer });
  const attendre = () => new Promise((ok) => setTimeout(ok, 0));
  const pause = async (reason: string, data: Record<string, unknown>) => {
    envois.length = 0;
    g.evenement({ method: 'Debugger.paused', sessionId: S, params: { reason, data } });
    await attendre();
    return [...envois];
  };
  const attacher = async () => {
    g.evenement({ method: 'Target.attachedToTarget', params: { sessionId: S, waitingForDebugger: true, targetInfo: { type: 'worker', url: URL_WORKER } } });
    await attendre();
    return [...envois];
  };
  return { g, pause, attacher };
}

const DECISIVE = ['prélude', 'Debugger.removeBreakpoint', 'Debugger.resume', 'Debugger.disable'];

describe('L949 — la garde d\'un worker ne retire son arrêt qu\'avant le script du worker', () => {
  it('à l\'attache : prélude, arrêt avant script posé, puis seulement le worker repart', async () => {
    const { attacher } = garde();
    expect(await attacher()).toEqual(['Runtime.addBinding', 'prélude', 'Debugger.enable', 'Debugger.setInstrumentationBreakpoint', 'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger']);
  });

  it('un script étranger joué avant le sien (évaluation) : prélude rejoué, l\'arrêt reste ; avant son script : prélude, arrêt retiré', async () => {
    const { attacher, pause } = garde();
    await attacher();
    // avant L949 : ['prélude', 'Debugger.removeBreakpoint', 'Debugger.resume', 'Debugger.disable'], et son script partait sans rejeu
    expect(await pause('instrumentation', { scriptId: '5', url: '' })).toEqual(['prélude', 'Debugger.resume']);
    expect(await pause('instrumentation', { scriptId: '6', url: URL_WORKER })).toEqual(DECISIVE);
  });

  it('une pause « ambiguous » (instrumentation et une autre raison au même instant) rejoue le prélude au lieu de repartir sans lui', async () => {
    const { attacher, pause } = garde();
    await attacher();
    // avant L949 : ['Debugger.resume'] seul : WebTransport, posé juste avant, restait en place
    expect(await pause('ambiguous', { reasons: [{ reason: 'other' }, { reason: 'instrumentation', auxData: { scriptId: '5', url: URL_WORKER } }] })).toEqual(DECISIVE);
  });

  it('une pause d\'une autre raison avant son script rejoue aussi le prélude, et garde l\'arrêt', async () => {
    const { attacher, pause } = garde();
    await attacher();
    expect(await pause('other', {})).toEqual(['prélude', 'Debugger.resume']);
    expect(await pause('instrumentation', { scriptId: '7', url: URL_WORKER })).toEqual(DECISIVE);
  });

  it('une fois l\'arrêt retiré, une pause (un `debugger;` de l\'app) repart sans rien rejouer', async () => {
    const { attacher, pause } = garde();
    await attacher();
    await pause('instrumentation', { scriptId: '5', url: URL_WORKER });
    expect(await pause('other', {})).toEqual(['Debugger.resume']);
  });
});
