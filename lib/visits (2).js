// lib/visits.js — سجل زيارات الموقع
// كل فتح لصفحة بيتسجل (الوقت، الصفحة، الجهاز، المتصفح، المصدر، الـIP)،
// وأول زيارة من كل زائر جديد بيتبعت عنها إيميل لصاحب المنصة.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import * as sb from './supabase.js';
import { sendVisitorEmail, hasEmailProvider } from './email.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE_PATH = path.join(DATA_DIR, 'visits.json');

export const VISITOR_COOKIE = 'ecomed_visitor';
const MAX_VISITS = 3000;
const MAX_VISITOR_IDS = 4000;
const NOTIFY_GAP_MS = 10 * 60 * 1000;
const NOTIFY_DAILY_MAX = 25;
const TZ = 'Africa/Cairo';

export const DEFAULT_NOTIFY_EMAIL = process.env.VISIT_NOTIFY_EMAIL || 'oooooooo9033737@gmail.com';

// أسماء الصفحات بالعربي زي ما بتظهر في اللوحة
const PAGE_LABELS = {
  '/': 'الصفحة الرئيسية (الدخول)',
  '/index.html': 'الصفحة الرئيسية (الدخول)',
  '/register.html': 'تسجيل حساب جديد',
  '/hospital.html': 'لوحة المستشفى',
  '/dashboard.html': 'لوحة الطلبات',
  '/transport.html': 'لوحة شركة النقل',
  '/driver.html': 'صفحة السائق',
  '/admin.html': 'لوحة الإدارة',
  '/tracking.html': 'تتبع شحنة',
  '/presentation.html': 'صفحة العرض',
};

const state = {
  visits: [],
  visitors: {},
  settings: {
    notifyEnabled: true,
    notifyEmail: DEFAULT_NOTIFY_EMAIL,
    lastNotifyAt: 0,
    notifyDay: '',
    notifyCount: 0,
  },
};

let remoteOk = false;
let saving = null;
let dirty = false;

function dayKey(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function localLoad() {
  try {
    if (fs.existsSync(FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(FILE_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (err) {
    console.warn('Visit log: could not read local file:', err.message);
  }
  return null;
}

function localSave(snapshotValue) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE_PATH, JSON.stringify(snapshotValue), 'utf-8');
  } catch (err) {
    console.warn('Visit log: could not write local file:', err.message);
  }
}

function applyState(raw) {
  if (!raw || typeof raw !== 'object') return;
  state.visits = Array.isArray(raw.visits) ? raw.visits.filter((v) => v && v.id) : [];
  state.visitors = raw.visitors && typeof raw.visitors === 'object' ? raw.visitors : {};
  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  state.settings = {
    notifyEnabled: s.notifyEnabled !== false,
    notifyEmail: typeof s.notifyEmail === 'string' && s.notifyEmail ? s.notifyEmail : DEFAULT_NOTIFY_EMAIL,
    lastNotifyAt: Number(s.lastNotifyAt) || 0,
    notifyDay: typeof s.notifyDay === 'string' ? s.notifyDay : '',
    notifyCount: Number(s.notifyCount) || 0,
  };
  if (state.visits.length > MAX_VISITS) state.visits = state.visits.slice(-MAX_VISITS);
}

function snapshot() {
  return {
    visits: state.visits,
    visitors: state.visitors,
    settings: state.settings,
    updatedAt: new Date().toISOString(),
  };
}

// بنحفظ فوراً، والزيارات اللي بتيجي ورا بعض بتستنى الحفظ اللي شغّال (من غير ما نضيّع ولا واحدة).
function persist() {
  localSave(snapshot());
  if (!remoteOk) return;
  dirty = true;
  if (saving) return;
  saving = (async () => {
    while (dirty) {
      dirty = false;
      try {
        await sb.saveVisitsState(snapshot());
      } catch (err) {
        console.warn('Visit log persist failed:', err.message);
      }
    }
    saving = null;
  })();
}

// آخر حفظ على القرص وقت إيقاف السيرفر (نشر جديد مثلاً).
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    try {
      localSave(snapshot());
    } catch {
      /* best effort */
    }
  });
}

export async function init() {
  try {
    const remote = await sb.loadVisitsState();
    if (remote && typeof remote === 'object') {
      applyState(remote);
      remoteOk = true;
    } else {
      applyState(localLoad());
      await sb.saveVisitsState(snapshot());
      remoteOk = true;
    }
  } catch (err) {
    remoteOk = false;
    applyState(localLoad());
    console.warn('Visit log: remote state unavailable, using local file only:', err.message);
  }
}

const BOT_RE = /bot|crawler|spider|crawl|slurp|preview|monitor|uptime|pingdom|headless|lighthouse|curl\/|wget|python-requests|axios\/|go-http-client|facebookexternalhit|whatsapp\/2|telegrambot|bingbot|googlebot|yandex|baidu|semrush|ahrefs|dataprovider|scrapy|node-fetch|okhttp/i;

