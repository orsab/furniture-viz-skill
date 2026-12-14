#!/usr/bin/env node
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  DEFAULT_LOCAL_API_URL,
  globalAccountPath,
  loginAccount,
  normalizeApiUrl,
  removeAccount,
  resolveAccount,
  saveAccountAtomic,
  signupAccount,
  verifyAccount
} from '../lib/cloud.mjs';

const help = `Connect your installed furniture-visualizer skill to your account.
Usage:
  node tools/connect.mjs --signup --api <url> --email <email> --password <pass> [--name <name>] [--local]
  node tools/connect.mjs --login  --api <url> --email <email> --password <pass> [--local]
  node tools/connect.mjs --google --api <url> [--local]
  node tools/connect.mjs --token <fvs_...> --api <url> [--local]
  node tools/connect.mjs --check
  node tools/connect.mjs --logout

Options:
  --api <url>       Backend URL (default: ${DEFAULT_LOCAL_API_URL} or FURNITURE_VISUALIZER_API)
  --signup          Create a new account and issue a skill token
  --login           Log in with email & password and issue a skill token
  --google          Connect via Gmail / Google OAuth browser flow
  --token <token>   Connect using an existing skill token from the Admin Page
  --email <email>   Account email (for --signup / --login)
  --password <pw>   Account password (for --signup / --login)
  --name <name>     Display / studio name (optional for --signup)
  --local           Store token in ./private/account.json instead of global ~/.config
  --check           Verify active connection against the backend (exit 0 OK, exit 2 missing)
  --logout          Disconnect saved skill token
  -h, --help        Show this help message`;

async function runGoogleFlow(apiUrl) {
  let server;
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { server.close(); } catch {}
      reject(new Error('Timed out waiting for Gmail / Google browser sign-in (120s).'));
    }, 120000);

    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname !== '/callback') {
        res.writeHead(404).end('Not found');
        return;
      }
      const token = u.searchParams.get('token');
      const email = u.searchParams.get('email');
      if (!token) {
        res.writeHead(400, { 'content-type': 'text/html' }).end('<h2>Missing skill token from callback.</h2>');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' }).end('<h2>Skill connected with Gmail! You can close this tab and return to your terminal.</h2>');
      clearTimeout(timer);
      server.close();
      resolve({ token, email });
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const cb = `http://127.0.0.1:${port}/callback`;
      const startUrl = `${apiUrl}/v1/auth/google/start?cli_redirect=${encodeURIComponent(cb)}`;
      console.log('Open this URL in your browser to connect with Gmail:');
      console.log(`  ${startUrl}`);
    });
  });
  return result;
}

async function promptInteractive(defaultApi) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const apiUrl = (await rl.question(`Backend API URL [${defaultApi}]: `)).trim() || defaultApi;
    const mode = ((await rl.question('Mode (signup / login / token) [login]: ')).trim() || 'login').toLowerCase();
    if (mode === 'token') {
      const token = (await rl.question('Paste skill token (fvs_...): ')).trim();
      return { apiUrl, mode, token };
    }
    const email = (await rl.question('Email: ')).trim();
    const password = await rl.question('Password: ');
    const name = mode === 'signup' ? (await rl.question('Studio / user name (optional): ')).trim() : '';
    return { apiUrl, mode, email, password, name };
  } finally {
    rl.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      check: { type: 'boolean' },
      logout: { type: 'boolean' },
      signup: { type: 'boolean' },
      login: { type: 'boolean' },
      google: { type: 'boolean' },
      token: { type: 'string' },
      api: { type: 'string' },
      email: { type: 'string' },
      password: { type: 'string' },
      name: { type: 'string' },
      local: { type: 'boolean' }
    }
  });

  if (values.help) {
    console.log(help);
    return;
  }

  if (values.logout) {
    const n = await removeAccount(process.env, process.cwd());
    console.log(n ? 'Disconnected skill account.' : 'No saved skill account found.');
    return;
  }

  if (values.check) {
    const resolved = await resolveAccount({ cwd: process.cwd(), env: process.env });
    if (!resolved) {
      console.error('Skill account: not connected.');
      console.error('Run one of:');
      console.error('  node tools/connect.mjs --signup --api <backend-url> --email <email> --password <password>');
      console.error('  node tools/connect.mjs --login  --api <backend-url> --email <email> --password <password>');
      console.error('  node tools/connect.mjs --google --api <backend-url>');
      console.error('  node tools/connect.mjs --token  <fvs_...> --api <backend-url>');
      process.exitCode = 2;
      return;
    }
    const { account, path: acctPath } = resolved;
    const me = await verifyAccount(account);
    console.log(`Connected as ${me.user.email} (${me.user.plan.toUpperCase()} · ${me.user.role})`);
    console.log(`  Backend: ${account.apiUrl}`);
    console.log(`  Admin Portal: ${account.apiUrl}/admin`);
    console.log(`  Account File: ${acctPath}`);
    return;
  }

  let apiUrl = values.api || process.env.FURNITURE_VISUALIZER_API || DEFAULT_LOCAL_API_URL;
  let mode = values.signup ? 'signup' : values.login ? 'login' : values.google ? 'google' : values.token ? 'token' : '';
  let email = values.email;
  let password = values.password;
  let name = values.name || '';
  let token = values.token;

  if (!mode) {
    if (process.stdin.isTTY && process.stdout.isTTY) {
      const ans = await promptInteractive(apiUrl);
      apiUrl = ans.apiUrl;
      mode = ans.mode;
      email = ans.email;
      password = ans.password;
      name = ans.name;
      token = ans.token;
    } else {
      throw new Error('Specify --signup, --login, --google, --token, or --check. Run with --help for details.');
    }
  }

  apiUrl = normalizeApiUrl(apiUrl);
  const targetPath = values.local ? path.resolve('private', 'account.json') : globalAccountPath(process.env);
  let skillToken = '';
  let user = null;

  if (mode === 'signup') {
    if (!email || !password) throw new Error('--email and --password are required for --signup.');
    const res = await signupAccount({ apiUrl, email, password, name });
    skillToken = res.skillToken;
    user = res.user;
  } else if (mode === 'login') {
    if (!email || !password) throw new Error('--email and --password are required for --login.');
    const res = await loginAccount({ apiUrl, email, password });
    skillToken = res.skillToken;
    user = res.user;
  } else if (mode === 'google') {
    const res = await runGoogleFlow(apiUrl);
    skillToken = res.token;
    const me = await verifyAccount({ apiUrl, skillToken });
    user = me.user;
  } else if (mode === 'token') {
    if (!token) throw new Error('--token is required.');
    skillToken = token.trim();
    const me = await verifyAccount({ apiUrl, skillToken });
    user = me.user;
  } else {
    throw new Error(`Unknown connection mode: ${mode}`);
  }

  await saveAccountAtomic(targetPath, {
    version: 1,
    apiUrl,
    skillToken,
    email: user.email,
    userId: user.userId,
    plan: user.plan,
    role: user.role
  });

  console.log(`Connected skill to ${apiUrl} as ${user.email} (${user.plan.toUpperCase()} · ${user.role})`);
  console.log(`Saved skill token in: ${targetPath}`);
  console.log(`Admin Portal & Logs: ${apiUrl}/admin`);
}

main().catch(err => {
  console.error(`Connect: ${err.message}`);
  process.exitCode = 1;
});
