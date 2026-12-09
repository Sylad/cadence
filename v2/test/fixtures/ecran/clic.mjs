// L993 : étapes jouées avant la capture (--etapes) : note la largeur et le titre de la page chargée dans le fichier ECRAN_TRACE du test.
import { appendFileSync } from 'node:fs';

export default async (page, { largeur }) => { appendFileSync(process.env.ECRAN_TRACE, `${largeur} ${await page.title()}\n`); };
