import crypto from 'crypto';

export const WASTE_RATES = {
  infectious: { label: 'مخلفات معدية', icon: '☣️', ratePerKg: 18 },
  sharps: { label: 'أدوات حادة ملوثة', icon: '💉', ratePerKg: 22 },
  pharmaceutical: { label: 'أدوية منتهية الصلاحية', icon: '💊', ratePerKg: 24 },
  chemical: { label: 'مخلفات كيميائية', icon: '⚗️', ratePerKg: 28 },
  glass: { label: 'زجاج طبي', icon: '🧪', ratePerKg: 12 },
  supplies: { label: 'مستلزمات طبية', icon: '🩺', ratePerKg: 14 },
  general: { label: 'مخلفات عامة', icon: '🗑️', ratePerKg: 10 },
};

export const VEHICLE_TYPES = {
  small_van: {
    id: 'small_van',
    label: 'سيارة ربع نقل',
    icon: '🚐',
    capacityKg: 150,
    baseFee: 150,
    desc: 'مناسب للشحنات الخفيفة والعاجلة حتى 150 كجم',
  },
  refrigerated: {
    id: 'refrigerated',
    label: 'سيارة ثلاجة للمخلفات البيولوجية',
    icon: '❄️',
    capacityKg: 500,
    baseFee: 300,
    desc: 'تحكم حراري لنقل المخلفات المعدية والأدوية حتى 500 كجم',
  },
  sealed_truck: {
    id: 'sealed_truck',
    label: 'سيارة نقل مغلقة (جامبو) عالية الأمان',
    icon: '🚛',
    capacityKg: 1500,
    baseFee: 450,
    desc: 'للشحنات المتوسطة والكبيرة محكمة الإغلاق حتى 1500 كجم',
  },
  hazmat_heavy: {
    id: 'hazmat_heavy',
    label: 'تريلا نقل ثقيل للمواد الخطرة',
    icon: '☣️',
    capacityKg: 5000,
    baseFee: 650,
    desc: 'مجهزة للمخلفات الكيميائية والكميات الضخمة',
  },
};

export const HOSPITAL_TYPES = {
  government: { id: 'government', label: 'مستشفى حكومي', subsidyPercent: 10 },
  private: { id: 'private', label: 'مستشفى خاص', subsidyPercent: 0 },
};

export const URGENCY_SURCHARGE = 200;
export const MIN_INVOICE_TOTAL = 50;

