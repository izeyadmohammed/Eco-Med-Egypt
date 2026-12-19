import express from 'express';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  WASTE_RATES,
  VEHICLE_TYPES,
  HOSPITAL_TYPES,
  URGENCY_SURCHARGE,
  MIN_INVOICE_TOTAL,
  computeHospitalLeaderboard,
  getHospitalDiscountInfo,
  validatePaymentInput,
  hashPassword,
  roundMoney,
  isUuid,
} from './lib/domain.js';
import { store } from './lib/store.js';
import * as sb from './lib/supabase.js';
import { hasEmailProvider, sendPasswordResetEmail, sendSignupCodeEmail } from './lib/email.js';
import { generateOtpCode, hashOtp, verifyOtpHash } from './lib/domain.js';
import * as fcm from './lib/fcm.js';
import * as visits from './lib/visits.js';
import { VISITOR_COOKIE } from './lib/visits.js';
import { DEMO, DEMO_ROLES, isDemoRequest, isDemoHospital, isDemoHospitalName, isDemoTransport } from './lib/demo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_NAME = 'ecomed_session';

// Ids that reach the database are UUIDs. Anything else in a URL (an order
// number such as EN-6D9265, a typo, a stale link) is answered here, before it
// can turn into a database query and a raw SQL error in the browser.
const BAD_REQUEST_ID = 'رقم الطلب غير صحيح. تأكد من الرابط الذي فتحته.';
const BAD_ACCOUNT_ID = 'رقم الحساب غير صحيح.';

function requireUuidParam(message) {
  return (req, res, next) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: message });
    next();
  };
}

// Never send raw database or driver text to the browser: log it and return a
// plain Arabic sentence instead.
function publicError(err, fallback = 'حدث خطأ غير متوقع. حاول مرة أخرى.') {
  if (err) console.error('[api]', err && (err.stack || err.message || err));
  const raw = String((err && err.message) || '');
  if (!raw) return fallback;
  if (/invalid input syntax|uuid|syntax error|violates|constraint|relation|column|permission denied|duplicate key|invalid json|ECONN|fetch failed/i.test(raw)) {
    return fallback;
  }
  return raw;
}

app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

// Basic security headers on every response
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Simple fixed-window in-memory rate limiter (per client IP)
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  const timer = setInterval(() => hits.clear(), windowMs);
  if (timer.unref) timer.unref();
  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const n = (hits.get(key) || 0) + 1;
    hits.set(key, n);
    if (n > max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: message });
    }
    next();
  };
}

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: 'محاولات كثيرة جداً. حاول مرة أخرى بعد 10 دقائق.',
});
const resetLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: 'طلبات كثيرة جداً. حاول مرة أخرى بعد 10 دقائق.',
});
// Driver app posts a GPS point every few seconds during a trip.
const trackingLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 240,
  message: 'إشارات تتبع كثيرة جداً. حاول مرة أخرى بعد قليل.',
});

// Block access to internal backend files, data store, and env files
app.use((req, res, next) => {
  const p = req.path.toLowerCase();
  if (
    p.startsWith('/data/') ||
    p === '/data' ||
    p.startsWith('/lib/') ||
    p === '/lib' ||
    p.startsWith('/.env') ||
    p.endsWith('.bak') ||
    p === '/package.json' ||
    p === '/server.js' ||
    p === '/dockerfile' ||
    p.startsWith('/dockerfile') ||
    p.startsWith('/.git') ||
    p === '/bun.lock' ||
    p === '/package-lock.json'
  ) {
    return res.status(404).end();
  }
  next();
});

// --- سجل زيارات الموقع ---
// كل فتح لصفحة بيتسجل: الوقت، الصفحة، الجهاز، المصدر، والـIP. أول زيارة من كل
// زائر جديد بيتبعت عنها إيميل لصاحب المنصة. التسجيل ما بيعطّلش تحميل الصفحة أبداً.
app.use((req, res, next) => {
  try {
    if (req.method !== 'GET') return next();
    const p = req.path;
    if (!(p === '/' || /\.html$/i.test(p))) return next();

    const cookies = parseCookies(req);
    let vid = cookies[VISITOR_COOKIE];
    const isNew = !vid || !/^[a-f0-9]{24,48}$/.test(vid);
    if (isNew) vid = crypto.randomBytes(16).toString('hex');

    if (isNew) {
      const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
      res.append(
        'Set-Cookie',
        [
          `${VISITOR_COOKIE}=${vid}`,
          'Path=/',
          'HttpOnly',
          'Max-Age=' + 60 * 60 * 24 * 365,
          isHttps ? 'SameSite=Lax; Secure' : 'SameSite=Lax',
        ].join('; ')
      );
    }

    const session = verifySession(cookies[COOKIE_NAME]);
    const internal = Boolean(session && session.role === 'owner');
    const demo = Boolean(session && session.demo);
    const url = req.originalUrl || p;
    const referrer = req.get('referer') || '';
    const ua = req.get('user-agent') || '';
    // خلف Cloudflare + بروكسي الاستضافة: العنوان الحقيقي في cf-connecting-ip،
    // وبعده أول عنوان في x-forwarded-for. req.ip بيرجع عنوان حدود Cloudflare.
    const forwarded = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
    const ip = req.get('cf-connecting-ip') || forwarded || req.ip || req.socket.remoteAddress || '';
    const country = req.get('cf-ipcountry') || '';
    const city = req.get('cf-ipcity') || '';

    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      visits
        .recordVisit({ page: p, url, referrer, ua, ip, country, city, vid, isNew, internal, demo })
        .catch((err) => console.warn('Visit log skipped:', err.message));
    });
    next();
  } catch (err) {
    console.warn('Visit log middleware error:', err.message);
    next();
  }
});

