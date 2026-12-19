import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

// Server-side REST client for the user's real Supabase PostgreSQL tables (hospitals & requests)
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mebuzelncdmasqaxiqmx.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';
const USE_MOCK = !SUPABASE_KEY;

if (USE_MOCK) {
  console.warn('[AI Studio] SUPABASE_KEY is not set — using local in-memory/file mock store.');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOCK_DIR = path.join(__dirname, 'data');
const MOCK_PATH = path.join(MOCK_DIR, 'supabase_mock.json');

function loadMockDb() {
  try {
    if (fs.existsSync(MOCK_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MOCK_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        return {
          hospitals: Array.isArray(parsed.hospitals) ? parsed.hospitals : [],
          requests: Array.isArray(parsed.requests) ? parsed.requests : [],
          topup_requests: Array.isArray(parsed.topup_requests) ? parsed.topup_requests : [],
          app_state: parsed.app_state && typeof parsed.app_state === 'object' ? parsed.app_state : {},
          objects: parsed.objects && typeof parsed.objects === 'object' ? parsed.objects : {},
        };
      }
    }
  } catch (err) {
    console.warn('Mock DB load warning:', err.message);
  }
  return { hospitals: [], requests: [], topup_requests: [], app_state: {}, objects: {} };
}

const mockDb = USE_MOCK ? loadMockDb() : null;

function persistMockDb() {
  if (!mockDb) return;
  try {
    if (!fs.existsSync(MOCK_DIR)) fs.mkdirSync(MOCK_DIR, { recursive: true });
    fs.writeFileSync(MOCK_PATH, JSON.stringify(mockDb, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Mock DB persist warning:', err.message);
  }
}

async function sbRequest(table, { method = 'GET', query = '', body = null, prefer = 'return=representation' } = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ''}`;
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }

  if (!res.ok) {
    const msg = (json && (json.message || json.details || json.hint)) || `Supabase HTTP ${res.status}`;
    throw new Error(msg);
  }
  return json;
}

const LIGHT_COLS = 'id,hospital_name,email,address,location,status,created_at,phone';
let _hospCache = { at: 0, promise: null };
const HOSP_TTL_MS = 10000;

function clearHospCache() { _hospCache = { at: 0, promise: null }; }

function sortByCreatedDesc(arr) {
  return [...arr].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
}

function stripHospitalLight(h) {
  return {
    id: h.id,
    hospital_name: h.hospital_name,
    email: h.email ?? null,
    address: h.address,
    location: h.location,
    status: h.status,
    created_at: h.created_at,
    phone: h.phone,
  };
}

async function fetchHospitals() {
  if (USE_MOCK) {
    return sortByCreatedDesc(mockDb.hospitals).map((h) => ({
      ...stripHospitalLight(h),
      has_tax_registry: Boolean(h.tax_registry),
    }));
  }
  const [rows, withDoc] = await Promise.all([
    sbRequest('hospitals', { query: `select=${LIGHT_COLS}&order=created_at.desc` }),
    sbRequest('hospitals', { query: 'select=id&tax_registry=not.is.null' }),
  ]);
  const ids = new Set((withDoc || []).map((r) => r.id));
  return (rows || []).map((h) => ({ ...h, has_tax_registry: ids.has(h.id) }));
}

// Lightweight list: no tax registry images. The promise is cached, so parallel callers share one fetch.
export function listHospitals() {
  if (_hospCache.promise && Date.now() - _hospCache.at < HOSP_TTL_MS) return _hospCache.promise;
  const promise = fetchHospitals().catch((err) => { clearHospCache(); throw err; });
  _hospCache = { at: Date.now(), promise };
  return promise;
}

export async function getHospitalTaxRegistry(id) {
  if (USE_MOCK) {
    const h = mockDb.hospitals.find((x) => x.id === id);
    return h ? (h.tax_registry || null) : null;
  }
  const rows = await sbRequest('hospitals', {
    query: `select=tax_registry&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0].tax_registry : null;
}

export function isMockMode() {
  return USE_MOCK;
}

export async function findHospitalByPhone(phone) {
  if (USE_MOCK) {
    const h = mockDb.hospitals.find((x) => x.phone === phone);
    return h ? { ...stripHospitalLight(h), password: h.password } : null;
  }
  const rows = await sbRequest('hospitals', {
    query: `select=${LIGHT_COLS},password&phone=eq.${encodeURIComponent(phone)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function findHospitalByEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  if (USE_MOCK) {
    const h = mockDb.hospitals.find((x) => String(x.email || '').trim().toLowerCase() === clean);
    return h ? { ...stripHospitalLight(h), password: h.password } : null;
  }
  const rows = await sbRequest('hospitals', {
    query: `select=${LIGHT_COLS},password&email=ilike.${encodeURIComponent(clean.replace(/[\\%_*]/g, (c) => '\\' + c))}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function findHospitalById(id) {
  if (USE_MOCK) {
    const h = mockDb.hospitals.find((x) => x.id === id);
    return h ? { ...stripHospitalLight(h), password: h.password } : null;
  }
  const rows = await sbRequest('hospitals', {
    query: `select=${LIGHT_COLS},password&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function findHospitalByName(name) {
  if (USE_MOCK) {
    const h = mockDb.hospitals.find((x) => x.hospital_name === name);
    return h ? { id: h.id } : null;
  }
  const rows = await sbRequest('hospitals', {
    query: `select=id&hospital_name=eq.${encodeURIComponent(name)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function insertHospital(row) {
  clearHospCache();
  if (USE_MOCK) {
    const created = {
      id: row.id || `hosp-${crypto.randomUUID()}`,
      created_at: row.created_at || new Date().toISOString(),
      ...row,
    };
    mockDb.hospitals.unshift(created);
    persistMockDb();
    return { ...created };
  }
  const rows = await sbRequest('hospitals', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

export async function updateHospitalById(id, patch) {
  clearHospCache();
  if (USE_MOCK) {
    const idx = mockDb.hospitals.findIndex((x) => x.id === id);
    if (idx === -1) return null;
    mockDb.hospitals[idx] = { ...mockDb.hospitals[idx], ...patch };
    persistMockDb();
    return { ...mockDb.hospitals[idx] };
  }
  const rows = await sbRequest('hospitals', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}`,
    body: patch,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function deleteHospitalById(id) {
  clearHospCache();
  if (USE_MOCK) {
    mockDb.hospitals = mockDb.hospitals.filter((x) => x.id !== id);
    persistMockDb();
    return;
  }
  await sbRequest('hospitals', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}`,
    prefer: 'return=minimal',
  });
}

export async function listRequests() {
  if (USE_MOCK) {
    return sortByCreatedDesc(mockDb.requests);
  }
  return (await sbRequest('requests', { query: 'select=*&order=created_at.desc' })) || [];
}

export async function findRequestById(id) {
  if (USE_MOCK) {
    const r = mockDb.requests.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  const rows = await sbRequest('requests', {
    query: `select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function insertRequest(row) {
  if (USE_MOCK) {
    const created = {
      id: row.id || `req-${crypto.randomUUID()}`,
      created_at: row.created_at || new Date().toISOString(),
      ...row,
    };
    mockDb.requests.unshift(created);
    persistMockDb();
    return { ...created };
  }
  const rows = await sbRequest('requests', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

export async function updateRequestById(id, patch) {
  if (USE_MOCK) {
    const idx = mockDb.requests.findIndex((x) => x.id === id);
    if (idx === -1) return null;
    mockDb.requests[idx] = { ...mockDb.requests[idx], ...patch };
    persistMockDb();
    return { ...mockDb.requests[idx] };
  }
  const rows = await sbRequest('requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}`,
    body: patch,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function deleteRequestById(id) {
  if (USE_MOCK) {
    mockDb.requests = mockDb.requests.filter((x) => x.id !== id);
    persistMockDb();
    return;
  }
  await sbRequest('requests', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}`,
    prefer: 'return=minimal',
  });
}

export async function deleteRequestsByHospitalName(hospitalName) {
  if (USE_MOCK) {
    mockDb.requests = mockDb.requests.filter((x) => x.hospital_name !== hospitalName);
    persistMockDb();
    return;
  }
  await sbRequest('requests', {
    method: 'DELETE',
    query: `hospital_name=eq.${encodeURIComponent(hospitalName)}`,
    prefer: 'return=minimal',
  });
}

// Persistent app state (wallets, transports, transactions, admin). One JSON row, key = 'ext'.
export async function loadState() {
  if (USE_MOCK) {
    return mockDb.app_state.ext ?? null;
  }
  const rows = await sbRequest('app_state', { query: 'select=value&key=eq.ext&limit=1' });
  return rows && rows[0] ? rows[0].value : null;
}

export async function saveState(value) {
  if (USE_MOCK) {
    mockDb.app_state.ext = value;
    persistMockDb();
    return;
  }
  await sbRequest('app_state', {
    method: 'POST',
    query: 'on_conflict=key',
    body: { key: 'ext', value, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

// --- Manual top-up requests (transfer + receipt review) ---
// Lists never select receipt bytes: images live in Storage and are fetched one at a time.
const TOPUP_COLS = 'id,hospital_id,hospital_name,amount,method,sender_number,reference,note,status,admin_note,created_at,decided_at,receipt_path';

export async function listTopUpRequests({ hospitalId = null, status = null, limit = 100 } = {}) {
  if (USE_MOCK) {
    let rows = sortByCreatedDesc(mockDb.topup_requests);
    if (hospitalId) rows = rows.filter((r) => r.hospital_id === hospitalId);
    if (status) rows = rows.filter((r) => r.status === status);
    return rows.slice(0, Number(limit) || 100);
  }
  const parts = [`select=${TOPUP_COLS}`, 'order=created_at.desc', `limit=${Number(limit) || 100}`];
  if (hospitalId) parts.push(`hospital_id=eq.${encodeURIComponent(hospitalId)}`);
  if (status) parts.push(`status=eq.${encodeURIComponent(status)}`);
  return (await sbRequest('topup_requests', { query: parts.join('&') })) || [];
}

export async function getTopUpRequest(id) {
  if (USE_MOCK) {
    const r = mockDb.topup_requests.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  const rows = await sbRequest('topup_requests', {
    query: `select=${TOPUP_COLS}&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function insertTopUpRequest(row) {
  if (USE_MOCK) {
    const created = {
      id: row.id || `top-${crypto.randomUUID()}`,
      created_at: row.created_at || new Date().toISOString(),
      ...row,
    };
    mockDb.topup_requests.unshift(created);
    persistMockDb();
    return { ...created };
  }
  const rows = await sbRequest('topup_requests', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

// Atomic pending -> next transition. Returns the row only for the caller that won it.
export async function claimTopUpRequest(id, nextStatus, { adminNote = null, by = 'owner' } = {}) {
  if (USE_MOCK) {
    const idx = mockDb.topup_requests.findIndex((x) => x.id === id && x.status === 'pending');
    if (idx === -1) return null;
    mockDb.topup_requests[idx] = {
      ...mockDb.topup_requests[idx],
      status: nextStatus,
      admin_note: adminNote,
      decided_at: new Date().toISOString(),
      decided_by: by,
    };
    persistMockDb();
    return { ...mockDb.topup_requests[idx] };
  }
  const rows = await sbRequest('topup_requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&status=eq.pending`,
    body: { status: nextStatus, admin_note: adminNote, decided_at: new Date().toISOString(), decided_by: by },
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function revertTopUpRequest(id) {
  if (USE_MOCK) {
    const idx = mockDb.topup_requests.findIndex((x) => x.id === id && x.status === 'approved');
    if (idx !== -1) {
      mockDb.topup_requests[idx] = {
        ...mockDb.topup_requests[idx],
        status: 'pending',
        admin_note: null,
        decided_at: null,
        decided_by: null,
      };
      persistMockDb();
    }
    return;
  }
  await sbRequest('topup_requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&status=eq.approved`,
    body: { status: 'pending', admin_note: null, decided_at: null, decided_by: null },
    prefer: 'return=minimal',
  });
}

export async function cancelTopUpRequest(id, hospitalId) {
  if (USE_MOCK) {
    const idx = mockDb.topup_requests.findIndex(
      (x) => x.id === id && x.hospital_id === hospitalId && x.status === 'pending'
    );
    if (idx === -1) return null;
    mockDb.topup_requests[idx] = {
      ...mockDb.topup_requests[idx],
      status: 'canceled',
      decided_at: new Date().toISOString(),
      decided_by: 'hospital',
    };
    persistMockDb();
    return { ...mockDb.topup_requests[idx] };
  }
  const rows = await sbRequest('topup_requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&hospital_id=eq.${encodeURIComponent(hospitalId)}&status=eq.pending`,
    body: { status: 'canceled', decided_at: new Date().toISOString(), decided_by: 'hospital' },
  });
  return rows && rows[0] ? rows[0] : null;
}

// --- Storage: private bucket, one object per receipt, downloaded on demand ---
const BUCKET = process.env.RECEIPT_BUCKET || 'receipts';

function storageHeaders(extra = {}) {
  return { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, ...extra };
}

export async function uploadObject(objectPath, bytes, mime) {
  if (USE_MOCK) {
    mockDb.objects[objectPath] = {
      base64: Buffer.from(bytes).toString('base64'),
      mime: mime || 'application/octet-stream',
    };
    persistMockDb();
    return objectPath;
  }
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: storageHeaders({ 'Content-Type': mime || 'application/octet-stream', 'x-upsert': 'true' }),
    body: bytes,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Storage upload failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return objectPath;
}

export async function downloadObject(objectPath) {
  if (USE_MOCK) {
    const entry = mockDb.objects[objectPath];
    if (!entry) return null;
    return {
      bytes: Buffer.from(entry.base64, 'base64'),
      mime: entry.mime || 'application/octet-stream',
    };
  }
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${objectPath}`, {
    headers: storageHeaders(),
  });
  if (!res.ok) return null;
  return {
    bytes: Buffer.from(await res.arrayBuffer()),
    mime: res.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function deleteObject(objectPath) {
  if (USE_MOCK) {
    delete mockDb.objects[objectPath];
    persistMockDb();
    return;
  }
  try {
    await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${objectPath}`, {
      method: 'DELETE',
      headers: storageHeaders(),
    });
  } catch {
    /* best effort */
  }
}

// --- App settings (payment instructions), stored next to the ext state ---
export async function loadSettings() {
  if (USE_MOCK) {
    return mockDb.app_state.settings ?? null;
  }
  const rows = await sbRequest('app_state', { query: 'select=value&key=eq.settings&limit=1' });
  return rows && rows[0] ? rows[0].value : null;
}

export async function saveSettings(value) {
  if (USE_MOCK) {
    mockDb.app_state.settings = value;
    persistMockDb();
    return;
  }
  await sbRequest('app_state', {
    method: 'POST',
    query: 'on_conflict=key',
    body: { key: 'settings', value, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

// --- Driver-app FCM device tokens, stored next to the ext state (key = 'fcm_tokens') ---
export async function loadFcmTokens() {
  if (USE_MOCK) {
    return mockDb.app_state.fcm_tokens ?? null;
  }
  const rows = await sbRequest('app_state', { query: 'select=value&key=eq.fcm_tokens&limit=1' });
  return rows && rows[0] ? rows[0].value : null;
}

export async function saveFcmTokens(value) {
  if (USE_MOCK) {
    mockDb.app_state.fcm_tokens = value;
    persistMockDb();
    return;
  }
  await sbRequest('app_state', {
    method: 'POST',
    query: 'on_conflict=key',
    body: { key: 'fcm_tokens', value, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

// --- Visit log (site analytics), stored next to the ext state (key = 'visits') ---
export async function loadVisitsState() {
  if (USE_MOCK) {
    return mockDb.app_state.visits ?? null;
  }
  const rows = await sbRequest('app_state', { query: 'select=value&key=eq.visits&limit=1' });
  return rows && rows[0] ? rows[0].value : null;
}

export async function saveVisitsState(value) {
  if (USE_MOCK) {
    mockDb.app_state.visits = value;
    persistMockDb();
    return;
  }
  await sbRequest('app_state', {
    method: 'POST',
    query: 'on_conflict=key',
    body: { key: 'visits', value, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}
