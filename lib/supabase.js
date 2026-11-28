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

export async function listHospitals() {
  return (await sbRequest('hospitals', { query: 'select=*&order=created_at.desc' })) || [];
}

export async function findHospitalByPhone(phone) {
  const rows = await sbRequest('hospitals', {
    query: `select=*&phone=eq.${encodeURIComponent(phone)}&limit=1`,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function findHospitalById(id) {
  const rows = await sbRequest('hospitals', {
    query: `select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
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
  const rows = await sbRequest('hospitals', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0] : null;
}

export async function updateHospitalById(id, patch) {
  const rows = await sbRequest('hospitals', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}`,
    body: patch,
  });
  return rows && rows[0] ? rows[0] : null;
}

export async function deleteHospitalById(id) {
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
