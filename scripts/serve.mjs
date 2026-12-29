import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export function startStaticServer(options = {}) {
  const root = resolve(options.dir ?? 'dist');
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4173;
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error('静态目录不存在：' + root + '。请先运行 npm run build。');
  }
  const server = createServer((request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Method Not Allowed');
        return;
      }
      const rawPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const relativePath = normalize(rawPath).replace(/^([/\\])+/, '');
      let filePath = resolve(join(root, relativePath));
      if (filePath !== root && !filePath.startsWith(root + sep)) {
        response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Forbidden');
        return;
      }
      if (existsSync(filePath) && statSync(filePath).isDirectory()) filePath = join(filePath, 'index.html');
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Not Found');
        return;
      }
      const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
      response.writeHead(200, {
        'Content-Type': type,
        'Content-Length': statSync(filePath).size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (request.method === 'HEAD') {
        response.end();
        return;
      }
      createReadStream(filePath).pipe(response);
    } catch (error) {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Server Error: ' + (error && error.message ? error.message : 'unknown'));
    }
  });
  return new Promise((resolveStart, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolveStart({ server, host, port: actualPort, url: 'http://' + host + ':' + actualPort });
    });
  });
}

const isCli = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const args = process.argv.slice(2);
  const getArg = (name) => {
    const index = args.indexOf(name);
    return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
  };
  const port = Number(getArg('--port') ?? process.env.PORT ?? 4173);
  const host = getArg('--host') ?? process.env.HOST ?? '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('端口无效：' + port + '（应为 1–65535 的整数）');
    process.exit(1);
  }
  try {
    const { server, url } = await startStaticServer({ dir: 'dist', host, port });
    console.log('月迹本地预览：' + url);
    console.log('按 Ctrl+C 停止。仅本地验收使用，不承担公网 HTTPS。');
    const stop = () => server.close(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  } catch (error) {
    console.error('启动失败：' + (error && error.message ? error.message : error));
    process.exit(1);
  }
}