const COUNTRY_NAMES = {
  EG: 'مصر', SA: 'السعودية', AE: 'الإمارات', KW: 'الكويت', QA: 'قطر', BH: 'البحرين', OM: 'عمان',
  JO: 'الأردن', LB: 'لبنان', SY: 'سوريا', PS: 'فلسطين', IQ: 'العراق', YE: 'اليمن', SD: 'السودان',
  LY: 'ليبيا', TN: 'تونس', DZ: 'الجزائر', MA: 'المغرب', MR: 'موريتانيا', TR: 'تركيا',
  US: 'أمريكا', GB: 'بريطانيا', DE: 'ألمانيا', FR: 'فرنسا', NL: 'هولندا', CA: 'كندا', AU: 'أستراليا',
  IN: 'الهند', PK: 'باكستان', CN: 'الصين', RU: 'روسيا', IT: 'إيطاليا', ES: 'إسبانيا', SE: 'السويد',
  CH: 'سويسرا', AT: 'النمسا', BE: 'بلجيكا', IE: 'أيرلندا', SG: 'سنغافورة', MY: 'ماليزيا', ID: 'إندونيسيا',
  NG: 'نيجيريا', KE: 'كينيا', ZA: 'جنوب أفريقيا', BR: 'البرازيل', MX: 'المكسيك', JP: 'اليابان', KR: 'كوريا',
};

function isBot(ua) {
  const s = String(ua || '').trim();
  if (!s) return true;
  return BOT_RE.test(s);
}

function countryName(code) {
  const c = String(code || '').toUpperCase();
  if (!c || c === 'XX' || c === 'T1') return '';
  return COUNTRY_NAMES[c] || c;
}

