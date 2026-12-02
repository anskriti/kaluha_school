import "server-only";

import { NextResponse } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getAdminAuth } from "@/lib/firebase-admin";
import { getDocById } from "@/lib/firestore-dal";
import {
  COLLECTIONS,
  type AccountStatus,
  type ApprovalStatus,
  type UserDoc,
  type UserRole,
} from "@/types/firestore.types";

if (typeof window !== "undefined") {
  throw new Error("firebase-auth-server cannot be imported in a client-side environment.");
}

export const FIREBASE_SESSION_COOKIE_NAME = "__session";
export const FIREBASE_SESSION_MAX_AGE_SECONDS = 5 * 24 * 60 * 60;

export interface VerifiedFirebaseSession {
  uid: string;
  email: string;
  username: string;
  name: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  directoryId: string | null;
  className: string | null;
}

export class FirebaseAuthGuardError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "FirebaseAuthGuardError";
    this.status = status;
  }
}

interface ExtractedToken {
  kind: "bearer" | "cookie";
  token: string;
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === name) {
      const raw = pair.slice(eqIndex + 1).trim();
      return raw ? decodeURIComponent(raw) : null;
    }
  }
  return null;
}

/**
 * Extracts a Firebase Bearer ID token or HTTP-only `__session` cookie from the request.
 */
export function extractAuthTokenFromRequest(req: Request): ExtractedToken | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token) return { kind: "bearer", token };
  }

  return extractSessionCookieFromRequest(req);
}

/**
 * Extracts strictly the HTTP-only `__session` cookie, ignoring any Authorization Bearer header.
 */
export function extractSessionCookieFromRequest(req: Request): ExtractedToken | null {
  const cookieToken = parseCookieValue(
    req.headers.get("cookie"),
    FIREBASE_SESSION_COOKIE_NAME
  );
  if (cookieToken) {
    return { kind: "cookie", token: cookieToken };
  }
  return null;
}

/**
 * Verifies strictly the HTTP-only `__session` cookie via `verifySessionCookie(..., true)`
 * and validates live `users/{uid}` status (`APPROVED` + `ACTIVE`), ignoring Bearer headers.
 */
async function decodeAndLoadUserSession(
  extracted: ExtractedToken,
  invalidMessage: string
): Promise<VerifiedFirebaseSession> {
  let decoded: DecodedIdToken;
  try {
    decoded = await decodeVerifiedToken(extracted);
  } catch {
    throw new FirebaseAuthGuardError(invalidMessage, 401);
  }

  const user = await getDocById<UserDoc>(COLLECTIONS.USERS, decoded.uid);
  if (!user) {
    throw new FirebaseAuthGuardError("User profile not found", 403);
  }

  return {
    uid: decoded.uid,
    email: user.email,
    username: user.username,
    name: user.name,
    role: user.role,
    approvalStatus: user.approvalStatus,
    accountStatus: user.accountStatus,
    directoryId: user.directoryId,
    className: user.className,
  };
}

function assertSessionAuthorized(
  session: VerifiedFirebaseSession,
  options: SessionAuthorizationOptions = {}
): VerifiedFirebaseSession {
  if (session.accountStatus === "DISABLED" || session.accountStatus !== "ACTIVE") {
    throw new FirebaseAuthGuardError("Account is disabled or inactive", 403);
  }

  if (session.approvalStatus === "REJECTED") {
    throw new FirebaseAuthGuardError("Account access has been rejected", 403);
  }

  if (!options.allowPending && session.approvalStatus !== "APPROVED") {
    throw new FirebaseAuthGuardError(
      "Account is not approved for this operation",
      403
    );
  }

  if (options.allowedRoles && !options.allowedRoles.includes(session.role)) {
    throw new FirebaseAuthGuardError("Insufficient permissions for this role", 403);
  }

  return session;
}

/**
 * Verifies strictly the HTTP-only `__session` cookie via `verifySessionCookie(..., true)`
 * and validates live `users/{uid}` status (`APPROVED` + `ACTIVE`), ignoring Bearer headers.
 */
export async function requireFirebaseSessionCookie(
  req: Request,
  options: SessionAuthorizationOptions = {}
): Promise<VerifiedFirebaseSession> {
  const extracted = extractSessionCookieFromRequest(req);
  if (!extracted) {
    throw new FirebaseAuthGuardError("Session cookie required", 401);
  }

  const session = await decodeAndLoadUserSession(extracted, "Invalid or expired session cookie");
  return assertSessionAuthorized(session, options);
}

async function decodeVerifiedToken(extracted: ExtractedToken): Promise<DecodedIdToken> {
  const auth = getAdminAuth();
  // Always check revocation so disabled/updated sessions are rejected immediately.
  if (extracted.kind === "bearer") {
    return auth.verifyIdToken(extracted.token, true);
  }
  return auth.verifySessionCookie(extracted.token, true);
}

/**
 * Verifies the caller's Firebase token/session cookie and loads authoritative role state from `users/{uid}`.
 */
export async function verifyFirebaseSession(
  req: Request
): Promise<VerifiedFirebaseSession | null> {
  const extracted = extractAuthTokenFromRequest(req);
  if (!extracted) return null;

  return decodeAndLoadUserSession(extracted, "Invalid or expired authentication session");
}

