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
} from './domain.js';
import * as sb from './supabase.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const EXT_PATH = path.join(DATA_DIR, 'extensions.json');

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
            transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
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
      transactions: [],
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
          transactions: Array.isArray(remote.transactions) ? remote.transactions : [],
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

  async authenticate(phone, password) {
    const cleanPhone = String(phone || '').trim();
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
      return { ok: false, error: 'رقم الهاتف أو كلمة المرور غير صحيحة.' };
    }

    // 3. Real Supabase hospital lookup
    const hosp = await sb.findHospitalByPhone(cleanPhone);
    if (hosp) {
      if (!verifyStoredPassword(cleanPass, hosp.password)) {
        return { ok: false, error: 'رقم الهاتف أو كلمة المرور غير صحيحة.' };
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
    const trans = this.ext.transports.find((t) => t.phone === cleanPhone);
    if (trans) {
      if (!verifyPassword(cleanPass, trans.password_hash)) {
        return { ok: false, error: 'رقم الهاتف أو كلمة المرور غير صحيحة.' };
      }
      if (trans.status !== 'approved') {
        return { ok: false, error: 'حساب شركة النقل لا يزال قيد المراجعة والتفعيل من الإدارة.' };
      }
      return {
        ok: true,
        user: {
          id: trans.id,
          phone: trans.phone,
          name: trans.company_name,
          address: trans.address,
          license_number: trans.license_number,
          fleet_types: trans.fleet_types || [],
          role: 'transport',
        },
      };
    }

    return { ok: false, error: 'رقم الهاتف أو كلمة المرور غير صحيحة.' };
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
        name: t.company_name,
        address: t.address,
        license_number: t.license_number,
        fleet_types: t.fleet_types || [],
        role: 'transport',
      };
    }
    return null;
  }

  async registerHospital(input) {
    const hospital_name = String(input.hospital_name || '').trim();
    const hospital_type = input.hospital_type === 'government' ? 'government' : input.hospital_type === 'private' ? 'private' : null;
    const phone = String(input.phone || '').trim();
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
    if (await sb.findHospitalByName(hospital_name)) {
      return { ok: false, error: 'اسم المستشفى مسجّل بالفعل' };
    }

    const created = await sb.insertHospital({
      hospital_name,
      phone,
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

  async registerTransport(input) {
    const company_name = String(input.company_name || '').trim();
    const phone = String(input.phone || '').trim();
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
    if (this.ext.transports.some((t) => t.company_name === company_name)) {
      return { ok: false, error: 'اسم شركة النقل مسجّل بالفعل' };
    }

    const row = {
      id: makeId('trans-'),
      company_name,
      phone,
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

  async createRequest(hospitalId, input) {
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

    // Insert real request row in Supabase
    const createdReq = await sb.insertRequest({
      hospital_name: hosp.hospital_name,
      waste_type: wasteType,
      quantity,
      priority,
      notes,
      status: 'pending',
    });

    // Deduct balance & record metadata/transaction
    const newBal = roundMoney(currentBalance - invoice.totalAmount);
    this.ext.hospitalMeta[hosp.id] = { ...hospMeta, wallet_balance: newBal };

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
      this._persist();
      return { ok: true };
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
        const updated = await sb.updateRequestById(reqId, { status: 'transit' });
        this.ext.requestMeta[reqId] = {
          ...meta,
          transport_company_id: actor.id,
          transport_company_name: actor.name,
        };
        this._persist();
        return { ok: true, request: { ...updated, ...this.ext.requestMeta[reqId] } };
      }
      if (meta.transport_company_id !== actor.id) {
        return { ok: false, error: 'هذا الطلب مخصص لشركة نقل أخرى' };
      }
      const updated = await sb.updateRequestById(reqId, { status: nextStatus });
      return { ok: true, request: { ...updated, ...meta } };
    }

    if (actor.role === 'owner') {
      const updated = await sb.updateRequestById(reqId, { status: nextStatus });
      return { ok: true, request: { ...updated, ...meta } };
    }

    return { ok: false, error: 'غير مصرح لك بتعديل الحالة' };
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
