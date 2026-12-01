// Firebase Cloud Messaging (HTTP v1) sender for the driver app. No SDK: signs a service-account
// JWT with node:crypto, swaps it for an access token, then POSTs data-only high-priority messages.
// Needs env FCM_SERVICE_ACCOUNT (the service-account JSON). Without it every call is a no-op.
import crypto from 'crypto';
import * as sb from './supabase.js';

let sa = null;
try {
  if (process.env.FCM_SERVICE_ACCOUNT) sa = JSON.parse(process.env.FCM_SERVICE_ACCOUNT);
} catch (err) {
  console.error('FCM_SERVICE_ACCOUNT is not valid JSON:', err.message);
}

export function isFcmConfigured() {
  return !!(sa && sa.private_key && sa.client_email && sa.project_id);
}

let cached = { token: null, exp: 0 };

async function accessToken() {
  if (cached.token && cached.exp - 60_000 > Date.now()) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const claim = b64({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${head}.${claim}.${sig}`,
    }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error(`FCM auth failed: ${j.error_description || j.error || r.status}`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

// --- device token registry (one entry per token) ---
async function readTokens() {
  const v = await sb.loadFcmTokens();
  return v && Array.isArray(v.tokens) ? v.tokens : [];
}

export async function registerToken(userId, token) {
  const list = (await readTokens()).filter((t) => t.token !== token);
  list.push({ token, user_id: userId, ts: Date.now() });
  await sb.saveFcmTokens({ tokens: list.slice(-500) });
}

export async function unregisterToken(token) {
  const list = await readTokens();
  const next = list.filter((t) => t.token !== token);
  if (next.length !== list.length) await sb.saveFcmTokens({ tokens: next });
}

async function sendOne(token, data) {
  const at = await accessToken();
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${at}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: { token, data, android: { priority: 'HIGH', ttl: '3600s' } },
    }),
  });
  if (r.ok) return { ok: true };
  const j = await r.json().catch(() => ({}));
  const status = j?.error?.status || String(r.status);
  return { ok: false, status, gone: status === 'NOT_FOUND' || status === 'UNREGISTERED' };
}

// data values must all be strings. Returns { sent, failed }.
export async function pushToDrivers(data) {
  if (!isFcmConfigured()) return { sent: 0, failed: 0, skipped: true };
  const clean = {};
  for (const [k, v] of Object.entries(data)) clean[k] = String(v ?? '');
  const list = await readTokens();
  let sent = 0;
  let failed = 0;
  const dead = new Set();
  for (const t of list) {
    try {
      const res = await sendOne(t.token, clean);
      if (res.ok) sent++;
      else {
        failed++;
        if (res.gone) dead.add(t.token);
      }
    } catch (err) {
      failed++;
      console.error('FCM send error:', err.message);
    }
  }
  if (dead.size) await sb.saveFcmTokens({ tokens: list.filter((t) => !dead.has(t.token)) });
  return { sent, failed };
}