export interface SessionAuthorizationOptions {
  allowedRoles?: readonly UserRole[];
  allowPending?: boolean;
}

/**
 * Verifies authentication, account approval, and optional role membership, throwing `FirebaseAuthGuardError` on failure.
 */
export async function requireFirebaseSession(
  req: Request,
  options: SessionAuthorizationOptions = {}
): Promise<VerifiedFirebaseSession> {
  const session = await verifyFirebaseSession(req);
  if (!session) {
    throw new FirebaseAuthGuardError("Authentication required", 401);
  }

  return assertSessionAuthorized(session, options);
}

/**
 * Route-handler helper returning either an authorized session or a ready `NextResponse` error.
 */
export async function authorizeApiRequest(
  req: Request,
  options: SessionAuthorizationOptions = {}
): Promise<
  | { session: VerifiedFirebaseSession; errorResponse?: never }
  | { session?: never; errorResponse: NextResponse }
> {
  try {
    const session = await requireFirebaseSession(req, options);
    return { session };
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return {
        errorResponse: NextResponse.json(
          { success: false, error: err.message },
          { status: err.status }
        ),
      };
    }
    return {
      errorResponse: NextResponse.json(
        { success: false, error: "Authentication verification failed" },
        { status: 500 }
      ),
    };
  }
}

/**
 * Optional-auth helper for mixed-visibility routes (e.g. published vs draft feeds).
 * Returns `null` when unauthenticated or when `PENDING`, `REJECTED`, `DISABLED`, or role checks fail.
 */
export async function getApprovedFirebaseSession(
  req: Request,
  allowedRoles?: readonly UserRole[]
): Promise<VerifiedFirebaseSession | null> {
  try {
    return await requireFirebaseSession(req, { allowedRoles });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return null;
    }
    throw err;
  }
}

/**
 * Attaches the HTTP-only Firebase `__session` cookie with uniform security attributes.
 */
export function setFirebaseSessionCookie(res: NextResponse, sessionCookie: string): void {
  res.cookies.set(FIREBASE_SESSION_COOKIE_NAME, sessionCookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: FIREBASE_SESSION_MAX_AGE_SECONDS,
  });
}

/**
 * Clears the HTTP-only Firebase `__session` cookie using matching cookie attributes.
 */
export function clearFirebaseSessionCookie(res: NextResponse): void {
  res.cookies.set(FIREBASE_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

/**
 * Parses a JSON object body while enforcing a strict maximum payload byte limit.
 */
export async function parseJsonBodyWithLimit(
  req: Request,
  maxBytes = 16_384
): Promise<Record<string, unknown>> {
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new FirebaseAuthGuardError("Request payload exceeds maximum allowed size", 413);
  }

  let raw: string;
  try {
    raw = await req.text();
  } catch {
    throw new FirebaseAuthGuardError("Unable to read request body", 400);
  }

  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new FirebaseAuthGuardError("Request payload exceeds maximum allowed size", 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new FirebaseAuthGuardError("Invalid JSON request body", 400);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new FirebaseAuthGuardError("Request body must be a JSON object", 400);
  }

  return parsed as Record<string, unknown>;
}

/**
 * Verifies an email + password server-side via Firebase Identity Toolkit REST API.
 * Never logs or leaks the Web API key, passwords, or returned tokens.
 */
export async function signInWithFirebasePasswordRest(
  authEmail: string,
  password: string
): Promise<{ uid: string; idToken: string }> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  if (!apiKey) {
    throw new FirebaseAuthGuardError(
      "Authentication service configuration is incomplete",
      500
    );
  }

  let response: Response;
  try {
    response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: authEmail,
          password,
          returnSecureToken: true,
        }),
        cache: "no-store",
      }
    );
  } catch {
    throw new FirebaseAuthGuardError("Authentication service temporarily unavailable", 503);
  }

  const payload = (await response.json().catch(() => null)) as {
    idToken?: string;
    localId?: string;
    error?: { message?: string };
  } | null;

  if (!response.ok || !payload?.idToken || !payload?.localId) {
    const code = payload?.error?.message || "";
    if (code.includes("USER_DISABLED")) {
      throw new FirebaseAuthGuardError("Account access is disabled or unavailable", 403);
    }
    if (code.includes("TOO_MANY_ATTEMPTS_TRY_LATER")) {
      throw new FirebaseAuthGuardError("Too many failed attempts. Please try again later.", 429);
    }
    throw new FirebaseAuthGuardError("Invalid credentials", 401);
  }

  return {
    uid: payload.localId,
    idToken: payload.idToken,
  };
}

/**
 * Projects a verified session or user document into a minimal safe profile for API responses.
 */
export function toSafeFirebaseUserProfile(user: {
  uid: string;
  username: string;
  name: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  className: string | null;
  directoryId: string | null;
}) {
  return {
    uid: user.uid,
    username: user.username,
    name: user.name,
    role: user.role,
    approvalStatus: user.approvalStatus,
    accountStatus: user.accountStatus,
    className: user.className,
    directoryId: user.directoryId,
  };
}
