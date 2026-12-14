import fs from 'node:fs';
import path from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand
} from '@aws-sdk/lib-dynamodb';
import { fromIni } from '@aws-sdk/credential-providers';

export function createDynamoStore(env = process.env) {
  const region = env.AWS_REGION || env.AWS_DEFAULT_REGION || 'us-east-1';
  const runningInLambda = Boolean(env.AWS_LAMBDA_FUNCTION_NAME);
  const clientConfig = { region };
  if (!runningInLambda && env.AWS_PROFILE) {
    clientConfig.credentials = fromIni({ profile: env.AWS_PROFILE });
  }
  const raw = new DynamoDBClient(clientConfig);
  const ddb = DynamoDBDocumentClient.from(raw, {
    marshallOptions: { removeUndefinedValues: true }
  });

  const tables = {
    users: env.USERS_TABLE || 'furniture-visualizer-backend-dev-users',
    tokens: env.TOKENS_TABLE || 'furniture-visualizer-backend-dev-tokens',
    logs: env.LOGS_TABLE || 'furniture-visualizer-backend-dev-logs',
    config: env.CONFIG_TABLE || 'furniture-visualizer-backend-dev-config',
    mediaJobs: env.MEDIA_JOBS_TABLE || 'furniture-visualizer-backend-dev-media-jobs'
  };

  async function buildUpdateParams(key, patch) {
    const names = {};
    const values = {};
    const sets = [];
    let i = 0;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      const nk = `#k${i}`;
      const vk = `:v${i}`;
      names[nk] = k;
      values[vk] = v;
      sets.push(`${nk} = ${vk}`);
      i++;
    }
    return {
      Key: key,
      UpdateExpression: `SET ${sets.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ReturnValues: 'ALL_NEW'
    };
  }

  return {
    kind: 'dynamodb',
    tables,

    async getUserById(userId) {
      const res = await ddb.send(new GetCommand({ TableName: tables.users, Key: { userId } }));
      return res.Item || null;
    },

    async getUserByEmail(email) {
      const normalized = String(email || '').trim().toLowerCase();
      if (!normalized) return null;
      const res = await ddb.send(new QueryCommand({
        TableName: tables.users,
        IndexName: 'EmailIndex',
        KeyConditionExpression: '#e = :e',
        ExpressionAttributeNames: { '#e': 'email' },
        ExpressionAttributeValues: { ':e': normalized },
        Limit: 1
      }));
      return res.Items?.[0] || null;
    },

    async putUser(user) {
      await ddb.send(new PutCommand({ TableName: tables.users, Item: user }));
      return user;
    },

    async updateUser(userId, patch) {
      const params = await buildUpdateParams({ userId }, patch);
      const res = await ddb.send(new UpdateCommand({ TableName: tables.users, ...params }));
      return res.Attributes;
    },

    async countUsers() {
      const res = await ddb.send(new ScanCommand({ TableName: tables.users, Select: 'COUNT' }));
      return res.Count || 0;
    },

    async listUsers(limit = 200) {
      const res = await ddb.send(new ScanCommand({ TableName: tables.users, Limit: limit }));
      return (res.Items || []).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },

    async putToken(tokenRecord) {
      await ddb.send(new PutCommand({ TableName: tables.tokens, Item: tokenRecord }));
      return tokenRecord;
    },

    async getTokenByHash(tokenHash) {
      const res = await ddb.send(new GetCommand({ TableName: tables.tokens, Key: { tokenHash } }));
      return res.Item || null;
    },

    async listTokensByUser(userId) {
      const res = await ddb.send(new QueryCommand({
        TableName: tables.tokens,
        IndexName: 'UserTokensIndex',
        KeyConditionExpression: '#u = :u',
        ExpressionAttributeNames: { '#u': 'userId' },
        ExpressionAttributeValues: { ':u': userId }
      }));
      return (res.Items || []).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },

    async touchToken(tokenHash, lastUsedAt) {
      await ddb.send(new UpdateCommand({
        TableName: tables.tokens,
        Key: { tokenHash },
        UpdateExpression: 'SET #lu = :lu',
        ExpressionAttributeNames: { '#lu': 'lastUsedAt' },
        ExpressionAttributeValues: { ':lu': lastUsedAt }
      }));
    },

    async revokeToken(tokenId, userId, revokedAt) {
      const list = await this.listTokensByUser(userId);
      const match = list.find(t => t.tokenId === tokenId);
      if (!match) return null;
      const res = await ddb.send(new UpdateCommand({
        TableName: tables.tokens,
        Key: { tokenHash: match.tokenHash },
        UpdateExpression: 'SET #r = :r',
        ExpressionAttributeNames: { '#r': 'revokedAt' },
        ExpressionAttributeValues: { ':r': revokedAt },
        ReturnValues: 'ALL_NEW'
      }));
      return res.Attributes;
    },

    async putLog(entry) {
      const item = { ...entry, gsiPk: 'ALL' };
      await ddb.send(new PutCommand({ TableName: tables.logs, Item: item }));
      return item;
    },

    async listLogsByUser(userId, limit = 100) {
      const res = await ddb.send(new QueryCommand({
        TableName: tables.logs,
        KeyConditionExpression: '#u = :u',
        ExpressionAttributeNames: { '#u': 'userId' },
        ExpressionAttributeValues: { ':u': userId },
        ScanIndexForward: false,
        Limit: limit
      }));
      return res.Items || [];
    },

    async listAllLogs(limit = 200) {
      const res = await ddb.send(new QueryCommand({
        TableName: tables.logs,
        IndexName: 'AllLogsIndex',
        KeyConditionExpression: '#g = :g',
        ExpressionAttributeNames: { '#g': 'gsiPk' },
        ExpressionAttributeValues: { ':g': 'ALL' },
        ScanIndexForward: false,
        Limit: limit
      }));
      return res.Items || [];
    },

    async getConfig(configKey) {
      const res = await ddb.send(new GetCommand({ TableName: tables.config, Key: { configKey } }));
      return res.Item || null;
    },

    async putConfig(configKey, data) {
      const item = { ...data, configKey };
      await ddb.send(new PutCommand({ TableName: tables.config, Item: item }));
      return item;
    },

    async putMediaJob(job) {
      await ddb.send(new PutCommand({ TableName: tables.mediaJobs, Item: job }));
      return job;
    },

    async getMediaJob(userId, jobId) {
      const res = await ddb.send(new GetCommand({ TableName: tables.mediaJobs, Key: { userId, jobId } }));
      return res.Item || null;
    },

    async getMediaJobById(jobId) {
      const res = await ddb.send(new QueryCommand({
        TableName: tables.mediaJobs,
        IndexName: 'JobIdIndex',
        KeyConditionExpression: '#j = :j',
        ExpressionAttributeNames: { '#j': 'jobId' },
        ExpressionAttributeValues: { ':j': jobId },
        Limit: 1
      }));
      return res.Items?.[0] || null;
    },

    async updateMediaJob(userId, jobId, patch) {
      const params = await buildUpdateParams({ userId, jobId }, patch);
      const res = await ddb.send(new UpdateCommand({ TableName: tables.mediaJobs, ...params }));
      return res.Attributes;
    },

    async listMediaJobsByUser(userId, limit = 100) {
      const res = await ddb.send(new QueryCommand({
        TableName: tables.mediaJobs,
        KeyConditionExpression: '#u = :u',
        ExpressionAttributeNames: { '#u': 'userId' },
        ExpressionAttributeValues: { ':u': userId },
        Limit: limit
      }));
      return (res.Items || []).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },

    async listAllMediaJobs(limit = 100) {
      const res = await ddb.send(new ScanCommand({ TableName: tables.mediaJobs, Limit: Math.max(limit * 2, 200) }));
      return (res.Items || [])
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit);
    }
  };
}

/**
 * In-memory DynamoDB-compatible store for fast offline tests and local dev,
 * with optional atomic JSON file persistence (`persistPath` / `createFileStore`).
 */
export function createMemoryStore({ persistPath = null } = {}) {
  const users = new Map();
  const emailIdx = new Map();
  const tokens = new Map();
  const logs = new Map();
  const configs = new Map();
  const mediaJobs = new Map();

  const resolvedPath = persistPath ? path.resolve(String(persistPath)) : null;
  const clone = obj => (obj === undefined ? undefined : structuredClone(obj));

  if (resolvedPath && fs.existsSync(resolvedPath)) {
    const raw = fs.readFileSync(resolvedPath, 'utf8').trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      for (const u of parsed.users || []) {
        if (!u?.userId) continue;
        users.set(u.userId, u);
        if (u.email) emailIdx.set(String(u.email).trim().toLowerCase(), u.userId);
      }
      for (const t of parsed.tokens || []) {
        if (t?.tokenHash) tokens.set(t.tokenHash, t);
      }
      for (const l of parsed.logs || []) {
        if (!l?.userId) continue;
        const list = logs.get(l.userId) || [];
        list.push(l);
        logs.set(l.userId, list);
      }
      for (const c of parsed.configs || []) {
        if (c?.configKey) configs.set(c.configKey, c);
      }
      for (const j of parsed.mediaJobs || []) {
        if (j?.userId && j?.jobId) mediaJobs.set(`${j.userId}::${j.jobId}`, j);
      }
    }
  }

  function flush() {
    if (!resolvedPath) return;
    const allLogs = [];
    for (const list of logs.values()) allLogs.push(...list);
    const snapshot = {
      version: 1,
      updatedAt: new Date().toISOString(),
      users: [...users.values()],
      tokens: [...tokens.values()],
      logs: allLogs,
      configs: [...configs.values()],
      mediaJobs: [...mediaJobs.values()]
    };
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    const tmpPath = `${resolvedPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, resolvedPath);
  }

  return {
    kind: resolvedPath ? 'file' : 'memory',
    filePath: resolvedPath,

    async getUserById(userId) {
      return clone(users.get(userId)) || null;
    },

    async getUserByEmail(email) {
      const normalized = String(email || '').trim().toLowerCase();
      const id = emailIdx.get(normalized);
      return id ? clone(users.get(id)) || null : null;
    },

    async putUser(user) {
      const copy = clone(user);
      users.set(copy.userId, copy);
      emailIdx.set(String(copy.email || '').trim().toLowerCase(), copy.userId);
      flush();
      return clone(copy);
    },

    async updateUser(userId, patch) {
      const cur = users.get(userId);
      if (!cur) return null;
      const prevEmail = String(cur.email || '').trim().toLowerCase();
      const next = { ...cur, ...clone(patch) };
      users.set(userId, next);
      const nextEmail = String(next.email || '').trim().toLowerCase();
      if (prevEmail && prevEmail !== nextEmail) emailIdx.delete(prevEmail);
      if (nextEmail) emailIdx.set(nextEmail, userId);
      flush();
      return clone(next);
    },

    async countUsers() {
      return users.size;
    },

    async listUsers(limit = 200) {
      return [...users.values()]
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit)
        .map(clone);
    },

    async putToken(tokenRecord) {
      const copy = clone(tokenRecord);
      tokens.set(copy.tokenHash, copy);
      flush();
      return clone(copy);
    },

    async getTokenByHash(tokenHash) {
      return clone(tokens.get(tokenHash)) || null;
    },

    async listTokensByUser(userId) {
      return [...tokens.values()]
        .filter(t => t.userId === userId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .map(clone);
    },

    async touchToken(tokenHash, lastUsedAt) {
      const t = tokens.get(tokenHash);
      if (t) {
        t.lastUsedAt = lastUsedAt;
        flush();
      }
    },

    async revokeToken(tokenId, userId, revokedAt) {
      for (const t of tokens.values()) {
        if (t.tokenId === tokenId && t.userId === userId) {
          t.revokedAt = revokedAt;
          flush();
          return clone(t);
        }
      }
      return null;
    },

    async putLog(entry) {
      const copy = { ...clone(entry), gsiPk: 'ALL' };
      const list = logs.get(copy.userId) || [];
      list.push(copy);
      logs.set(copy.userId, list);
      flush();
      return clone(copy);
    },

    async listLogsByUser(userId, limit = 100) {
      return (logs.get(userId) || [])
        .slice()
        .sort((a, b) => String(b.logKey || '').localeCompare(String(a.logKey || '')))
        .slice(0, limit)
        .map(clone);
    },

    async listAllLogs(limit = 200) {
      const all = [];
      for (const list of logs.values()) all.push(...list);
      return all
        .sort((a, b) => String(b.logKey || '').localeCompare(String(a.logKey || '')))
        .slice(0, limit)
        .map(clone);
    },

    async getConfig(configKey) {
      return clone(configs.get(configKey)) || null;
    },

    async putConfig(configKey, data) {
      const copy = { ...clone(data), configKey };
      configs.set(configKey, copy);
      flush();
      return clone(copy);
    },

    async putMediaJob(job) {
      const copy = clone(job);
      mediaJobs.set(`${copy.userId}::${copy.jobId}`, copy);
      flush();
      return clone(copy);
    },

    async getMediaJob(userId, jobId) {
      return clone(mediaJobs.get(`${userId}::${jobId}`)) || null;
    },

    async getMediaJobById(jobId) {
      for (const j of mediaJobs.values()) {
        if (j.jobId === jobId) return clone(j);
      }
      return null;
    },

    async updateMediaJob(userId, jobId, patch) {
      const k = `${userId}::${jobId}`;
      const cur = mediaJobs.get(k);
      if (!cur) return null;
      const next = { ...cur, ...clone(patch) };
      mediaJobs.set(k, next);
      flush();
      return clone(next);
    },

    async listMediaJobsByUser(userId, limit = 100) {
      return [...mediaJobs.values()]
        .filter(j => j.userId === userId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit)
        .map(clone);
    },

    async listAllMediaJobs(limit = 100) {
      return [...mediaJobs.values()]
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit)
        .map(clone);
    }
  };
}

export function createFileStore(filePath) {
  return createMemoryStore({ persistPath: filePath });
}
