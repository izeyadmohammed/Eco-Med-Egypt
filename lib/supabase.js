// Server-side REST client for the user's real Supabase PostgreSQL tables (hospitals & requests)
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mebuzelncdmasqaxiqmx.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';
if (!SUPABASE_KEY) {
  console.warn('SUPABASE_KEY is not set. Set it to the Supabase secret key (server side only).');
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

async function fetchHospitals() {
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
  const rows = await sbRequest('hospitals', {
    query: `select=tax_registry&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0].tax_registry : null;
}

export async function findHospitalByPhone(phone) {
  const rows = await sbRequest('hospitals', {
    query: `select=${LIGHT_COLS},password&phone=eq.${encodeURIComponent(phone)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function findHospitalById(id) {
  const rows = await sbRequest('hospitals', {
    query: `select=${LIGHT_COLS},password&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function findHospitalByName(name) {
  const rows = await sbRequest('hospitals', {
    query: `select=id&hospital_name=eq.${encodeURIComponent(name)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function insertHospital(row) {
  clearHospCache();
  const rows = await sbRequest('hospitals', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

export async function updateHospitalById(id, patch) {
  clearHospCache();
  const rows = await sbRequest('hospitals', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}`,
    body: patch,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function deleteHospitalById(id) {
  clearHospCache();
  await sbRequest('hospitals', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}`,
    prefer: 'return=minimal',
  });
}

export async function listRequests() {
  return (await sbRequest('requests', { query: 'select=*&order=created_at.desc' })) || [];
}

export async function findRequestById(id) {
  const rows = await sbRequest('requests', {
    query: `select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function insertRequest(row) {
  const rows = await sbRequest('requests', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

export async function updateRequestById(id, patch) {
  const rows = await sbRequest('requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}`,
    body: patch,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function deleteRequestById(id) {
  await sbRequest('requests', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}`,
    prefer: 'return=minimal',
  });
}

export async function deleteRequestsByHospitalName(hospitalName) {
  await sbRequest('requests', {
    method: 'DELETE',
    query: `hospital_name=eq.${encodeURIComponent(hospitalName)}`,
    prefer: 'return=minimal',
  });
}

// Persistent app state (wallets, transports, transactions, admin). One JSON row, key = 'ext'.
export async function loadState() {
  const rows = await sbRequest('app_state', { query: 'select=value&key=eq.ext&limit=1' });
  return rows && rows[0] ? rows[0].value : null;
}

export async function saveState(value) {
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
  const parts = [`select=${TOPUP_COLS}`, 'order=created_at.desc', `limit=${Number(limit) || 100}`];
  if (hospitalId) parts.push(`hospital_id=eq.${encodeURIComponent(hospitalId)}`);
  if (status) parts.push(`status=eq.${encodeURIComponent(status)}`);
  return (await sbRequest('topup_requests', { query: parts.join('&') })) || [];
}

export async function getTopUpRequest(id) {
  const rows = await sbRequest('topup_requests', {
    query: `select=${TOPUP_COLS}&id=eq.${encodeURIComponent(id)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function insertTopUpRequest(row) {
  const rows = await sbRequest('topup_requests', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

// Atomic pending -> next transition. Returns the row only for the caller that won it.
export async function claimTopUpRequest(id, nextStatus, { adminNote = null, by = 'owner' } = {}) {
  const rows = await sbRequest('topup_requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&status=eq.pending`,
    body: { status: nextStatus, admin_note: adminNote, decided_at: new Date().toISOString(), decided_by: by },
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function revertTopUpRequest(id) {
  await sbRequest('topup_requests', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&status=eq.approved`,
    body: { status: 'pending', admin_note: null, decided_at: null, decided_by: null },
    prefer: 'return=minimal',
  });
}

export async function cancelTopUpRequest(id, hospitalId) {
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
  const rows = await sbRequest('app_state', { query: 'select=value&key=eq.settings&limit=1' });
  return rows && rows[0] ? rows[0].value : null;
}

export async function saveSettings(value) {
  await sbRequest('app_state', {
    method: 'POST',
    query: 'on_conflict=key',
    body: { key: 'settings', value, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}
