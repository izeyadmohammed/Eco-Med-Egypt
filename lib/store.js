import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  calculateInvoice,
  getHospitalDiscountInfo,
  hashPassword,
  verifyPassword,
  roundMoney,
  VEHICLE_TYPES,
  validateTopUpRequest,
  parseImageDataUrl,
  normalizeEmail,
  isValidEmail,
  generateOtpCode,
  hashOtp,
  verifyOtpHash,
} from './domain.js';
import * as sb from './supabase.js';
import { haversineMeters, resolveCoordsFromLocation } from './geo.js';
import {
  DEMO,
  DEMO_ROLES,
  DEMO_WALLET_START,
  DEMO_DISCOUNT_PERCENT,
  DEMO_ORDER_SPECS,
  demoInvoice,
  demoStartPoint,
  isDemoHospitalName,
} from './demo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const EXT_PATH = path.join(DATA_DIR, 'extensions.json');

// الوصول التلقائي: الشحنة بتتعلّم "وصلت للمنشأة" لما آخر إشارة موقع تبقى
// جوه النطاق ده من إحداثيات المستشفى، وبشرط إن دقة الـ GPS مقبولة.
const AUTO_ARRIVE_RADIUS_M = 250;

// أرقام الموبايل ممكن تتكتب 01123456789 أو +201123456789 أو 201123456789 أو 0020...
// بنولّد كل الصيغ المقبولة عشان الدخول يشتغل مهما كانت صيغة الرقم المخزّنة.
function phoneVariants(raw) {
  let s = String(raw || '').trim().replace(/[\s\-()]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('0020')) s = s.slice(4);
  else if (s.startsWith('20') && s.length === 12) s = s.slice(2);
  if (!s.startsWith('0')) s = '0' + s;
  const out = new Set([s]);
  if (/^0\d{10}$/.test(s)) {
    out.add('+20' + s.slice(1));
    out.add('20' + s.slice(1));
    out.add(s.slice(1));
  }
  return [...out];
}
const AUTO_ARRIVE_MAX_ACCURACY_M = 500;

function makeId(prefix = '') {
  return prefix + crypto.randomUUID();
}

