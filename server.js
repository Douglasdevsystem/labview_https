import crypto from 'node:crypto';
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
const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const sessions = new Map();
const cookieName = 'supervisorio_session';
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

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4096) {
        reject(new Error('Requisição muito grande.'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    request.on('error', reject);
  });
}

function getCookie(request, name) {
  const cookies = request.headers.cookie || '';
  const match = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
}

function isValidSession(request) {
  const token = getCookie(request, cookieName);
  const expiresAt = sessions.get(token);
  if (!token || !expiresAt) return false;
  if (expiresAt < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function cookie(value, maxAge) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${cookieName}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

async function handleApi(request, response, pathname) {
  if (pathname === '/api/login' && request.method === 'POST') {
    if (!process.env.SUPERVISOR_USER || !process.env.SUPERVISOR_PASSWORD) {
      sendJson(response, 503, { error: 'Credenciais do supervisório não configuradas no servidor.' });
      return true;
    }
    try {
      const body = await readJson(request);
      const username = Buffer.from(String(body.username || ''));
      const password = Buffer.from(String(body.password || ''));
      const expectedUsername = Buffer.from(process.env.SUPERVISOR_USER);
      const expectedPassword = Buffer.from(process.env.SUPERVISOR_PASSWORD);
      const userMatches = username.length === expectedUsername.length && crypto.timingSafeEqual(username, expectedUsername);
      const passwordMatches = password.length === expectedPassword.length && crypto.timingSafeEqual(password, expectedPassword);
      if (!userMatches || !passwordMatches) {
        sendJson(response, 401, { error: 'Login ou senha incorretos.' });
        return true;
      }
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + sessionLifetimeMs);
      sendJson(response, 200, { ok: true }, { 'Set-Cookie': cookie(token, sessionLifetimeMs / 1000) });
    } catch (error) {
      sendJson(response, 400, { error: error.message || 'Não foi possível processar o login.' });
    }
    return true;
  }

  if (pathname === '/api/session' && request.method === 'GET') {
    const authenticated = isValidSession(request);
    sendJson(response, authenticated ? 200 : 401, { authenticated });
    return true;
  }

  if (pathname === '/api/logout' && request.method === 'POST') {
    sessions.delete(getCookie(request, cookieName));
    sendJson(response, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    return true;
  }
  return false;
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
  if (await handleApi(request, response, url.pathname)) return;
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