function describeDevice(ua) {
  const s = String(ua || '');
  let app = '';
  if (/EcoMedHospitalApp\//.test(s)) app = 'تطبيق المستشفى';
  else if (/EcoMedDriverApp\//.test(s)) app = 'تطبيق السائق';

  let device = 'كمبيوتر';
  if (/iPad|Tablet/i.test(s)) device = 'تابلت';
  else if (/Mobi|Android|iPhone|iPod/i.test(s)) device = 'موبايل';

  let os = 'غير معروف';
  if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = 'غير معروف';
  if (/WhatsApp/i.test(s)) browser = 'واتساب';
  else if (/Edg\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/SamsungBrowser/.test(s)) browser = 'Samsung Internet';
  else if (/CriOS/.test(s)) browser = 'Chrome';
  else if (/Chrome\//.test(s) && !/Chromium/.test(s)) browser = 'Chrome';
  else if (/Firefox\/|FxiOS/.test(s)) browser = 'Firefox';
  else if (/Safari\//.test(s)) browser = 'Safari';

  return { device, os, browser, app };
}

function describeSource({ referrer, url, device }) {
  let src = '';
  try {
    src = String(new URL(url || '/', 'https://eco-med.hostless.app').searchParams.get('src') || '').toLowerCase();
  } catch {
    src = '';
  }
  if (src === 'qr') return { source: 'QR', sourceKind: 'qr', referrer: '' };

  let host = '';
  try {
    if (referrer) host = new URL(referrer).hostname.replace(/^www\./, '');
  } catch {
    host = '';
  }
  if (host) {
    if (/(^|\.)google\./.test(host)) return { source: 'جوجل', sourceKind: 'search', referrer: host };
    if (/(^|\.)bing\./.test(host)) return { source: 'Bing', sourceKind: 'search', referrer: host };
    if (/facebook|fb\./.test(host)) return { source: 'فيسبوك', sourceKind: 'social', referrer: host };
    if (/instagram/.test(host)) return { source: 'إنستجرام', sourceKind: 'social', referrer: host };
    if (/tiktok/.test(host)) return { source: 'تيك توك', sourceKind: 'social', referrer: host };
    if (/whatsapp|wa\.me/.test(host)) return { source: 'واتساب', sourceKind: 'social', referrer: host };
    if (/t\.me|telegram/.test(host)) return { source: 'تليجرام', sourceKind: 'social', referrer: host };
    if (/hostless\.app$/.test(host)) return { source: 'داخل الموقع', sourceKind: 'internal', referrer: host };
    return { source: host, sourceKind: 'referral', referrer: host };
  }
  if (device === 'موبايل' || device === 'تابلت') return { source: 'مباشر / QR', sourceKind: 'direct', referrer: '' };
  return { source: 'مباشر', sourceKind: 'direct', referrer: '' };
}

export async function recordVisit({ page, url, referrer, ua, ip, country, city, vid, isNew, internal, demo }) {
  const now = new Date();
  const { device, os, browser, app } = describeDevice(ua);
  const { source, sourceKind, referrer: refHost } = describeSource({ referrer, url, device });
  const bot = isBot(ua);
  const visit = {
    id: crypto.randomUUID(),
    ts: now.toISOString(),
    day: dayKey(now),
    page,
    pageLabel: PAGE_LABELS[page] || page,
    device,
    os,
    browser,
    app: app || null,
    source,
    sourceKind,
    referrer: refHost || '',
    ip: String(ip || '').slice(0, 60),
    country: String(country || '').toUpperCase().slice(0, 4),
    countryName: countryName(country),
    city: String(city || '').slice(0, 60),
    bot,
    vid,
    isNew: Boolean(isNew),
    internal: Boolean(internal),
    demo: Boolean(demo),
  };

  if (isNew && vid) {
    state.visitors[vid] = visit.ts;
    const keys = Object.keys(state.visitors);
    if (keys.length > MAX_VISITOR_IDS) {
      keys.slice(0, keys.length - MAX_VISITOR_IDS).forEach((k) => delete state.visitors[k]);
    }
  }
  state.visits.push(visit);
  if (state.visits.length > MAX_VISITS) state.visits = state.visits.slice(-MAX_VISITS);
  persist();

  if (isNew && !internal && !bot) {
    maybeNotify(visit).catch((err) => console.warn('Visit notification skipped:', err.message));
  }
  return visit;
}

async function maybeNotify(visit) {
  const s = state.settings;
  if (!s.notifyEnabled || !s.notifyEmail) return;
  if (!hasEmailProvider()) return;

  const now = Date.now();
  if (s.lastNotifyAt && now - s.lastNotifyAt < NOTIFY_GAP_MS) return;
  const today = dayKey();
  if (s.notifyDay !== today) {
    s.notifyDay = today;
    s.notifyCount = 0;
  }
  if (s.notifyCount >= NOTIFY_DAILY_MAX) return;

  // بنختم وقت الإرسال قبل المحاولة عشان مايتبعتش نفس الإشعار مرتين.
  s.lastNotifyAt = now;
  s.notifyCount += 1;
  persist();

  try {
    await sendVisitorEmail({ to: s.notifyEmail, visit, stats: summary({ includeInternal: false }) });
  } catch (err) {
    console.warn('Visit notification email failed:', err.message);
  }
}

export function summary({ includeInternal = false, includeBots = false } = {}) {
  const rows = state.visits.filter((v) => (includeInternal || !v.internal) && (includeBots || !v.bot));
  const today = dayKey();
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const bySource = {};
  const byDevice = {};
  const byPage = {};
  for (const v of rows) {
    bySource[v.source || 'غير معروف'] = (bySource[v.source || 'غير معروف'] || 0) + 1;
    byDevice[v.app || v.device || 'غير معروف'] = (byDevice[v.app || v.device || 'غير معروف'] || 0) + 1;
    byPage[v.pageLabel || v.page] = (byPage[v.pageLabel || v.page] || 0) + 1;
  }
  const last = rows.length ? rows[rows.length - 1] : null;
  return {
    total: rows.length,
    today: rows.filter((v) => v.day === today).length,
    week: rows.filter((v) => new Date(v.ts).getTime() >= weekAgo).length,
    uniques: new Set(rows.map((v) => v.vid)).size,
    newVisitors: rows.filter((v) => v.isNew).length,
    bySource,
    byDevice,
    byPage,
    last,
    hiddenInternal: state.visits.length - rows.length,
    bots: state.visits.filter((v) => v.bot).length,
  };
}

export function list({ limit = 200, includeInternal = true, includeBots = true } = {}) {
  const rows = state.visits.filter((v) => (includeInternal || !v.internal) && (includeBots || !v.bot));
  const n = Math.max(1, Math.min(Number(limit) || 200, 1000));
  return rows.slice(-n).reverse();
}

export function removeVisit(id) {
  const before = state.visits.length;
  state.visits = state.visits.filter((v) => v.id !== id);
  const removed = state.visits.length !== before;
  if (removed) persist();
  return removed;
}

export function clearVisits() {
  const removed = state.visits.length;
  state.visits = [];
  persist();
  return removed;
}

export function getSettings() {
  const s = state.settings;
  return {
    notifyEnabled: Boolean(s.notifyEnabled),
    notifyEmail: s.notifyEmail || DEFAULT_NOTIFY_EMAIL,
    emailReady: hasEmailProvider(),
    lastNotifyAt: s.lastNotifyAt || null,
  };
}

export function setSettings({ notifyEmail, notifyEnabled }) {
  if (typeof notifyEmail === 'string') {
    const clean = notifyEmail.trim();
    if (clean && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      return { ok: false, error: 'البريد الإلكتروني غير صحيح.' };
    }
    if (clean) state.settings.notifyEmail = clean;
  }
  if (typeof notifyEnabled === 'boolean') state.settings.notifyEnabled = notifyEnabled;
  persist();
  return { ok: true, settings: getSettings() };
}