// HTML/JS/CSS revalidate every load, so a new deploy is never hidden behind a cached old script.
app.use(
  express.static(__dirname, {
    index: 'index.html',
    setHeaders: (res, filePath) => {
      if (/\.(html|js|css)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function signSession(payload) {
  const data = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8'));
    if (!parsed || !parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

// The hospital Android app (WebView with an EcoMedHospitalApp user agent) keeps a long session.
const APP_SESSION_DAYS = 90;
function isHospitalApp(req) {
  return /EcoMedHospitalApp\//.test(req.get('user-agent') || '');
}

function setSessionCookie(req, res, user) {
  const days = isHospitalApp(req) ? APP_SESSION_DAYS : 7;
  const token = signSession({
    id: user.id || user.phone,
    phone: user.phone,
    role: user.role,
    ...(user.demo ? { demo: true } : {}),
    exp: Date.now() + 1000 * 60 * 60 * 24 * days,
  });
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * days}`,
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req, res) {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const attrs = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return next();
    } catch {
      return res.status(403).json({ error: 'مصدر الطلب غير صالح' });
    }
  }
  if (req.get('x-requested-with') === 'EcoMed') return next();
  return res.status(403).json({ error: 'تم رفض الطلب لأسباب أمنية' });
}

function requireAuth(roles = null) {
  return async (req, res, next) => {
    try {
      const cookies = parseCookies(req);
      const session = verifySession(cookies[COOKIE_NAME]);
      const user = await store.getUserProfile(session);
      if (!user) {
        return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً' });
      }
      if (roles && !roles.includes(user.role)) {
        return res.status(403).json({ error: 'ليس لديك صلاحية للوصول لهذا الإجراء' });
      }
      req.user = { ...user, demo: Boolean(session && session.demo) };
      next();
    } catch (err) {
      res.status(500).json({ error: publicError(err, 'خطأ في التحقق من الجلسة') });
    }
  };
}

app.use('/api', verifyCsrf);

// --- Auth Endpoints ---
app.get('/api/auth/bootstrap-status', (req, res) => {
  res.json({ needsAdminSetup: store.needsAdminSetup() });
});

app.post('/api/auth/admin-claim', (req, res) => {
  const result = store.claimAdmin(req.body?.phone, req.body?.password);
  if (!result.ok) return res.status(400).json({ error: result.error });
  setSessionCookie(req, res, result.user);
  res.json({ user: result.user });
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { phone, identifier, password } = req.body || {};
    const result = await store.authenticate(identifier || phone, password);
    if (!result.ok) return res.status(401).json({ error: result.error });
    setSessionCookie(req, res, result.user);
    res.json({ user: result.user });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر الاتصال بقاعدة البيانات. حاول مرة أخرى.') });
  }
});

// --- One-tap demo entry (judges, teachers, visitors) ---
// The body carries a role from a fixed list, never a username: the endpoint
// can only ever open one of the four demo accounts, so it cannot be used to
// sign in as a real hospital or company. Demo data is prepared on the way in.
const demoLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  message: 'دخول تجريبي كثيف جداً. حاول بعد دقيقة.',
});

app.post('/api/auth/demo-login', demoLimiter, async (req, res) => {
  try {
    const role = String((req.body && req.body.role) || '').trim();
    if (!DEMO_ROLES.includes(role)) return res.status(400).json({ error: 'دور غير معروف' });
    const result = await store.prepareDemo(role);
    if (!result.ok) return res.status(503).json({ error: result.error || 'تعذّر تجهيز العرض التجريبي.' });
    setSessionCookie(req, res, result.user);
    res.json({ user: result.user, home: role === 'owner' ? 'dashboard.html' : role === 'transport' ? 'transport.html' : role === 'driver' ? 'driver.html' : 'hospital.html' });
  } catch (err) {
    res.status(503).json({ error: publicError(err, 'تعذّر تجهيز العرض التجريبي الآن. حاول مرة أخرى.') });
  }
});

// Demo sessions are read-mostly: the visitor can create orders and move
// shipments (that is the point), but deleting accounts or changing platform
// settings is for the real owner only.
function blockDemoWrite(req, res, next) {
  if (req.user && req.user.demo) {
    return res.status(403).json({
      error: 'وضع العرض التجريبي: الحذف وتغيير إعدادات المنصة غير متاح. سجّل الدخول بحساب حقيقي للتعديل.',
    });
  }
  next();
}

// --- Signup with email verification code ---
// Step 1: the form is validated and a 6-digit code is emailed. Step 2: the same
// request is sent again with the code and only then is the account created.
const pendingSignups = new Map();
const SIGNUP_TTL_MS = 10 * 60 * 1000;
const SIGNUP_MAX_ATTEMPTS = 5;
const signupLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'محاولات كثيرة جداً. حاول مرة أخرى بعد 10 دقائق.',
});

function sweepPendingSignups() {
  const now = Date.now();
  for (const [k, v] of pendingSignups) if (v.expiresAt < now) pendingSignups.delete(k);
}

function signupHandler(kind) {
  const isHospital = kind === 'hospital';
  const run = (body, opts) => (isHospital ? store.registerHospital(body, opts) : store.registerTransport(body, opts));
  const doneMsg = isHospital
    ? 'تم إنشاء حساب المستشفى بنجاح! في انتظار موافقة الإدارة.'
    : 'تم تسجيل شركة النقل بنجاح! في انتظار موافقة الإدارة.';
  return async (req, res) => {
    try {
      sweepPendingSignups();
      const body = req.body || {};
      const code = String(body.code || '').trim();

      if (code) {
        const email = String(body.email || '').trim().toLowerCase();
        const key = kind + ':' + email;
        const pending = pendingSignups.get(key);
        if (!pending || pending.expiresAt < Date.now()) {
          pendingSignups.delete(key);
          return res.status(400).json({ error: 'انتهت صلاحية الكود. اضغط إعادة إرسال الكود للحصول على كود جديد.' });
        }
        if (pending.attempts >= SIGNUP_MAX_ATTEMPTS) {
          pendingSignups.delete(key);
          return res.status(400).json({ error: 'تجاوزت عدد المحاولات. اطلب كوداً جديداً.' });
        }
        if (!verifyOtpHash(key, code, pending.codeHash, SESSION_SECRET)) {
          pending.attempts += 1;
          return res.status(400).json({ error: 'كود التحقق غير صحيح.' });
        }
        pendingSignups.delete(key);
        const result = await run(pending.payload);
        if (!result.ok) return res.status(400).json({ error: result.error });
        return res.status(201).json({ id: result.id, message: doneMsg });
      }

      // Step 1: validate and send the code
      if (!hasEmailProvider() && !sb.isMockMode()) {
        return res.status(503).json({ error: 'خدمة إرسال البريد غير مفعّلة حالياً. تواصل مع إدارة المنصة.' });
      }
      const check = await run(body, { dryRun: true });
      if (!check.ok) return res.status(400).json({ error: check.error });
      const email = check.email;
      const key = kind + ':' + email;
      const now = Date.now();
      const existing = pendingSignups.get(key);
      if (existing && now - existing.lastSentAt < 60 * 1000) {
        const waitSec = Math.ceil((60 * 1000 - (now - existing.lastSentAt)) / 1000);
        return res.status(429).json({ error: `يرجى الانتظار ${waitSec} ثانية قبل طلب كود جديد.` });
      }
      const newCode = generateOtpCode();
      const name = isHospital ? body.hospital_name : body.company_name;
      pendingSignups.set(key, {
        payload: body,
        codeHash: hashOtp(key, newCode, SESSION_SECRET),
        expiresAt: now + SIGNUP_TTL_MS,
        attempts: 0,
        lastSentAt: now,
      });
      let previewCode = null;
      if (hasEmailProvider()) {
        try {
          await sendSignupCodeEmail({ to: email, name, code: newCode });
        } catch (err) {
          pendingSignups.delete(key);
          throw err;
        }
      } else {
        previewCode = newCode;
      }
      res.json({
        needsCode: true,
        email,
        message: 'تم إرسال كود التحقق إلى بريدك الإلكتروني (صالح لمدة 10 دقائق).',
        ...(previewCode ? { previewCode } : {}),
      });
    } catch (err) {
      res.status(500).json({ error: publicError(err, 'خطأ أثناء التسجيل. حاول مرة أخرى.') });
    }
  };
}

app.post('/api/auth/register-hospital', signupLimiter, signupHandler('hospital'));
app.post('/api/auth/register-transport', signupLimiter, signupHandler('transport'));

app.get('/api/auth/me', async (req, res) => {
  try {
    const cookies = parseCookies(req);
    const session = verifySession(cookies[COOKIE_NAME]);
    const user = await store.getUserProfile(session);
    if (!user) return res.json({ user: null });
    const demo = Boolean(session && session.demo);
    // Sliding session for the app: every open renews the 90 days.
    if (isHospitalApp(req) && user.role === 'hospital') setSessionCookie(req, res, { ...user, demo });
    res.json({ user: { ...user, demo } });
  } catch {
    res.json({ user: null });
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', resetLimiter, async (req, res) => {
  try {
    if (!hasEmailProvider() && !sb.isMockMode()) {
      return res.status(503).json({
        error: 'خدمة إرسال البريد غير مفعّلة حالياً. تواصل مع إدارة المنصة لتغيير كلمة المرور.',
      });
    }
    const result = await store.createPasswordResetCode(req.body?.email, SESSION_SECRET);
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    if (!result.found) {
      return res.status(404).json({ error: 'هذا البريد الإلكتروني غير مسجل لدينا. تأكد من كتابته بشكل صحيح.' });
    }
    let previewCode = null;
    if (result.found) {
      if (hasEmailProvider()) {
        await sendPasswordResetEmail({
          to: result.account.email,
          name: result.account.name,
          code: result.code,
        });
      } else if (sb.isMockMode()) {
        previewCode = result.code;
      }
    }
    res.json({
      ok: true,
      message: 'تم إرسال كود التحقق إلى بريدك الإلكتروني (صالح لمدة 10 دقائق).',
      ...(previewCode ? { previewCode } : {}),
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر إرسال كود التحقق. حاول مرة أخرى.') });
  }
});

app.post('/api/auth/reset-password', resetLimiter, async (req, res) => {
  try {
    const result = await store.confirmPasswordReset(
      {
        email: req.body?.email,
        code: req.body?.code,
        newPassword: req.body?.newPassword,
      },
      SESSION_SECRET
    );
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, message: 'تم تغيير كلمة المرور بنجاح! يمكنك تسجيل الدخول الآن.' });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر تحديث كلمة المرور. حاول مرة أخرى.') });
  }
});

// --- Public / Shared Config & Leaderboard ---
app.get('/api/pricing-config', (req, res) => {
  res.json({
    wasteRates: WASTE_RATES,
    vehicleTypes: VEHICLE_TYPES,
    hospitalTypes: HOSPITAL_TYPES,
    urgencySurcharge: URGENCY_SURCHARGE,
    minInvoiceTotal: MIN_INVOICE_TOTAL,
  });
});

app.get('/api/leaderboard', requireAuth(['hospital', 'owner', 'transport']), async (req, res) => {
  try {
    const demoView = Boolean(req.user.demo);
    const [allRequests, allHospitals] = await Promise.all([
      store.getAllRequestsEnriched(),
      store.getAllHospitalsEnriched(),
    ]);
    const requests = allRequests.filter((r) => (demoView ? isDemoRequest(r) : !isDemoRequest(r)));
    const hospitals = allHospitals.filter((h) => (demoView ? isDemoHospital(h) : !isDemoHospital(h)));
    const leaderboard = computeHospitalLeaderboard(requests, hospitals);
    const mine = req.user.role === 'hospital'
      ? getHospitalDiscountInfo(req.user.name, requests, hospitals)
      : null;
    res.json({ leaderboard, mine });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// --- Manual top-up helpers (shared by hospital + admin views) ---
function paymentMethodView(method, m) {
  const fallbackQr = method === 'instapay' ? '/assets/pay-instapay-qr.jpg' : null;
  return {
    name: m.name || '',
    number: m.number || '',
    link: m.link || '',
    qr_url: m.qr_path ? `/api/payment-qr/${method}` : fallbackQr,
  };
}

function publicPaymentSettings(settings) {
  return {
    instapay: paymentMethodView('instapay', settings.instapay),
    wallet: paymentMethodView('wallet', settings.wallet),
    note: settings.note || '',
  };
}

// Lists carry no receipt bytes: the image is fetched one at a time on click.
function lightTopUp(r) {
  return {
    id: r.id,
    hospital_id: r.hospital_id,
    hospital_name: r.hospital_name,
    amount: Number(r.amount || 0),
    method: r.method,
    sender_number: r.sender_number || '',
    reference: r.reference || '',
    note: r.note || '',
    status: r.status,
    admin_note: r.admin_note || '',
    created_at: r.created_at,
    decided_at: r.decided_at || null,
    has_receipt: Boolean(r.receipt_path),
  };
}

// --- Hospital Wallet & Manual Transfer Top-Up ---
app.get('/api/wallet', requireAuth(['hospital']), async (req, res) => {
  try {
    const [allRequests, allHospitals] = await Promise.all([
      store.getAllRequestsEnriched(),
      store.getAllHospitalsEnriched(),
    ]);
    const demoView = Boolean(req.user.demo);
    const requests = allRequests.filter((r) => (demoView ? isDemoRequest(r) : !isDemoRequest(r)));
    const hospitals = allHospitals.filter((h) => (demoView ? isDemoHospital(h) : !isDemoHospital(h)));
    const hosp = hospitals.find((h) => h.id === req.user.id);
    if (!hosp) return res.status(404).json({ error: 'الحساب غير موجود' });
    const transactions = store.ext.transactions.filter((t) => t.hospital_id === hosp.id);
    const discountInfo = getHospitalDiscountInfo(hosp.hospital_name, requests, hospitals);
    const [payments, topups] = await Promise.all([
      store.getPaymentSettings(),
      store.listTopUpRequests({ hospitalId: hosp.id, limit: 20 }),
    ]);
    res.json({
      balance: roundMoney(hosp.wallet_balance || 0),
      hospital_type: hosp.hospital_type || 'private',
      discountInfo,
      transactions,
      payments: publicPaymentSettings(payments),
      topupRequests: topups.map(lightTopUp),
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// Hospital submits a transfer receipt; the balance only moves when the owner approves.
app.post('/api/wallet/topup-requests', requireAuth(['hospital']), async (req, res) => {
  try {
    const result = await store.createTopUpRequest(req.user, req.body || {});
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.status(201).json({
      request: lightTopUp(result.request),
      message: 'تم إرسال طلب الشحن، وسيُضاف الرصيد بعد موافقة الإدارة.',
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر إرسال طلب الشحن. حاول مرة أخرى.') });
  }
});

app.post('/api/wallet/topup-requests/:id/cancel', requireUuidParam(BAD_REQUEST_ID), requireAuth(['hospital']), async (req, res) => {
  try {
    const result = await store.cancelTopUpRequest(req.params.id, req.user.id);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, request: lightTopUp(result.request) });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// Receipt image, authorized per request: the owning hospital or the owner only.
app.get('/api/topup-requests/:id/receipt', requireUuidParam(BAD_REQUEST_ID), requireAuth(['hospital', 'owner']), async (req, res) => {
  try {
    const file = await store.getTopUpReceipt(req.params.id, req.user);
    if (!file) return res.status(404).json({ error: 'صورة التحويل غير موجودة' });
    res.setHeader('Content-Type', file.mime || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.bytes);
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.get('/api/admin/topup-requests', requireAuth(['owner']), async (req, res) => {
  try {
    const allowed = ['pending', 'approved', 'rejected', 'canceled'];
    const status = allowed.includes(String(req.query.status)) ? String(req.query.status) : 'all';
    const [list, pending] = await Promise.all([
      store.listTopUpRequests({ status: status === 'all' ? null : status, limit: 200 }),
      store.listTopUpRequests({ status: 'pending', limit: 200 }),
    ]);
    // Demo sessions only ever see the demo hospital's top-ups.
    const demoView = Boolean(req.user.demo);
    const keep = (r) => isDemoHospitalName(r.hospital_name) === demoView;
    res.json({ requests: list.filter(keep).map(lightTopUp), pendingCount: pending.filter(keep).length });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.patch('/api/admin/topup-requests/:id', requireUuidParam(BAD_REQUEST_ID), requireAuth(['owner']), blockDemoWrite, async (req, res) => {
  try {
    const action = String(req.body?.action || '');
    const adminNote = String(req.body?.admin_note || '').trim().slice(0, 300) || null;
    const result = await store.decideTopUpRequest(req.params.id, { action, adminNote });
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, request: lightTopUp(result.request), balance: result.balance ?? null });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.get('/api/admin/payment-settings', requireAuth(['owner']), async (req, res) => {
  try {
    res.json({ settings: publicPaymentSettings(await store.getPaymentSettings(true)) });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.patch('/api/admin/payment-settings', requireAuth(['owner']), blockDemoWrite, async (req, res) => {
  try {
    const result = await store.savePaymentSettings(req.body || {});
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, settings: publicPaymentSettings(result.settings) });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.post('/api/admin/payment-settings/qr', requireAuth(['owner']), blockDemoWrite, async (req, res) => {
  try {
    const method = req.body?.method === 'wallet' ? 'wallet' : 'instapay';
    const result = await store.savePaymentQr(method, req.body?.image);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, settings: publicPaymentSettings(result.settings) });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// Public QR image (payment destination only, no other personal data).
app.get('/api/payment-qr/:method', async (req, res) => {
  try {
    const method = req.params.method === 'wallet' ? 'wallet' : 'instapay';
    const file = await store.getPaymentQr(method);
    if (!file) return res.status(404).end();
    res.setHeader('Content-Type', file.mime || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(file.bytes);
  } catch {
    res.status(500).end();
  }
});

// --- Disposal Requests ---
app.get('/api/requests', requireAuth(['hospital', 'owner', 'transport']), async (req, res) => {
  try {
    // Demo data is isolated both ways: demo accounts see only demo orders,
    // and real accounts never see the demo orders.
    const demoView = Boolean(req.user.demo);
    const [allReqs, allHosps] = await Promise.all([
      store.getAllRequestsEnriched(),
      store.getAllHospitalsEnriched(),
    ]);
    const hospitalMap = {};
    for (const h of allHosps) {
      hospitalMap[h.hospital_name] = {
        id: h.id,
        hospital_name: h.hospital_name,
        hospital_type: h.hospital_type || 'private',
        phone: h.phone,
        address: h.address,
        location: h.location,
        status: h.status,
        wallet_balance: roundMoney(h.wallet_balance || 0),
      };
    }

    let list = allReqs.filter((r) => (demoView ? isDemoRequest(r) : !isDemoRequest(r)));
    if (req.user.role === 'hospital') {
      list = list.filter((r) => r.hospital_name === req.user.name);
    } else if (req.user.role === 'transport') {
      list = list.filter(
        (r) => r.status === 'pending' || r.transport_company_id === req.user.id
      );
    }

    if (req.user.role === 'hospital') {
      for (const name of Object.keys(hospitalMap)) {
        if (isDemoHospitalName(name) !== demoView) delete hospitalMap[name];
      }
    }

    res.json({
      requests: list,
      hospitalsMeta: req.user.role === 'hospital' ? undefined : hospitalMap,
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.post('/api/requests', requireAuth(['hospital']), async (req, res) => {
  try {
    const result = await store.createRequest(req.user.id, req.body || {});
    if (!result.ok) {
      return res.status(400).json({
        error: result.error,
        code: result.code || 'BAD_REQUEST',
        required: result.required,
        balance: result.balance,
      });
    }
    const [requests, hospitals] = await Promise.all([
      store.getAllRequestsEnriched(),
      store.getAllHospitalsEnriched(),
    ]);
    const discountInfo = getHospitalDiscountInfo(req.user.name, requests, hospitals);
    // Instant push to the driver app (fire and forget; polling in the app is the fallback).
    const nr = result.request || {};
    fcm
      .pushToDrivers({
        type: 'new_order',
        id: nr.id,
        hospital_name: nr.hospital_name || req.user.name,
        waste_type: nr.waste_type,
        quantity: nr.quantity,
      })
      .catch((err) => console.error('push failed:', err.message));
    res.status(201).json({
      request: result.request,
      invoice: result.invoice,
      balance: result.balance,
      discountInfo,
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// Driver app registers / removes its FCM device token.
app.post('/api/driver/fcm-token', requireAuth(['transport']), async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (!token || token.length > 4096) return res.status(400).json({ error: 'token مطلوب' });
    await fcm.registerToken(req.user.id, token);
    res.json({ ok: true, configured: fcm.isFcmConfigured() });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.post('/api/driver/fcm-token/remove', requireAuth(['transport']), async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (token) await fcm.unregisterToken(token);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// --- Web driver view --------------------------------------------------
// The Android driver app stays the main tool; this is the same shipment flow
// on the web, so a demo driver (and any driver a company adds) has a page.
app.get('/api/driver/shipments', requireAuth(['driver']), async (req, res) => {
  try {
    const shipments = await store.listDriverShipments(req.user);
    res.json({
      shipments,
      driver: { id: req.user.id, name: req.user.name, company_name: req.user.company_name },
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.patch('/api/driver/shipments/:id/status', requireUuidParam(BAD_REQUEST_ID), requireAuth(['driver']), async (req, res) => {
  try {
    const result = await store.updateDriverShipmentStatus(req.user, req.params.id, req.body?.status);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ request: result.request });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.get('/api/driver/tracking/:id', requireUuidParam(BAD_REQUEST_ID), requireAuth(['driver']), async (req, res) => {
  try {
    const result = await store.getTracking(req.params.id, req.user);
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'خطأ أثناء قراءة الموقع') });
  }
});

// --- Transport company: its drivers and shipment assignment -----------
app.get('/api/transport/drivers', requireAuth(['transport']), async (req, res) => {
  try {
    const drivers = store.listCompanyDrivers(req.user.id);
    const mine = (await store.getAllRequestsEnriched()).filter(
      (r) => r.transport_company_id === req.user.id && (r.status === 'transit' || r.status === 'arrived')
    );
    const byDriver = {};
    for (const r of mine) {
      if (r.driver_id) {
        byDriver[r.driver_id] = {
          id: r.id,
          code: 'EM-' + String(r.id).slice(0, 6).toUpperCase(),
          hospital_name: r.hospital_name,
          status: r.status,
        };
      }
    }
    res.json({
      drivers: drivers.map((d) => ({ ...d, current: byDriver[d.id] || null })),
      assignable: mine.map((r) => ({
        id: r.id,
        code: 'EM-' + String(r.id).slice(0, 6).toUpperCase(),
        hospital_name: r.hospital_name,
        status: r.status,
        driver_id: r.driver_id || null,
        driver_name: r.driver_name || null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.post('/api/transport/assign', requireAuth(['transport']), async (req, res) => {
  try {
    const result = await store.assignDriver(req.user, req.body || {});
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, driver: result.driver });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.patch('/api/requests/:id/status', requireUuidParam(BAD_REQUEST_ID), requireAuth(['owner', 'transport']), async (req, res) => {
  try {
    const result = await store.updateRequestStatus(req.params.id, req.body?.status, req.user);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ request: result.request });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// --- Live vehicle tracking: the driver app posts GPS points, watchers read them ---
app.post('/api/tracking/:id', requireUuidParam(BAD_REQUEST_ID), trackingLimiter, requireAuth(['transport']), async (req, res) => {
  try {
    const result = await store.addTrackingPoint(req.params.id, req.user, req.body || {});
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    res.json({ ok: true, latest: result.latest, auto_arrived: result.auto_arrived || null });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'خطأ أثناء حفظ الموقع') });
  }
});

app.get('/api/tracking/:id', requireUuidParam(BAD_REQUEST_ID), requireAuth(['hospital', 'owner', 'transport']), async (req, res) => {
  try {
    const result = await store.getTracking(req.params.id, req.user);
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'خطأ أثناء قراءة الموقع') });
  }
});

app.delete('/api/requests/:id', requireUuidParam(BAD_REQUEST_ID), requireAuth(['hospital', 'owner']), blockDemoWrite, async (req, res) => {
  try {
    const result = await store.deleteOrCancelRequest(req.params.id, req.user);
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true, balance: result.balance });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

// --- سجل زيارات الموقع (للمالك) ---
app.get('/api/admin/visits', requireAuth(['owner']), (req, res) => {
  try {
    const scope = String(req.query.scope || 'visitors');
    const includeInternal = scope === 'all';
    const includeBots = scope === 'all';
    res.json({
      summary: visits.summary({ includeInternal, includeBots }),
      visits: visits.list({ limit: Number(req.query.limit) || 200, includeInternal, includeBots }),
      settings: visits.getSettings(),
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر تحميل سجل الزيارات') });
  }
});

app.patch('/api/admin/visits/settings', requireAuth(['owner']), blockDemoWrite, (req, res) => {
  try {
    const body = req.body || {};
    const result = visits.setSettings({
      notifyEmail: typeof body.notifyEmail === 'string' ? body.notifyEmail : undefined,
      notifyEnabled: typeof body.notifyEnabled === 'boolean' ? body.notifyEnabled : undefined,
    });
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ settings: result.settings });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر حفظ إعدادات الإشعار') });
  }
});

app.delete('/api/admin/visits/:id', requireUuidParam(BAD_REQUEST_ID), requireAuth(['owner']), blockDemoWrite, (req, res) => {
  try {
    const removed = visits.removeVisit(req.params.id);
    if (!removed) return res.status(404).json({ error: 'الزيارة غير موجودة' });
    res.json({ ok: true, summary: visits.summary({ includeInternal: true }) });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر حذف الزيارة') });
  }
});

app.delete('/api/admin/visits', requireAuth(['owner']), blockDemoWrite, (req, res) => {
  try {
    const removed = visits.clearVisits();
    res.json({ ok: true, removed, summary: visits.summary({ includeInternal: true }) });
  } catch (err) {
    res.status(500).json({ error: publicError(err, 'تعذّر مسح السجل') });
  }
});

// --- Admin Management (Hospitals & Transport Companies) ---
app.get('/api/admin/overview', requireAuth(['owner']), async (req, res) => {
  try {
    const demoView = Boolean(req.user.demo);
    const [rawHospitals, allRequests] = await Promise.all([
      store.getAllHospitalsEnriched(),
      store.getAllRequestsEnriched(),
    ]);
    const requests = allRequests.filter((r) => (demoView ? isDemoRequest(r) : !isDemoRequest(r)));

    const reqStatsByHosp = {};
    for (const r of requests) {
      if (!reqStatsByHosp[r.hospital_name]) {
        reqStatsByHosp[r.hospital_name] = { count: 0, weight: 0, spent: 0 };
      }
      reqStatsByHosp[r.hospital_name].count++;
      reqStatsByHosp[r.hospital_name].weight = roundMoney(
        reqStatsByHosp[r.hospital_name].weight + Number(r.quantity || 0)
      );
      reqStatsByHosp[r.hospital_name].spent = roundMoney(
        reqStatsByHosp[r.hospital_name].spent + Number(r.invoice_total || 0)
      );
    }

    const reqStatsByTrans = {};
    for (const r of requests) {
      if (!r.transport_company_id) continue;
      if (!reqStatsByTrans[r.transport_company_id]) {
        reqStatsByTrans[r.transport_company_id] = { count: 0, weight: 0 };
      }
      reqStatsByTrans[r.transport_company_id].count++;
      reqStatsByTrans[r.transport_company_id].weight = roundMoney(
        reqStatsByTrans[r.transport_company_id].weight + Number(r.quantity || 0)
      );
    }

    const hospitals = rawHospitals.map(({ password, ...rest }) => rest);
    const transports = store.ext.transports.map(({ password_hash, ...rest }) => rest);

    res.json({
      hospitals: hospitals.filter((h) => (demoView ? isDemoHospital(h) : !isDemoHospital(h))),
      transports: transports.filter((t) => (demoView ? isDemoTransport(t) : !isDemoTransport(t))),
      reqStatsByHosp,
      reqStatsByTrans,
    });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.get('/api/admin/hospitals/:id/tax-registry', requireUuidParam(BAD_ACCOUNT_ID), requireAuth(['owner']), blockDemoWrite, async (req, res) => {
  try {
    const doc = await sb.getHospitalTaxRegistry(req.params.id);
    if (!doc) return res.status(404).json({ error: 'لا يوجد سجل ضريبي' });
    res.json({ tax_registry: doc });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.patch('/api/admin/hospitals/:id', requireUuidParam(BAD_ACCOUNT_ID), requireAuth(['owner']), blockDemoWrite, async (req, res) => {
  try {
    const result = await store.updateHospitalAdmin(req.params.id, req.body || {});
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.delete('/api/admin/hospitals/:id', requireUuidParam(BAD_ACCOUNT_ID), requireAuth(['owner']), blockDemoWrite, async (req, res) => {
  try {
    const result = await store.deleteHospitalAdmin(req.params.id);
    if (!result.ok) return res.status(404).json({ error: result.error });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: publicError(err) });
  }
});

app.patch('/api/admin/transports/:id', requireAuth(['owner']), blockDemoWrite, (req, res) => {
  const t = store.ext.transports.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'شركة النقل غير موجودة' });

  if (req.body?.status === 'approved' || req.body?.status === 'pending') {
    t.status = req.body.status;
  }
  if (typeof req.body?.password === 'string' && req.body.password.trim()) {
    const p = req.body.password.trim();
    if (p.length < 6) return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
    t.password_hash = hashPassword(p);
  }
  store._persist();
  res.json({ ok: true });
});

app.delete('/api/admin/transports/:id', requireAuth(['owner']), blockDemoWrite, (req, res) => {
  const idx = store.ext.transports.findIndex((x) => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'شركة النقل غير موجودة' });
  store.ext.transports.splice(idx, 1);
  store._persist();
  res.json({ ok: true });
});

// Driver app download. The platform edge answers the bare .apk path with 404,
// so the APK is served through this route with an attachment header instead.
app.get('/download/driver-app', (req, res) => {
  res.download(path.join(__dirname, 'assets', 'ecomed-driver.apk'), 'ecomed-driver.apk');
});

// Hospital Android app download (same reason for the route as the driver app).
app.get('/download/hospital-app', (req, res) => {
  res.download(path.join(__dirname, 'assets', 'ecomed-hospital.apk'), 'ecomed-hospital.apk');
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Friendly Arabic 404 for anything that is not a file, an API call, or a known route.
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'العنصر المطلوب غير موجود' });
  }
  res.status(404).sendFile(path.join(__dirname, '404.html'));
});

await store.init();
await visits.init();
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Eco Med Egypt running on http://0.0.0.0:${PORT}`);
});
