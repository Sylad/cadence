// L1086 (revue) : étapes qui ferment, la première fois, le Chrome joint par CDP (globalThis.__fermerChrome, posé par le test) : le lien tombe pendant la capture.
export default async () => { const f = globalThis.__fermerChrome; globalThis.__fermerChrome = undefined; if (f) await f(); };
