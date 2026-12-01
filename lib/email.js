// Server-side free-tier email delivery via Brevo or Resend HTTP API
const BREVO_API_KEY = process.env.BREVO_API_KEY || '';
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_FROM = process.env.EMAIL_FROM || 'no-reply@ecomed-egypt.local';
const EMAIL_FROM_NAME = process.env.EMAIL_FROM_NAME || 'Eco Med Egypt';

export function hasEmailProvider() {
  return Boolean(BREVO_API_KEY || RESEND_API_KEY);
}

export async function sendPasswordResetEmail({ to, name, code }) {
  const subject = 'كود استعادة كلمة المرور — Eco Med Egypt';
  const htmlContent = `
    <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; line-height: 1.8; color: #0f292c; max-width: 520px; margin: auto; padding: 24px; border: 1px solid #d4e4e1; border-radius: 14px;">
      <h2 style="color: #0b7a6b; margin-top: 0;">Eco Med Egypt — استعادة كلمة المرور</h2>
      <p>مرحباً ${String(name || '').replace(/[<>&"']/g, '')}،</p>
      <p>لقد طلبت إعادة تعيين كلمة المرور لحسابك على منصة <strong>Eco Med Egypt</strong>. استخدم كود التحقق التالي:</p>
      <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; text-align: center; padding: 14px; background: #eef5f4; border-radius: 10px; color: #0b7a6b; margin: 18px 0;">
        ${String(code)}
      </div>
      <p style="font-size: 13px; color: #56767b;">هذا الكود صالح لمدة 10 دقائق فقط. إذا لم تطلب تغيير كلمة المرور، يمكنك تجاهل هذه الرسالة بأمان.</p>
    </div>
  `;
  const textContent = `Eco Med Egypt\nكود استعادة كلمة المرور الخاص بك هو: ${code}\nالكود صالح لمدة 10 دقائق.`;

  if (BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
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
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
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
