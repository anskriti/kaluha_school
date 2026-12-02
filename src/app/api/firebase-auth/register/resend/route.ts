import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  assertOtpHmacSecretConfigured,
  OtpResendError,
  resendOtpChallengeForPendingUser,
} from "@/lib/firestore-dal";
import {
  assertOtpChannelConfigured,
  deliverRegistrationOtp,
  OtpDeliveryError,
} from "@/lib/otp-delivery";
import { checkSlidingWindowRateLimit, extractClientIp } from "@/lib/rate-limit";

const resendSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/),
  email: z.string().trim().email("Valid email address is required").max(254),
  mobile: z
    .string()
    .trim()
    .regex(/^[0-9]{10}$/, "Mobile number must be exactly 10 digits"),
  otpChannel: z.enum(["EMAIL", "MOBILE"]).optional(),
});

export async function POST(req: Request) {
  try {
    const clientIp = extractClientIp(req);
    const ipLimit = checkSlidingWindowRateLimit({
      key: `otp-resend:ip:${clientIp}`,
      maxRequests: 8,
      windowMs: 15 * 60_000,
    });
    if (!ipLimit.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many resend requests. Please try again in ${ipLimit.retryAfterSeconds} seconds.`,
        },
        { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsed = resendSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Valid username, email, and mobile are required",
        },
        { status: 400 }
      );
    }

    assertOtpHmacSecretConfigured();
    if (parsed.data.otpChannel) {
      assertOtpChannelConfigured(parsed.data.otpChannel);
    }

    const newOtp = randomInt(100000, 1_000_000).toString();

    const issued = await resendOtpChallengeForPendingUser({
      username: parsed.data.username,
      email: parsed.data.email,
      mobile: parsed.data.mobile,
      otpChannel: parsed.data.otpChannel,
      newOtp,
      ttlMinutes: 5,
    });

    assertOtpChannelConfigured(issued.channel);
    const delivery = await deliverRegistrationOtp({
      channel: issued.channel,
      email: issued.email,
      mobile: issued.mobile,
      recipientName: issued.name,
      username: issued.username,
      otp: newOtp,
      ttlMinutes: 5,
    });

    return NextResponse.json({
      success: true,
      otpChannel: issued.channel,
      maskedDestination: delivery.maskedDestination,
      message: `A fresh verification OTP has been sent to your ${
        issued.channel === "EMAIL" ? "email address" : "mobile number"
      } (${delivery.maskedDestination}).`,
    });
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
    if (err instanceof OtpResendError) {
      const status =
        err.code === "COOLDOWN" || err.code === "MAX_RESENDS_EXCEEDED" ? 429 : 400;
      return NextResponse.json(
        { success: false, error: err.message },
        { status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to resend verification OTP" },
      { status: 500 }
    );
  }
}
