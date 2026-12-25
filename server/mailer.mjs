import nodemailer from 'nodemailer';

/**
 * 发邮件模块。支持几种方式（通过环境变量 MAIL_PROVIDER 指定，不指定则按可用配置自动选）：
 *  - smtp    : 普通 SMTP（163 邮箱可用 994 端口 SSL；QQ 邮箱 465；Render 免费版封了 25/465/587，994 可用）
 *               需要 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS
 *  - brevo   : Brevo HTTP API，需要 BREVO_API_KEY
 *  - smtp2go : SMTP2GO HTTP API，需要 SMTP2GO_API_KEY
 *  - resend  : Resend HTTP API，需要 RESEND_API_KEY
 *  - console : 不发信，只把验证码打印到服务端日志（本地开发用）
 * 发件人地址用 MAIL_FROM_EMAIL，发件人显示名用 MAIL_FROM_NAME（默认「言值擂台」）。
 */

function provider() {
  const p = (process.env.MAIL_PROVIDER || '').trim().toLowerCase();
  if (p) return p;
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.SMTP2GO_API_KEY) return 'smtp2go';
  if (process.env.RESEND_API_KEY) return 'resend';
  return 'console';
}

export function mailInfo() {
  const p = provider();
  return { provider: p, from: process.env.MAIL_FROM_EMAIL || '', configured: p === 'console' ? false : true };
}

let smtpTransport = null;
function getSmtpTransport() {
  if (smtpTransport) return smtpTransport;
  const port = Number(process.env.SMTP_PORT || 465);
  smtpTransport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465 || port === 994,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    tls: { rejectUnauthorized: false, servername: process.env.SMTP_HOST },
  });
  return smtpTransport;
}

export async function sendMail({ to, subject, text, html }) {
  const p = provider();
  const fromEmail = process.env.MAIL_FROM_EMAIL || process.env.SMTP_USER || '';
  const fromName = process.env.MAIL_FROM_NAME || '言值擂台';
  if (p === 'console') {
    console.log(`[mail:console] to=${to} subject=${subject}\n${text}`);
    return { ok: true, simulated: true };
  }
  if (!fromEmail) throw new Error('缺少发件邮箱：请在环境变量里设置 MAIL_FROM_EMAIL');

  if (p === 'smtp') {
    const t = getSmtpTransport();
    await t.sendMail({ from: `"${fromName}" <${fromEmail}>`, to, subject, text, html });
    return { ok: true };
  }

  if (p === 'brevo') {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: fromName, email: fromEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html || `<pre>${text}</pre>`,
        textContent: text,
      }),
    });
    if (!res.ok) throw new Error(`Brevo 发信失败（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
    return { ok: true };
  }

  if (p === 'smtp2go') {
    const res = await fetch('https://api.smtp2go.com/v3/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: process.env.SMTP2GO_API_KEY,
        sender: `"${fromName}" <${fromEmail}>`,
        to: [to],
        subject,
        text_body: text,
        html_body: html || undefined,
      }),
    });
    if (!res.ok) throw new Error(`SMTP2GO 发信失败（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
    return { ok: true };
  }

  if (p === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [to], subject, text, html }),
    });
    if (!res.ok) throw new Error(`Resend 发信失败（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
    return { ok: true };
  }

  throw new Error(`未知的 MAIL_PROVIDER：${p}`);
}

export async function sendVerifyCode(to, code) {
  const subject = `【言值擂台】注册验证码 ${code}`;
  const text = `你的注册验证码是：${code}\n\n10 分钟内有效。如果不是你本人操作，请忽略这封邮件。`;
  const html = `
  <div style="font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#fbf5e8;color:#21180f;border-radius:12px;">
    <h2 style="margin:0 0 12px;font-size:20px;color:#7b5824;">言值擂台 · 注册验证</h2>
    <p style="margin:0 0 16px;">你的注册验证码是：</p>
    <p style="font-size:34px;font-weight:700;letter-spacing:8px;margin:8px 0 18px;color:#a13222;">${code}</p>
    <p style="margin:0;color:#6e5c47;font-size:13px;">10 分钟内有效。如果不是你本人操作，请忽略这封邮件。</p>
  </div>`;
  return sendMail({ to, subject, text, html });
}