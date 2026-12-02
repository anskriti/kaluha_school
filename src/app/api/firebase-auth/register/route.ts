import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  AccountRegistrationError,
  assertOtpHmacSecretConfigured,
  FacultyDirectoryLinkError,
  registerPendingUserWithRollback,
  rollbackPendingUnverifiedRegistration,
} from "@/lib/firestore-dal";
import {
  assertOtpChannelConfigured,
  deliverRegistrationOtp,
  getOtpChannelAvailability,
  OtpDeliveryError,
} from "@/lib/otp-delivery";
import { checkSlidingWindowRateLimit, extractClientIp } from "@/lib/rate-limit";

const VALID_CLASS_CODES = new Set(["V", "VI", "VII", "VIII", "IX", "X"]);

const baseRegisterSchema = z.object({
  role: z.enum(["STUDENT", "FACULTY"]),
  otpChannel: z.enum(["EMAIL", "MOBILE"]).default("EMAIL"),
  name: z.string().trim().min(3, "Full name must be at least 3 characters").max(120),
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/, "Username can only contain letters, numbers, and underscores"),
  email: z.string().trim().email("Invalid email address").max(254),
  mobile: z
    .string()
    .trim()
    .regex(/^[0-9]{10}$/, "Mobile number must be exactly 10 digits"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  fatherName: z.string().trim().max(120).optional().or(z.literal("")),
  className: z.string().trim().max(24).optional().or(z.literal("")),
  rollNumber: z.string().trim().max(32).optional().or(z.literal("")),
  dob: z.string().trim().max(20).optional().or(z.literal("")),
  employeeId: z.string().trim().max(32).optional().or(z.literal("")),
  selectedTeacherId: z.string().trim().max(32).optional().or(z.literal("")),
});

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export async function GET() {
  let otpSecretConfigured = false;
  try {
    assertOtpHmacSecretConfigured();
    otpSecretConfigured = true;
  } catch {
    otpSecretConfigured = false;
  }

  const availability = getOtpChannelAvailability();
  return NextResponse.json({
    success: true,
    otpSecretConfigured,
    channels: {
      EMAIL: availability.emailConfigured,
      MOBILE: availability.smsConfigured,
    },
  });
}

export async function POST(req: Request) {
  try {
    const clientIp = extractClientIp(req);
    const ipLimit = checkSlidingWindowRateLimit({
      key: `register:ip:${clientIp}`,
      maxRequests: 5,
      windowMs: 15 * 60_000,
    });
    if (!ipLimit.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many registration requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
        },
        { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 16_384);

    if (String(rawBody.role || "").trim().toUpperCase() === "ADMIN") {
      return NextResponse.json(
        { success: false, error: "Public administrator registration is prohibited" },
        { status: 403 }
      );
    }

    const parsed = baseRegisterSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid registration details",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    let normalizedClass: string | null = null;
    let resolvedEmployeeId: string | null = null;

    if (data.role === "STUDENT") {
      if (!data.fatherName || data.fatherName.length < 3) {
        return NextResponse.json(
          { success: false, error: "Father's/Guardian's name is required for students" },
          { status: 400 }
        );
      }
      normalizedClass = (data.className || "").trim().toUpperCase();
      if (!VALID_CLASS_CODES.has(normalizedClass)) {
        return NextResponse.json(
          { success: false, error: "Please select a valid class (Class V to X)" },
          { status: 400 }
        );
      }
      if (!data.dob || !isValidIsoDate(data.dob)) {
        return NextResponse.json(
          { success: false, error: "Valid date of birth (YYYY-MM-DD) is required for students" },
          { status: 400 }
        );
      }
    } else {
      resolvedEmployeeId = (data.employeeId || data.selectedTeacherId || "").trim();
      if (!resolvedEmployeeId) {
        return NextResponse.json(
          { success: false, error: "Valid official Employee ID is required for faculty registration" },
          { status: 400 }
        );
      }
    }

    // Fail closed if OTP_HMAC_SECRET or the selected OTP delivery provider is not configured.
    assertOtpHmacSecretConfigured();
    assertOtpChannelConfigured(data.otpChannel);

    const destKey =
      data.otpChannel === "EMAIL"
        ? `register:email:${data.email.trim().toLowerCase()}`
        : `register:mobile:${data.mobile.trim()}`;
    const destLimit = checkSlidingWindowRateLimit({
      key: destKey,
      maxRequests: 3,
      windowMs: 15 * 60_000,
    });
    if (!destLimit.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many OTP requests for this contact. Please try again in ${destLimit.retryAfterSeconds} seconds.`,
        },
        { status: 429, headers: { "Retry-After": String(destLimit.retryAfterSeconds) } }
      );
    }

    const otp = randomInt(100000, 1_000_000).toString();

    const result = await registerPendingUserWithRollback({
      role: data.role,
      username: data.username,
      email: data.email,
      mobile: data.mobile,
      password: data.password,
      name: data.name,
      className: normalizedClass,
      fatherName: data.role === "STUDENT" ? data.fatherName || null : null,
      rollNumber: data.role === "STUDENT" ? data.rollNumber || null : null,
      dob: data.role === "STUDENT" ? data.dob || null : null,
      employeeId: resolvedEmployeeId,
      otpChallenge: { otp, channel: data.otpChannel, ttlMinutes: 5 },
    });

    let delivery: { maskedDestination: string };
    try {
      delivery = await deliverRegistrationOtp({
        channel: data.otpChannel,
        email: data.email,
        mobile: data.mobile,
        recipientName: data.name,
        username: result.username,
        otp,
        ttlMinutes: 5,
      });
    } catch (deliveryErr) {
      await rollbackPendingUnverifiedRegistration({
        uid: result.uid,
        username: result.username,
        employeeId: result.employeeId,
      }).catch(() => {});
      throw deliveryErr;
    }

    return NextResponse.json(
      {
        success: true,
        message: `Verification OTP sent to your ${
          data.otpChannel === "EMAIL" ? "email address" : "mobile number"
        } (${delivery.maskedDestination}). Enter the 6-digit code within 5 minutes.`,
        username: result.username,
        role: result.role,
        otpChannel: data.otpChannel,
        maskedDestination: delivery.maskedDestination,
        approvalStatus: result.approvalStatus,
        accountStatus: result.accountStatus,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof OtpDeliveryError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    if (err instanceof FacultyDirectoryLinkError) {
      const status = err.code === "ALREADY_LINKED" ? 409 : 400;
      return NextResponse.json(
        { success: false, error: err.message },
        { status }
      );
    }
    if (err instanceof AccountRegistrationError) {
      if (err.code === "COMPENSATION_FAILED") {
        return NextResponse.json(
          { success: false, error: "Registration could not be completed" },
          { status: 500 }
        );
      }
      const status =
        err.code === "FORBIDDEN_ROLE"
          ? 403
          : err.code === "CONFLICT"
            ? 409
            : err.code === "INVALID_INPUT"
              ? 400
              : 500;
      return NextResponse.json(
        { success: false, error: err.message },
        { status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Registration could not be completed" },
      { status: 500 }
    );
  }
}