export function roundMoney(val) {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

/**
 * Compute top active hospital rankings and loyalty discounts.
 * Rank 1 (most requests, >=1): 20% discount
 * Rank 2 (>=1): 10% discount
 * Rank 3 (>=1): 5% discount
 */
export function computeHospitalLeaderboard(requests = [], hospitals = []) {
  const counts = new Map();
  const weights = new Map();

  for (const h of hospitals) {
    if (h.status === 'approved') {
      counts.set(h.hospital_name, 0);
      weights.set(h.hospital_name, 0);
    }
  }

  for (const r of requests) {
    if (!r || !r.hospital_name || r.status === 'cancelled') continue;
    counts.set(r.hospital_name, (counts.get(r.hospital_name) || 0) + 1);
    weights.set(r.hospital_name, roundMoney((weights.get(r.hospital_name) || 0) + Number(r.quantity || 0)));
  }

  const ranked = Array.from(counts.entries())
    .map(([hospitalName, requestCount]) => ({
      hospitalName,
      requestCount,
      totalWeight: weights.get(hospitalName) || 0,
    }))
    .filter((entry) => entry.requestCount > 0)
    .sort((a, b) => {
      if (b.requestCount !== a.requestCount) return b.requestCount - a.requestCount;
      return b.totalWeight - a.totalWeight;
    });

  const discountTiers = [20, 10, 5];
  const tierLabels = [
    'المركز الأول — الأكثر طلباً (خصم 20%)',
    'المركز الثاني — شريك نشط (خصم 10%)',
    'المركز الثالث — مستشفى متميزة (خصم 5%)',
  ];

  return ranked.map((item, idx) => ({
    ...item,
    rank: idx + 1,
    discountPercent: idx < 3 ? discountTiers[idx] : 0,
    badgeLabel: idx < 3 ? tierLabels[idx] : `المركز ${idx + 1}`,
  }));
}

export function getHospitalDiscountInfo(hospitalName, requests = [], hospitals = []) {
  const leaderboard = computeHospitalLeaderboard(requests, hospitals);
  const found = leaderboard.find((x) => x.hospitalName === hospitalName);
  const topLeader = leaderboard[0] || null;
  if (found) {
    const requestsToFirst = topLeader && found.rank > 1
      ? Math.max(1, topLeader.requestCount - found.requestCount + 1)
      : 0;
    return {
      ...found,
      requestsToFirst,
      topHospitalName: topLeader ? topLeader.hospitalName : null,
      topHospitalCount: topLeader ? topLeader.requestCount : 0,
    };
  }
  return {
    hospitalName,
    requestCount: 0,
    totalWeight: 0,
    rank: null,
    discountPercent: 0,
    badgeLabel: 'ابدأ أول طلب للتأهل للخصومات',
    requestsToFirst: topLeader ? topLeader.requestCount + 1 : 1,
    topHospitalName: topLeader ? topLeader.hospitalName : null,
    topHospitalCount: topLeader ? topLeader.requestCount : 0,
  };
}

export function calculateInvoice({
  wasteType,
  quantity,
  priority = 'normal',
  vehicleType = 'small_van',
  hospitalType = 'private',
  discountPercent = 0,
}) {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('الكمية يجب أن تكون رقماً أكبر من صفر');
  }
  const waste = WASTE_RATES[wasteType] || WASTE_RATES.general;
  const vehicle = VEHICLE_TYPES[vehicleType] || VEHICLE_TYPES.small_van;
  const hosp = HOSPITAL_TYPES[hospitalType] || HOSPITAL_TYPES.private;

  const wasteCost = roundMoney(qty * waste.ratePerKg);
  const vehicleFee = roundMoney(vehicle.baseFee);
  const urgencyFee = priority === 'high' ? URGENCY_SURCHARGE : 0;
  const subtotal = roundMoney(wasteCost + vehicleFee + urgencyFee);

  const safeActivityDiscountPct = Math.min(50, Math.max(0, Number(discountPercent) || 0));
  const activityDiscountAmount = roundMoney((subtotal * safeActivityDiscountPct) / 100);
  const afterActivity = roundMoney(subtotal - activityDiscountAmount);

  const govSubsidyPercent = hosp.subsidyPercent;
  const govSubsidyAmount = roundMoney((afterActivity * govSubsidyPercent) / 100);

  const totalDiscount = roundMoney(activityDiscountAmount + govSubsidyAmount);
  const totalAmount = Math.max(MIN_INVOICE_TOTAL, roundMoney(subtotal - totalDiscount));

  return {
    wasteType,
    wasteLabel: waste.label,
    ratePerKg: waste.ratePerKg,
    quantity: qty,
    vehicleType: vehicle.id,
    vehicleLabel: vehicle.label,
    wasteCost,
    vehicleFee,
    urgencyFee,
    subtotal,
    activityDiscountPercent: safeActivityDiscountPct,
    activityDiscountAmount,
    govSubsidyPercent,
    govSubsidyAmount,
    totalDiscount,
    totalAmount,
  };
}

