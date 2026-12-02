import "server-only";

import type { OtpChannel } from "@/types/firestore.types";

if (typeof window !== "undefined") {
  throw new Error("src/lib/otp-delivery.ts cannot be imported on the client.");
}

export class OtpDeliveryError extends Error {
  readonly code: "NOT_CONFIGURED" | "PROVIDER_FAILED";
  readonly status: number;

  constructor(code: OtpDeliveryError["code"], message: string, status = 502) {
    super(message);
    this.name = "OtpDeliveryError";
    this.code = code;
    this.status = status;
  }
}

export type EmailProviderKind = "resend" | "brevo";
export type SmsProviderKind = "fast2sms" | "msg91" | "twilio";

export function detectEmailProvider(): EmailProviderKind | null {
  const forced = process.env.OTP_EMAIL_PROVIDER?.trim().toLowerCase();
  if (forced === "resend" && process.env.RESEND_API_KEY?.trim() && process.env.OTP_EMAIL_FROM?.trim()) {
    return "resend";
  }
  if (forced === "brevo" && process.env.BREVO_API_KEY?.trim() && process.env.OTP_EMAIL_FROM?.trim()) {
    return "brevo";
  }
  if (!forced) {
    if (process.env.RESEND_API_KEY?.trim() && process.env.OTP_EMAIL_FROM?.trim()) return "resend";
    if (process.env.BREVO_API_KEY?.trim() && process.env.OTP_EMAIL_FROM?.trim()) return "brevo";
  }
  return null;
}

export function detectSmsProvider(): SmsProviderKind | null {
  const forced = process.env.OTP_SMS_PROVIDER?.trim().toLowerCase();
  if (forced === "fast2sms" && process.env.FAST2SMS_API_KEY?.trim()) {
    return "fast2sms";
  }
  if (
    forced === "msg91" &&
    process.env.MSG91_AUTH_KEY?.trim() &&
    process.env.MSG91_TEMPLATE_ID?.trim()
  ) {
    return "msg91";
  }
  if (
    forced === "twilio" &&
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
    process.env.TWILIO_AUTH_TOKEN?.trim() &&
    process.env.TWILIO_FROM_NUMBER?.trim()
  ) {
    return "twilio";
  }
  if (!forced) {
    if (process.env.FAST2SMS_API_KEY?.trim()) return "fast2sms";
    if (process.env.MSG91_AUTH_KEY?.trim() && process.env.MSG91_TEMPLATE_ID?.trim()) return "msg91";
    if (
      process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
    ) {
      return "twilio";
    }
  }
  return null;
}

export function getOtpChannelAvailability(): {
  emailConfigured: boolean;
  smsConfigured: boolean;
  emailProvider: EmailProviderKind | null;
  smsProvider: SmsProviderKind | null;
} {
  const emailProvider = detectEmailProvider();
  const smsProvider = detectSmsProvider();
  return {
    emailConfigured: emailProvider !== null,
    smsConfigured: smsProvider !== null,
    emailProvider,
    smsProvider,
  };
}

export function assertOtpChannelConfigured(channel: OtpChannel): void {
  if (channel === "EMAIL" && !detectEmailProvider()) {
    throw new OtpDeliveryError(
      "NOT_CONFIGURED",
      "Email OTP delivery is not configured yet. Please configure RESEND_API_KEY (or BREVO_API_KEY) and OTP_EMAIL_FROM, or try Mobile OTP if configured.",
      503
    );
  }
  if (channel === "MOBILE" && !detectSmsProvider()) {
    throw new OtpDeliveryError(
      "NOT_CONFIGURED",
      "Mobile SMS OTP delivery is not configured yet. Please use Email OTP or configure FAST2SMS_API_KEY / MSG91 / Twilio credentials.",
      503
    );
  }
}