function constantTimeStringMatch(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf-8');
  const b = Buffer.from(String(bStr || ''), 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyStoredPassword(plain, stored) {
  if (!stored) return false;
  if (String(stored).includes(':')) {
    return verifyPassword(plain, stored);
  }
  return constantTimeStringMatch(plain, stored);
}

class Store {
  constructor() {
    this.ext = this._load();
    this._payCache = null;
    // Live vehicle positions, keyed by request id. In-memory only: live
    // tracking is ephemeral by nature and resumes with the driver's next ping.
    this.tracking = new Map();
  }

  _load() {
    try {
      if (fs.existsSync(EXT_PATH)) {
        const raw = fs.readFileSync(EXT_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            admin: parsed.admin || null,
            hospitalMeta: parsed.hospitalMeta || {},
            requestMeta: parsed.requestMeta || {},
            transports: Array.isArray(parsed.transports) ? parsed.transports : [],
            drivers: Array.isArray(parsed.drivers) ? parsed.drivers : [],
            transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
            passwordResets: parsed.passwordResets && typeof parsed.passwordResets === 'object' ? parsed.passwordResets : {},
            clientRequests: parsed.clientRequests && typeof parsed.clientRequests === 'object' ? parsed.clientRequests : {},
          };
        }
      }
    } catch (err) {
      console.warn('Failed to load extensions.json:', err.message);
    }
    return {
      admin: null,
      hospitalMeta: {},
      requestMeta: {},
      transports: [],
      drivers: [],
      transactions: [],
      passwordResets: {},
      clientRequests: {},
    };
  }

  async init() {
    try {
      const remote = await sb.loadState();
      if (remote && typeof remote === 'object') {
        this.ext = {
          admin: remote.admin || null,
          hospitalMeta: remote.hospitalMeta || {},
          requestMeta: remote.requestMeta || {},
          transports: Array.isArray(remote.transports) ? remote.transports : [],
          drivers: Array.isArray(remote.drivers) ? remote.drivers : [],
          transactions: Array.isArray(remote.transactions) ? remote.transactions : [],
          passwordResets: remote.passwordResets && typeof remote.passwordResets === 'object' ? remote.passwordResets : {},
          clientRequests: remote.clientRequests && typeof remote.clientRequests === 'object' ? remote.clientRequests : {},
        };
      } else {
        await sb.saveState(this.ext);
      }
      this.remoteOk = true;
    } catch (err) {
      this.remoteOk = false;
      console.warn('Remote state unavailable, using local file only:', err.message);
    }
  }

  _persistRemote() {
    if (!this.remoteOk) return;
    this._saving = (this._saving || Promise.resolve())
      .then(() => sb.saveState(this.ext))
      .catch((err) => console.warn('Remote persist failed:', err.message));
  }

  _persist() {
    this._persistRemote();
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(EXT_PATH, JSON.stringify(this.ext, null, 2), 'utf-8');
    } catch (err) {
      console.warn('Store persist warning:', err.message);
    }
  }

  _getHospMeta(hospitalId) {
    const m = this.ext.hospitalMeta[hospitalId] || {};
    return {
      hospital_type: m.hospital_type || 'private',
      wallet_balance: roundMoney(m.wallet_balance || 0),
    };
  }

  _enrichHospital(h) {
    if (!h) return null;
    const meta = this._getHospMeta(h.id);
    return {
      ...h,
      hospital_type: meta.hospital_type,
      wallet_balance: meta.wallet_balance,
    };
  }

  _enrichRequest(r, hospitalsByName = null) {
    if (!r) return null;
    const meta = this.ext.requestMeta[r.id] || {};
    const h = hospitalsByName ? hospitalsByName[r.hospital_name] : null;
    const hospMeta = h ? this._getHospMeta(h.id) : null;
    return {
      ...r,
      hospital_type: meta.hospital_type || (hospMeta && hospMeta.hospital_type) || 'private',
      vehicle_type: meta.vehicle_type || 'small_van',
      invoice_subtotal: meta.invoice_subtotal ?? null,
      discount_percent: meta.discount_percent ?? 0,
      gov_subsidy_percent: meta.gov_subsidy_percent ?? 0,
      discount_amount: meta.discount_amount ?? 0,
      invoice_total: meta.invoice_total ?? null,
      payment_status: meta.payment_status || null,
      transport_company_id: meta.transport_company_id || null,
      transport_company_name: meta.transport_company_name || null,
      driver_id: meta.driver_id || null,
      driver_name: meta.driver_name || null,
      demo: Boolean(meta.demo),
    };
  }

  needsAdminSetup() {
    const envPass = String(process.env.ADMIN_PASSWORD || '').trim();
    if (envPass) return false;
    return !this.ext.admin || !this.ext.admin.password_hash;
  }

  claimAdmin(phone, password) {
    if (!this.needsAdminSetup()) {
      return { ok: false, error: 'تم إعداد حساب الإدارة مسبقاً' };
    }
    const cleanPhone = String(phone || '').trim();
    const cleanPass = String(password || '');
    if (!/^01[0125][0-9]{8}$/.test(cleanPhone)) {
      return { ok: false, error: 'أدخل رقم هاتف مصري صحيح مكون من 11 رقم' };
    }
    if (cleanPass.length < 6) {
      return { ok: false, error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' };
    }
    this.ext.admin = {
      phone: cleanPhone,
      name: 'إدارة النظام',
      password_hash: hashPassword(cleanPass),
      created_at: new Date().toISOString(),
    };
    this._persist();
    return { ok: true, user: { id: 'owner', phone: cleanPhone, name: 'إدارة النظام', role: 'owner' } };
  }

  async authenticate(identifier, password) {
    const rawId = String(identifier || '').trim();
    const byEmail = rawId.includes('@');
    const loginEmail = byEmail ? normalizeEmail(rawId) : '';
    const cleanPhone = byEmail ? '' : rawId;
    const cleanPass = String(password || '');

    // 1. Env-configured admin
    const envPass = String(process.env.ADMIN_PASSWORD || '').trim();
    const envPhone = String(process.env.ADMIN_PHONE || '').trim();
    if (envPass) {
      const phoneMatches = !envPhone || cleanPhone === envPhone;
      if (phoneMatches && constantTimeStringMatch(cleanPass, envPass)) {
        return { ok: true, user: { id: 'owner', phone: cleanPhone, name: 'إدارة النظام', role: 'owner' } };
      }
    }

    // 2. Claimed admin
    if (this.ext.admin && this.ext.admin.phone === cleanPhone) {
      if (verifyPassword(cleanPass, this.ext.admin.password_hash)) {
        return { ok: true, user: { id: 'owner', phone: cleanPhone, name: 'إدارة النظام', role: 'owner' } };
      }
      return { ok: false, error: 'رقم الهاتف أو البريد الإلكتروني أو كلمة المرور غير صحيحة.' };
    }

    // 3. Real Supabase hospital lookup
    let hosp = null;
    if (byEmail) {
      hosp = isValidEmail(loginEmail) ? await sb.findHospitalByEmail(loginEmail) : null;
    } else {
      for (const candidate of phoneVariants(cleanPhone)) {
        hosp = await sb.findHospitalByPhone(candidate);
        if (hosp) break;
      }
    }
    if (hosp) {
      if (!verifyStoredPassword(cleanPass, hosp.password)) {
        return { ok: false, error: 'رقم الهاتف أو البريد الإلكتروني أو كلمة المرور غير صحيحة.' };
      }
      if (hosp.status !== 'approved') {
        return { ok: false, error: 'حساب المستشفى لا يزال قيد المراجعة والتفعيل من الإدارة.' };
      }
      if (!String(hosp.password).includes(':')) {
        try { await sb.updateHospitalById(hosp.id, { password: hashPassword(cleanPass) }); } catch {}
      }
      const meta = this._getHospMeta(hosp.id);
      return {
        ok: true,
        user: {
          id: hosp.id,
          phone: hosp.phone,
          email: hosp.email || '',
          name: hosp.hospital_name,
          hospital_type: meta.hospital_type,
          wallet_balance: meta.wallet_balance,
          address: hosp.address,
          location: hosp.location,
          role: 'hospital',
        },
      };
    }

    // 4. Registered transport companies
    const trans = byEmail
      ? this.ext.transports.find((t) => t.email && normalizeEmail(t.email) === loginEmail)
      : this.ext.transports.find((t) => phoneVariants(cleanPhone).includes(String(t.phone || '').trim()));
    if (trans) {
      if (!verifyPassword(cleanPass, trans.password_hash)) {
        return { ok: false, error: 'رقم الهاتف أو البريد الإلكتروني أو كلمة المرور غير صحيحة.' };
      }
      if (trans.status !== 'approved') {
        return { ok: false, error: 'حساب شركة النقل لا يزال قيد المراجعة والتفعيل من الإدارة.' };
      }
      return {
        ok: true,
        user: {
          id: trans.id,
          phone: trans.phone,
          email: trans.email || '',
          name: trans.company_name,
          address: trans.address,
          license_number: trans.license_number,
          fleet_types: trans.fleet_types || [],
          role: 'transport',
        },
      };
    }

    return { ok: false, error: 'رقم الهاتف أو البريد الإلكتروني أو كلمة المرور غير صحيحة.' };
  }

  async getUserProfile(sessionUser) {
    if (!sessionUser) return null;
    if (sessionUser.role === 'owner') {
      return { id: 'owner', phone: sessionUser.phone, name: 'إدارة النظام', role: 'owner' };
    }
    if (sessionUser.role === 'hospital') {
      const h = await sb.findHospitalById(sessionUser.id);
      if (!h || h.status !== 'approved') return null;
      const meta = this._getHospMeta(h.id);
      return {
        id: h.id,
        phone: h.phone,
        email: h.email || '',
        name: h.hospital_name,
        hospital_type: meta.hospital_type,
        address: h.address,
        location: h.location,
        wallet_balance: meta.wallet_balance,
        role: 'hospital',
      };
    }
    if (sessionUser.role === 'transport') {
      const t = this.ext.transports.find((x) => x.id === sessionUser.id);
      if (!t || t.status !== 'approved') return null;
      return {
        id: t.id,
        phone: t.phone,
        email: t.email || '',
        name: t.company_name,
        address: t.address,
        license_number: t.license_number,
        fleet_types: t.fleet_types || [],
        role: 'transport',
      };
    }
    if (sessionUser.role === 'driver') {
      const d = (this.ext.drivers || []).find((x) => x.id === sessionUser.id);
      if (!d || d.status === 'inactive') return null;
      const company = this.ext.transports.find((t) => t.id === d.company_id);
      if (!company || company.status !== 'approved') return null;
      return {
        id: d.id,
        phone: d.phone,
        name: d.name,
        role: 'driver',
        company_id: company.id,
        company_name: company.company_name,
      };
    }
    return null;
  }

  async _isEmailTaken(email) {
    const clean = normalizeEmail(email);
    if (!clean) return false;
    if (this.ext.transports.some((t) => normalizeEmail(t.email) === clean)) return true;
    if (await sb.findHospitalByEmail(clean)) return true;
    return false;
  }

  async findAccountByEmail(email) {
    const clean = normalizeEmail(email);
    if (!clean) return null;
    const hosp = await sb.findHospitalByEmail(clean);
    if (hosp) {
      return { kind: 'hospital', id: hosp.id, name: hosp.hospital_name, email: clean };
    }
    const trans = this.ext.transports.find((t) => normalizeEmail(t.email) === clean);
    if (trans) {
      return { kind: 'transport', id: trans.id, name: trans.company_name, email: clean };
    }
    return null;
  }

  async createPasswordResetCode(email, secret) {
    const clean = normalizeEmail(email);
    if (!isValidEmail(clean)) {
      return { ok: false, error: 'أدخل بريداً إلكترونياً صحيحاً' };
    }
    if (!this.ext.passwordResets || typeof this.ext.passwordResets !== 'object') {
      this.ext.passwordResets = {};
    }
    const now = Date.now();
    const existing = this.ext.passwordResets[clean];
    if (existing && existing.lastSentAt && now - existing.lastSentAt < 60 * 1000) {
      const waitSec = Math.ceil((60 * 1000 - (now - existing.lastSentAt)) / 1000);
      return { ok: false, status: 429, error: `يرجى الانتظار ${waitSec} ثانية قبل طلب كود جديد.` };
    }

    const account = await this.findAccountByEmail(clean);
    if (!account) {
      return { ok: true, found: false };
    }

    const code = generateOtpCode();
    this.ext.passwordResets[clean] = {
      email: clean,
      accountKind: account.kind,
      accountId: account.id,
      codeHash: hashOtp(clean, code, secret),
      expiresAt: now + 10 * 60 * 1000,
      attempts: 0,
      lastSentAt: now,
    };
    this._persist();
    return { ok: true, found: true, account, code };
  }

  async confirmPasswordReset({ email, code, newPassword }, secret) {
    const cleanEmail = normalizeEmail(email);
    const cleanCode = String(code || '').trim();
    const cleanPass = String(newPassword || '');

    if (!isValidEmail(cleanEmail)) {
      return { ok: false, error: 'أدخل بريداً إلكترونياً صحيحاً' };
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      return { ok: false, error: 'كود التحقق يجب أن يكون مكوناً من 6 أرقام' };
    }
    if (cleanPass.length < 6) {
      return { ok: false, error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' };
    }

    const resets = this.ext.passwordResets || {};
    const entry = resets[cleanEmail];
    if (!entry) {
      return { ok: false, error: 'كود التحقق غير صحيح أو منتهي الصلاحية' };
    }
    if (Date.now() > Number(entry.expiresAt || 0)) {
      delete resets[cleanEmail];
      this._persist();
      return { ok: false, error: 'انتهت صلاحية كود التحقق، اطلب كوداً جديداً' };
    }
    if (Number(entry.attempts || 0) >= 5) {
      delete resets[cleanEmail];
      this._persist();
      return { ok: false, error: 'تم تجاوز الحد الأقصى للمحاولات، اطلب كوداً جديداً' };
    }

    if (!verifyOtpHash(cleanEmail, cleanCode, entry.codeHash, secret)) {
      entry.attempts = Number(entry.attempts || 0) + 1;
      if (entry.attempts >= 5) {
        delete resets[cleanEmail];
      }
      this._persist();
      return { ok: false, error: 'كود التحقق غير صحيح' };
    }

    const newHash = hashPassword(cleanPass);
    if (entry.accountKind === 'hospital') {
      const h = await sb.findHospitalById(entry.accountId);
      if (!h) return { ok: false, error: 'الحساب غير موجود' };
      await sb.updateHospitalById(h.id, { password: newHash });
    } else if (entry.accountKind === 'transport') {
      const t = this.ext.transports.find((x) => x.id === entry.accountId);
      if (!t) return { ok: false, error: 'الحساب غير موجود' };
      t.password_hash = newHash;
    } else {
      return { ok: false, error: 'الحساب غير موجود' };
    }

    delete resets[cleanEmail];
    this._persist();
    return { ok: true };
  }

  async registerHospital(input, opts = {}) {
    const hospital_name = String(input.hospital_name || '').trim();
    const hospital_type = input.hospital_type === 'government' ? 'government' : input.hospital_type === 'private' ? 'private' : null;
    const phone = String(input.phone || '').trim();
    const email = normalizeEmail(input.email);
    const password = String(input.password || '');
    const address = String(input.address || '').trim();
    const location = String(input.location || '').trim();
    const tax_registry = input.tax_registry ? String(input.tax_registry) : null;

    if (!hospital_name || hospital_name.length < 3) {
      return { ok: false, error: 'أدخل اسم المستشفى بشكل صحيح' };
    }
    if (!hospital_type) {
      return { ok: false, error: 'يرجى تحديد نوع المستشفى (حكومي أو خاص)' };
    }
    if (!/^01[0125][0-9]{8}$/.test(phone)) {
      return { ok: false, error: 'أدخل رقم هاتف مصري صحيح مكون من 11 رقم' };
    }
    if (!email) {
      return { ok: false, error: 'البريد الإلكتروني مطلوب' };
    }
    if (!isValidEmail(email)) {
      return { ok: false, error: 'البريد الإلكتروني غير صحيح، اكتبه بشكل صحيح مثل name@example.com' };
    }
    if (password.length < 6) {
      return { ok: false, error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' };
    }
    if (!address) {
      return { ok: false, error: 'يرجى إدخال العنوان التفصيلي' };
    }
    if (!/^https?:\/\//i.test(location)) {
      return { ok: false, error: 'رابط الموقع يجب أن يبدأ بـ https:// أو http://' };
    }
    if (
      (this.ext.admin && this.ext.admin.phone === phone) ||
      this.ext.transports.some((t) => t.phone === phone) ||
      (await sb.findHospitalByPhone(phone))
    ) {
      return { ok: false, error: 'رقم الهاتف مسجّل بالفعل في المنصة' };
    }
    if (await this._isEmailTaken(email)) {
      return { ok: false, error: 'البريد الإلكتروني مسجّل بالفعل في المنصة' };
    }
    if (await sb.findHospitalByName(hospital_name)) {
      return { ok: false, error: 'اسم المستشفى مسجّل بالفعل' };
    }

    if (opts.dryRun) return { ok: true, email };

    const created = await sb.insertHospital({
      hospital_name,
      phone,
      email,
      password: hashPassword(password),
      address,
      location,
      tax_registry,
      status: 'pending',
    });

    this.ext.hospitalMeta[created.id] = {
      hospital_type,
      wallet_balance: 0,
    };
    this._persist();
    return { ok: true, id: created.id };
  }

  async registerTransport(input, opts = {}) {
    const company_name = String(input.company_name || '').trim();
    const phone = String(input.phone || '').trim();
    const email = normalizeEmail(input.email);
    const password = String(input.password || '');
    const address = String(input.address || '').trim();
    const license_number = String(input.license_number || '').trim();
    const license_doc = input.license_doc ? String(input.license_doc) : null;
    const rawFleet = Array.isArray(input.fleet_types) ? input.fleet_types : [];
    const fleet_types = rawFleet.filter((f) => Object.prototype.hasOwnProperty.call(VEHICLE_TYPES, f));

    if (!company_name || company_name.length < 3) {
      return { ok: false, error: 'أدخل اسم شركة النقل بشكل صحيح' };
    }
    if (!/^01[0125][0-9]{8}$/.test(phone)) {
      return { ok: false, error: 'أدخل رقم هاتف مصري صحيح مكون من 11 رقم' };
    }
    if (!email) {
      return { ok: false, error: 'البريد الإلكتروني مطلوب' };
    }
    if (!isValidEmail(email)) {
      return { ok: false, error: 'البريد الإلكتروني غير صحيح، اكتبه بشكل صحيح مثل name@example.com' };
    }
    if (password.length < 6) {
      return { ok: false, error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' };
    }
    if (!address) {
      return { ok: false, error: 'يرجى إدخال عنوان مقر الشركة' };
    }
    if (!license_number) {
      return { ok: false, error: 'يرجى إدخال رقم الترخيص البيئي / السجل التجاري' };
    }
    if (!fleet_types.length) {
      return { ok: false, error: 'اختر نوع سيارة واحد على الأقل من أسطول الشركة' };
    }
    if (
      (this.ext.admin && this.ext.admin.phone === phone) ||
      this.ext.transports.some((t) => t.phone === phone) ||
      (await sb.findHospitalByPhone(phone))
    ) {
      return { ok: false, error: 'رقم الهاتف مسجّل بالفعل في المنصة' };
    }
    if (await this._isEmailTaken(email)) {
      return { ok: false, error: 'البريد الإلكتروني مسجّل بالفعل في المنصة' };
    }
    if (this.ext.transports.some((t) => t.company_name === company_name)) {
      return { ok: false, error: 'اسم شركة النقل مسجّل بالفعل' };
    }

    if (opts.dryRun) return { ok: true, email };

    const row = {
      id: makeId('trans-'),
      company_name,
      phone,
      email,
      password_hash: hashPassword(password),
      address,
      license_number,
      license_doc,
      fleet_types,
      status: 'pending',
      created_at: new Date().toISOString(),
    };
    this.ext.transports.unshift(row);
    this._persist();
    return { ok: true, id: row.id };
  }

  async topUpWallet(hospitalId, paymentInfo) {
    const hosp = await sb.findHospitalById(hospitalId);
    if (!hosp) return { ok: false, error: 'المستشفى غير موجودة' };

    const meta = this._getHospMeta(hosp.id);
    const newBal = roundMoney(meta.wallet_balance + paymentInfo.amount);
    this.ext.hospitalMeta[hosp.id] = { ...meta, wallet_balance: newBal };

    const prefix = paymentInfo.method === 'instapay' ? 'PAY-INSTA-' : 'PAY-VISA-';
    const ref = prefix + Math.floor(10000 + Math.random() * 89999);
    const tx = {
      id: makeId('tx-'),
      hospital_id: hosp.id,
      hospital_name: hosp.hospital_name,
      type: 'topup',
      method: paymentInfo.method,
      amount: paymentInfo.amount,
      reference: ref,
      note:
        paymentInfo.method === 'instapay'
          ? `شحن رصيد عبر إنستاباي (${paymentInfo.maskedTarget})`
          : `شحن رصيد ببطاقة فيزا (${paymentInfo.maskedTarget})`,
      created_at: new Date().toISOString(),
    };
    this.ext.transactions.unshift(tx);
    this._persist();
    return { ok: true, balance: newBal, transaction: tx };
  }

  // --- Manual wallet top-up: payment instructions + receipt review ---
  async getPaymentSettings(force = false) {
    const now = Date.now();
    if (!force && this._payCache && now - this._payCache.at < 30000) return this._payCache.value;
    let stored = null;
    try {
      stored = await sb.loadSettings();
    } catch {
      stored = null;
    }
    const value = {
      instapay: {
        name: String(stored?.instapay?.name || ''),
        number: String(stored?.instapay?.number || 'izeyadmohamed@instapay'),
        link: String(stored?.instapay?.link || 'https://ipn.eg/S/izeyadmohamed/instapay/7iKM2O'),
        qr_path: String(stored?.instapay?.qr_path || ''),
      },
      wallet: {
        name: String(stored?.wallet?.name || ''),
        number: String(stored?.wallet?.number || ''),
        qr_path: String(stored?.wallet?.qr_path || ''),
      },
      note: String(
        stored?.note ||
          'حوّل المبلغ أولاً على الحساب الموضح، ثم ارفع صورة إثبات التحويل. يُضاف الرصيد بعد مراجعة الإدارة.'
      ),
    };
    this._payCache = { at: now, value };
    return value;
  }

  async savePaymentSettings(patch = {}) {
    const current = await this.getPaymentSettings(true);
    const next = {
      instapay: { ...current.instapay, ...(patch.instapay || {}) },
      wallet: { ...current.wallet, ...(patch.wallet || {}) },
      note: typeof patch.note === 'string' ? patch.note.slice(0, 400) : current.note,
    };
    for (const method of ['instapay', 'wallet']) {
      next[method].name = String(next[method].name || '').trim().slice(0, 60);
      next[method].number = String(next[method].number || '').trim().slice(0, 60);
      next[method].link = String(next[method].link || '').trim().slice(0, 200);
      next[method].qr_path = String(next[method].qr_path || '').trim().slice(0, 200);
      if (next[method].link && !/^https?:\/\//i.test(next[method].link)) {
        return { ok: false, error: 'لينك الدفع يجب أن يبدأ بـ https://' };
      }
    }
    await sb.saveSettings(next);
    this._payCache = { at: Date.now(), value: next };
    return { ok: true, settings: next };
  }

  async savePaymentQr(method, dataUrl) {
    if (!['instapay', 'wallet'].includes(method)) return { ok: false, error: 'وسيلة دفع غير معروفة' };
    const image = parseImageDataUrl(dataUrl);
    if (!image.ok) return image;
    const objectPath = `settings/qr-${method}.${image.ext}`;
    await sb.uploadObject(objectPath, image.bytes, image.mime);
    const saved = await this.savePaymentSettings({ [method]: { qr_path: objectPath } });
    if (!saved.ok) return saved;
    return { ok: true, settings: saved.settings };
  }

  async getPaymentQr(method) {
    if (!['instapay', 'wallet'].includes(method)) return null;
    const settings = await this.getPaymentSettings();
    const objectPath = settings[method].qr_path;
    if (!objectPath) return null;
    return sb.downloadObject(objectPath);
  }

  async createTopUpRequest(user, input) {
    const validated = validateTopUpRequest(input || {});
    if (!validated.ok) return validated;
    const hosp = await sb.findHospitalById(user.id);
    if (!hosp) return { ok: false, error: 'المستشفى غير موجودة' };

    const id = makeId('top-');
    const objectPath = `${hosp.id}/${id}.${validated.receipt.ext}`;
    await sb.uploadObject(objectPath, validated.receipt.bytes, validated.receipt.mime);

    let row = null;
    try {
      row = await sb.insertTopUpRequest({
        id,
        hospital_id: hosp.id,
        hospital_name: hosp.hospital_name,
        amount: validated.amount,
        method: validated.method,
        sender_number: validated.sender_number,
        reference: validated.reference || null,
        note: validated.note || null,
        receipt_path: objectPath,
        status: 'pending',
        created_at: new Date().toISOString(),
      });
    } catch (err) {
      await sb.deleteObject(objectPath);
      throw err;
    }
    return { ok: true, request: row };
  }

  async listTopUpRequests({ hospitalId = null, status = null, limit = 100 } = {}) {
    return sb.listTopUpRequests({ hospitalId, status, limit });
  }

  async getTopUpReceipt(id, actor) {
    const req = await sb.getTopUpRequest(id);
    if (!req || !req.receipt_path) return null;
    if (actor.role === 'hospital' && req.hospital_id !== actor.id) return null;
    return sb.downloadObject(req.receipt_path);
  }

  async cancelTopUpRequest(id, hospitalId) {
    const row = await sb.cancelTopUpRequest(id, hospitalId);
    if (!row) return { ok: false, error: 'لا يمكن إلغاء هذا الطلب (تمت مراجعته بالفعل أو غير موجود)' };
    return { ok: true, request: row };
  }

  // Balance moves only here, after an owner approves, and only once per request.
  async decideTopUpRequest(id, { action, adminNote = null } = {}) {
    const req = await sb.getTopUpRequest(id);
    if (!req) return { ok: false, error: 'طلب الشحن غير موجود' };
    if (req.status !== 'pending') return { ok: false, error: 'تمت مراجعة هذا الطلب بالفعل' };

    if (action === 'reject') {
      const claimed = await sb.claimTopUpRequest(id, 'rejected', { adminNote });
      if (!claimed) return { ok: false, error: 'تمت مراجعة هذا الطلب بالفعل' };
      return { ok: true, request: claimed, balance: null };
    }
    if (action !== 'approve') {
      return { ok: false, error: 'إجراء غير معروف' };
    }

    const claimed = await sb.claimTopUpRequest(id, 'approved', { adminNote });
    if (!claimed) return { ok: false, error: 'تمت مراجعة هذا الطلب بالفعل' };

    try {
      const meta = this._getHospMeta(claimed.hospital_id);
      const newBalance = roundMoney(meta.wallet_balance + Number(claimed.amount));
      this.ext.hospitalMeta[claimed.hospital_id] = { ...meta, wallet_balance: newBalance };
      const methodLabel = claimed.method === 'instapay' ? 'إنستاباي' : 'محفظة موبايل';
      this.ext.transactions.unshift({
        id: makeId('tx-'),
        hospital_id: claimed.hospital_id,
        hospital_name: claimed.hospital_name,
        type: 'topup',
        method: claimed.method,
        amount: Number(claimed.amount),
        reference: 'TOP-' + String(claimed.id).slice(-6).toUpperCase(),
        note: `شحن رصيد يدوي (${methodLabel}) — مرجع التحويل ${claimed.reference || 'غير مذكور'}`,
        created_at: new Date().toISOString(),
      });
      this._persist();
      return { ok: true, request: { ...claimed, status: 'approved' }, balance: newBalance };
    } catch (err) {
      await sb.revertTopUpRequest(id);
      throw err;
    }
  }

  async getAllHospitalsEnriched() {
    const rows = await sb.listHospitals();
    return rows.map((h) => this._enrichHospital(h));
  }

  async getAllRequestsEnriched() {
    const [reqs, hosps] = await Promise.all([sb.listRequests(), sb.listHospitals()]);
    const byName = {};
    for (const h of hosps) byName[h.hospital_name] = h;
    return reqs.map((r) => this._enrichRequest(r, byName));
  }

  // Offline sync: the browser sends a client_id with every order so a retry
  // (lost response, flaky network, double sync) never creates a second order.
  async createRequest(hospitalId, input) {
    const rawId = input && input.client_id;
    const clientId = typeof rawId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(rawId) ? rawId : null;
    if (!clientId) return this._createRequestOnce(hospitalId, input);

    const key = hospitalId + ':' + clientId;
    this._inflight = this._inflight || new Map();
    if (this._inflight.has(key)) return this._inflight.get(key);

    const run = (async () => {
      const done = (this.ext.clientRequests || {})[key];
      if (done) {
        const row = await sb.findRequestById(done.requestId);
        if (row) {
          const meta = this.ext.requestMeta[row.id] || {};
          return {
            ok: true,
            duplicate: true,
            request: { ...row, ...meta },
            invoice: done.invoice,
            balance: this._getHospMeta(hospitalId).wallet_balance,
          };
        }
        // The order was deleted or cancelled afterwards: do not recreate it silently.
        return { ok: false, code: 'ALREADY_PROCESSED', error: 'هذا الطلب تمت معالجته من قبل (ربما تم إلغاؤه).' };
      }
      const result = await this._createRequestOnce(hospitalId, input);
      if (result.ok) {
        this.ext.clientRequests = this.ext.clientRequests || {};
        this.ext.clientRequests[key] = { requestId: result.request.id, invoice: result.invoice, at: Date.now() };
        const cutoff = Date.now() - 30 * 86400000;
        for (const k of Object.keys(this.ext.clientRequests)) {
          if ((this.ext.clientRequests[k].at || 0) < cutoff) delete this.ext.clientRequests[k];
        }
        this._persist();
      }
      return result;
    })();
    this._inflight.set(key, run);
    try {
      return await run;
    } finally {
      this._inflight.delete(key);
    }
  }

  async _createRequestOnce(hospitalId, input) {
    const hosp = await sb.findHospitalById(hospitalId);
    if (!hosp) return { ok: false, error: 'المستشفى غير موجودة' };

    const wasteType = String(input.waste_type || '');
    const vehicleType = String(input.vehicle_type || 'small_van');
    const quantity = Number(input.quantity);
    const priority = input.priority === 'high' ? 'high' : 'normal';
    const notes = String(input.notes || '').trim().slice(0, 500);

    if (!Number.isFinite(quantity) || quantity < 0.1 || quantity > 10000) {
      return { ok: false, error: 'الكمية يجب أن تكون بين 0.1 و 10,000 كجم' };
    }
    if (!Object.prototype.hasOwnProperty.call(VEHICLE_TYPES, vehicleType)) {
      return { ok: false, error: 'يرجى اختيار نوع سيارة نقل صحيح' };
    }

    const [allReqs, allHosps] = await Promise.all([sb.listRequests(), sb.listHospitals()]);
    const hospMeta = this._getHospMeta(hosp.id);
    const discountInfo = getHospitalDiscountInfo(hosp.hospital_name, allReqs, allHosps);

    const invoice = calculateInvoice({
      wasteType,
      quantity,
      priority,
      vehicleType,
      hospitalType: hospMeta.hospital_type,
      discountPercent: discountInfo.discountPercent,
    });

    const currentBalance = hospMeta.wallet_balance;
    if (currentBalance < invoice.totalAmount) {
      return {
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        required: invoice.totalAmount,
        balance: currentBalance,
        error: `رصيد المحفظة غير كافٍ (${currentBalance.toFixed(2)} ج.م). قيمة الفاتورة ${invoice.totalAmount.toFixed(2)} ج.م — يرجى شحن الرصيد عبر إنستاباي أو فيزا.`,
      };
    }

    // Reserve the amount before the network call, so two concurrent orders cannot spend the same balance.
    const newBal = roundMoney(currentBalance - invoice.totalAmount);
    this.ext.hospitalMeta[hosp.id] = { ...hospMeta, wallet_balance: newBal };

    // Insert real request row in Supabase
    let createdReq;
    try {
      createdReq = await sb.insertRequest({
        hospital_name: hosp.hospital_name,
        waste_type: wasteType,
        quantity,
        priority,
        notes,
        status: 'pending',
      });
    } catch (err) {
      // The order was not created: put the reserved amount back.
      this.ext.hospitalMeta[hosp.id] = { ...hospMeta, wallet_balance: currentBalance };
      throw err;
    }

    const reqMeta = {
      hospital_type: hospMeta.hospital_type,
      vehicle_type: vehicleType,
      invoice_subtotal: invoice.subtotal,
      discount_percent: discountInfo.discountPercent,
      gov_subsidy_percent: invoice.govSubsidyPercent,
      discount_amount: invoice.totalDiscount,
      invoice_total: invoice.totalAmount,
      payment_status: 'paid_from_wallet',
      transport_company_id: null,
      transport_company_name: null,
    };
    this.ext.requestMeta[createdReq.id] = reqMeta;

    const tx = {
      id: makeId('tx-'),
      hospital_id: hosp.id,
      hospital_name: hosp.hospital_name,
      type: 'debit',
      method: 'wallet',
      amount: -invoice.totalAmount,
      reference: 'EM-' + String(createdReq.id).slice(0, 6).toUpperCase(),
      note: `سداد فاتورة طلب نقل (${invoice.vehicleLabel})`,
      created_at: new Date().toISOString(),
    };
    this.ext.transactions.unshift(tx);
    this._persist();

    return {
      ok: true,
      request: { ...createdReq, ...reqMeta },
      invoice,
      balance: newBal,
      transaction: tx,
    };
  }

  async deleteOrCancelRequest(reqId, actor) {
    const reqRow = await sb.findRequestById(reqId);
    if (!reqRow) return { ok: false, error: 'الطلب غير موجود' };
    const reqMeta = this.ext.requestMeta[reqId] || {};

    if (actor.role === 'hospital') {
      if (reqRow.hospital_name !== actor.name) return { ok: false, error: 'غير مصرح لك' };
      if (reqRow.status !== 'pending') return { ok: false, error: 'لا يمكن إلغاء طلب بدأ نقله بالفعل' };

      await sb.deleteRequestById(reqId);
      const hospMeta = this._getHospMeta(actor.id);
      let balance = hospMeta.wallet_balance;
      if (Number(reqMeta.invoice_total || 0) > 0) {
        balance = roundMoney(balance + Number(reqMeta.invoice_total));
        this.ext.hospitalMeta[actor.id] = { ...hospMeta, wallet_balance: balance };
        this.ext.transactions.unshift({
          id: makeId('tx-'),
          hospital_id: actor.id,
          hospital_name: actor.name,
          type: 'refund',
          method: 'wallet',
          amount: Number(reqMeta.invoice_total),
          reference: 'REF-' + String(reqId).slice(0, 6).toUpperCase(),
          note: 'استرداد قيمة فاتورة طلب ملغي إلى المحفظة',
          created_at: new Date().toISOString(),
        });
      }
      delete this.ext.requestMeta[reqId];
      this._persist();
      return { ok: true, balance };
    }

    if (actor.role === 'owner') {
      await sb.deleteRequestById(reqId);
      delete this.ext.requestMeta[reqId];
      // Deleting a paid order that was still waiting must return the money to the hospital wallet.
      const refundAmount = Number(reqMeta.invoice_total || 0);
      let refunded = false;
      let balance = null;
      if (reqRow.status === 'pending' && reqMeta.payment_status === 'paid_from_wallet' && refundAmount > 0) {
        const hosp = await sb.findHospitalByName(reqRow.hospital_name).catch(() => null);
        if (hosp) {
          const hospMeta = this._getHospMeta(hosp.id);
          balance = roundMoney(hospMeta.wallet_balance + refundAmount);
          this.ext.hospitalMeta[hosp.id] = { ...hospMeta, wallet_balance: balance };
          this.ext.transactions.unshift({
            id: makeId('tx-'),
            hospital_id: hosp.id,
            hospital_name: hosp.hospital_name,
            type: 'refund',
            method: 'wallet',
            amount: refundAmount,
            reference: 'REF-' + String(reqId).slice(0, 6).toUpperCase(),
            note: 'استرداد قيمة فاتورة طلب حذف من الإدارة',
            created_at: new Date().toISOString(),
          });
          refunded = true;
        }
      }
      this._persist();
      return { ok: true, refunded, balance };
    }

    return { ok: false, error: 'غير مصرح لك' };
  }

  async updateRequestStatus(reqId, nextStatus, actor) {
    const validStatuses = ['pending', 'transit', 'arrived', 'closed'];
    if (!validStatuses.includes(nextStatus)) {
      return { ok: false, error: 'حالة غير صالحة' };
    }
    const reqRow = await sb.findRequestById(reqId);
    if (!reqRow) return { ok: false, error: 'الطلب غير موجود' };

    const meta = this.ext.requestMeta[reqId] || {};

    if (actor.role === 'transport') {
      if (reqRow.status === 'pending' && nextStatus === 'transit') {
        const fleet = Array.isArray(actor.fleet_types) ? actor.fleet_types : [];
        if (fleet.length && meta.vehicle_type && !fleet.includes(meta.vehicle_type)) {
          return { ok: false, error: 'نوع السيارة المطلوب لهذا الطلب خارج أسطول شركتك المسجل.' };
        }
        const updated = await sb.updateRequestById(reqId, { status: 'transit' });
        this.ext.requestMeta[reqId] = {
          ...meta,
          transport_company_id: actor.id,
          transport_company_name: actor.name,
        };
        this._persist();
        // Fresh live-tracking session for this trip.
        this.tracking.set(reqId, {
          started_at: new Date().toISOString(),
          active: true,
          latest: null,
          trail: [],
        });
        return { ok: true, request: { ...updated, ...this.ext.requestMeta[reqId] } };
      }
      if (meta.transport_company_id !== actor.id) {
        return { ok: false, error: 'هذا الطلب مخصص لشركة نقل أخرى' };
      }
      const step = { pending: 0, transit: 1, arrived: 2, closed: 3 };
      if ((step[nextStatus] ?? 0) < (step[reqRow.status] ?? 0)) {
        return { ok: false, error: 'لا يمكن إرجاع الشحنة لمرحلة سابقة. تواصل مع إدارة المنصة.' };
      }
      const updated = await sb.updateRequestById(reqId, { status: nextStatus });
      if (nextStatus === 'arrived' || nextStatus === 'closed') {
        const entry = this.tracking.get(reqId);
        if (entry) entry.active = false;
      }
      return { ok: true, request: { ...updated, ...meta } };
    }

    if (actor.role === 'owner') {
      const updated = await sb.updateRequestById(reqId, { status: nextStatus });
      return { ok: true, request: { ...updated, ...meta } };
    }

    return { ok: false, error: 'غير مصرح لك بتعديل الحالة' };
  }

  // Driver app pushes a GPS point for a shipment its company is moving.
  async addTrackingPoint(reqId, actor, input) {
    const reqRow = await sb.findRequestById(reqId);
    if (!reqRow) return { ok: false, status: 404, error: 'الطلب غير موجود' };
    const meta = this.ext.requestMeta[reqId] || {};
    if (reqRow.status === 'arrived' || reqRow.status === 'closed') {
      return { ok: false, status: 409, error: 'وصلت الشحنة للمنشأة — تم إيقاف التتبع تلقائياً' };
    }
    if (reqRow.status !== 'transit') {
      return { ok: false, status: 409, error: 'التتبع متاح فقط أثناء النقل (الشحنة ليست قيد النقل)' };
    }
    if (meta.transport_company_id !== actor.id) {
      return { ok: false, status: 403, error: 'هذه الشحنة مخصصة لشركة نقل أخرى' };
    }
    const lat = Number(input.lat);
    const lon = Number(input.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return { ok: false, status: 400, error: 'إحداثيات الموقع غير صالحة' };
    }
    const clampNum = (v, min, max) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
    };
    const now = new Date().toISOString();
    let entry = this.tracking.get(reqId);
    if (!entry) {
      entry = { started_at: now, active: true, latest: null, trail: [] };
      this.tracking.set(reqId, entry);
    }
    const point = {
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      speed: clampNum(input.speed, 0, 300),
      heading: clampNum(input.heading, 0, 360),
      accuracy: clampNum(input.accuracy, 0, 5000),
      at: now,
    };
    entry.latest = point;
    entry.updated_at = now;
    entry.active = true;
    entry.trail.push(point);
    if (entry.trail.length > 240) {
      entry.trail.splice(0, entry.trail.length - 240);
    }
    const autoArrived = await this._autoArriveIfNear(reqId, reqRow, entry, point);
    return {
      ok: true,
      latest: point,
      auto_arrived: autoArrived,
      distance_m: Number.isFinite(entry.distance_m) ? entry.distance_m : null,
    };
  }

  // إحداثيات المستشفى: من لينك الخريطة اللي سجّله وقت التسجيل، مع تخزينها بعد أول مرة.
  async getHospitalCoords(hospitalName) {
    try {
      const hospitals = await sb.listHospitals();
      const h = hospitals.find((x) => x.hospital_name === hospitalName);
      if (!h) return null;
      const meta = this.ext.hospitalMeta[h.id] || {};
      if (meta.coords && Number.isFinite(Number(meta.coords.lat)) && Number.isFinite(Number(meta.coords.lon))) {
        return { lat: Number(meta.coords.lat), lon: Number(meta.coords.lon) };
      }
      if (!h.location) return null;
      const coords = await resolveCoordsFromLocation(h.location);
      if (!coords) return null;
      this.ext.hospitalMeta[h.id] = {
        ...meta,
        coords,
        coords_source: String(h.location).slice(0, 300),
        coords_at: new Date().toISOString(),
      };
      this._persist();
      return coords;
    } catch {
      return null;
    }
  }

  // لو آخر نقطة جوه نطاق المستشفى، الحالة بتتحول "وصلت" من غير تدخل السواق.
  async _autoArriveIfNear(reqId, reqRow, entry, point) {
    if (!reqRow || reqRow.status !== 'transit' || !point) return null;
    if (point.accuracy != null && point.accuracy > AUTO_ARRIVE_MAX_ACCURACY_M) return null;
    const coords = await this.getHospitalCoords(reqRow.hospital_name);
    if (!coords) return null;
    const distance = haversineMeters(point.lat, point.lon, coords.lat, coords.lon);
    entry.distance_m = Math.round(distance);
    if (distance > AUTO_ARRIVE_RADIUS_M) return null;
    try {
      await sb.updateRequestById(reqId, { status: 'arrived' });
    } catch (err) {
      console.warn('Auto-arrival update failed:', err.message);
      return null;
    }
    entry.active = false;
    entry.auto_arrived_at = new Date().toISOString();
    entry.auto_arrived_distance_m = Math.round(distance);
    return { status: 'arrived', distance_m: Math.round(distance) };
  }

  // Watcher (hospital / owner / owning transport) reads the live position.
  async getTracking(reqId, actor) {
    const reqRow = await sb.findRequestById(reqId);
    if (!reqRow) return { ok: false, status: 404, error: 'الطلب غير موجود' };
    const meta = this.ext.requestMeta[reqId] || {};
    if (Boolean(meta.demo) !== Boolean(actor.demo)) {
      return { ok: false, status: 403, error: 'غير مصرح لك بمتابعة هذه الشحنة' };
    }
    if (actor.role === 'hospital' && reqRow.hospital_name !== actor.name) {
      return { ok: false, status: 403, error: 'غير مصرح لك بمتابعة هذه الشحنة' };
    }
    if (actor.role === 'transport' && meta.transport_company_id !== actor.id) {
      return { ok: false, status: 403, error: 'غير مصرح لك بمتابعة هذه الشحنة' };
    }
    if (actor.role === 'driver' && meta.driver_id !== actor.id) {
      return { ok: false, status: 403, error: 'هذه الشحنة غير مسندة لك' };
    }
    const entry = this.tracking.get(reqId) || null;
    // شحنة العرض التجريبي بتتحرك لوحدها ناحية المنشأة، عشان الزائر يشوف تتبع حقيقي.
    if (entry && entry.active && reqRow.status === 'transit' && meta.demo) {
      this._advanceDemoTracking(entry);
    }
    const hospitalCoords = await this.getHospitalCoords(reqRow.hospital_name);
    let distanceM = entry && Number.isFinite(entry.distance_m) ? entry.distance_m : null;
    if (distanceM == null && entry && entry.latest && hospitalCoords) {
      distanceM = Math.round(
        haversineMeters(entry.latest.lat, entry.latest.lon, hospitalCoords.lat, hospitalCoords.lon)
      );
    }
    return {
      ok: true,
      status: reqRow.status,
      request_id: reqRow.id,
      hospital_name: reqRow.hospital_name,
      waste_type: reqRow.waste_type,
      transport_company_name: meta.transport_company_name || null,
      active: Boolean(entry && entry.active && reqRow.status === 'transit'),
      started_at: entry ? entry.started_at : null,
      updated_at: entry ? entry.updated_at || entry.started_at : null,
      latest: entry ? entry.latest : null,
      trail: entry ? entry.trail : [],
      hospital_coords: hospitalCoords || null,
      distance_m: distanceM,
      auto_arrived_at: entry ? entry.auto_arrived_at || null : null,
      auto_arrive_radius_m: AUTO_ARRIVE_RADIUS_M,
    };
  }

  // --- Demo accounts (judges and visitors) --------------------------------
  // A demo visit always finds the same known state: a hospital with a wallet
  // and orders, a company with a fleet and drivers, a driver on a live
  // shipment. prepareDemo() resolves one of the four fixed demo roles only;
  // it never looks a user up by anything the visitor sends.
  async prepareDemo(role) {
    if (!DEMO_ROLES.includes(role)) return { ok: false, error: 'دور غير معروف' };
    await this.ensureDemoData();
    if (role === 'owner') {
      return {
        ok: true,
        user: {
          id: 'owner',
          phone: (this.ext.admin && this.ext.admin.phone) || DEMO.owner.phone,
          name: 'إدارة النظام',
          role: 'owner',
          demo: true,
        },
      };
    }
    if (role === 'hospital') {
      const h = await sb.findHospitalByName(DEMO.hospital.name);
      if (!h || !h.id) return { ok: false, error: 'تعذّر تجهيز حساب المستشفى التجريبي' };
      return {
        ok: true,
        user: {
          id: h.id,
          phone: DEMO.hospital.phone,
          email: DEMO.hospital.email,
          name: DEMO.hospital.name,
          role: 'hospital',
          demo: true,
        },
      };
    }
    if (role === 'transport') {
      return {
        ok: true,
        user: {
          id: DEMO.transport.id,
          phone: DEMO.transport.phone,
          email: DEMO.transport.email,
          name: DEMO.transport.name,
          role: 'transport',
          demo: true,
        },
      };
    }
    return {
      ok: true,
      user: {
        id: DEMO.driver.id,
        phone: DEMO.driver.phone,
        name: DEMO.driver.name,
        role: 'driver',
        demo: true,
      },
    };
  }

  ensureDemoData() {
    if (!this._demoSeed) {
      this._demoSeed = this._ensureDemoData().finally(() => {
        this._demoSeed = null;
      });
    }
    return this._demoSeed;
  }

  async _ensureDemoData() {
    const now = Date.now();

    // 1) المستشفى التجريبي في Supabase
    let hosp = await sb.findHospitalByName(DEMO.hospital.name);
    if (!hosp) {
      hosp = await sb.insertHospital({
        hospital_name: DEMO.hospital.name,
        phone: DEMO.hospital.phone,
        email: DEMO.hospital.email,
        password: hashPassword('demo-hospital-2026'),
        address: DEMO.hospital.address,
        location: DEMO.hospital.location,
        tax_registry: null,
        status: 'approved',
      });
    } else if (hosp.status !== 'approved') {
      await sb.updateHospitalById(hosp.id, { status: 'approved' });
    }
    if (!hosp || !hosp.id) throw new Error('تعذّر تجهيز المستشفى التجريبي');

    // 2) شركة النقل وسائقوها (حالة التطبيق)
    const company = this.ext.transports.find((t) => t.id === DEMO.transport.id);
    if (!company) {
      this.ext.transports.unshift({
        id: DEMO.transport.id,
        company_name: DEMO.transport.name,
        phone: DEMO.transport.phone,
        email: DEMO.transport.email,
        password_hash: hashPassword('demo-transport-2026'),
        address: DEMO.transport.address,
        license_number: DEMO.transport.license,
        license_doc: null,
        fleet_types: [...DEMO.transport.fleet],
        status: 'approved',
        demo: true,
        created_at: new Date(now - 60 * 24 * 60 * 60 * 1000).toISOString(),
      });
    } else {
      company.status = 'approved';
      company.demo = true;
      company.fleet_types = company.fleet_types && company.fleet_types.length ? company.fleet_types : [...DEMO.transport.fleet];
    }

    for (const d of [DEMO.driver, ...DEMO.extraDrivers]) {
      const found = (this.ext.drivers || []).find((x) => x.id === d.id);
      if (found) {
        found.name = d.name;
        found.phone = d.phone;
        found.company_id = DEMO.transport.id;
        found.status = 'active';
        found.demo = true;
      } else {
        this.ext.drivers.unshift({
          id: d.id,
          name: d.name,
          phone: d.phone,
          company_id: DEMO.transport.id,
          status: 'active',
          demo: true,
          created_at: new Date(now - 40 * 24 * 60 * 60 * 1000).toISOString(),
        });
      }
    }

    // 3) الطلبات المزروعة
    const all = await sb.listRequests();
    const mine = all.filter((r) => isDemoHospitalName(r.hospital_name));
    const byKey = {};
    for (const r of mine) {
      const meta = this.ext.requestMeta[r.id];
      if (meta && meta.demo_key) byKey[meta.demo_key] = r;
    }

    let spend = 0;
    const seeded = [];
    for (const spec of DEMO_ORDER_SPECS) {
      const invoice = demoInvoice(spec);
      spend = roundMoney(spend + invoice.totalAmount);
      let row = byKey[spec.key];

      if (!row) {
        const payload = {
          hospital_name: DEMO.hospital.name,
          waste_type: spec.wasteType,
          quantity: spec.quantity,
          priority: spec.priority,
          notes: spec.key === 'pending' ? 'طلب عاجل — مخلفات معدية من قسم العمليات.' : '',
          status: spec.status,
          created_at: new Date(now - spec.createdAgoMinutes * 60000).toISOString(),
        };
        try {
          row = await sb.insertRequest(payload);
        } catch {
          delete payload.created_at;
          row = await sb.insertRequest(payload);
        }
      } else if (row.status !== spec.status) {
        // العرض بيرجع لحالته المعروفة عند كل دخول تجريبي.
        await sb.updateRequestById(row.id, { status: spec.status });
        row = { ...row, status: spec.status };
        if (spec.key === 'transit') this.tracking.delete(row.id);
      }

      const prev = this.ext.requestMeta[row.id] || {};
      const keepCompany = Boolean(prev.transport_company_id) && spec.assigned;
      this.ext.requestMeta[row.id] = {
        ...prev,
        demo: true,
        demo_key: spec.key,
        hospital_type: DEMO.hospital.type,
        vehicle_type: spec.vehicleType,
        invoice_subtotal: invoice.subtotal,
        discount_percent: DEMO_DISCOUNT_PERCENT,
        gov_subsidy_percent: invoice.govSubsidyPercent,
        discount_amount: invoice.totalDiscount,
        invoice_total: invoice.totalAmount,
        payment_status: 'paid_from_wallet',
        transport_company_id: keepCompany ? prev.transport_company_id : spec.assigned ? DEMO.transport.id : null,
        transport_company_name: keepCompany ? prev.transport_company_name : spec.assigned ? DEMO.transport.name : null,
        driver_id: spec.driver ? DEMO.driver.id : spec.assigned && prev.driver_id ? prev.driver_id : null,
        driver_name: spec.driver ? DEMO.driver.name : spec.assigned && prev.driver_id ? prev.driver_name || null : null,
      };
      seeded.push({ row, spec, invoice });
    }

    // 4) محفظة المستشفى وإحداثياته
    const hospMeta = this.ext.hospitalMeta[hosp.id] || {};
    const balance = roundMoney(hospMeta.wallet_balance || 0);
    this.ext.hospitalMeta[hosp.id] = {
      ...hospMeta,
      hospital_type: DEMO.hospital.type,
      coords: hospMeta.coords || { ...DEMO.hospital.coords },
      coords_source: hospMeta.coords_source || DEMO.hospital.location,
      wallet_balance: balance < 5000 ? roundMoney(DEMO_WALLET_START - spend) : balance,
    };

    // 5) حركات المحفظة (تتجدد بالكامل حتى تبقى الأرقام متسقة مع الطلبات)
    this.ext.transactions = (this.ext.transactions || []).filter(
      (t) => !(t.demo && t.hospital_id === hosp.id)
    );
    for (const { row, invoice } of seeded) {
      this.ext.transactions.push({
        id: 'tx-demo-' + String(row.id).slice(0, 8),
        hospital_id: hosp.id,
        hospital_name: DEMO.hospital.name,
        type: 'debit',
        method: 'wallet',
        amount: -invoice.totalAmount,
        reference: 'EM-' + String(row.id).slice(0, 6).toUpperCase(),
        note: 'سداد فاتورة طلب نقل (تجريبي)',
        created_at: row.created_at || new Date().toISOString(),
        demo: true,
      });
    }
    this.ext.transactions.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    // 6) بداية تتبع لشحنة العرض المسندة للسائق
    const transit = seeded.find((s) => s.spec.key === 'transit');
    if (transit && !this.tracking.has(transit.row.id)) {
      const start = demoStartPoint();
      const at = new Date(now - 12 * 60000).toISOString();
      const point = { lat: start.lat, lon: start.lon, speed: 44, heading: 210, accuracy: 10, at };
      this.tracking.set(transit.row.id, {
        started_at: new Date(now - 18 * 60000).toISOString(),
        active: true,
        latest: point,
        trail: [point],
        demo: true,
      });
    }

    this._persist();
  }

  // السيارة بتقرب من المنشأة شوية مع كل قراءة للخريطة، وتقف على 420 متر
  // عشان «تأكيد الوصول» يفضل بيد السائق زي الحقيقة.
  _advanceDemoTracking(entry) {
    const last = entry && entry.latest;
    if (!last) return;
    const target = DEMO.hospital.coords;
    const distance = haversineMeters(last.lat, last.lon, target.lat, target.lon);
    entry.distance_m = Math.round(distance);
    if (distance <= 420) return;
    const stepMeters = Math.min(280, Math.max(90, distance * 0.12));
    const ratio = stepMeters / distance;
    const at = new Date().toISOString();
    const point = {
      lat: Math.round((last.lat + (target.lat - last.lat) * ratio) * 1e6) / 1e6,
      lon: Math.round((last.lon + (target.lon - last.lon) * ratio) * 1e6) / 1e6,
      speed: 38,
      heading: null,
      accuracy: 9,
      at,
    };
    entry.latest = point;
    entry.updated_at = at;
    entry.trail.push(point);
    if (entry.trail.length > 240) entry.trail.splice(0, entry.trail.length - 240);
  }

  // --- Drivers ----------------------------------------------------------
  listCompanyDrivers(companyId) {
    return (this.ext.drivers || [])
      .filter((d) => d.company_id === companyId && d.status !== 'inactive')
      .map((d) => ({ id: d.id, name: d.name, phone: d.phone, status: d.status || 'active' }));
  }

  async assignDriver(company, { requestId, driverId } = {}) {
    const driver = (this.ext.drivers || []).find((d) => d.id === driverId && d.company_id === company.id);
    if (!driver) return { ok: false, error: 'السائق غير موجود في شركتك.' };
    const reqRow = await sb.findRequestById(requestId);
    if (!reqRow) return { ok: false, error: 'الطلب غير موجود.' };
    const meta = this.ext.requestMeta[requestId] || {};
    if (meta.transport_company_id !== company.id) {
      return { ok: false, error: 'اقبل الشحنة أولاً قبل إسنادها لسائق.' };
    }
    if (reqRow.status !== 'transit' && reqRow.status !== 'arrived') {
      return { ok: false, error: 'الإسناد متاح للشحنات التي بدأت النقل.' };
    }
    this.ext.requestMeta[requestId] = { ...meta, driver_id: driver.id, driver_name: driver.name };
    this._persist();
    return { ok: true, driver: { id: driver.id, name: driver.name, phone: driver.phone } };
  }

  async listDriverShipments(driver) {
    const reqs = await this.getAllRequestsEnriched();
    return reqs
      .filter((r) => r.driver_id === driver.id)
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  }

  async updateDriverShipmentStatus(driver, reqId, nextStatus) {
    const reqRow = await sb.findRequestById(reqId);
    if (!reqRow) return { ok: false, error: 'الطلب غير موجود' };
    const meta = this.ext.requestMeta[reqId] || {};
    if (meta.driver_id !== driver.id) return { ok: false, error: 'هذه الشحنة غير مسندة لك.' };
    const allowed = { pending: 'transit', transit: 'arrived', arrived: 'closed' };
    if (allowed[reqRow.status] !== nextStatus) {
      return { ok: false, error: 'لا يمكن تنفيذ هذا الإجراء في المرحلة الحالية للشحنة.' };
    }
    const updated = await sb.updateRequestById(reqId, { status: nextStatus });
    if (nextStatus === 'transit') {
      const entry = this.tracking.get(reqId);
      if (entry) {
        entry.active = true;
      } else {
        const at = new Date().toISOString();
        const start = meta.demo ? demoStartPoint() : null;
        const point = start ? { ...start, speed: 0, heading: null, accuracy: 10, at } : null;
        this.tracking.set(reqId, {
          started_at: at,
          active: true,
          latest: point,
          trail: point ? [point] : [],
        });
      }
    } else {
      const entry = this.tracking.get(reqId);
      if (entry) entry.active = false;
    }
    return { ok: true, request: { ...updated, ...this.ext.requestMeta[reqId] } };
  }

  async updateHospitalAdmin(id, body) {
    const h = await sb.findHospitalById(id);
    if (!h) return { ok: false, error: 'المستشفى غير موجودة' };
    const patch = {};
    if (body?.status === 'approved' || body?.status === 'pending') {
      patch.status = body.status;
    }
    if (typeof body?.password === 'string' && body.password.trim()) {
      const p = body.password.trim();
      if (p.length < 6) return { ok: false, error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' };
      patch.password = hashPassword(p);
    }
    if (Object.keys(patch).length) {
      await sb.updateHospitalById(id, patch);
    }
    if (body?.hospital_type === 'government' || body?.hospital_type === 'private') {
      const meta = this._getHospMeta(id);
      this.ext.hospitalMeta[id] = { ...meta, hospital_type: body.hospital_type };
      this._persist();
    }
    return { ok: true };
  }

  async deleteHospitalAdmin(id) {
    const h = await sb.findHospitalById(id);
    if (!h) return { ok: false, error: 'المستشفى غير موجودة' };
    await sb.deleteRequestsByHospitalName(h.hospital_name);
    await sb.deleteHospitalById(id);
    delete this.ext.hospitalMeta[id];
    this.ext.transactions = this.ext.transactions.filter((t) => t.hospital_id !== id);
    this._persist();
    return { ok: true };
  }
}

export const store = new Store();
