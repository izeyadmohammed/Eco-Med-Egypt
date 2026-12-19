// Server-side free-tier email delivery via Brevo or Resend HTTP API
const BREVO_API_KEY = process.env.BREVO_API_KEY || '';
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_FROM = process.env.EMAIL_FROM || 'no-reply@ecomed-egypt.local';
const EMAIL_FROM_NAME = process.env.EMAIL_FROM_NAME || 'Eco Med Egypt';

export function hasEmailProvider() {
  return Boolean(BREVO_API_KEY || RESEND_API_KEY);
}

function esc(v) {
  return String(v || '').replace(/[<>&"']/g, '');
}

// Dark teal layout matching the Eco Med web app (brand mark, accent #2bb5a0).
function codeEmailHtml({ title, greeting, lead, code, note }) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><body style="margin:0;padding:0;background:#061820;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#061820;padding:28px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0b2631;border:1px solid #194352;border-radius:18px;overflow:hidden;font-family:Tahoma,Arial,sans-serif;color:#ecf6f5;">
    <tr><td style="padding:26px 28px 8px;" align="center">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="width:46px;height:46px;background:#2bb5a0;border-radius:12px;text-align:center;font-size:26px;color:#031e1a;line-height:46px;">&#9851;</td>
        <td style="padding-right:12px;text-align:right;line-height:1.2;"><div style="font-size:20px;font-weight:bold;color:#ecf6f5;">Eco Med</div><div style="font-size:11px;letter-spacing:3px;color:#8eb2b8;">EGYPT</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:18px 28px 6px;" align="center">
      <h2 style="margin:0;font-size:21px;color:#ecf6f5;">${title}</h2>
    </td></tr>
    <tr><td style="padding:8px 28px 0;font-size:15px;line-height:1.9;color:#ecf6f5;">
      <p style="margin:0 0 6px;">${greeting}</p>
      <p style="margin:0;color:#8eb2b8;">${lead}</p>
    </td></tr>
    <tr><td style="padding:18px 28px;" align="center">
      <div style="font-size:34px;font-weight:bold;letter-spacing:10px;padding:16px 10px;background:#103341;border:1px dashed #2bb5a0;border-radius:14px;color:#35cbb4;direction:ltr;">${esc(code)}</div>
    </td></tr>
    <tr><td style="padding:0 28px 26px;font-size:13px;line-height:1.8;color:#8eb2b8;" align="center">${note}</td></tr>
    <tr><td style="padding:14px 28px;background:#061820;border-top:1px solid #194352;font-size:12px;color:#8eb2b8;" align="center">Eco Med Egypt &middot; منصة النقل الآمن للمخلفات الطبية</td></tr>
  </table>
</td></tr></table></body></html>`;
}

async function deliver({ to, name, subject, htmlContent, textContent }) {
  if (BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: EMAIL_FROM_NAME, email: EMAIL_FROM },
        to: [{ email: to, name: name || to }],
        subject,
        htmlContent,
        textContent,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Brevo email error (${res.status}): ${errText.slice(0, 200)}`);
    }
    return { delivered: true, provider: 'brevo' };
  }
  if (RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `${EMAIL_FROM_NAME} <${EMAIL_FROM}>`,
        to: [to],
        subject,
        html: htmlContent,
        text: textContent,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Resend email error (${res.status}): ${errText.slice(0, 200)}`);
    }
    return { delivered: true, provider: 'resend' };
  }
  return { delivered: false, provider: null };
}

export async function sendPasswordResetEmail({ to, name, code }) {
  return deliver({
    to,
    name,
    subject: 'كود استعادة كلمة المرور — Eco Med Egypt',
    htmlContent: codeEmailHtml({
      title: 'استعادة كلمة المرور',
      greeting: `مرحباً ${esc(name)}،`,
      lead: 'طلبت إعادة تعيين كلمة المرور لحسابك على منصة Eco Med Egypt. استخدم الكود التالي:',
      code,
      note: 'الكود صالح لمدة 10 دقائق فقط.<br>إذا لم تطلب تغيير كلمة المرور، تجاهل هذه الرسالة بأمان.',
    }),
    textContent: `Eco Med Egypt\nكود استعادة كلمة المرور الخاص بك هو: ${code}\nالكود صالح لمدة 10 دقائق.`,
  });
}

export async function sendSignupCodeEmail({ to, name, code }) {
  return deliver({
    to,
    name,
    subject: 'كود تأكيد البريد الإلكتروني — Eco Med Egypt',
    htmlContent: codeEmailHtml({
      title: 'تأكيد البريد الإلكتروني',
      greeting: `أهلاً ${esc(name)}،`,
      lead: 'شكراً لتسجيلك في منصة Eco Med Egypt. اكتب الكود التالي في صفحة التسجيل لإكمال إنشاء حسابك:',
      code,
      note: 'الكود صالح لمدة 10 دقائق فقط.<br>إذا لم تقم بإنشاء حساب، تجاهل هذه الرسالة بأمان.',
    }),
    textContent: `Eco Med Egypt\nكود تأكيد البريد الإلكتروني لإنشاء حسابك: ${code}\nالكود صالح لمدة 10 دقائق.`,
  });
}

// إشعار صاحب المنصة بأول زيارة من زائر جديد على الموقع.
function visitRow(label, value) {
  return `<tr><td style="padding:9px 0;border-bottom:1px solid #194352;font-size:13px;color:#8eb2b8;white-space:nowrap;">${esc(label)}</td><td style="padding:9px 0;border-bottom:1px solid #194352;font-size:14px;color:#ecf6f5;text-align:left;direction:rtl;">${esc(value)}</td></tr>`;
}

export async function sendVisitorEmail({ to, visit, stats }) {
  const when = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(new Date(visit.ts));

  const deviceLine = visit.app
    ? `${visit.app} · ${visit.os}`
    : `${visit.device} · ${visit.os} · ${visit.browser}`;

  const rows = [
    visitRow('الوقت', when),
    visitRow('الصفحة', visit.pageLabel || visit.page),
    visitRow('الجهاز', deviceLine),
    visitRow('المصدر', visit.source || 'مباشر'),
    visitRow('المكان', [visit.countryName, visit.city].filter(Boolean).join(' · ') || '—'),
    visitRow('IP', visit.ip || '—'),
    visitRow('زيارات اليوم', String((stats && stats.today) || 1)),
    visitRow('زوار مختلفون', String((stats && stats.uniques) || 1)),
  ].join('');

  const htmlContent = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><body style="margin:0;padding:0;background:#061820;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#061820;padding:28px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0b2631;border:1px solid #194352;border-radius:18px;overflow:hidden;font-family:Tahoma,Arial,sans-serif;color:#ecf6f5;">
    <tr><td style="padding:26px 28px 8px;" align="center">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="width:46px;height:46px;background:#2bb5a0;border-radius:12px;text-align:center;font-size:26px;color:#031e1a;line-height:46px;">&#9851;</td>
        <td style="padding-right:12px;text-align:right;line-height:1.2;"><div style="font-size:20px;font-weight:bold;color:#ecf6f5;">Eco Med</div><div style="font-size:11px;letter-spacing:3px;color:#8eb2b8;">EGYPT</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:16px 28px 4px;" align="center">
      <h2 style="margin:0;font-size:20px;color:#ecf6f5;">زائر جديد فتح الموقع</h2>
      <p style="margin:6px 0 0;font-size:13px;color:#8eb2b8;">دي أول مرة الجهاز ده يفتح eco-med.hostless.app</p>
    </td></tr>
    <tr><td style="padding:10px 28px 4px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
    </td></tr>
    <tr><td style="padding:16px 28px 24px;font-size:12.5px;line-height:1.8;color:#8eb2b8;" align="center">
      التفاصيل الكاملة وكل الزيارات في لوحة الإدارة &rarr; تاب «زيارات الموقع».
    </td></tr>
    <tr><td style="padding:14px 28px;background:#061820;border-top:1px solid #194352;font-size:12px;color:#8eb2b8;" align="center">Eco Med Egypt &middot; منصة النقل الآمن للمخلفات الطبية</td></tr>
  </table>
</td></tr></table></body></html>`;

  const textContent = `Eco Med Egypt — زائر جديد فتح الموقع
الوقت: ${when}
الصفحة: ${visit.pageLabel || visit.page}
الجهاز: ${deviceLine}
المصدر: ${visit.source || 'مباشر'}
المكان: ${[visit.countryName, visit.city].filter(Boolean).join(' · ') || '—'}
IP: ${visit.ip || '—'}
زيارات اليوم: ${(stats && stats.today) || 1}
زوار مختلفون: ${(stats && stats.uniques) || 1}`;

  return deliver({
    to,
    name: 'Eco Med',
    subject: `زائر جديد على الموقع — ${visit.pageLabel || visit.page}`,
    htmlContent,
    textContent,
  });
}