export function maskEmail(email: string): string {
  const [local, domain] = email.trim().split("@");
  if (!local || !domain) return "***";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export function maskMobile(mobile: string): string {
  const clean = mobile.trim();
  if (clean.length < 4) return "******";
  return `${"*".repeat(clean.length - 4)}${clean.slice(-4)}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
    });
  } finally {
    clearTimeout(timer);
  }
}

async function sendEmailViaResend(params: {
  toEmail: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.OTP_EMAIL_FROM?.trim();
  const fromName = process.env.OTP_EMAIL_FROM_NAME?.trim() || "Kaluha Jagadishpur High School";
  if (!apiKey || !fromEmail) {
    throw new OtpDeliveryError("NOT_CONFIGURED", "Resend email provider is not configured.", 503);
  }

  const fromHeader = fromEmail.includes("<") ? fromEmail : `${fromName} <${fromEmail}>`;

  const response = await fetchWithTimeout("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromHeader,
      to: [params.toEmail],
      subject: params.subject,
      text: params.text,
      html: params.html,
    }),
  });

  if (!response.ok) {
    throw new OtpDeliveryError("PROVIDER_FAILED", "Failed to send verification email via Resend.", 502);
  }
}

async function sendEmailViaBrevo(params: {
  toEmail: string;
  recipientName: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const fromEmail = process.env.OTP_EMAIL_FROM?.trim();
  const fromName = process.env.OTP_EMAIL_FROM_NAME?.trim() || "Kaluha Jagadishpur High School";
  if (!apiKey || !fromEmail) {
    throw new OtpDeliveryError("NOT_CONFIGURED", "Brevo email provider is not configured.", 503);
  }

  const response = await fetchWithTimeout("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { email: fromEmail, name: fromName },
      to: [{ email: params.toEmail, name: params.recipientName }],
      subject: params.subject,
      textContent: params.text,
      htmlContent: params.html,
    }),
  });

  if (!response.ok) {
    throw new OtpDeliveryError("PROVIDER_FAILED", "Failed to send verification email via Brevo.", 502);
  }
}

async function sendSmsViaFast2Sms(mobile10Digit: string, otp: string): Promise<void> {
  const apiKey = process.env.FAST2SMS_API_KEY?.trim();
  if (!apiKey) {
    throw new OtpDeliveryError("NOT_CONFIGURED", "Fast2SMS provider is not configured.", 503);
  }

  const route = process.env.FAST2SMS_ROUTE?.trim().toLowerCase() || "otp";
  const payload: Record<string, string> =
    route === "dlt"
      ? {
          route: "dlt",
          sender_id: process.env.FAST2SMS_SENDER_ID?.trim() || "",
          message: process.env.FAST2SMS_DLT_TEMPLATE_ID?.trim() || "",
          variables_values: otp,
          flash: "0",
          numbers: mobile10Digit,
        }
      : {
          route: "otp",
          variables_values: otp,
          flash: "0",
          numbers: mobile10Digit,
        };

  if (route === "dlt" && (!payload.sender_id || !payload.message)) {
    throw new OtpDeliveryError(
      "NOT_CONFIGURED",
      "Fast2SMS DLT sender ID and template ID are required when FAST2SMS_ROUTE=dlt.",
      503
    );
  }

  const response = await fetchWithTimeout("https://www.fast2sms.com/dev/bulkV2", {
    method: "POST",
    headers: {
      authorization: apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const result = (await response.json().catch(() => null)) as { return?: boolean } | null;
  if (!response.ok || !result?.return) {
    throw new OtpDeliveryError("PROVIDER_FAILED", "Failed to deliver SMS OTP via Fast2SMS.", 502);
  }
}

async function sendSmsViaMsg91(mobile10Digit: string, otp: string): Promise<void> {
  const authKey = process.env.MSG91_AUTH_KEY?.trim();
  const templateId = process.env.MSG91_TEMPLATE_ID?.trim();
  if (!authKey || !templateId) {
    throw new OtpDeliveryError("NOT_CONFIGURED", "MSG91 provider is not configured.", 503);
  }

  const countryPrefix = process.env.OTP_SMS_COUNTRY_CODE?.trim().replace(/^\+/, "") || "91";
  const url = `https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(
    templateId
  )}&mobile=${encodeURIComponent(`${countryPrefix}${mobile10Digit}`)}&otp=${encodeURIComponent(otp)}`;

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      authkey: authKey,
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    throw new OtpDeliveryError("PROVIDER_FAILED", "Failed to deliver SMS OTP via MSG91.", 502);
  }
}

async function sendSmsViaTwilio(mobile10Digit: string, otp: string, ttlMinutes: number): Promise<void> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = process.env.TWILIO_FROM_NUMBER?.trim();
  if (!sid || !token || !from) {
    throw new OtpDeliveryError("NOT_CONFIGURED", "Twilio provider is not configured.", 503);
  }

  const countryPrefix = process.env.OTP_SMS_COUNTRY_CODE?.trim().replace(/^\+/, "") || "91";
  const body = new URLSearchParams({
    To: `+${countryPrefix}${mobile10Digit}`,
    From: from,
    Body: `Your Kaluha Jagadishpur High School verification OTP is ${otp}. Valid for ${ttlMinutes} minutes. Do not share this code.`,
  });

  const authHeader = Buffer.from(`${sid}:${token}`).toString("base64");
  const response = await fetchWithTimeout(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    }
  );

  if (!response.ok) {
    throw new OtpDeliveryError("PROVIDER_FAILED", "Failed to deliver SMS OTP via Twilio.", 502);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Dispatches a 6-digit verification OTP strictly through the chosen verified provider.
 * Never logs OTP codes or returns them to callers.
 */
export async function deliverRegistrationOtp(params: {
  channel: OtpChannel;
  email: string;
  mobile: string;
  recipientName: string;
  username: string;
  otp: string;
  ttlMinutes?: number;
}): Promise<{ maskedDestination: string }> {
  const ttlMinutes = params.ttlMinutes ?? 5;

  if (params.channel === "EMAIL") {
    const provider = detectEmailProvider();
    if (!provider) {
      throw new OtpDeliveryError(
        "NOT_CONFIGURED",
        "Email OTP delivery is not configured on the server.",
        503
      );
    }

    const safeName = escapeHtml(params.recipientName);
    const safeUsername = escapeHtml(params.username);
    const subject = "KJHS Portal Registration - Your 6-Digit Verification OTP";
    const text = [
      `Dear ${params.recipientName},`,
      "",
      `Your verification OTP for Kaluha Jagadishpur High School portal registration (username: ${params.username}) is: ${params.otp}`,
      "",
      `This OTP expires in ${ttlMinutes} minutes and can only be used once. Do not share this code with anyone.`,
      "",
      "After verification, your account remains pending until approved by the School Administrator.",
    ].join("\n");

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="color:#134074;margin:0 0 12px;">Kaluha Jagadishpur High School</h2>
        <p style="font-size:14px;color:#334155;">Dear <strong>${safeName}</strong>,</p>
        <p style="font-size:14px;color:#334155;">Use the verification OTP below to complete your portal registration for username <strong>${safeUsername}</strong>:</p>
        <div style="margin:20px 0;padding:16px;background:#f8fafc;border:1px dashed #134074;border-radius:10px;text-align:center;">
          <span style="font-size:28px;font-weight:800;letter-spacing:6px;color:#134074;">${params.otp}</span>
        </div>
        <p style="font-size:12px;color:#64748b;">This code expires in <strong>${ttlMinutes} minutes</strong> and can be used once. Never share your OTP with anyone.</p>
        <p style="font-size:12px;color:#64748b;">Note: Administrator approval is required after verification before signing in.</p>
      </div>
    `;

    try {
      if (provider === "resend") {
        await sendEmailViaResend({ toEmail: params.email, subject, text, html });
      } else {
        await sendEmailViaBrevo({
          toEmail: params.email,
          recipientName: params.recipientName,
          subject,
          text,
          html,
        });
      }
    } catch (err) {
      if (err instanceof OtpDeliveryError) throw err;
      throw new OtpDeliveryError("PROVIDER_FAILED", "Email OTP delivery failed.", 502);
    }

    return { maskedDestination: maskEmail(params.email) };
  }

  const smsProvider = detectSmsProvider();
  if (!smsProvider) {
    throw new OtpDeliveryError(
      "NOT_CONFIGURED",
      "Mobile SMS OTP delivery is not configured on the server.",
      503
    );
  }

  try {
    if (smsProvider === "fast2sms") {
      await sendSmsViaFast2Sms(params.mobile, params.otp);
    } else if (smsProvider === "msg91") {
      await sendSmsViaMsg91(params.mobile, params.otp);
    } else {
      await sendSmsViaTwilio(params.mobile, params.otp, ttlMinutes);
    }
  } catch (err) {
    if (err instanceof OtpDeliveryError) throw err;
    throw new OtpDeliveryError("PROVIDER_FAILED", "SMS OTP delivery failed.", 502);
  }

  return { maskedDestination: maskMobile(params.mobile) };
}
