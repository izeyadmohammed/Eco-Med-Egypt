import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateInvoice,
  computeHospitalLeaderboard,
  getHospitalDiscountInfo,
  validatePaymentInput,
  hashPassword,
  verifyPassword,
  normalizeEmail,
  isValidEmail,
  generateOtpCode,
  hashOtp,
  verifyOtpHash,
  isUuid,
} from './domain.js';

test('computeHospitalLeaderboard ranks hospitals and assigns 20%, 10%, 5% discounts', () => {
  const hospitals = [
    { hospital_name: 'مستشفى أ', status: 'approved' },
    { hospital_name: 'مستشفى ب', status: 'approved' },
    { hospital_name: 'مستشفى ج', status: 'approved' },
    { hospital_name: 'مستشفى د', status: 'approved' },
  ];
  const requests = [
    { hospital_name: 'مستشفى أ', quantity: 10, status: 'closed' },
    { hospital_name: 'مستشفى أ', quantity: 15, status: 'pending' },
    { hospital_name: 'مستشفى أ', quantity: 20, status: 'transit' },
    { hospital_name: 'مستشفى ب', quantity: 50, status: 'closed' },
    { hospital_name: 'مستشفى ب', quantity: 30, status: 'pending' },
    { hospital_name: 'مستشفى ج', quantity: 12, status: 'pending' },
    { hospital_name: 'مستشفى د', quantity: 100, status: 'cancelled' }, // excluded
  ];

  const board = computeHospitalLeaderboard(requests, hospitals);
  assert.equal(board.length, 3);
  assert.equal(board[0].hospitalName, 'مستشفى أ');
  assert.equal(board[0].discountPercent, 20);
  assert.equal(board[1].hospitalName, 'مستشفى ب');
  assert.equal(board[1].discountPercent, 10);
  assert.equal(board[2].hospitalName, 'مستشفى ج');
  assert.equal(board[2].discountPercent, 5);

  const infoB = getHospitalDiscountInfo('مستشفى ب', requests, hospitals);
  assert.equal(infoB.rank, 2);
  assert.equal(infoB.requestsToFirst, 2);
});

test('calculateInvoice applies waste rate, vehicle fee, urgency, activity discount, and gov subsidy', () => {
  const inv = calculateInvoice({
    wasteType: 'infectious', // 18/kg
    quantity: 10, // 180
    priority: 'high', // +200
    vehicleType: 'refrigerated', // +300
    hospitalType: 'government', // 10% after activity discount
    discountPercent: 20, // 20% activity discount
  });

  assert.equal(inv.wasteCost, 180);
  assert.equal(inv.vehicleFee, 300);
  assert.equal(inv.urgencyFee, 200);
  assert.equal(inv.subtotal, 680);
  assert.equal(inv.activityDiscountAmount, 136); // 20% of 680
  assert.equal(inv.govSubsidyAmount, 54.4); // 10% of 544
  assert.equal(inv.totalAmount, 489.6);
});

test('validatePaymentInput validates InstaPay and Visa inputs properly', () => {
  const okInsta = validatePaymentInput({
    method: 'instapay',
    amount: 1000,
    instapayHandle: 'nile.hosp@instapay',
  });
  assert.equal(okInsta.valid, true);
  assert.equal(okInsta.amount, 1000);

  const badInsta = validatePaymentInput({
    method: 'instapay',
    amount: 1000,
    instapayHandle: 'invalid',
  });
  assert.equal(badInsta.valid, false);

  // 4111111111111111 is a valid Luhn Visa test card
  const okVisa = validatePaymentInput({
    method: 'visa',
    amount: 1500,
    cardNumber: '4111 1111 1111 1111',
    cardHolder: 'Nile Hospital',
    expiry: '12/29',
    cvv: '123',
  });
  assert.equal(okVisa.valid, true);
  assert.equal(okVisa.maskedTarget, '•••• 1111');

  const badVisa = validatePaymentInput({
    method: 'visa',
    amount: 1500,
    cardNumber: '4111 1111 1111 1112',
    cardHolder: 'Nile Hospital',
    expiry: '12/29',
    cvv: '123',
  });
  assert.equal(badVisa.valid, false);
});

test('hashPassword and verifyPassword verify matching and reject wrong passwords', () => {
  const hash = hashPassword('Secret123');
  assert.equal(verifyPassword('Secret123', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);
});

test('email validation and OTP generation/hashing work reliably', () => {
  assert.equal(normalizeEmail('  Hospital@Example.COM '), 'hospital@example.com');
  assert.equal(isValidEmail('hospital@example.com'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  assert.equal(isValidEmail('a@b'), false);

  const code = generateOtpCode();
  assert.match(code, /^\d{6}$/);

  const secret = 'test-secret-key';
  const digest = hashOtp('Hospital@Example.com', code, secret);
  assert.equal(verifyOtpHash('hospital@example.com', code, digest, secret), true);
  assert.equal(verifyOtpHash('hospital@example.com', '000000', digest, secret), false);
  assert.equal(verifyOtpHash('other@example.com', code, digest, secret), false);
  assert.equal(verifyOtpHash('hospital@example.com', 'abc123', digest, secret), false);
});

test('isUuid accepts a real order id and rejects order numbers and empty input', () => {
  assert.equal(isUuid('6d92650a-1111-4222-8333-444455556666'), true);
  assert.equal(isUuid('6D92650A-1111-4222-8333-444455556666'), true);
  assert.equal(isUuid('EN-6D9265'), false);
  assert.equal(isUuid(''), false);
  assert.equal(isUuid(undefined), false);
  assert.equal(isUuid('6d92650a-1111-4222-8333'), false);
  assert.equal(isUuid("6d92650a-1111-4222-8333-444455556666' OR 1=1"), false);
});
