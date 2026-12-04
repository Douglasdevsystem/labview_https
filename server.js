import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(root, '.env.local') });
dotenv.config({ path: path.join(root, '.env') });
const port = Number(process.env.PORT || 3000);
const production = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(payload));
}

function serveProductionFile(response, pathname) {
  const dist = path.resolve(root, 'dist');
  const requested = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const file = path.resolve(dist, `.${requested}`);
  if (file !== dist && !file.startsWith(`${dist}${path.sep}`)) {
    response.writeHead(400).end('Caminho inválido');
    return;
  }
  fs.readFile(file, (error, content) => {
    if (error) {
      response.writeHead(404).end('Não encontrado');
      return;
    }
    response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream' });
    response.end(content);
  });
}

const vite = production ? null : await createViteServer({
  configFile: path.join(root, 'vite.config.js'),
  server: { middlewareMode: true },
  appType: 'spa',
});

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    sendJson(response, 404, { error: 'Rota não encontrada.' });
    return;
  }
  if (production) {
    serveProductionFile(response, url.pathname);
  } else {
    vite.middlewares(request, response, (error) => {
      if (error) {
        response.writeHead(500).end('Erro interno do servidor.');
        vite.ssrFixStacktrace(error);
        console.error(error);
      }
    });
  }
});

server.listen(port, () => {
  console.log(`Supervisório disponível em http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    server.close();
    if (vite) await vite.close();
  });
}
