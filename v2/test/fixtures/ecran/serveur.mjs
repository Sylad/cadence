// L993 : l'« app » des tests de la recette d'écran : sert les pages de ce dossier sur le port donné.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

createServer((req, res) => {
  try { const page = readFileSync(join(import.meta.dirname, (req.url === '/' ? '/globe.html' : req.url).replace(/\.\./g, '')));
    res.writeHead(200, { 'content-type': 'text/html' }).end(page); } catch { res.writeHead(404).end('absent'); }
}).listen(Number(process.argv[2]), '127.0.0.1');
