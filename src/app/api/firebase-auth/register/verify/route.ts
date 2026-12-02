import { NextResponse } from "next/server";
import { z } from "zod";
import {
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  AdminTransitionError,
  assertOtpHmacSecretConfigured,
  normalizeUsername,
  verifyAndConsumeRegistrationOtp,
} from "@/lib/firestore-dal";
import { checkSlidingWindowRateLimit, extractClientIp } from "@/lib/rate-limit";

const verifySchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/),
  otp: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, "OTP must be a 6-digit numeric code"),
});

export async function POST(req: Request) {
  try {
    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsed = verifySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Valid username and 6-digit OTP are required",
        },
        { status: 400 }
      );
    }

    assertOtpHmacSecretConfigured();
    const normalizedUsername = normalizeUsername(parsed.data.username);

    const clientIp = extractClientIp(req);
    const verifyLimit = checkSlidingWindowRateLimit({
      key: `otp-verify:${clientIp}:${normalizedUsername}`,
      maxRequests: 10,
      windowMs: 15 * 60_000,
    });
    if (!verifyLimit.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many verification attempts. Please wait ${verifyLimit.retryAfterSeconds} seconds.`,
        },
        { status: 429, headers: { "Retry-After": String(verifyLimit.retryAfterSeconds) } }
      );
    }

    const verification = await verifyAndConsumeRegistrationOtp(
      normalizedUsername,
      parsed.data.otp
    );
    if (!verification.verified || !verification.user) {
      return NextResponse.json(
        { success: false, error: "Invalid, expired, or exhausted verification OTP" },
        { status: 400 }
      );
    }

    const updated = verification.user;

    return NextResponse.json({
      success: true,
      message:
        "OTP verification complete. Your account remains pending until approved by the School Administrator.",
      user: {
        username: updated.username,
        role: updated.role,
        approvalStatus: updated.approvalStatus,
        accountStatus: updated.accountStatus,
        verified: updated.verified,
      },
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    if (err instanceof AdminTransitionError) {
      // Return identical generic 400 so unauthenticated callers cannot enumerate account existence or status.
      return NextResponse.json(
        { success: false, error: "Invalid, expired, or exhausted verification OTP" },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { success: false, error: "OTP verification failed" },
      { status: 500 }
    );
  }
}
