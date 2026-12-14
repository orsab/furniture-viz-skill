import { createDynamoStore, createMemoryStore } from './db.mjs';
import { createApp } from './router.mjs';

let cachedApp = null;

function getApp() {
  if (!cachedApp) {
    const store = process.env.LOCAL_MEMORY_DB === '1'
      ? createMemoryStore()
      : createDynamoStore(process.env);
    cachedApp = createApp({ store });
  }
  return cachedApp;
}

export async function handler(event) {
  const app = getApp();
  const method = event?.requestContext?.http?.method || event?.httpMethod || 'GET';
  const rawPath = event?.rawPath || event?.path || '/';
  const query = event?.queryStringParameters || {};
  const headers = event?.headers || {};
  let body = event?.body ?? '';
  if (event?.isBase64Encoded && typeof body === 'string') {
    body = Buffer.from(body, 'base64').toString('utf8');
  }
  return app.handleRequest({ method, path: rawPath, query, headers, body });
}
