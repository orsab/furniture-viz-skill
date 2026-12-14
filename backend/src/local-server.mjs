import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createDynamoStore, createFileStore, createMemoryStore } from './db.mjs';
import { createApp } from './router.mjs';

try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {
  // Optional .env file
}

const port = Number(process.env.PORT || 4100);
const defaultLocalDbPath = fileURLToPath(new URL('../.local-db.json', import.meta.url));
const localDbMode = process.env.LOCAL_MEMORY_DB;
const store = (localDbMode === 'memory' || process.env.LOCAL_DB_FILE === 'none')
  ? createMemoryStore()
  : (localDbMode === '1' || process.env.LOCAL_DB_FILE)
      ? createFileStore(process.env.LOCAL_DB_FILE || defaultLocalDbPath)
      : createDynamoStore({ AWS_PROFILE: process.env.AWS_PROFILE || 'finwise', ...process.env });

const app = createApp({ store });

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const rawBody = Buffer.concat(chunks).toString('utf8');
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const query = Object.fromEntries(url.searchParams.entries());
  const out = await app.handleRequest({
    method: req.method,
    path: url.pathname,
    query,
    headers: req.headers,
    body: rawBody
  });
  res.writeHead(out.statusCode || 200, out.headers || {});
  res.end(out.body || '');
});

server.listen(port, () => {
  const storeDesc = store.filePath ? `${store.kind} (${store.filePath})` : store.kind;
  console.log(`Furniture Visualizer backend (${storeDesc}) listening on http://localhost:${port}`);
  console.log(`Admin Portal: http://localhost:${port}/admin`);
});
