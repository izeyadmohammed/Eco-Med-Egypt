// lib/demo.js — حسابات العرض التجريبي (لجنة التحكيم / الزوار)
//
// كل حساب تجريبي معرّف هنا باسم ورقم ثابتين، والباقي (المستشفى في Supabase،
// شركة النقل والسائق في حالة التطبيق، الطلبات والفواتير) بيتجهّز من
// store.ensureDemoData() بشكل متكرر وآمن (idempotent): لو الناقص اتعمل،
// ولو حد لعب في بيانات العرض رجعت لحالتها المعروفة.
import { calculateInvoice } from './domain.js';

export const DEMO_ROLES = ['hospital', 'transport', 'driver', 'owner'];

export const DEMO = {
  hospital: {
    name: 'مستشفى النور التخصصي (تجريبي)',
    phone: '01000000001',
    email: 'demo.hospital@ecomed.local',
    address: 'مدينة الشروق - الحي الثاني - شارع 15 - القاهرة',
    location: 'https://www.google.com/maps?q=30.129000,31.240000',
    type: 'government',
    coords: { lat: 30.129, lon: 31.24 },
  },
  transport: {
    id: 'trans-demo-delta',
    name: 'شركة الدلتا لنقل المخلفات الطبية (تجريبي)',
    phone: '01000000002',
    email: 'demo.transport@ecomed.local',
    address: 'المنطقة الصناعية - العبور - القليوبية',
    license: 'TR-2026-0917',
    fleet: ['small_van', 'refrigerated', 'sealed_truck'],
  },
  driver: { id: 'driver-demo-1', name: 'محمد سيد (تجريبي)', phone: '01000000003' },
  extraDrivers: [{ id: 'driver-demo-2', name: 'أحمد فتحي (تجريبي)', phone: '01000000004' }],
  owner: { phone: '01000000005' },
};

// رصيد بداية محفظة المستشفى التجريبي، وبعد كل طلب بيتخصم منه تلقائياً.
export const DEMO_WALLET_START = 20000;

// المستشفى التجريبي هو الأكثر نشاطاً في عرضه، فبياخد أعلى شريحة خصم نشاط (20%)
// وده اللي الفواتير المزروعة بتحسب عليه، عشان الأرقام تطابق الشاشة.
export const DEMO_DISCOUNT_PERCENT = 20;

// الطلبات المزروعة: طلبان مكتملان بفواتير، طلب متاح لشركة النقل،
// وطلب قيد النقل مسند للسائق التجريبي (عشان الخريطة تبقى حيّة).
export const DEMO_ORDER_SPECS = [
  {
    key: 'past-1',
    wasteType: 'sharps',
    quantity: 45,
    priority: 'normal',
    vehicleType: 'refrigerated',
    status: 'closed',
    createdAgoMinutes: 60 * 24 * 9,
    assigned: true,
    driver: true,
  },
  {
    key: 'past-2',
    wasteType: 'pharmaceutical',
    quantity: 30,
    priority: 'normal',
    vehicleType: 'small_van',
    status: 'closed',
    createdAgoMinutes: 60 * 24 * 3,
    assigned: true,
    driver: false,
  },
  {
    key: 'pending',
    wasteType: 'infectious',
    quantity: 60,
    priority: 'high',
    vehicleType: 'refrigerated',
    status: 'pending',
    createdAgoMinutes: 150,
    assigned: false,
    driver: false,
  },
  {
    key: 'transit',
    wasteType: 'infectious',
    quantity: 85,
    priority: 'normal',
    vehicleType: 'refrigerated',
    status: 'transit',
    createdAgoMinutes: 55,
    assigned: true,
    driver: true,
  },
];

// حساب الفاتورة بنفس منطق المنصة، عشان أرقام العرض تطابق أرقام الشاشة.
export function demoInvoice(spec) {
  return calculateInvoice({
    wasteType: spec.wasteType,
    quantity: spec.quantity,
    priority: spec.priority,
    vehicleType: spec.vehicleType,
    hospitalType: DEMO.hospital.type,
    discountPercent: DEMO_DISCOUNT_PERCENT,
  });
}

// طلبات العرض هي طلبات المستشفى التجريبي فقط (اسمه محجوز ولا يتكرر).
export function isDemoHospitalName(name) {
  return String(name || '').trim() === DEMO.hospital.name;
}

export function isDemoRequest(row) {
  return Boolean(row && isDemoHospitalName(row.hospital_name));
}

export function isDemoHospital(hospital) {
  return Boolean(hospital && isDemoHospitalName(hospital.hospital_name));
}

export function isDemoTransport(company) {
  return Boolean(company && (company.id === DEMO.transport.id || company.company_name === DEMO.transport.name));
}

// نقطة البداية للسيارة: حوالي 3.8 كم من المستشفى، عشان الخريطة تبان فيها حركة.
export function demoStartPoint() {
  return { lat: DEMO.hospital.coords.lat + 0.031, lon: DEMO.hospital.coords.lon - 0.019 };
}