export function luhnCheck(numStr) {
  const digits = String(numStr || '').replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = parseInt(digits[i], 10);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function validatePaymentInput(payload = {}) {
  const method = payload.method;
  const amount = Number(payload.amount);

  if (!Number.isFinite(amount) || amount < 50 || amount > 100000) {
    return { valid: false, error: 'مبلغ الشحن يجب أن يكون بين 50 و 100,000 ج.م' };
  }

  if (method === 'instapay') {
    const handle = String(payload.instapayHandle || '').trim();
    const isIpa = /^[a-zA-Z0-9._-]{3,40}@[a-zA-Z0-9.-]{2,30}$/.test(handle);
    const isPhone = /^01[0125][0-9]{8}$/.test(handle);
    if (!isIpa && !isPhone) {
      return { valid: false, error: 'أدخل عنوان إنستاباي صحيح (مثل name@instapay) أو رقم هاتف مصري' };
    }
    return {
      valid: true,
      method: 'instapay',
      amount: roundMoney(amount),
      maskedTarget: handle,
    };
  }

  if (method === 'visa') {
    const rawCard = String(payload.cardNumber || '').replace(/\s+/g, '');
    const holder = String(payload.cardHolder || '').trim();
    const expiry = String(payload.expiry || '').trim();
    const cvv = String(payload.cvv || '').trim();

    if (!holder || holder.length < 3) {
      return { valid: false, error: 'أدخل اسم حامل البطاقة كما هو مكتوب عليها' };
    }
    if (!/^4[0-9]{12,18}$/.test(rawCard) && !/^5[1-5][0-9]{14}$/.test(rawCard)) {
      return { valid: false, error: 'أدخل رقم بطاقة Visa أو Mastercard صحيحاً' };
    }
    if (!luhnCheck(rawCard)) {
      return { valid: false, error: 'رقم البطاقة البنكية غير صالح (تحقق من الأرقام)' };
    }
    const expMatch = expiry.match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
    if (!expMatch) {
      return { valid: false, error: 'تاريخ الانتهاء يجب أن يكون بصيغة MM/YY' };
    }
    const expMonth = parseInt(expMatch[1], 10);
    const expYear = 2000 + parseInt(expMatch[2], 10);
    const now = new Date();
    if (expYear < now.getFullYear() || (expYear === now.getFullYear() && expMonth < now.getMonth() + 1)) {
      return { valid: false, error: 'البطاقة البنكية منتهية الصلاحية' };
    }
    if (!/^[0-9]{3,4}$/.test(cvv)) {
      return { valid: false, error: 'رمز الأمان CVV يجب أن يكون 3 أو 4 أرقام' };
    }
    return {
      valid: true,
      method: 'visa',
      amount: roundMoney(amount),
      maskedTarget: '•••• ' + rawCard.slice(-4),
    };
  }

  return { valid: false, error: 'وسيلة الدفع غير مدعومة' };
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !String(storedHash).includes(':')) return false;
  const [salt, keyHex] = String(storedHash).split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

// --- Manual wallet top-up (transfer receipt review) ---
export const TOPUP_METHODS = {
  instapay: 'إنستاباي',
  wallet: 'محفظة موبايل (تحويل كاش)',
};

const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

export function parseImageDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return { ok: false, error: 'صورة التحويل يجب أن تكون JPG أو PNG أو WebP' };
  }
  const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!bytes.length) return { ok: false, error: 'صورة التحويل فارغة' };
  if (bytes.length > MAX_RECEIPT_BYTES) {
    return { ok: false, error: 'حجم صورة التحويل كبير جداً (الحد 4 ميجابايت)' };
  }
  return { ok: true, mime, ext: IMAGE_EXT[mime] || 'jpg', bytes };
}

export function validateTopUpRequest(payload = {}) {
  const amount = Number(payload.amount);
  if (!Number.isFinite(amount) || amount < 50 || amount > 100000) {
    return { ok: false, error: 'مبلغ الشحن يجب أن يكون بين 50 و 100,000 ج.م' };
  }
  const method = String(payload.method || '');
  if (!Object.prototype.hasOwnProperty.call(TOPUP_METHODS, method)) {
    return { ok: false, error: 'اختر وسيلة تحويل صحيحة (إنستاباي أو محفظة موبايل)' };
  }
  const sender = String(payload.sender_number || '').trim().replace(/[\s-]/g, '');
  if (!/^01[0125][0-9]{8}$/.test(sender)) {
    return { ok: false, error: 'أدخل رقم المحفظة الذي حوّلت منه (11 رقم مصري)' };
  }
  const receipt = parseImageDataUrl(payload.receipt);
  if (!receipt.ok) return receipt;
  return {
    ok: true,
    amount: roundMoney(amount),
    method,
    sender_number: sender,
    reference: String(payload.reference || '').trim().slice(0, 60),
    note: String(payload.note || '').trim().slice(0, 300),
    receipt,
  };
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  const clean = normalizeEmail(email);
  if (!clean || clean.length > 160) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

// Order ids and account ids that reach the database are UUIDs. A URL that
// carries anything else (an order number like EN-6D9265, a typo) must be
// rejected before it becomes a database query.
export function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '').trim());
}

export function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtp(email, code, secret) {
  const key = String(secret || 'ecomed-otp-secret');
  const payload = `${normalizeEmail(email)}:${String(code || '').trim()}`;
  return crypto.createHmac('sha256', key).update(payload).digest('hex');
}

export function verifyOtpHash(email, code, expectedHex, secret) {
  if (!expectedHex || !/^\d{6}$/.test(String(code || '').trim())) return false;
  const actualHex = hashOtp(email, code, secret);
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(String(expectedHex), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
