import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  FieldPath,
  FieldValue,
  Timestamp,
  type CollectionReference,
  type DocumentData,
  type DocumentSnapshot,
  type Query,
  type Transaction,
} from "firebase-admin/firestore";
import { getAdminAuth, getAdminFirestore } from "@/lib/firebase-admin";
import {
  COLLECTIONS,
  type AccountStatus,
  type ApprovalStatus,
  type AttendanceDoc,
  type AttendanceStatus,
  type CollectionName,
  type EventCategory,
  type EventDoc,
  type EventStatus,
  type FacultyDirectoryLinkDoc,
  type FacultyTaskDoc,
  type FirebaseCustomClaims,
  type NoticeCategory,
  type NoticeDisplayStatus,
  type NoticeDoc,
  type NoticeStatus,
  type OtpChannel,
  type OtpVerificationDoc,
  type PublicationStatus,
  type ResultDoc,
  type ResultStatus,
  type RoutineDoc,
  type RoutineStatus,
  type RoutineType,
  type StudyMaterialDoc,
  type TaskStatus,
  type TeacherDirectoryDoc,
  type UserDoc,
  type UserRole,
  type UsernameMappingDoc,
  type VideoDoc,
  type WebSettingDoc,
  type WithId,
} from "@/types/firestore.types";

/**
 * Normalizes class strings like "Class IX" or " ix " into canonical tokens ("IX").
 */
export function normalizeClassName(value?: string | null): string {
  if (!value) return "";
  return value.replace(/^Class\s+/i, "").trim().toUpperCase();
}

/**
 * Normalizes usernames to trimmed lowercase keys for deterministic lookups.
 */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

const APPROVED_FIREBASE_STORAGE_BUCKET = "kaluhahignschool.firebasestorage.app";

function hasSafeStorageObjectPath(encodedOrRawPath: string): boolean {
  if (!encodedOrRawPath || encodedOrRawPath.includes("\\")) {
    return false;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(encodedOrRawPath);
  } catch {
    return false;
  }

  if (!decoded || decoded.startsWith("/") || decoded.endsWith("/") || decoded.includes("\\")) {
    return false;
  }

  const segments = decoded.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return false;
  }

  // Reject nested percent-encoded traversal tokens after one decode pass.
  if (segments.some((seg) => seg.toLowerCase().includes("%2e"))) {
    return false;
  }

  return true;
}

/**
 * Validates that a URL uses HTTPS and targets the approved
 * Firebase Storage bucket (`kaluhahignschool.firebasestorage.app`).
 */
export function isAllowedProjectStorageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return false;
  }

  if (parsed.hostname === "firebasestorage.googleapis.com") {
    const prefix = `/v0/b/${APPROVED_FIREBASE_STORAGE_BUCKET}/o/`;
    if (!parsed.pathname.startsWith(prefix)) {
      return false;
    }
    const objectPart = parsed.pathname.slice(prefix.length);
    if (!objectPart || objectPart.includes("/")) {
      return false;
    }
    return hasSafeStorageObjectPath(objectPart);
  }

  if (parsed.hostname === "storage.googleapis.com") {
    const prefix = `/${APPROVED_FIREBASE_STORAGE_BUCKET}/`;
    if (!parsed.pathname.startsWith(prefix)) {
      return false;
    }
    const objectPart = parsed.pathname.slice(prefix.length);
    return hasSafeStorageObjectPath(objectPart);
  }

  return false;
}

/**
 * Validates that a teacher photo URL uses HTTPS and targets the approved
 * Firebase Storage bucket (`kaluhahignschool.firebasestorage.app`).
 */
export function isAllowedTeacherImageUrl(rawUrl: string): boolean {
  return isAllowedProjectStorageUrl(rawUrl);
}

function hashValue(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * Fails closed if `OTP_HMAC_SECRET` is not configured.
 */
export function assertOtpHmacSecretConfigured(): void {
  getOtpHmacSecret();
}

function getOtpHmacSecret(): string {
  const secret = process.env.OTP_HMAC_SECRET?.trim();
  if (!secret) {
    throw new Error("Missing required environment variable: OTP_HMAC_SECRET");
  }
  return secret;
}

function hashOtpChallenge(normalizedUsername: string, otp: string): string {
  return createHmac("sha256", getOtpHmacSecret())
    .update(`${normalizedUsername}:${otp}`)
    .digest("hex");
}

function serializeValue(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Converts a Firestore DocumentSnapshot into a JSON-safe object with `id` and ISO date strings.
 */
export function serializeDoc<T extends DocumentData>(
  snap: DocumentSnapshot<T>
): WithId<T> | null {
  if (!snap.exists) return null;
  const data = snap.data();
  if (!data) return null;
  return {
    ...(serializeValue(data) as Record<string, unknown>),
    id: snap.id,
  } as WithId<T>;
}

/**
 * Returns a typed Firestore CollectionReference via the singleton Admin Firestore client.
 */
export function getTypedCollection<T extends DocumentData>(
  collectionName: CollectionName
): CollectionReference<T> {
  return getAdminFirestore().collection(collectionName) as CollectionReference<T>;
}

/**
 * Executes a Firestore query and returns serialized documents with IDs.
 */
export async function runSerializedQuery<T extends DocumentData>(
  query: Query<T>
): Promise<Array<WithId<T>>> {
  const snapshot = await query.get();
  const items: Array<WithId<T>> = [];
  for (const docSnap of snapshot.docs) {
    const item = serializeDoc(docSnap);
    if (item) items.push(item);
  }
  return items;
}

/**
 * Fetches all documents from a collection (optionally ordered).
 */
export async function listCollection<T extends DocumentData>(
  collectionName: CollectionName,
  orderByField?: string,
  direction: "asc" | "desc" = "desc"
): Promise<Array<WithId<T>>> {
  const col = getTypedCollection<T>(collectionName);
  const query = orderByField ? col.orderBy(orderByField, direction) : col;
  return runSerializedQuery(query);
}

/**
 * Fetches a single document by ID, returning null if missing.
 */
export async function getDocById<T extends DocumentData>(
  collectionName: CollectionName,
  id: string
): Promise<WithId<T> | null> {
  const snap = await getTypedCollection<T>(collectionName).doc(id).get();
  return serializeDoc(snap);
}

/**
 * Creates a document with server-managed timestamps and returns its generated or explicit ID.
 */
export async function createDoc<T extends DocumentData>(
  collectionName: CollectionName,
  data: Omit<T, "createdAt" | "updatedAt">,
  explicitId?: string
): Promise<string> {
  const col = getTypedCollection<T>(collectionName);
  const ref = explicitId ? col.doc(explicitId) : col.doc();
  const now = FieldValue.serverTimestamp();
  await ref.set({
    ...data,
    createdAt: now,
    updatedAt: now,
  } as unknown as T);
  return ref.id;
}

/**
 * Updates an existing document and refreshes `updatedAt`.
 */
export async function updateDoc<T extends DocumentData>(
  collectionName: CollectionName,
  id: string,
  patch: Partial<Omit<T, "createdAt" | "updatedAt">>
): Promise<void> {
  await getTypedCollection<T>(collectionName)
    .doc(id)
    .update({
      ...patch,
      updatedAt: FieldValue.serverTimestamp(),
    } as DocumentData);
}

/**
 * Deletes a document by ID.
 */
export async function deleteDocById(
  collectionName: CollectionName,
  id: string
): Promise<void> {
  await getTypedCollection(collectionName).doc(id).delete();
}

/**
 * Normalizes email addresses to trimmed lowercase keys for deterministic lookups.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Resolves a username or email login identifier to its Firebase Auth email and status.
 * Fails closed (returns null) if an email matches multiple records or is ambiguous.
 */
export async function resolveLoginIdentity(
  usernameOrEmail: string
): Promise<UsernameMappingDoc | null> {
  const trimmed = usernameOrEmail.trim();
  if (!trimmed) return null;

  if (trimmed.includes("@")) {
    const emailLower = normalizeEmail(trimmed);
    const userQuery = await getTypedCollection<UserDoc>(COLLECTIONS.USERS)
      .where("email", "==", emailLower)
      .limit(2)
      .get();
    if (userQuery.docs.length !== 1) {
      return null;
    }
    const user = userQuery.docs[0].data();
    return {
      username: user.username,
      uid: user.uid,
      authEmail: user.authEmail,
      role: user.role,
      approvalStatus: user.approvalStatus,
      accountStatus: user.accountStatus,
      createdAt: user.createdAt,
    };
  }

  const snap = await getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES)
    .doc(normalizeUsername(trimmed))
    .get();
  return snap.exists ? snap.data() ?? null : null;
}

/**
 * Synchronizes Firebase Auth custom claims from the authoritative `users/{uid}` document.
 */
export async function syncUserCustomClaims(uid: string): Promise<FirebaseCustomClaims | null> {
  const snap = await getTypedCollection<UserDoc>(COLLECTIONS.USERS).doc(uid).get();
  if (!snap.exists) return null;
  const user = snap.data();
  if (!user) return null;

  const claims: FirebaseCustomClaims = {
    role: user.role,
    approvalStatus: user.approvalStatus,
    accountStatus: user.accountStatus,
    username: user.username,
    ...(user.directoryId ? { directoryId: user.directoryId } : {}),
    ...(user.className ? { className: user.className } : {}),
  };

  await getAdminAuth().setCustomUserClaims(uid, claims);
  return claims;
}

function parseStrictIsoDateOnly(rawDate: string): { dateKey: string; timestamp: Timestamp } | null {
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return {
    dateKey: trimmed,
    timestamp: Timestamp.fromDate(utcDate),
  };
}

/**
 * Atomically upserts daily class attendance records using deterministic composite document IDs.
 */
export async function upsertAttendanceBatch(params: {
  className: string;
  date: string;
  markedByUid: string;
  markedByName?: string;
  records: Array<{
    studentUid?: string | null;
    studentId: string;
    studentName: string;
    rollNumber?: string | null;
    status: AttendanceStatus;
    remarks?: string | null;
  }>;
}): Promise<number> {
  const normalizedClass = normalizeClassName(params.className);
  const parsedDate = parseStrictIsoDateOnly(params.date);
  if (!parsedDate) {
    throw new Error("Invalid attendance date format. Expected YYYY-MM-DD.");
  }

  const db = getAdminFirestore();
  const batch = db.batch();
  const now = FieldValue.serverTimestamp();
  let count = 0;

  const validRecords = params.records.filter(
    (item) => Boolean(item.studentId && item.studentName && item.status)
  );
  if (validRecords.length === 0) return 0;

  const refs = validRecords.map((item) => {
    const safeStudentKey = (item.studentUid || item.studentId)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "_");
    return db
      .collection(COLLECTIONS.ATTENDANCE)
      .doc(`${normalizedClass}_${parsedDate.dateKey}_${safeStudentKey}`);
  });
  const existingSnaps = await db.getAll(...refs);

  for (let i = 0; i < validRecords.length; i += 1) {
    const item = validRecords[i];
    const ref = refs[i];
    const existingSnap = existingSnaps[i];

    batch.set(
      ref,
      {
        studentUid: item.studentUid ?? null,
        studentId: item.studentId,
        studentName: item.studentName,
        className: normalizedClass,
        rollNumber: item.rollNumber ?? null,
        date: parsedDate.timestamp,
        dateKey: parsedDate.dateKey,
        status: item.status,
        remarks: item.remarks ?? null,
        markedByUid: params.markedByUid,
        markedByName: params.markedByName ?? "Faculty Member",
        updatedAt: now,
        createdAt: existingSnap.exists ? existingSnap.data()?.createdAt ?? now : now,
      },
      { merge: true }
    );
    count += 1;
  }

  await batch.commit();
  return count;
}

/**
 * Reads a web setting keyed by `web_settings/{key}`.
 */
export async function getWebSetting(key: string): Promise<WithId<WebSettingDoc> | null> {
  return getDocById<WebSettingDoc>(COLLECTIONS.WEB_SETTINGS, key);
}

/**
 * Upserts a web setting keyed by `web_settings/{key}`.
 */
export async function setWebSetting(
  key: string,
  value: string,
  updatedByUid: string | null = null
): Promise<void> {
  const ref = getTypedCollection<WebSettingDoc>(COLLECTIONS.WEB_SETTINGS).doc(key);
  const existing = await ref.get();
  const now = FieldValue.serverTimestamp();

  if (existing.exists) {
    await ref.update({ value, updatedByUid, updatedAt: now });
  } else {
    await ref.set({
      key,
      value,
      updatedByUid,
      createdAt: now,
      updatedAt: now,
    } as unknown as WebSettingDoc);
  }
}

/**
 * Idempotently registers a newsletter subscriber keyed by email hash.
 */
export async function upsertNewsletterSubscriber(email: string): Promise<string> {
  const normalizedEmail = email.trim().toLowerCase();
  const docId = hashValue(normalizedEmail);
  const ref = getTypedCollection(COLLECTIONS.NEWSLETTER_SUBSCRIBERS).doc(docId);
  const existing = await ref.get();

  if (!existing.exists) {
    const now = FieldValue.serverTimestamp();
    await ref.set({
      email: normalizedEmail,
      createdAt: now,
      updatedAt: now,
    });
  }
  return docId;
}

/**
 * Lists active staff members from `teacher_directory` ordered by `displayOrder`.
 */
export async function listActiveTeacherDirectory(): Promise<
  Array<WithId<TeacherDirectoryDoc>>
> {
  const query = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY)
    .where("isActive", "==", true)
    .orderBy("displayOrder", "asc");
  return runSerializedQuery(query);
}

/**
 * Normalizes an employee ID into a deterministic uppercase Firestore document ID.
 */
export function normalizeEmployeeId(employeeId: string): string {
  return employeeId.trim().toUpperCase();
}

function isValidEmployeeId(normalizedId: string): boolean {
  return Boolean(normalizedId) && /^[A-Z0-9_-]+$/.test(normalizedId);
}

export type FacultyDirectoryLinkErrorCode =
  | "INVALID_INPUT"
  | "NOT_ACTIVE_TEACHER"
  | "ALREADY_LINKED"
  | "LINK_NOT_FOUND"
  | "UID_MISMATCH"
  | "INVALID_STATE";

export class FacultyDirectoryLinkError extends Error {
  readonly code: FacultyDirectoryLinkErrorCode;

  constructor(code: FacultyDirectoryLinkErrorCode, message: string) {
    super(message);
    this.name = "FacultyDirectoryLinkError";
    this.code = code;
  }
}

export class AccountRegistrationError extends Error {
  readonly code: "INVALID_INPUT" | "FORBIDDEN_ROLE" | "CONFLICT" | "COMPENSATION_FAILED";
  readonly orphanedAuthUid?: string;

  constructor(
    code: AccountRegistrationError["code"],
    message: string,
    orphanedAuthUid?: string
  ) {
    super(message);
    this.name = "AccountRegistrationError";
    this.code = code;
    this.orphanedAuthUid = orphanedAuthUid;
  }
}

export class AdminTransitionError extends Error {
  readonly code: "FORBIDDEN" | "NOT_FOUND" | "INVALID_STATE" | "AUTH_SYNC_FAILED";

  constructor(code: AdminTransitionError["code"], message: string) {
    super(message);
    this.name = "AdminTransitionError";
    this.code = code;
  }
}

function assertActiveTeacherData(
  normalizedId: string,
  dirData: TeacherDirectoryDoc | null | undefined
): void {
  if (
    !dirData ||
    dirData.isActive !== true ||
    normalizeEmployeeId(String(dirData.employeeId || "")) !== normalizedId
  ) {
    throw new FacultyDirectoryLinkError(
      "NOT_ACTIVE_TEACHER",
      "Employee ID is not an active record in the official teacher directory."
    );
  }
}

async function claimFacultyDirectoryLinkInTx(
  tx: Transaction,
  normalizedId: string,
  cleanUid: string
): Promise<WithId<FacultyDirectoryLinkDoc>> {
  const dirRef = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY).doc(
    normalizedId
  );
  const linkRef = getTypedCollection<FacultyDirectoryLinkDoc>(
    COLLECTIONS.FACULTY_DIRECTORY_LINKS
  ).doc(normalizedId);

  const [dirSnap, linkSnap] = await Promise.all([tx.get(dirRef), tx.get(linkRef)]);
  assertActiveTeacherData(normalizedId, dirSnap.exists ? dirSnap.data() : null);

  if (linkSnap.exists) {
    const existing = linkSnap.data();
    if (existing && existing.uid !== cleanUid) {
      throw new FacultyDirectoryLinkError(
        "ALREADY_LINKED",
        "This official employee ID is already linked to another account."
      );
    }
    if (existing) {
      const serialized = serializeDoc(linkSnap);
      if (serialized) return serialized;
    }
  }

  const now = FieldValue.serverTimestamp();
  tx.set(linkRef, {
    employeeId: normalizedId,
    uid: cleanUid,
    approvalStatus: "PENDING",
    createdAt: now,
    updatedAt: now,
  } as unknown as FacultyDirectoryLinkDoc);

  const nowIso = new Date().toISOString();
  return {
    id: normalizedId,
    employeeId: normalizedId,
    uid: cleanUid,
    approvalStatus: "PENDING",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Fetches a single staff entry from `teacher_directory` by canonical `employeeId`.
 */
export async function getTeacherDirectoryByEmployeeId(
  employeeId: string
): Promise<WithId<TeacherDirectoryDoc> | null> {
  const normalizedId = normalizeEmployeeId(employeeId);
  if (!isValidEmployeeId(normalizedId)) return null;
  return getDocById<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY, normalizedId);
}

/**
 * Reads the private `faculty_directory_links/{employeeId}` lock document (Admin SDK only).
 */
export async function getFacultyDirectoryLink(
  employeeId: string
): Promise<WithId<FacultyDirectoryLinkDoc> | null> {
  const normalizedId = normalizeEmployeeId(employeeId);
  if (!isValidEmployeeId(normalizedId)) return null;
  return getDocById<FacultyDirectoryLinkDoc>(COLLECTIONS.FACULTY_DIRECTORY_LINKS, normalizedId);
}

/**
 * Atomically reserves `faculty_directory_links/{employeeId}` for a single UID inside a Firestore transaction.
 * Rejects inactive/unknown employee IDs and conflicts against any existing link owned by another UID.
 * Always initializes new links as `PENDING` (never auto-approves).
 */
export async function claimFacultyDirectoryLink(params: {
  employeeId: string;
  uid: string;
}): Promise<WithId<FacultyDirectoryLinkDoc>> {
  const normalizedId = normalizeEmployeeId(params.employeeId);
  const cleanUid = params.uid.trim();

  if (!isValidEmployeeId(normalizedId)) {
    throw new FacultyDirectoryLinkError("INVALID_INPUT", "Invalid employee ID format.");
  }
  if (!cleanUid) {
    throw new FacultyDirectoryLinkError(
      "INVALID_INPUT",
      "Firebase UID is required to claim a directory record."
    );
  }

  const db = getAdminFirestore();
  return db.runTransaction((tx) =>
    claimFacultyDirectoryLinkInTx(tx, normalizedId, cleanUid)
  );
}

/**
 * Promotes an existing `faculty_directory_links/{employeeId}` lock to `APPROVED` during Admin approval.
 * Re-verifies `teacher_directory/{employeeId}.isActive` and UID ownership inside the transaction.
 */
export async function approveFacultyDirectoryLink(params: {
  employeeId: string;
  uid: string;
}): Promise<void> {
  const normalizedId = normalizeEmployeeId(params.employeeId);
  const cleanUid = params.uid.trim();

  if (!isValidEmployeeId(normalizedId) || !cleanUid) {
    throw new FacultyDirectoryLinkError(
      "INVALID_INPUT",
      "Valid employeeId and uid are required."
    );
  }

  const db = getAdminFirestore();
  const dirRef = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY).doc(
    normalizedId
  );
  const linkRef = getTypedCollection<FacultyDirectoryLinkDoc>(
    COLLECTIONS.FACULTY_DIRECTORY_LINKS
  ).doc(normalizedId);

  await db.runTransaction(async (tx) => {
    const [dirSnap, linkSnap] = await Promise.all([tx.get(dirRef), tx.get(linkRef)]);
    assertActiveTeacherData(normalizedId, dirSnap.exists ? dirSnap.data() : null);

    const data = linkSnap.exists ? linkSnap.data() : null;
    if (!data) {
      throw new FacultyDirectoryLinkError(
        "LINK_NOT_FOUND",
        "No directory link exists for this employee ID."
      );
    }
    if (data.uid !== cleanUid) {
      throw new FacultyDirectoryLinkError(
        "UID_MISMATCH",
        "Directory link belongs to a different user."
      );
    }

    tx.update(linkRef, {
      approvalStatus: "APPROVED",
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

export type FacultyLinkReleaseMode = "REJECTED" | "ADMIN_OFFBOARD";

/**
 * Releases `faculty_directory_links/{employeeId}` inside a transaction after mandatory UID ownership verification.
 * Rejection releases only unapproved links; approved/disabled staff locks require explicit `ADMIN_OFFBOARD`.
 */
export async function releaseFacultyDirectoryLink(params: {
  employeeId: string;
  expectedUid: string;
  mode?: FacultyLinkReleaseMode;
}): Promise<boolean> {
  const normalizedId = normalizeEmployeeId(params.employeeId);
  const cleanExpectedUid = params.expectedUid.trim();
  const mode = params.mode ?? "REJECTED";

  if (!isValidEmployeeId(normalizedId) || !cleanExpectedUid) {
    throw new FacultyDirectoryLinkError(
      "INVALID_INPUT",
      "Valid employeeId and expectedUid are required to release a faculty lock."
    );
  }

  const db = getAdminFirestore();
  const linkRef = getTypedCollection<FacultyDirectoryLinkDoc>(
    COLLECTIONS.FACULTY_DIRECTORY_LINKS
  ).doc(normalizedId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(linkRef);
    if (!snap.exists) return false;

    const data = snap.data();
    if (!data || data.uid !== cleanExpectedUid) {
      throw new FacultyDirectoryLinkError(
        "UID_MISMATCH",
        "Cannot release directory link owned by a different user."
      );
    }

    if (mode === "REJECTED" && data.approvalStatus === "APPROVED") {
      throw new FacultyDirectoryLinkError(
        "INVALID_STATE",
        "Cannot release an approved faculty lock during rejection; use explicit admin offboarding."
      );
    }

    tx.delete(linkRef);
    return true;
  });
}

export interface RegisterPendingUserInput {
  role: Exclude<UserRole, "ADMIN">;
  username: string;
  email: string;
  mobile: string;
  password: string;
  name: string;
  className?: string | null;
  fatherName?: string | null;
  rollNumber?: string | null;
  dob?: string | null;
  employeeId?: string | null;
  otpChallenge?: {
    otp: string;
    channel: OtpChannel;
    ttlMinutes?: number;
  };
}

export interface RegisterPendingUserResult {
  uid: string;
  username: string;
  role: Exclude<UserRole, "ADMIN">;
  approvalStatus: "PENDING";
  accountStatus: "ACTIVE";
  employeeId: string | null;
}

/**
 * Orchestrates pending STUDENT/FACULTY registration across Firebase Auth and Firestore with
 * compensation rollback if Firestore transaction commit fails after Auth user creation.
 */
export async function registerPendingUserWithRollback(
  input: RegisterPendingUserInput
): Promise<RegisterPendingUserResult> {
  if ((input.role as string) === "ADMIN" || (input.role !== "STUDENT" && input.role !== "FACULTY")) {
    throw new AccountRegistrationError(
      "FORBIDDEN_ROLE",
      "Public registration is permitted only for STUDENT and FACULTY roles."
    );
  }

  const normalizedUsername = normalizeUsername(input.username);
  const normalizedEmail = normalizeEmail(input.email);
  const cleanMobile = input.mobile.trim();
  const cleanName = input.name.trim();
  const normalizedEmployeeId =
    input.role === "FACULTY" ? normalizeEmployeeId(input.employeeId || "") : null;

  if (!normalizedUsername || !normalizedEmail || !cleanMobile || !cleanName || !input.password) {
    throw new AccountRegistrationError("INVALID_INPUT", "Missing required registration fields.");
  }

  if (input.role === "FACULTY" && (!normalizedEmployeeId || !isValidEmployeeId(normalizedEmployeeId))) {
    throw new AccountRegistrationError(
      "INVALID_INPUT",
      "A valid active teacher directory employee ID is required for faculty registration."
    );
  }

  // Fail closed before provisioning Auth/Firestore records if OTP HMAC secret is missing.
  const precomputedOtpHash = input.otpChallenge
    ? hashOtpChallenge(normalizedUsername, input.otpChallenge.otp)
    : null;
  const otpChannel: OtpChannel | null = input.otpChallenge?.channel ?? null;
  const otpTtlMinutes = input.otpChallenge?.ttlMinutes ?? 5;

  const db = getAdminFirestore();
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);
  const usernamesCol = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES);

  // Fast pre-flight checks before creating an Auth user.
  const [preUsername, preEmail, preMobile] = await Promise.all([
    usernamesCol.doc(normalizedUsername).get(),
    usersCol.where("email", "==", normalizedEmail).limit(1).get(),
    usersCol.where("mobile", "==", cleanMobile).limit(1).get(),
  ]);
  if (preUsername.exists || !preEmail.empty || !preMobile.empty) {
    throw new AccountRegistrationError(
      "CONFLICT",
      "An account with this username, email, or mobile number already exists."
    );
  }

  if (input.role === "FACULTY" && normalizedEmployeeId) {
    const [preDir, preLink] = await Promise.all([
      getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY)
        .doc(normalizedEmployeeId)
        .get(),
      getTypedCollection<FacultyDirectoryLinkDoc>(COLLECTIONS.FACULTY_DIRECTORY_LINKS)
        .doc(normalizedEmployeeId)
        .get(),
    ]);
    assertActiveTeacherData(normalizedEmployeeId, preDir.exists ? preDir.data() : null);
    if (preLink.exists) {
      throw new FacultyDirectoryLinkError(
        "ALREADY_LINKED",
        "This official employee ID is already linked to another account."
      );
    }
  }

  const authEmail = normalizedEmail;
  const auth = getAdminAuth();
  let userRecord;
  try {
    userRecord = await auth.createUser({
      email: authEmail,
      password: input.password,
      displayName: cleanName,
      disabled: false,
    });
  } catch (err) {
    const authCode = (err as { code?: string })?.code;
    if (authCode === "auth/email-already-exists") {
      throw new AccountRegistrationError(
        "CONFLICT",
        "An account with this username, email, or mobile number already exists."
      );
    }
    throw new AccountRegistrationError(
      "INVALID_INPUT",
      "Unable to provision authentication account with the supplied details."
    );
  }

  const normalizedClass =
    input.role === "STUDENT" && input.className ? normalizeClassName(input.className) : null;

  try {
    const initialClaims: FirebaseCustomClaims = {
      role: input.role,
      approvalStatus: "PENDING",
      accountStatus: "ACTIVE",
      username: normalizedUsername,
      ...(normalizedEmployeeId ? { directoryId: normalizedEmployeeId } : {}),
      ...(normalizedClass ? { className: normalizedClass } : {}),
    };
    await auth.setCustomUserClaims(userRecord.uid, initialClaims);

    await db.runTransaction(async (tx) => {
      const usernameRef = usernamesCol.doc(normalizedUsername);
      const userRef = usersCol.doc(userRecord.uid);

      const [usernameSnap, emailSnap, mobileSnap] = await Promise.all([
        tx.get(usernameRef),
        tx.get(usersCol.where("email", "==", normalizedEmail).limit(1)),
        tx.get(usersCol.where("mobile", "==", cleanMobile).limit(1)),
      ]);

      if (usernameSnap.exists || !emailSnap.empty || !mobileSnap.empty) {
        throw new AccountRegistrationError(
          "CONFLICT",
          "An account with this username, email, or mobile number already exists."
        );
      }

      if (input.role === "FACULTY" && normalizedEmployeeId) {
        await claimFacultyDirectoryLinkInTx(tx, normalizedEmployeeId, userRecord.uid);
      }

      const now = FieldValue.serverTimestamp();
      tx.set(userRef, {
        uid: userRecord.uid,
        username: normalizedUsername,
        authEmail,
        email: normalizedEmail,
        name: cleanName,
        mobile: cleanMobile,
        role: input.role,
        approvalStatus: "PENDING",
        accountStatus: "ACTIVE",
        verified: false,
        otpChannel,
        otpResendCount: 0,
        lastOtpSentAt: precomputedOtpHash ? now : null,
        remarks: null,
        reviewedByUid: null,
        reviewedAt: null,
        className: normalizedClass,
        fatherName: input.role === "STUDENT" ? input.fatherName?.trim() || null : null,
        rollNumber: input.role === "STUDENT" ? input.rollNumber?.trim() || null : null,
        dob: input.role === "STUDENT" ? input.dob?.trim() || null : null,
        directoryId: normalizedEmployeeId,
        employeeId: normalizedEmployeeId,
        photoUrl: null,
        photoStoragePath: null,
        legacySource: null,
        legacyId: null,
        createdAt: now,
        updatedAt: now,
      } as unknown as UserDoc);

      tx.set(usernameRef, {
        username: normalizedUsername,
        uid: userRecord.uid,
        authEmail,
        role: input.role,
        approvalStatus: "PENDING",
        accountStatus: "ACTIVE",
        createdAt: now,
      } as unknown as UsernameMappingDoc);

      if (precomputedOtpHash && otpChannel) {
        const nowMs = Date.now();
        const otpRef = getTypedCollection<OtpVerificationDoc>(COLLECTIONS.OTP_VERIFICATIONS).doc(
          normalizedUsername
        );
        tx.set(otpRef, {
          username: normalizedUsername,
          channel: otpChannel,
          destination: otpChannel === "EMAIL" ? normalizedEmail : cleanMobile,
          mobile: cleanMobile,
          otpHash: precomputedOtpHash,
          attempts: 0,
          createdAt: Timestamp.fromMillis(nowMs),
          expiresAt: Timestamp.fromMillis(nowMs + otpTtlMinutes * 60_000),
        });
      }
    });

    return {
      uid: userRecord.uid,
      username: normalizedUsername,
      role: input.role,
      approvalStatus: "PENDING",
      accountStatus: "ACTIVE",
      employeeId: normalizedEmployeeId,
    };
  } catch (err) {
    try {
      await auth.deleteUser(userRecord.uid);
    } catch {
      try {
        await auth.updateUser(userRecord.uid, { disabled: true });
      } catch {
        // Ignore secondary disable failure; throw structured recovery error below.
      }
      console.error(
        JSON.stringify({
          event: "registration_auth_compensation_failed",
          orphanedAuthUid: userRecord.uid,
        })
      );
      throw new AccountRegistrationError(
        "COMPENSATION_FAILED",
        "Registration could not be completed due to a temporary provisioning failure.",
        userRecord.uid
      );
    }
    throw err;
  }
}

export interface AdminUserStatusTransitionParams {
  adminUid: string;
  targetUid: string;
  approvalStatus?: ApprovalStatus;
  accountStatus?: AccountStatus;
  remarks?: string | null;
  releaseFacultyLinkOnOffboard?: boolean;
}

/**
 * Fail-closed Admin-only transition across Firestore (`users`, `usernames`, `faculty_directory_links`)
 * and Firebase Auth (`disabled`, `setCustomUserClaims`, `revokeRefreshTokens`).
 * Firestore and Firebase Auth are separate services (not cross-service atomic):
 * - Restrictive (`REJECTED` / `DISABLED`): commits Firestore FIRST, then disables/claims/revokes Auth.
 * - Permissive (`APPROVED` + `ACTIVE`): commits Firestore FIRST, syncs Auth claims, then enables Auth.
 */
export async function transitionUserAccountStatusByAdmin(
  params: AdminUserStatusTransitionParams
): Promise<{
  uid: string;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  requiresAuthSync: boolean;
}> {
  const adminUid = params.adminUid.trim();
  const targetUid = params.targetUid.trim();

  if (!adminUid || !targetUid) {
    throw new AdminTransitionError("INVALID_STATE", "Both adminUid and targetUid are required.");
  }

  if (adminUid === targetUid) {
    throw new AdminTransitionError(
      "INVALID_STATE",
      "Administrators cannot modify their own role, approval status, or account status through this helper."
    );
  }

  const db = getAdminFirestore();
  const auth = getAdminAuth();
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);
  const usernamesCol = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES);

  // Step 1: Verify requesting administrator against live Firestore `users/{adminUid}`.
  const [adminSnap, targetSnap] = await Promise.all([
    usersCol.doc(adminUid).get(),
    usersCol.doc(targetUid).get(),
  ]);
  const adminData = adminSnap.exists ? adminSnap.data() : null;
  if (
    !adminData ||
    adminData.role !== "ADMIN" ||
    adminData.approvalStatus !== "APPROVED" ||
    adminData.accountStatus !== "ACTIVE"
  ) {
    throw new AdminTransitionError("FORBIDDEN", "Caller is not an active approved administrator.");
  }

  const currentTarget = targetSnap.exists ? targetSnap.data() : null;
  if (!currentTarget) {
    throw new AdminTransitionError("NOT_FOUND", "Target user profile not found.");
  }

  const applyFirestoreTransition = async (): Promise<{
    claims: FirebaseCustomClaims;
    approvalStatus: ApprovalStatus;
    accountStatus: AccountStatus;
    isRestrictive: boolean;
  }> => {
    return db.runTransaction(async (tx) => {
      const adminRef = usersCol.doc(adminUid);
      const userRef = usersCol.doc(targetUid);
      const [liveAdminSnap, userSnap] = await Promise.all([tx.get(adminRef), tx.get(userRef)]);

      const liveAdmin = liveAdminSnap.exists ? liveAdminSnap.data() : null;
      if (
        !liveAdmin ||
        liveAdmin.role !== "ADMIN" ||
        liveAdmin.approvalStatus !== "APPROVED" ||
        liveAdmin.accountStatus !== "ACTIVE"
      ) {
        throw new AdminTransitionError(
          "FORBIDDEN",
          "Caller is not an active approved administrator."
        );
      }

      const liveUser = userSnap.exists ? userSnap.data() : null;
      if (!liveUser) {
        throw new AdminTransitionError("NOT_FOUND", "Target user profile not found.");
      }

      const txNextApproval = params.approvalStatus ?? liveUser.approvalStatus;
      const txNextAccount = params.accountStatus ?? liveUser.accountStatus;
      const txIsRestrictive = txNextApproval === "REJECTED" || txNextAccount === "DISABLED";
      const isApprovalTransition =
        params.approvalStatus === "APPROVED" ||
        (txNextApproval === "APPROVED" && liveUser.approvalStatus !== "APPROVED");

      // Fix 2: Enforce approval eligibility inside the transaction against live Firestore user state.
      if (isApprovalTransition) {
        if (liveUser.role === "ADMIN") {
          throw new AdminTransitionError(
            "INVALID_STATE",
            "Administrator accounts cannot be approved through this helper."
          );
        }
        if (liveUser.role !== "STUDENT" && liveUser.role !== "FACULTY") {
          throw new AdminTransitionError(
            "INVALID_STATE",
            "Only STUDENT or FACULTY accounts can be approved."
          );
        }
        if (liveUser.verified !== true) {
          throw new AdminTransitionError(
            "INVALID_STATE",
            "Cannot approve an unverified user account."
          );
        }
      }

      if (txNextApproval === "APPROVED" && txNextAccount === "ACTIVE" && liveUser.verified !== true) {
        throw new AdminTransitionError(
          "INVALID_STATE",
          "Cannot activate an unverified user account."
        );
      }

      const usernameRef = usernamesCol.doc(normalizeUsername(liveUser.username));
      const usernameSnap = await tx.get(usernameRef);

      const empId = liveUser.employeeId ? normalizeEmployeeId(liveUser.employeeId) : null;
      const dirRef = empId
        ? getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY).doc(empId)
        : null;
      const linkRef = empId
        ? getTypedCollection<FacultyDirectoryLinkDoc>(COLLECTIONS.FACULTY_DIRECTORY_LINKS).doc(empId)
        : null;

      const [dirSnap, linkSnap] = await Promise.all([
        dirRef ? tx.get(dirRef) : Promise.resolve(null),
        linkRef ? tx.get(linkRef) : Promise.resolve(null),
      ]);

      const now = FieldValue.serverTimestamp();
      if (liveUser.role === "FACULTY") {
        const linkData = linkSnap && linkSnap.exists ? linkSnap.data() : null;
        // Fix 5: Revalidate faculty eligibility on every ACTIVE reactivation (including retries)
        // and on every approval transition, not only when liveUser.accountStatus === "DISABLED".
        const requiresActiveFacultyCheck =
          (txNextAccount === "ACTIVE" && txNextApproval !== "REJECTED") || isApprovalTransition;

        if (requiresActiveFacultyCheck) {
          if (!empId || !linkRef || !dirRef) {
            throw new FacultyDirectoryLinkError(
              "LINK_NOT_FOUND",
              "Faculty account is missing an official employee ID."
            );
          }
          assertActiveTeacherData(empId, dirSnap && dirSnap.exists ? dirSnap.data() : null);
          if (linkData && linkData.uid !== targetUid) {
            throw new FacultyDirectoryLinkError(
              "ALREADY_LINKED",
              "This official employee ID is already linked to a different user."
            );
          }
          if (!linkData) {
            if (txNextApproval !== "APPROVED") {
              throw new FacultyDirectoryLinkError(
                "LINK_NOT_FOUND",
                "Faculty directory lock is missing for reactivation."
              );
            }
            tx.set(linkRef, {
              employeeId: empId,
              uid: targetUid,
              approvalStatus: "APPROVED",
              createdAt: now,
              updatedAt: now,
            } as unknown as FacultyDirectoryLinkDoc);
          } else if (txNextApproval === "APPROVED" && linkData.approvalStatus !== "APPROVED") {
            tx.update(linkRef, { approvalStatus: "APPROVED", updatedAt: now });
          } else if (txNextApproval === "PENDING" && linkData.approvalStatus !== "PENDING") {
            throw new FacultyDirectoryLinkError(
              "INVALID_STATE",
              "Faculty directory lock approval state does not match pending account status."
            );
          }
        } else if (txNextApproval === "REJECTED" && empId && linkRef) {
          if (linkData && linkData.uid === targetUid) {
            if (linkData.approvalStatus === "APPROVED" && !params.releaseFacultyLinkOnOffboard) {
              throw new FacultyDirectoryLinkError(
                "INVALID_STATE",
                "Cannot reject an already-approved faculty lock without explicit offboarding."
              );
            }
            tx.delete(linkRef);
          }
        } else if (
          txNextAccount === "DISABLED" &&
          params.releaseFacultyLinkOnOffboard &&
          empId &&
          linkRef
        ) {
          if (linkData && linkData.uid === targetUid) {
            tx.delete(linkRef);
          }
        }
        // Temporary DISABLED without releaseFacultyLinkOnOffboard preserves linkRef lock.
      }

      tx.update(userRef, {
        approvalStatus: txNextApproval,
        accountStatus: txNextAccount,
        remarks: params.remarks !== undefined ? params.remarks : liveUser.remarks,
        reviewedByUid: adminUid,
        reviewedAt: now,
        updatedAt: now,
      });

      if (usernameSnap.exists) {
        tx.update(usernameRef, {
          approvalStatus: txNextApproval,
          accountStatus: txNextAccount,
        });
      }

      return {
        claims: {
          role: liveUser.role,
          approvalStatus: txNextApproval,
          accountStatus: txNextAccount,
          username: liveUser.username,
          ...(liveUser.directoryId ? { directoryId: liveUser.directoryId } : {}),
          ...(liveUser.className ? { className: liveUser.className } : {}),
        },
        approvalStatus: txNextApproval,
        accountStatus: txNextAccount,
        isRestrictive: txIsRestrictive,
      };
    });
  };

  // Both restrictive and permissive transitions commit Firestore FIRST.
  // If applyFirestoreTransition() throws, stop immediately without calling Firebase Auth.
  const committed = await applyFirestoreTransition();

  if (committed.isRestrictive) {
    // Restrictive Auth sync: disable when DISABLED, set restrictive claims, and revoke tokens.
    try {
      await auth.updateUser(targetUid, { disabled: committed.accountStatus === "DISABLED" });
      await auth.setCustomUserClaims(targetUid, committed.claims);
      await auth.revokeRefreshTokens(targetUid);
    } catch {
      throw new AdminTransitionError(
        "AUTH_SYNC_FAILED",
        "Firestore restriction committed and remains active, but Firebase Auth synchronization did not complete. Retry the same transition to finish Auth claim and token revocation sync."
      );
    }

    return {
      uid: targetUid,
      approvalStatus: committed.approvalStatus,
      accountStatus: committed.accountStatus,
      requiresAuthSync: false,
    };
  }

  // Permissive Auth sync: synchronize custom claims BEFORE enabling the Auth account.
  try {
    await auth.setCustomUserClaims(targetUid, committed.claims);
    await auth.updateUser(targetUid, { disabled: false });
  } catch {
    throw new AdminTransitionError(
      "AUTH_SYNC_FAILED",
      "Firestore approval committed, but Firebase Auth claim synchronization or account enablement did not complete. Account remains blocked in Auth; retry transition to finish sync."
    );
  }

  return {
    uid: targetUid,
    approvalStatus: committed.approvalStatus,
    accountStatus: committed.accountStatus,
    requiresAuthSync: false,
  };
}

/**
 * Stores a hashed 5-minute OTP challenge in Firestore `otp_verifications`.
 */
export async function storeOtpChallenge(
  username: string,
  mobile: string,
  otp: string,
  ttlMinutes = 5
): Promise<void> {
  const key = normalizeUsername(username);
  const nowMs = Date.now();
  await getTypedCollection<OtpVerificationDoc>(COLLECTIONS.OTP_VERIFICATIONS)
    .doc(key)
    .set({
      username: key,
      mobile,
      otpHash: hashOtpChallenge(key, otp),
      attempts: 0,
      createdAt: Timestamp.fromMillis(nowMs),
      expiresAt: Timestamp.fromMillis(nowMs + ttlMinutes * 60_000),
    });
}

/**
 * Rolls back a newly created unverified pending registration when OTP delivery fails,
 * ensuring orphaned Firebase Auth users, usernames, or faculty employee locks are never left behind.
 */
export async function rollbackPendingUnverifiedRegistration(params: {
  uid: string;
  username: string;
  employeeId?: string | null;
}): Promise<void> {
  const key = normalizeUsername(params.username);
  const db = getAdminFirestore();
  const auth = getAdminAuth();
  const userRef = getTypedCollection<UserDoc>(COLLECTIONS.USERS).doc(params.uid);
  const usernameRef = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES).doc(key);
  const otpRef = getTypedCollection<OtpVerificationDoc>(COLLECTIONS.OTP_VERIFICATIONS).doc(key);
  const cleanEmpId = params.employeeId ? normalizeEmployeeId(params.employeeId) : null;
  const lockRef = cleanEmpId
    ? getTypedCollection<FacultyDirectoryLinkDoc>(COLLECTIONS.FACULTY_DIRECTORY_LINKS).doc(cleanEmpId)
    : null;

  await db.runTransaction(async (tx) => {
    const [userSnap, lockSnap] = await Promise.all([
      tx.get(userRef),
      lockRef ? tx.get(lockRef) : Promise.resolve(null),
    ]);
    const user = userSnap.exists ? userSnap.data() : null;
    if (!user || user.verified === true || user.approvalStatus !== "PENDING") {
      return;
    }

    tx.delete(otpRef);
    tx.delete(usernameRef);
    tx.delete(userRef);
    if (lockRef && lockSnap?.exists) {
      const lock = lockSnap.data();
      if (lock && lock.uid === params.uid && lock.approvalStatus === "PENDING") {
        tx.delete(lockRef);
      }
    }
  });

  await auth.deleteUser(params.uid).catch(() => {});
}

/**
 * Atomically verifies and consumes an OTP challenge in a Firestore transaction.
 */
export async function verifyAndConsumeOtpChallenge(
  username: string,
  otp: string
): Promise<boolean> {
  const key = normalizeUsername(username);
  const db = getAdminFirestore();
  const ref = getTypedCollection<OtpVerificationDoc>(COLLECTIONS.OTP_VERIFICATIONS).doc(key);
  const candidateHex = hashOtpChallenge(key, otp);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;

    const data = snap.data();
    if (!data) return false;

    if (data.expiresAt.toMillis() < Date.now() || data.attempts >= 5) {
      tx.delete(ref);
      return false;
    }

    const candidateBuf = Buffer.from(candidateHex, "hex");
    const storedBuf = Buffer.from(data.otpHash, "hex");
    const isMatch =
      candidateBuf.length === storedBuf.length && timingSafeEqual(candidateBuf, storedBuf);

    if (!isMatch) {
      tx.update(ref, { attempts: FieldValue.increment(1) });
      return false;
    }

    tx.delete(ref);
    return true;
  });
}

/**
 * Marks a pending user as OTP-verified (`verified: true`) without altering `approvalStatus`.
 */
export async function markUserOtpVerified(username: string): Promise<{
  uid: string;
  username: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  verified: boolean;
}> {
  const key = normalizeUsername(username);
  const db = getAdminFirestore();
  const usernameRef = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES).doc(key);
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);

  return db.runTransaction(async (tx) => {
    const usernameSnap = await tx.get(usernameRef);
    const mapping = usernameSnap.exists ? usernameSnap.data() : null;
    if (!mapping) {
      throw new AdminTransitionError("NOT_FOUND", "Account not found for verification.");
    }

    const userRef = usersCol.doc(mapping.uid);
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : null;
    if (!user) {
      throw new AdminTransitionError("NOT_FOUND", "User profile not found for verification.");
    }

    if (user.accountStatus === "DISABLED" || user.accountStatus !== "ACTIVE") {
      throw new AdminTransitionError("FORBIDDEN", "Account is disabled or inactive.");
    }

    if (user.approvalStatus === "REJECTED") {
      throw new AdminTransitionError("FORBIDDEN", "Rejected accounts cannot be verified.");
    }

    tx.update(userRef, {
      verified: true,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      uid: user.uid,
      username: user.username,
      role: user.role,
      approvalStatus: user.approvalStatus,
      accountStatus: user.accountStatus,
      verified: true,
    };
  });
}

export const OTP_RESEND_COOLDOWN_MS = 60_000;
export const OTP_MAX_RESEND_COUNT = 3;

export class OtpResendError extends Error {
  readonly code: "NOT_ELIGIBLE" | "COOLDOWN" | "MAX_RESENDS_EXCEEDED";

  constructor(code: OtpResendError["code"], message: string) {
    super(message);
    this.name = "OtpResendError";
    this.code = code;
  }
}

/**
 * Atomically checks account eligibility (`ACTIVE` + `PENDING` + unverified + matching email & mobile),
 * enforces cooldown/max-resend limits, overwrites `otp_verifications/{username}` (invalidating any old OTP),
 * and updates resend metadata on `users/{uid}`.
 */
export async function resendOtpChallengeForPendingUser(params: {
  username: string;
  email: string;
  mobile: string;
  otpChannel?: OtpChannel;
  newOtp: string;
  ttlMinutes?: number;
}): Promise<{
  username: string;
  resendCount: number;
  channel: OtpChannel;
  email: string;
  mobile: string;
  name: string;
}> {
  const key = normalizeUsername(params.username);
  const expectedEmail = normalizeEmail(params.email);
  const expectedMobile = params.mobile.trim();
  const ttlMinutes = params.ttlMinutes ?? 5;
  const otpHash = hashOtpChallenge(key, params.newOtp);

  const db = getAdminFirestore();
  const usernameRef = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES).doc(key);
  const otpRef = getTypedCollection<OtpVerificationDoc>(COLLECTIONS.OTP_VERIFICATIONS).doc(key);
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);

  return db.runTransaction(async (tx) => {
    const usernameSnap = await tx.get(usernameRef);
    const mapping = usernameSnap.exists ? usernameSnap.data() : null;
    if (!mapping) {
      throw new OtpResendError("NOT_ELIGIBLE", "Account is not eligible for OTP resend.");
    }

    const userRef = usersCol.doc(mapping.uid);
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : null;
    if (
      !user ||
      user.accountStatus !== "ACTIVE" ||
      user.approvalStatus !== "PENDING" ||
      user.verified === true ||
      normalizeEmail(user.email) !== expectedEmail ||
      user.mobile.trim() !== expectedMobile
    ) {
      throw new OtpResendError("NOT_ELIGIBLE", "Account is not eligible for OTP resend.");
    }

    const resolvedChannel: OtpChannel = user.otpChannel ?? params.otpChannel ?? "EMAIL";
    if (params.otpChannel && user.otpChannel && params.otpChannel !== user.otpChannel) {
      throw new OtpResendError(
        "NOT_ELIGIBLE",
        "Verification channel does not match your pending registration."
      );
    }

    const nowMs = Date.now();
    const lastSentMs = user.lastOtpSentAt ? user.lastOtpSentAt.toMillis() : 0;
    if (lastSentMs > 0 && nowMs - lastSentMs < OTP_RESEND_COOLDOWN_MS) {
      throw new OtpResendError(
        "COOLDOWN",
        "Please wait before requesting another verification OTP."
      );
    }

    const currentResends = user.otpResendCount ?? 0;
    if (currentResends >= OTP_MAX_RESEND_COUNT) {
      throw new OtpResendError(
        "MAX_RESENDS_EXCEEDED",
        "Maximum OTP resend limit reached for this registration."
      );
    }

    const nextResendCount = currentResends + 1;

    tx.set(otpRef, {
      username: key,
      channel: resolvedChannel,
      destination: resolvedChannel === "EMAIL" ? expectedEmail : expectedMobile,
      mobile: expectedMobile,
      otpHash,
      attempts: 0,
      createdAt: Timestamp.fromMillis(nowMs),
      expiresAt: Timestamp.fromMillis(nowMs + ttlMinutes * 60_000),
    });

    tx.update(userRef, {
      otpChannel: resolvedChannel,
      otpResendCount: nextResendCount,
      lastOtpSentAt: Timestamp.fromMillis(nowMs),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      username: user.username,
      resendCount: nextResendCount,
      channel: resolvedChannel,
      email: user.email,
      mobile: user.mobile,
      name: user.name,
    };
  });
}

/**
 * Atomically validates account status FIRST (`ACTIVE`, not `REJECTED`, not yet `verified`),
 * then verifies and consumes `otp_verifications/{username}` once, and marks `users/{uid}.verified = true`
 * while preserving `approvalStatus = "PENDING"`.
 * Failed account-status checks never consume or delete the OTP challenge.
 */
export async function verifyAndConsumeRegistrationOtp(
  username: string,
  otp: string
): Promise<{
  verified: boolean;
  user?: {
    uid: string;
    username: string;
    role: UserRole;
    approvalStatus: ApprovalStatus;
    accountStatus: AccountStatus;
    verified: boolean;
  };
}> {
  const key = normalizeUsername(username);
  const candidateHex = hashOtpChallenge(key, otp);
  const db = getAdminFirestore();
  const usernameRef = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES).doc(key);
  const otpRef = getTypedCollection<OtpVerificationDoc>(COLLECTIONS.OTP_VERIFICATIONS).doc(key);
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);

  return db.runTransaction(async (tx) => {
    const [usernameSnap, otpSnap] = await Promise.all([tx.get(usernameRef), tx.get(otpRef)]);
    const mapping = usernameSnap.exists ? usernameSnap.data() : null;
    if (!mapping) {
      throw new AdminTransitionError("NOT_FOUND", "Account not found for verification.");
    }

    const userRef = usersCol.doc(mapping.uid);
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : null;
    if (!user) {
      throw new AdminTransitionError("NOT_FOUND", "User profile not found for verification.");
    }

    if (user.accountStatus === "DISABLED" || user.accountStatus !== "ACTIVE") {
      throw new AdminTransitionError("FORBIDDEN", "Account is disabled or inactive.");
    }

    if (user.approvalStatus === "REJECTED") {
      throw new AdminTransitionError("FORBIDDEN", "Rejected accounts cannot be verified.");
    }

    if (user.verified === true) {
      throw new AdminTransitionError("INVALID_STATE", "Account is already verified.");
    }

    if (!otpSnap.exists) {
      return { verified: false };
    }

    const otpData = otpSnap.data();
    if (!otpData) {
      return { verified: false };
    }

    if (otpData.expiresAt.toMillis() < Date.now() || otpData.attempts >= 5) {
      tx.delete(otpRef);
      return { verified: false };
    }

    const candidateBuf = Buffer.from(candidateHex, "hex");
    const storedBuf = Buffer.from(otpData.otpHash, "hex");
    const isMatch =
      candidateBuf.length === storedBuf.length && timingSafeEqual(candidateBuf, storedBuf);

    if (!isMatch) {
      tx.update(otpRef, { attempts: FieldValue.increment(1) });
      return { verified: false };
    }

    tx.delete(otpRef);
    tx.update(userRef, {
      verified: true,
      otpResendCount: 0,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      verified: true,
      user: {
        uid: user.uid,
        username: user.username,
        role: user.role,
        approvalStatus: user.approvalStatus,
        accountStatus: user.accountStatus,
        verified: true,
      },
    };
  });
}

/**
 * Updates private contact fields (`email`, `mobile`) on an approved active faculty `users/{uid}` document.
 * Handles Firebase Auth `auth/email-already-exists` as `CONFLICT`, preserves Auth rollback on Firestore errors,
 * revokes refresh tokens when email changes, and never writes PII into `teacher_directory`.
 */
export async function updateFacultyPrivateContactProfile(params: {
  uid: string;
  email?: string;
  mobile?: string;
}): Promise<{ email: string; mobile: string; emailChanged: boolean; revocationSucceeded: boolean }> {
  const cleanUid = params.uid.trim();
  const nextEmail = params.email !== undefined ? normalizeEmail(params.email) : undefined;
  const nextMobile = params.mobile !== undefined ? params.mobile.trim() : undefined;

  if (!cleanUid || (nextEmail === undefined && nextMobile === undefined)) {
    throw new AccountRegistrationError("INVALID_INPUT", "No valid profile updates provided.");
  }

  const db = getAdminFirestore();
  const auth = getAdminAuth();
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);
  const usernamesCol = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES);

  const preUserSnap = await usersCol.doc(cleanUid).get();
  const preUser = preUserSnap.exists ? preUserSnap.data() : null;
  if (!preUser) {
    throw new AdminTransitionError("NOT_FOUND", "Faculty profile not found.");
  }
  if (
    preUser.role !== "FACULTY" ||
    preUser.approvalStatus !== "APPROVED" ||
    preUser.accountStatus !== "ACTIVE"
  ) {
    throw new AdminTransitionError("FORBIDDEN", "Only approved active faculty can update this profile.");
  }

  let authEmailUpdated = false;
  if (nextEmail && nextEmail !== preUser.email) {
    const emailConflict = await usersCol.where("email", "==", nextEmail).limit(2).get();
    if (emailConflict.docs.some((d) => d.id !== cleanUid)) {
      throw new AccountRegistrationError("CONFLICT", "Email address is already in use.");
    }
    try {
      await auth.updateUser(cleanUid, { email: nextEmail });
    } catch (err) {
      const authCode = (err as { code?: string })?.code;
      if (authCode === "auth/email-already-exists") {
        throw new AccountRegistrationError("CONFLICT", "Email address is already in use.");
      }
      throw new AccountRegistrationError("INVALID_INPUT", "Unable to update authentication email.");
    }
    authEmailUpdated = true;
  }

  let committed: { email: string; mobile: string };
  try {
    committed = await db.runTransaction(async (tx) => {
      const userRef = usersCol.doc(cleanUid);
      const userSnap = await tx.get(userRef);
      const user = userSnap.exists ? userSnap.data() : null;
      if (!user) {
        throw new AdminTransitionError("NOT_FOUND", "Faculty profile not found.");
      }
      if (
        user.role !== "FACULTY" ||
        user.approvalStatus !== "APPROVED" ||
        user.accountStatus !== "ACTIVE"
      ) {
        throw new AdminTransitionError("FORBIDDEN", "Only approved active faculty can update this profile.");
      }

      if (nextEmail && nextEmail !== user.email) {
        const emailSnap = await tx.get(usersCol.where("email", "==", nextEmail).limit(2));
        if (emailSnap.docs.some((d) => d.id !== cleanUid)) {
          throw new AccountRegistrationError("CONFLICT", "Email address is already in use.");
        }
      }

      if (nextMobile && nextMobile !== user.mobile) {
        const mobileSnap = await tx.get(usersCol.where("mobile", "==", nextMobile).limit(2));
        if (mobileSnap.docs.some((d) => d.id !== cleanUid)) {
          throw new AccountRegistrationError("CONFLICT", "Mobile number is already in use.");
        }
      }

      const finalEmail = nextEmail ?? user.email;
      const finalMobile = nextMobile ?? user.mobile;

      tx.update(userRef, {
        email: finalEmail,
        authEmail: finalEmail,
        mobile: finalMobile,
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (finalEmail !== user.authEmail) {
        const usernameRef = usernamesCol.doc(normalizeUsername(user.username));
        const usernameSnap = await tx.get(usernameRef);
        if (usernameSnap.exists) {
          tx.update(usernameRef, { authEmail: finalEmail });
        }
      }

      return { email: finalEmail, mobile: finalMobile };
    });
  } catch (err) {
    if (authEmailUpdated) {
      await auth.updateUser(cleanUid, { email: preUser.authEmail }).catch(() => {});
    }
    throw err;
  }

  let revocationSucceeded = true;
  if (authEmailUpdated) {
    try {
      await auth.revokeRefreshTokens(cleanUid);
    } catch {
      revocationSucceeded = false;
    }
  }

  return {
    email: committed.email,
    mobile: committed.mobile,
    emailChanged: authEmailUpdated,
    revocationSucceeded,
  };
}

export interface AdminUserSummary {
  uid: string;
  username: string;
  name: string;
  email: string;
  mobile: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  verified: boolean;
  remarks: string | null;
  reviewedByUid: string | null;
  reviewedAt: string | null;
  className: string | null;
  fatherName: string | null;
  rollNumber: string | null;
  directoryId: string | null;
  employeeId: string | null;
  assignedClasses: string[] | null;
  updatedByUid: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PublicTeacherDirectoryRecord {
  id: string;
  employeeId: string;
  name: string;
  designation: string;
  qualification: string;
  subjects: string;
  imageUrl: string | null;
  isActive: boolean;
  displayOrder: number;
  joinDate: string | null;
}

function toIsoStringOrNull(value: unknown): string | null {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === "string") {
    return value;
  }
  return null;
}

export function toAdminUserSummary(doc: WithId<UserDoc> | UserDoc): AdminUserSummary {
  return {
    uid: doc.uid,
    username: doc.username,
    name: doc.name,
    email: doc.email,
    mobile: doc.mobile,
    role: doc.role,
    approvalStatus: doc.approvalStatus,
    accountStatus: doc.accountStatus,
    verified: Boolean(doc.verified),
    remarks: doc.remarks ?? null,
    reviewedByUid: doc.reviewedByUid ?? null,
    reviewedAt: toIsoStringOrNull(doc.reviewedAt),
    className: doc.className ?? null,
    fatherName: doc.fatherName ?? null,
    rollNumber: doc.rollNumber ?? null,
    directoryId: doc.directoryId ?? null,
    employeeId: doc.employeeId ?? null,
    assignedClasses: Array.isArray(doc.assignedClasses) ? doc.assignedClasses : null,
    updatedByUid: doc.updatedByUid ?? null,
    createdAt: toIsoStringOrNull(doc.createdAt),
    updatedAt: toIsoStringOrNull(doc.updatedAt),
  };
}

export function toPublicTeacherDirectoryRecord(
  doc: WithId<TeacherDirectoryDoc>
): PublicTeacherDirectoryRecord {
  return {
    id: doc.id,
    employeeId: doc.employeeId,
    name: doc.name,
    designation: doc.designation,
    qualification: doc.qualification,
    subjects: doc.subjects,
    imageUrl: doc.imageUrl ?? null,
    isActive: Boolean(doc.isActive),
    displayOrder: doc.displayOrder,
    joinDate: doc.joinDate ?? null,
  };
}

/**
 * Lists user profiles for Admin management using fixed allow-listed filters and cursor pagination.
 */
export async function listUsersForAdmin(params: {
  approvalStatus?: ApprovalStatus;
  accountStatus?: AccountStatus;
  role?: UserRole;
  limit?: number;
  cursorUid?: string;
}): Promise<{
  users: AdminUserSummary[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);

  let query: Query<UserDoc> = usersCol;
  if (params.role) {
    query = query.where("role", "==", params.role);
  }
  if (params.approvalStatus) {
    query = query.where("approvalStatus", "==", params.approvalStatus);
  }
  if (params.accountStatus) {
    query = query.where("accountStatus", "==", params.accountStatus);
  }

  query = query.orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");

  if (params.cursorUid !== undefined) {
    const trimmedCursorUid = params.cursorUid.trim();
    if (!trimmedCursorUid) {
      throw new AdminTransitionError("INVALID_STATE", "Invalid pagination cursor.");
    }
    const cursorSnap = await usersCol.doc(trimmedCursorUid).get();
    if (!cursorSnap.exists) {
      throw new AdminTransitionError("INVALID_STATE", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      (params.role && cursorData.role !== params.role) ||
      (params.approvalStatus && cursorData.approvalStatus !== params.approvalStatus) ||
      (params.accountStatus && cursorData.accountStatus !== params.accountStatus)
    ) {
      throw new AdminTransitionError(
        "INVALID_STATE",
        "Pagination cursor does not match the active user filters."
      );
    }
    query = query.startAfter(cursorSnap);
  }

  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const pageDocs = hasMore ? snapshot.docs.slice(0, limit) : snapshot.docs;

  const users: AdminUserSummary[] = [];
  for (const docSnap of pageDocs) {
    const serialized = serializeDoc(docSnap);
    if (serialized) {
      users.push(toAdminUserSummary(serialized));
    }
  }

  const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;
  return { users, nextCursor, hasMore };
}

/**
 * Fetches a single user's safe Admin profile along with official teacher/lock metadata for FACULTY accounts.
 */
export async function getUserForAdminByUid(uid: string): Promise<{
  user: AdminUserSummary;
  teacherDirectory: PublicTeacherDirectoryRecord | null;
  facultyLink: { employeeId: string; uid: string; approvalStatus: ApprovalStatus } | null;
} | null> {
  const userDoc = await getDocById<UserDoc>(COLLECTIONS.USERS, uid);
  if (!userDoc) return null;

  let teacherDirectory: PublicTeacherDirectoryRecord | null = null;
  let facultyLink: { employeeId: string; uid: string; approvalStatus: ApprovalStatus } | null = null;

  if (userDoc.role === "FACULTY" && userDoc.employeeId) {
    const normalizedId = normalizeEmployeeId(userDoc.employeeId);
    const [dirDoc, linkDoc] = await Promise.all([
      getTeacherDirectoryByEmployeeId(normalizedId),
      getFacultyDirectoryLink(normalizedId),
    ]);
    teacherDirectory = dirDoc ? toPublicTeacherDirectoryRecord(dirDoc) : null;
    facultyLink = linkDoc
      ? {
          employeeId: linkDoc.employeeId,
          uid: linkDoc.uid,
          approvalStatus: linkDoc.approvalStatus,
        }
      : null;
  }

  return {
    user: toAdminUserSummary(userDoc),
    teacherDirectory,
    facultyLink,
  };
}

/**
 * Public active teacher directory list (strictly public fields, bounded & cursor-paginated).
 */
export async function listPublicTeacherDirectory(params: {
  search?: string;
  limit?: number;
  cursorEmployeeId?: string;
} = {}): Promise<{
  teachers: PublicTeacherDirectoryRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 50);
  const searchTerm = params.search?.trim().toLowerCase() || "";
  if (searchTerm && params.cursorEmployeeId?.trim()) {
    throw new FacultyDirectoryLinkError(
      "INVALID_INPUT",
      "Pagination cursor is not supported when a search query is provided."
    );
  }

  const dirCol = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY);

  let query = dirCol
    .where("isActive", "==", true)
    .orderBy("displayOrder", "asc")
    .orderBy(FieldPath.documentId(), "asc");

  if (!searchTerm && params.cursorEmployeeId) {
    const normalizedCursor = normalizeEmployeeId(params.cursorEmployeeId);
    if (!isValidEmployeeId(normalizedCursor)) {
      throw new FacultyDirectoryLinkError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorSnap = await dirCol.doc(normalizedCursor).get();
    if (!cursorSnap.exists || cursorSnap.data()?.isActive !== true) {
      throw new FacultyDirectoryLinkError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    query = query.startAfter(cursorSnap);
  }

  // Bounded read: directory is small school staff roster (max 100 read on search, limit+1 otherwise).
  const snapshot = await query.limit(searchTerm ? 100 : limit + 1).get();
  const projected: PublicTeacherDirectoryRecord[] = [];
  for (const snap of snapshot.docs) {
    const serialized = serializeDoc(snap);
    if (serialized) {
      projected.push(toPublicTeacherDirectoryRecord(serialized));
    }
  }

  if (searchTerm) {
    const filtered = projected.filter(
      (t) =>
        t.name.toLowerCase().includes(searchTerm) ||
        t.designation.toLowerCase().includes(searchTerm) ||
        t.subjects.toLowerCase().includes(searchTerm) ||
        t.employeeId.toLowerCase().includes(searchTerm)
    );
    return {
      teachers: filtered,
      nextCursor: null,
      hasMore: false,
    };
  }

  const hasMore = projected.length > limit;
  const page = hasMore ? projected.slice(0, limit) : projected;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].employeeId : null;
  return { teachers: page, nextCursor, hasMore };
}

/**
 * Admin-only atomic creation of a canonical `teacher_directory/{employeeId}` record (public fields only).
 */
export async function createTeacherDirectoryEntry(input: {
  employeeId: string;
  name: string;
  designation: string;
  qualification: string;
  subjects: string;
  imageUrl?: string | null;
  isActive?: boolean;
  displayOrder: number;
  joinDate?: string | null;
}): Promise<PublicTeacherDirectoryRecord> {
  const normalizedId = normalizeEmployeeId(input.employeeId);
  if (!isValidEmployeeId(normalizedId)) {
    throw new FacultyDirectoryLinkError("INVALID_INPUT", "Invalid employee ID format.");
  }

  const db = getAdminFirestore();
  const dirRef = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY).doc(
    normalizedId
  );

  return db.runTransaction(async (tx) => {
    const existing = await tx.get(dirRef);
    if (existing.exists) {
      throw new FacultyDirectoryLinkError(
        "ALREADY_LINKED",
        "A teacher directory record with this employee ID already exists."
      );
    }

    const now = FieldValue.serverTimestamp();
    const isActive = input.isActive !== undefined ? Boolean(input.isActive) : true;
    const record = {
      employeeId: normalizedId,
      name: input.name.trim(),
      designation: input.designation.trim(),
      qualification: input.qualification.trim(),
      subjects: input.subjects.trim(),
      imageUrl: input.imageUrl ?? null,
      imageStoragePath: null,
      isActive,
      displayOrder: input.displayOrder,
      joinDate: input.joinDate ?? null,
      createdAt: now,
      updatedAt: now,
    };

    tx.set(dirRef, record as unknown as TeacherDirectoryDoc);

    return {
      id: normalizedId,
      employeeId: normalizedId,
      name: record.name,
      designation: record.designation,
      qualification: record.qualification,
      subjects: record.subjects,
      imageUrl: record.imageUrl,
      isActive: record.isActive,
      displayOrder: record.displayOrder,
      joinDate: record.joinDate,
    };
  });
}

/**
 * Admin-only transactional update of approved public fields on `teacher_directory/{employeeId}`.
 * Preserves existing faculty locks consistently (inactive status blocks future approvals/reactivations).
 */
export async function updateTeacherDirectoryEntry(
  employeeId: string,
  patch: Partial<{
    name: string;
    designation: string;
    qualification: string;
    subjects: string;
    imageUrl: string | null;
    isActive: boolean;
    displayOrder: number;
    joinDate: string | null;
  }>
): Promise<PublicTeacherDirectoryRecord> {
  const normalizedId = normalizeEmployeeId(employeeId);
  if (!isValidEmployeeId(normalizedId)) {
    throw new FacultyDirectoryLinkError("INVALID_INPUT", "Invalid employee ID format.");
  }

  const db = getAdminFirestore();
  const dirRef = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY).doc(
    normalizedId
  );
  const linkRef = getTypedCollection<FacultyDirectoryLinkDoc>(
    COLLECTIONS.FACULTY_DIRECTORY_LINKS
  ).doc(normalizedId);

  return db.runTransaction(async (tx) => {
    const [dirSnap] = await Promise.all([tx.get(dirRef), tx.get(linkRef)]);
    const existing = dirSnap.exists ? dirSnap.data() : null;
    if (!existing) {
      throw new FacultyDirectoryLinkError("LINK_NOT_FOUND", "Teacher directory record not found.");
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (patch.name !== undefined) updatePayload.name = patch.name.trim();
    if (patch.designation !== undefined) updatePayload.designation = patch.designation.trim();
    if (patch.qualification !== undefined) updatePayload.qualification = patch.qualification.trim();
    if (patch.subjects !== undefined) updatePayload.subjects = patch.subjects.trim();
    if (patch.imageUrl !== undefined) updatePayload.imageUrl = patch.imageUrl;
    if (patch.isActive !== undefined) updatePayload.isActive = patch.isActive;
    if (patch.displayOrder !== undefined) updatePayload.displayOrder = patch.displayOrder;
    if (patch.joinDate !== undefined) updatePayload.joinDate = patch.joinDate;

    tx.update(dirRef, updatePayload);

    return {
      id: normalizedId,
      employeeId: normalizedId,
      name: (patch.name !== undefined ? patch.name.trim() : existing.name),
      designation: (patch.designation !== undefined ? patch.designation.trim() : existing.designation),
      qualification: (patch.qualification !== undefined ? patch.qualification.trim() : existing.qualification),
      subjects: (patch.subjects !== undefined ? patch.subjects.trim() : existing.subjects),
      imageUrl: patch.imageUrl !== undefined ? patch.imageUrl : (existing.imageUrl ?? null),
      isActive: patch.isActive !== undefined ? patch.isActive : Boolean(existing.isActive),
      displayOrder: patch.displayOrder !== undefined ? patch.displayOrder : existing.displayOrder,
      joinDate: patch.joinDate !== undefined ? patch.joinDate : (existing.joinDate ?? null),
    };
  });
}

/**
 * Admin-only soft deactivation of `teacher_directory/{employeeId}` (`isActive: false`).
 * Preserves canonical history and never deletes an active faculty lock unless explicit `offboard: true`
 * is requested after the linked user account has already been disabled or rejected.
 */
export async function deactivateTeacherDirectoryEntry(
  employeeId: string,
  options: { offboard?: boolean } = {}
): Promise<{ employeeId: string; isActive: false; releasedLink: boolean }> {
  const normalizedId = normalizeEmployeeId(employeeId);
  if (!isValidEmployeeId(normalizedId)) {
    throw new FacultyDirectoryLinkError("INVALID_INPUT", "Invalid employee ID format.");
  }

  const db = getAdminFirestore();
  const dirRef = getTypedCollection<TeacherDirectoryDoc>(COLLECTIONS.TEACHER_DIRECTORY).doc(
    normalizedId
  );
  const linkRef = getTypedCollection<FacultyDirectoryLinkDoc>(
    COLLECTIONS.FACULTY_DIRECTORY_LINKS
  ).doc(normalizedId);
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);

  return db.runTransaction(async (tx) => {
    const [dirSnap, linkSnap] = await Promise.all([tx.get(dirRef), tx.get(linkRef)]);
    if (!dirSnap.exists) {
      throw new FacultyDirectoryLinkError("LINK_NOT_FOUND", "Teacher directory record not found.");
    }

    const linkData = linkSnap.exists ? linkSnap.data() : null;
    let linkedUser: UserDoc | null = null;
    if (options.offboard && linkData) {
      const userSnap = await tx.get(usersCol.doc(linkData.uid));
      linkedUser = userSnap.exists ? userSnap.data() ?? null : null;
      if (
        linkedUser &&
        linkedUser.accountStatus === "ACTIVE" &&
        linkedUser.approvalStatus !== "REJECTED"
      ) {
        throw new FacultyDirectoryLinkError(
          "INVALID_STATE",
          "Cannot release faculty lock while the linked account is still active. Disable or reject the linked user first."
        );
      }
    }

    tx.update(dirRef, {
      isActive: false,
      updatedAt: FieldValue.serverTimestamp(),
    });

    let releasedLink = false;
    if (options.offboard && linkData) {
      tx.delete(linkRef);
      releasedLink = true;
    }

    return {
      employeeId: normalizedId,
      isActive: false,
      releasedLink,
    };
  });
}

export type EventDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN";

export class EventDalError extends Error {
  readonly code: EventDalErrorCode;

  constructor(code: EventDalErrorCode, message: string) {
    super(message);
    this.name = "EventDalError";
    this.code = code;
  }
}

export interface PublicEventRecord {
  id: string;
  title: string;
  description: string;
  date: string;
  category: EventCategory;
  status: EventStatus;
  createdAt: string;
  updatedAt: string;
}

export interface StaffEventRecord extends PublicEventRecord {
  authorUid: string | null;
  authorName: string | null;
}

function assertValidFirestoreDocId(rawId: string, label = "document ID"): string {
  const trimmed = rawId.trim();
  if (
    !trimmed ||
    trimmed.length > 128 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    throw new EventDalError("INVALID_INPUT", `Invalid ${label}.`);
  }
  return trimmed;
}

function toPublicEventRecord(doc: WithId<EventDoc>): PublicEventRecord {
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description,
    date: doc.date,
    category: doc.category,
    status: doc.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT",
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffEventRecord(doc: WithId<EventDoc>): StaffEventRecord {
  return {
    ...toPublicEventRecord(doc),
    authorUid: doc.authorUid ?? null,
    authorName: doc.authorName ?? null,
  };
}

export function parseStrictEventDate(rawDate: string): Date | null {
  const trimmed = rawDate.trim();
  if (!trimmed || trimmed.length > 64) {
    return null;
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    ) {
      return null;
    }
    return parsed;
  }

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    return null;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  const year = parsed.getUTCFullYear();
  if (year < 2000 || year > 2100) {
    return null;
  }
  return parsed;
}

function isCallerAllowedToReadEvent(
  eventData: Pick<EventDoc, "status" | "authorUid">,
  callerRole: UserRole | null,
  callerUid: string | null
): boolean {
  if (callerRole === "ADMIN") {
    return true;
  }
  if (callerRole === "FACULTY") {
    return eventData.status === "PUBLISHED" || (Boolean(callerUid) && eventData.authorUid === callerUid);
  }
  return eventData.status === "PUBLISHED";
}

/**
 * Lists events according to caller authorization with deterministic `(date ASC, __name__ ASC)` cursor pagination.
 */
export async function listEventsForCaller(params: {
  callerRole: UserRole | null;
  callerUid: string | null;
  category?: EventCategory;
  status?: EventStatus;
  mine?: boolean;
  limit?: number;
  cursorId?: string;
}): Promise<{
  events: Array<PublicEventRecord | StaffEventRecord>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { callerRole, callerUid, category, status, mine = false } = params;
  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";

  if (!isStaff && (status === "DRAFT" || mine)) {
    throw new EventDalError("FORBIDDEN", "Only Faculty or Admin may view draft or authored events.");
  }

  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const eventsCol = getTypedCollection<EventDoc>(COLLECTIONS.EVENTS);

  let cursorSnap: DocumentSnapshot<EventDoc> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = assertValidFirestoreDocId(params.cursorId, "pagination cursor");
    cursorSnap = await eventsCol.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new EventDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      !isCallerAllowedToReadEvent(cursorData, callerRole, callerUid) ||
      (category && cursorData.category !== category) ||
      (status && cursorData.status !== status) ||
      (mine && cursorData.authorUid !== callerUid)
    ) {
      throw new EventDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active event filters."
      );
    }
  }

  const executeOrderedQuery = async (
    filters: Array<[keyof EventDoc & string, string]>
  ): Promise<Array<WithId<EventDoc>>> => {
    let query: Query<EventDoc> = eventsCol;
    for (const [field, value] of filters) {
      query = query.where(field, "==", value);
    }
    query = query.orderBy("date", "asc").orderBy(FieldPath.documentId(), "asc");
    if (cursorSnap) {
      query = query.startAfter(cursorSnap);
    }
    return runSerializedQuery(query.limit(limit + 1));
  };

  let fetched: Array<WithId<EventDoc>>;

  if (!isStaff) {
    const filters: Array<[keyof EventDoc & string, string]> = [["status", "PUBLISHED"]];
    if (category) filters.push(["category", category]);
    fetched = await executeOrderedQuery(filters);
  } else if (callerRole === "ADMIN") {
    const filters: Array<[keyof EventDoc & string, string]> = [];
    if (mine && callerUid) filters.push(["authorUid", callerUid]);
    if (status) filters.push(["status", status]);
    if (category) filters.push(["category", category]);
    fetched = await executeOrderedQuery(filters);
  } else {
    // FACULTY branch: never return another faculty member's drafts.
    if (!callerUid) {
      throw new EventDalError("FORBIDDEN", "Authenticated faculty UID is required.");
    }

    if (mine) {
      const filters: Array<[keyof EventDoc & string, string]> = [["authorUid", callerUid]];
      if (status) filters.push(["status", status]);
      if (category) filters.push(["category", category]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "DRAFT") {
      const filters: Array<[keyof EventDoc & string, string]> = [
        ["authorUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (category) filters.push(["category", category]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "PUBLISHED") {
      const filters: Array<[keyof EventDoc & string, string]> = [["status", "PUBLISHED"]];
      if (category) filters.push(["category", category]);
      fetched = await executeOrderedQuery(filters);
    } else {
      const pubFilters: Array<[keyof EventDoc & string, string]> = [["status", "PUBLISHED"]];
      const ownDraftFilters: Array<[keyof EventDoc & string, string]> = [
        ["authorUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (category) {
        pubFilters.push(["category", category]);
        ownDraftFilters.push(["category", category]);
      }

      const [publishedDocs, ownDraftDocs] = await Promise.all([
        executeOrderedQuery(pubFilters),
        executeOrderedQuery(ownDraftFilters),
      ]);

      const mergedMap = new Map<string, WithId<EventDoc>>();
      for (const doc of publishedDocs) mergedMap.set(doc.id, doc);
      for (const doc of ownDraftDocs) mergedMap.set(doc.id, doc);

      fetched = Array.from(mergedMap.values()).sort((a, b) => {
        const dateDiff = Date.parse(a.date) - Date.parse(b.date);
        if (dateDiff !== 0) return dateDiff;
        return a.id.localeCompare(b.id);
      });
    }
  }

  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  return {
    events: page.map((doc) => (isStaff ? toStaffEventRecord(doc) : toPublicEventRecord(doc))),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single event if accessible to the caller; throws `NOT_FOUND` for private/inaccessible drafts.
 */
export async function getEventByIdForCaller(params: {
  eventId: string;
  callerRole: UserRole | null;
  callerUid: string | null;
}): Promise<PublicEventRecord | StaffEventRecord> {
  const validId = assertValidFirestoreDocId(params.eventId, "event ID");
  const doc = await getDocById<EventDoc>(COLLECTIONS.EVENTS, validId);
  if (!doc || !isCallerAllowedToReadEvent(doc, params.callerRole, params.callerUid)) {
    throw new EventDalError("NOT_FOUND", "Event not found.");
  }

  const isStaff = params.callerRole === "ADMIN" || params.callerRole === "FACULTY";
  return isStaff ? toStaffEventRecord(doc) : toPublicEventRecord(doc);
}

/**
 * Creates a new `events` document with server-derived authorship and timestamps.
 */
export async function createEventByStaff(params: {
  title: string;
  description: string;
  date: Date;
  category: EventCategory;
  status: EventStatus;
  authorUid: string;
  authorName: string;
}): Promise<StaffEventRecord> {
  const eventsCol = getTypedCollection<EventDoc>(COLLECTIONS.EVENTS);
  const docRef = eventsCol.doc();
  const now = FieldValue.serverTimestamp();

  await docRef.set({
    title: params.title,
    description: params.description,
    date: Timestamp.fromDate(params.date),
    category: params.category,
    status: params.status,
    authorUid: params.authorUid,
    authorName: params.authorName,
    createdAt: now,
    updatedAt: now,
  } as unknown as EventDoc);

  const created = await docRef.get();
  const serialized = serializeDoc(created);
  if (!serialized) {
    throw new Error("Created event could not be reloaded.");
  }
  return toStaffEventRecord(serialized);
}

/**
 * Updates an existing event inside a transaction after enforcing Admin or Faculty owner authorization.
 */
export async function updateEventByStaff(params: {
  eventId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  patch: {
    title?: string;
    description?: string;
    date?: Date;
    category?: EventCategory;
    status?: EventStatus;
  };
}): Promise<StaffEventRecord> {
  const validId = assertValidFirestoreDocId(params.eventId, "event ID");
  const db = getAdminFirestore();
  const eventRef = getTypedCollection<EventDoc>(COLLECTIONS.EVENTS).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new EventDalError("NOT_FOUND", "Event not found.");
    }

    if (params.callerRole === "FACULTY" && existing.authorUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new EventDalError("NOT_FOUND", "Event not found.");
      }
      throw new EventDalError("FORBIDDEN", "You can only update events you created.");
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.patch.title !== undefined) updatePayload.title = params.patch.title;
    if (params.patch.description !== undefined) updatePayload.description = params.patch.description;
    if (params.patch.date !== undefined) updatePayload.date = Timestamp.fromDate(params.patch.date);
    if (params.patch.category !== undefined) updatePayload.category = params.patch.category;
    if (params.patch.status !== undefined) updatePayload.status = params.patch.status;

    tx.update(eventRef, updatePayload);
  });

  const updated = await eventRef.get();
  const serialized = serializeDoc(updated);
  if (!serialized) {
    throw new EventDalError("NOT_FOUND", "Event not found.");
  }
  return toStaffEventRecord(serialized);
}

/**
 * Deletes an event inside a transaction after enforcing Admin or Faculty owner authorization.
 */
export async function deleteEventByStaff(params: {
  eventId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
}): Promise<void> {
  const validId = assertValidFirestoreDocId(params.eventId, "event ID");
  const db = getAdminFirestore();
  const eventRef = getTypedCollection<EventDoc>(COLLECTIONS.EVENTS).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new EventDalError("NOT_FOUND", "Event not found.");
    }

    if (params.callerRole === "FACULTY" && existing.authorUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new EventDalError("NOT_FOUND", "Event not found.");
      }
      throw new EventDalError("FORBIDDEN", "You can only delete events you created.");
    }

    tx.delete(eventRef);
  });
}

export type FacultyTaskCollection = typeof COLLECTIONS.HOMEWORKS | typeof COLLECTIONS.ASSIGNMENTS;

export const ALLOWED_CLASS_NAMES = ["V", "VI", "VII", "VIII", "IX", "X"] as const;
const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);

export type TaskDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN";

export class TaskDalError extends Error {
  readonly code: TaskDalErrorCode;

  constructor(code: TaskDalErrorCode, message: string) {
    super(message);
    this.name = "TaskDalError";
    this.code = code;
  }
}

export interface PublicFacultyTaskRecord {
  id: string;
  className: string;
  subject: string;
  title: string;
  instruction: string;
  fileUrl: string | null;
  status: TaskStatus;
  facultyName: string;
  deadline: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffFacultyTaskRecord extends PublicFacultyTaskRecord {
  facultyUid: string;
  fileStoragePath: string | null;
}

function normalizeAndValidateClassName(rawClassName: string): string {
  const normalized = normalizeClassName(rawClassName);
  if (!ALLOWED_CLASS_SET.has(normalized)) {
    throw new TaskDalError(
      "INVALID_INPUT",
      "Class must be one of V, VI, VII, VIII, IX, or X."
    );
  }
  return normalized;
}

function toPublicFacultyTaskRecord(doc: WithId<FacultyTaskDoc>): PublicFacultyTaskRecord {
  return {
    id: doc.id,
    className: doc.className,
    subject: doc.subject,
    title: doc.title,
    instruction: doc.instruction,
    fileUrl: doc.fileUrl ?? null,
    status: doc.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT",
    facultyName: doc.facultyName,
    deadline: doc.deadline,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffFacultyTaskRecord(doc: WithId<FacultyTaskDoc>): StaffFacultyTaskRecord {
  return {
    ...toPublicFacultyTaskRecord(doc),
    facultyUid: doc.facultyUid,
    fileStoragePath: doc.fileStoragePath ?? null,
  };
}

function isCallerAllowedToReadTask(
  taskData: Pick<FacultyTaskDoc, "status" | "facultyUid">,
  callerRole: UserRole | null,
  callerUid: string | null
): boolean {
  if (callerRole === "ADMIN") {
    return true;
  }
  if (callerRole === "FACULTY") {
    return (
      taskData.status === "PUBLISHED" ||
      (Boolean(callerUid) && taskData.facultyUid === callerUid)
    );
  }
  return taskData.status === "PUBLISHED";
}

function validateTaskDocId(rawId: string, label = "task ID"): string {
  try {
    return assertValidFirestoreDocId(rawId, label);
  } catch (err) {
    throw new TaskDalError(
      "INVALID_INPUT",
      err instanceof Error ? err.message : `Invalid ${label}.`
    );
  }
}

/**
 * Lists homework or assignment documents with role-scoped draft filtering and `(deadline ASC, __name__ ASC)` cursor pagination.
 */
export async function listFacultyTasksForCaller(params: {
  collectionName: FacultyTaskCollection;
  callerRole: UserRole | null;
  callerUid: string | null;
  className?: string;
  subject?: string;
  status?: TaskStatus;
  mine?: boolean;
  limit?: number;
  cursorId?: string;
}): Promise<{
  items: Array<PublicFacultyTaskRecord | StaffFacultyTaskRecord>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { collectionName, callerRole, callerUid, status, mine = false } = params;
  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";

  if (!isStaff && (status === "DRAFT" || mine)) {
    throw new TaskDalError("FORBIDDEN", "Only Faculty or Admin may view draft or authored items.");
  }

  let normalizedClass: string | undefined;
  if (params.className !== undefined) {
    const cleaned = normalizeClassName(params.className);
    if (cleaned && cleaned !== "ALL") {
      normalizedClass = normalizeAndValidateClassName(cleaned);
    }
  }

  const normalizedSubject = params.subject?.trim() || undefined;
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const col = getTypedCollection<FacultyTaskDoc>(collectionName);

  let cursorSnap: DocumentSnapshot<FacultyTaskDoc> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = validateTaskDocId(params.cursorId, "pagination cursor");
    cursorSnap = await col.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new TaskDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      !isCallerAllowedToReadTask(cursorData, callerRole, callerUid) ||
      (normalizedClass && normalizeClassName(cursorData.className) !== normalizedClass) ||
      (normalizedSubject && cursorData.subject !== normalizedSubject) ||
      (status && cursorData.status !== status) ||
      (mine && cursorData.facultyUid !== callerUid)
    ) {
      throw new TaskDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active filters."
      );
    }
  }

  const executeOrderedQuery = async (
    filters: Array<[keyof FacultyTaskDoc & string, string]>
  ): Promise<Array<WithId<FacultyTaskDoc>>> => {
    let query: Query<FacultyTaskDoc> = col;
    for (const [field, value] of filters) {
      query = query.where(field, "==", value);
    }
    query = query.orderBy("deadline", "asc").orderBy(FieldPath.documentId(), "asc");
    if (cursorSnap) {
      query = query.startAfter(cursorSnap);
    }
    return runSerializedQuery(query.limit(limit + 1));
  };

  let fetched: Array<WithId<FacultyTaskDoc>>;

  if (!isStaff) {
    const filters: Array<[keyof FacultyTaskDoc & string, string]> = [["status", "PUBLISHED"]];
    if (normalizedClass) filters.push(["className", normalizedClass]);
    if (normalizedSubject) filters.push(["subject", normalizedSubject]);
    fetched = await executeOrderedQuery(filters);
  } else if (callerRole === "ADMIN") {
    const filters: Array<[keyof FacultyTaskDoc & string, string]> = [];
    if (mine && callerUid) filters.push(["facultyUid", callerUid]);
    if (status) filters.push(["status", status]);
    if (normalizedClass) filters.push(["className", normalizedClass]);
    if (normalizedSubject) filters.push(["subject", normalizedSubject]);
    fetched = await executeOrderedQuery(filters);
  } else {
    if (!callerUid) {
      throw new TaskDalError("FORBIDDEN", "Authenticated faculty UID is required.");
    }

    if (mine) {
      const filters: Array<[keyof FacultyTaskDoc & string, string]> = [["facultyUid", callerUid]];
      if (status) filters.push(["status", status]);
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (normalizedSubject) filters.push(["subject", normalizedSubject]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "DRAFT") {
      const filters: Array<[keyof FacultyTaskDoc & string, string]> = [
        ["facultyUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (normalizedSubject) filters.push(["subject", normalizedSubject]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "PUBLISHED") {
      const filters: Array<[keyof FacultyTaskDoc & string, string]> = [["status", "PUBLISHED"]];
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (normalizedSubject) filters.push(["subject", normalizedSubject]);
      fetched = await executeOrderedQuery(filters);
    } else {
      const pubFilters: Array<[keyof FacultyTaskDoc & string, string]> = [["status", "PUBLISHED"]];
      const ownDraftFilters: Array<[keyof FacultyTaskDoc & string, string]> = [
        ["facultyUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (normalizedClass) {
        pubFilters.push(["className", normalizedClass]);
        ownDraftFilters.push(["className", normalizedClass]);
      }
      if (normalizedSubject) {
        pubFilters.push(["subject", normalizedSubject]);
        ownDraftFilters.push(["subject", normalizedSubject]);
      }

      const [publishedDocs, ownDraftDocs] = await Promise.all([
        executeOrderedQuery(pubFilters),
        executeOrderedQuery(ownDraftFilters),
      ]);

      const mergedMap = new Map<string, WithId<FacultyTaskDoc>>();
      for (const doc of publishedDocs) mergedMap.set(doc.id, doc);
      for (const doc of ownDraftDocs) mergedMap.set(doc.id, doc);

      fetched = Array.from(mergedMap.values()).sort((a, b) => {
        const deadlineDiff = Date.parse(a.deadline) - Date.parse(b.deadline);
        if (deadlineDiff !== 0) return deadlineDiff;
        return a.id.localeCompare(b.id);
      });
    }
  }

  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  return {
    items: page.map((doc) =>
      isStaff ? toStaffFacultyTaskRecord(doc) : toPublicFacultyTaskRecord(doc)
    ),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single homework or assignment record if readable by caller; returns `NOT_FOUND` for hidden drafts.
 */
export async function getFacultyTaskByIdForCaller(params: {
  collectionName: FacultyTaskCollection;
  taskId: string;
  callerRole: UserRole | null;
  callerUid: string | null;
}): Promise<PublicFacultyTaskRecord | StaffFacultyTaskRecord> {
  const validId = validateTaskDocId(params.taskId);
  const doc = await getDocById<FacultyTaskDoc>(params.collectionName, validId);
  if (!doc || !isCallerAllowedToReadTask(doc, params.callerRole, params.callerUid)) {
    throw new TaskDalError("NOT_FOUND", "Record not found.");
  }

  const isStaff = params.callerRole === "ADMIN" || params.callerRole === "FACULTY";
  return isStaff ? toStaffFacultyTaskRecord(doc) : toPublicFacultyTaskRecord(doc);
}

/**
 * Creates a homework or assignment document with normalized `className` and server-derived authorship.
 */
export async function createFacultyTaskByStaff(params: {
  collectionName: FacultyTaskCollection;
  className: string;
  subject: string;
  title: string;
  instruction: string;
  fileUrl: string | null;
  status: TaskStatus;
  deadline: Date;
  facultyUid: string;
  facultyName: string;
}): Promise<StaffFacultyTaskRecord> {
  const normalizedClass = normalizeAndValidateClassName(params.className);
  const col = getTypedCollection<FacultyTaskDoc>(params.collectionName);
  const docRef = col.doc();
  const now = FieldValue.serverTimestamp();

  await docRef.set({
    className: normalizedClass,
    subject: params.subject,
    title: params.title,
    instruction: params.instruction,
    fileUrl: params.fileUrl,
    fileStoragePath: null,
    status: params.status,
    facultyUid: params.facultyUid,
    facultyName: params.facultyName,
    deadline: Timestamp.fromDate(params.deadline),
    createdAt: now,
    updatedAt: now,
  } as unknown as FacultyTaskDoc);

  const created = await docRef.get();
  const serialized = serializeDoc(created);
  if (!serialized) {
    throw new Error("Created record could not be reloaded.");
  }
  return toStaffFacultyTaskRecord(serialized);
}

/**
 * Updates a homework or assignment record inside a transaction after checking Admin or Faculty ownership.
 */
export async function updateFacultyTaskByStaff(params: {
  collectionName: FacultyTaskCollection;
  taskId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  patch: {
    className?: string;
    subject?: string;
    title?: string;
    instruction?: string;
    fileUrl?: string | null;
    status?: TaskStatus;
    deadline?: Date;
  };
}): Promise<StaffFacultyTaskRecord> {
  const validId = validateTaskDocId(params.taskId);
  const normalizedClass =
    params.patch.className !== undefined
      ? normalizeAndValidateClassName(params.patch.className)
      : undefined;

  const db = getAdminFirestore();
  const docRef = getTypedCollection<FacultyTaskDoc>(params.collectionName).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new TaskDalError("NOT_FOUND", "Record not found.");
    }

    if (params.callerRole === "FACULTY" && existing.facultyUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new TaskDalError("NOT_FOUND", "Record not found.");
      }
      throw new TaskDalError("FORBIDDEN", "You can only update records you created.");
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (normalizedClass !== undefined) updatePayload.className = normalizedClass;
    if (params.patch.subject !== undefined) updatePayload.subject = params.patch.subject;
    if (params.patch.title !== undefined) updatePayload.title = params.patch.title;
    if (params.patch.instruction !== undefined) updatePayload.instruction = params.patch.instruction;
    if (params.patch.fileUrl !== undefined) updatePayload.fileUrl = params.patch.fileUrl;
    if (params.patch.status !== undefined) updatePayload.status = params.patch.status;
    if (params.patch.deadline !== undefined) {
      updatePayload.deadline = Timestamp.fromDate(params.patch.deadline);
    }

    tx.update(docRef, updatePayload);
  });

  const updated = await docRef.get();
  const serialized = serializeDoc(updated);
  if (!serialized) {
    throw new TaskDalError("NOT_FOUND", "Record not found.");
  }
  return toStaffFacultyTaskRecord(serialized);
}

/**
 * Deletes a homework or assignment record inside a transaction after checking Admin or Faculty ownership.
 */
export async function deleteFacultyTaskByStaff(params: {
  collectionName: FacultyTaskCollection;
  taskId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
}): Promise<void> {
  const validId = validateTaskDocId(params.taskId);
  const db = getAdminFirestore();
  const docRef = getTypedCollection<FacultyTaskDoc>(params.collectionName).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new TaskDalError("NOT_FOUND", "Record not found.");
    }

    if (params.callerRole === "FACULTY" && existing.facultyUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new TaskDalError("NOT_FOUND", "Record not found.");
      }
      throw new TaskDalError("FORBIDDEN", "You can only delete records you created.");
    }

    tx.delete(docRef);
  });
}

export type NoticeDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN";

export class NoticeDalError extends Error {
  readonly code: NoticeDalErrorCode;

  constructor(code: NoticeDalErrorCode, message: string) {
    super(message);
    this.name = "NoticeDalError";
    this.code = code;
  }
}

const NOTICE_CATEGORY_INPUT_MAP: Readonly<Record<string, NoticeCategory>> = {
  general: "GENERAL",
  "general notice": "GENERAL",
  examination: "EXAMINATION",
  "examination notice": "EXAMINATION",
  exams: "EXAMINATION",
  "class routine": "CLASS_ROUTINE",
  class_routine: "CLASS_ROUTINE",
  holiday: "HOLIDAY",
  "holiday notice": "HOLIDAY",
  admission: "ADMISSION",
  "admission notice": "ADMISSION",
  admissions: "ADMISSION",
  result: "RESULT",
  "result notice": "RESULT",
  circular: "CIRCULAR",
  academics: "ACADEMICS",
  "academics notice": "ACADEMICS",
};

const NOTICE_CATEGORY_DISPLAY_MAP: Readonly<Record<NoticeCategory, string>> = {
  GENERAL: "General Notice",
  EXAMINATION: "Examination Notice",
  CLASS_ROUTINE: "Class Routine",
  HOLIDAY: "Holiday Notice",
  ADMISSION: "Admission Notice",
  RESULT: "Result Notice",
  CIRCULAR: "Circular",
  ACADEMICS: "Academics Notice",
};

const NOTICE_STATUS_INPUT_MAP: Readonly<Record<string, NoticeStatus>> = {
  published: "PUBLISHED",
  draft: "DRAFT",
  archived: "ARCHIVED",
};

const NOTICE_STATUS_DISPLAY_MAP: Readonly<Record<NoticeStatus, NoticeDisplayStatus>> = {
  PUBLISHED: "Published",
  DRAFT: "Draft",
  ARCHIVED: "Archived",
};

/**
 * Normalizes any supported UI display label or canonical/legacy code into `NoticeCategory`.
 */
export function normalizeNoticeCategory(rawCategory: string): NoticeCategory | null {
  const key = rawCategory.trim().toLowerCase().replace(/\s+/g, " ");
  return NOTICE_CATEGORY_INPUT_MAP[key] ?? null;
}

/**
 * Maps canonical Firestore `NoticeCategory` (or legacy `"EXAMS"`/`"ADMISSIONS"`) to its frontend display label.
 */
export function toNoticeDisplayCategory(rawCategory: string): string {
  const normalized = normalizeNoticeCategory(rawCategory);
  if (normalized) {
    return NOTICE_CATEGORY_DISPLAY_MAP[normalized];
  }
  return NOTICE_CATEGORY_DISPLAY_MAP.GENERAL;
}

/**
 * Normalizes UI or API status tokens (`Published`, `PUBLISHED`, `Draft`, `DRAFT`, `Archived`, `ARCHIVED`) to `NoticeStatus`.
 */
export function normalizeNoticeStatus(rawStatus: string): NoticeStatus | null {
  const key = rawStatus.trim().toLowerCase();
  return NOTICE_STATUS_INPUT_MAP[key] ?? null;
}

/**
 * Maps canonical `NoticeStatus` to the existing frontend display label (`Published`, `Draft`, `Archived`).
 */
export function toNoticeDisplayStatus(status: NoticeStatus): NoticeDisplayStatus {
  return NOTICE_STATUS_DISPLAY_MAP[status] ?? "Draft";
}

export interface PublicNoticeRecord {
  id: string;
  title: string;
  category: string;
  categoryCode: NoticeCategory;
  content: string;
  pdfUrl: string | null;
  pinned: boolean;
  status: NoticeDisplayStatus;
  statusCode: NoticeStatus;
  date: string;
  publishDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffNoticeRecord extends PublicNoticeRecord {
  authorUid: string | null;
  authorName: string | null;
  pdfStoragePath: string | null;
}

function toPublicNoticeRecord(doc: WithId<NoticeDoc>): PublicNoticeRecord {
  const canonicalCategory = normalizeNoticeCategory(doc.category) ?? "GENERAL";
  const canonicalStatus: NoticeStatus =
    doc.status === "PUBLISHED" || doc.status === "ARCHIVED" ? doc.status : "DRAFT";

  return {
    id: doc.id,
    title: doc.title,
    category: NOTICE_CATEGORY_DISPLAY_MAP[canonicalCategory],
    categoryCode: canonicalCategory,
    content: doc.content,
    pdfUrl: doc.pdfUrl ?? null,
    pinned: Boolean(doc.pinned),
    status: NOTICE_STATUS_DISPLAY_MAP[canonicalStatus],
    statusCode: canonicalStatus,
    date: doc.date,
    publishDate: doc.date,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffNoticeRecord(doc: WithId<NoticeDoc>): StaffNoticeRecord {
  return {
    ...toPublicNoticeRecord(doc),
    authorUid: doc.authorUid ?? null,
    authorName: doc.authorName ?? null,
    pdfStoragePath: doc.pdfStoragePath ?? null,
  };
}

function isCallerAllowedToReadNotice(
  noticeData: Pick<NoticeDoc, "status" | "authorUid">,
  callerRole: UserRole | null,
  callerUid: string | null
): boolean {
  if (callerRole === "ADMIN") {
    return true;
  }
  if (callerRole === "FACULTY") {
    return (
      noticeData.status === "PUBLISHED" ||
      (Boolean(callerUid) && noticeData.authorUid === callerUid)
    );
  }
  return noticeData.status === "PUBLISHED";
}

function validateNoticeDocId(rawId: string, label = "notice ID"): string {
  try {
    return assertValidFirestoreDocId(rawId, label);
  } catch (err) {
    throw new NoticeDalError(
      "INVALID_INPUT",
      err instanceof Error ? err.message : `Invalid ${label}.`
    );
  }
}

/**
 * Lists notices according to caller permissions with deterministic `(pinned DESC, date DESC, __name__ DESC)` pagination.
 */
export async function listNoticesForCaller(params: {
  callerRole: UserRole | null;
  callerUid: string | null;
  category?: NoticeCategory;
  status?: NoticeStatus;
  pinned?: boolean;
  mine?: boolean;
  limit?: number;
  cursorId?: string;
}): Promise<{
  notices: Array<PublicNoticeRecord | StaffNoticeRecord>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { callerRole, callerUid, category, status, pinned, mine = false } = params;
  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";

  if (!isStaff && (status === "DRAFT" || status === "ARCHIVED" || mine)) {
    throw new NoticeDalError(
      "FORBIDDEN",
      "Only Faculty or Admin may view draft, archived, or authored notices."
    );
  }

  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const col = getTypedCollection<NoticeDoc>(COLLECTIONS.NOTICES);

  let cursorSnap: DocumentSnapshot<NoticeDoc> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = validateNoticeDocId(params.cursorId, "pagination cursor");
    cursorSnap = await col.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new NoticeDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      !isCallerAllowedToReadNotice(cursorData, callerRole, callerUid) ||
      (category && cursorData.category !== category) ||
      (status && cursorData.status !== status) ||
      (pinned !== undefined && Boolean(cursorData.pinned) !== pinned) ||
      (mine && cursorData.authorUid !== callerUid)
    ) {
      throw new NoticeDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active notice filters."
      );
    }
  }

  const executeOrderedQuery = async (
    filters: Array<[keyof NoticeDoc & string, string | boolean]>
  ): Promise<Array<WithId<NoticeDoc>>> => {
    let query: Query<NoticeDoc> = col;
    for (const [field, value] of filters) {
      query = query.where(field, "==", value);
    }
    if (pinned !== undefined) {
      query = query.where("pinned", "==", pinned);
    } else {
      query = query.orderBy("pinned", "desc");
    }
    query = query.orderBy("date", "desc").orderBy(FieldPath.documentId(), "desc");
    if (cursorSnap) {
      query = query.startAfter(cursorSnap);
    }
    return runSerializedQuery(query.limit(limit + 1));
  };

  let fetched: Array<WithId<NoticeDoc>>;

  if (!isStaff) {
    const filters: Array<[keyof NoticeDoc & string, string | boolean]> = [["status", "PUBLISHED"]];
    if (category) filters.push(["category", category]);
    fetched = await executeOrderedQuery(filters);
  } else if (callerRole === "ADMIN") {
    const filters: Array<[keyof NoticeDoc & string, string | boolean]> = [];
    if (mine && callerUid) filters.push(["authorUid", callerUid]);
    if (status) filters.push(["status", status]);
    if (category) filters.push(["category", category]);
    fetched = await executeOrderedQuery(filters);
  } else {
    if (!callerUid) {
      throw new NoticeDalError("FORBIDDEN", "Authenticated faculty UID is required.");
    }

    if (mine) {
      const filters: Array<[keyof NoticeDoc & string, string | boolean]> = [
        ["authorUid", callerUid],
      ];
      if (status) filters.push(["status", status]);
      if (category) filters.push(["category", category]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "DRAFT" || status === "ARCHIVED") {
      // Faculty may read only their own DRAFT or ARCHIVED notices.
      const filters: Array<[keyof NoticeDoc & string, string | boolean]> = [
        ["authorUid", callerUid],
        ["status", status],
      ];
      if (category) filters.push(["category", category]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "PUBLISHED") {
      const filters: Array<[keyof NoticeDoc & string, string | boolean]> = [
        ["status", "PUBLISHED"],
      ];
      if (category) filters.push(["category", category]);
      fetched = await executeOrderedQuery(filters);
    } else {
      // Default faculty feed: PUBLISHED + own DRAFT notices (never others' drafts/archived).
      const pubFilters: Array<[keyof NoticeDoc & string, string | boolean]> = [
        ["status", "PUBLISHED"],
      ];
      const ownDraftFilters: Array<[keyof NoticeDoc & string, string | boolean]> = [
        ["authorUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (category) {
        pubFilters.push(["category", category]);
        ownDraftFilters.push(["category", category]);
      }

      const [publishedDocs, ownDraftDocs] = await Promise.all([
        executeOrderedQuery(pubFilters),
        executeOrderedQuery(ownDraftFilters),
      ]);

      const mergedMap = new Map<string, WithId<NoticeDoc>>();
      for (const doc of publishedDocs) mergedMap.set(doc.id, doc);
      for (const doc of ownDraftDocs) mergedMap.set(doc.id, doc);

      fetched = Array.from(mergedMap.values()).sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) {
          return a.pinned ? -1 : 1;
        }
        const dateDiff = Date.parse(b.date) - Date.parse(a.date);
        if (dateDiff !== 0) return dateDiff;
        return b.id.localeCompare(a.id);
      });
    }
  }

  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  return {
    notices: page.map((doc) => (isStaff ? toStaffNoticeRecord(doc) : toPublicNoticeRecord(doc))),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single notice if accessible to caller; returns `NOT_FOUND` for inaccessible private records.
 */
export async function getNoticeByIdForCaller(params: {
  noticeId: string;
  callerRole: UserRole | null;
  callerUid: string | null;
}): Promise<PublicNoticeRecord | StaffNoticeRecord> {
  const validId = validateNoticeDocId(params.noticeId);
  const doc = await getDocById<NoticeDoc>(COLLECTIONS.NOTICES, validId);
  if (!doc || !isCallerAllowedToReadNotice(doc, params.callerRole, params.callerUid)) {
    throw new NoticeDalError("NOT_FOUND", "Notice not found.");
  }

  const isStaff = params.callerRole === "ADMIN" || params.callerRole === "FACULTY";
  return isStaff ? toStaffNoticeRecord(doc) : toPublicNoticeRecord(doc);
}

/**
 * Creates a `notices` document with canonical enums and server-derived authorship.
 */
export async function createNoticeByStaff(params: {
  title: string;
  category: NoticeCategory;
  content: string;
  pdfUrl: string | null;
  pinned: boolean;
  status: NoticeStatus;
  date: Date;
  authorUid: string;
  authorName: string;
}): Promise<StaffNoticeRecord> {
  const col = getTypedCollection<NoticeDoc>(COLLECTIONS.NOTICES);
  const docRef = col.doc();
  const now = FieldValue.serverTimestamp();

  await docRef.set({
    title: params.title,
    category: params.category,
    content: params.content,
    pdfUrl: params.pdfUrl,
    pdfStoragePath: null,
    pinned: params.pinned,
    status: params.status,
    date: Timestamp.fromDate(params.date),
    authorUid: params.authorUid,
    authorName: params.authorName,
    createdAt: now,
    updatedAt: now,
  } as unknown as NoticeDoc);

  const created = await docRef.get();
  const serialized = serializeDoc(created);
  if (!serialized) {
    throw new Error("Created notice could not be reloaded.");
  }
  return toStaffNoticeRecord(serialized);
}

/**
 * Updates a notice inside a transaction after enforcing Admin or Faculty ownership.
 */
export async function updateNoticeByStaff(params: {
  noticeId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  patch: {
    title?: string;
    category?: NoticeCategory;
    content?: string;
    pdfUrl?: string | null;
    pinned?: boolean;
    status?: NoticeStatus;
    date?: Date;
  };
}): Promise<StaffNoticeRecord> {
  const validId = validateNoticeDocId(params.noticeId);
  const db = getAdminFirestore();
  const docRef = getTypedCollection<NoticeDoc>(COLLECTIONS.NOTICES).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new NoticeDalError("NOT_FOUND", "Notice not found.");
    }

    if (params.callerRole === "FACULTY" && existing.authorUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new NoticeDalError("NOT_FOUND", "Notice not found.");
      }
      throw new NoticeDalError("FORBIDDEN", "You can only update notices you created.");
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.patch.title !== undefined) updatePayload.title = params.patch.title;
    if (params.patch.category !== undefined) updatePayload.category = params.patch.category;
    if (params.patch.content !== undefined) updatePayload.content = params.patch.content;
    if (params.patch.pdfUrl !== undefined) updatePayload.pdfUrl = params.patch.pdfUrl;
    if (params.patch.pinned !== undefined) updatePayload.pinned = params.patch.pinned;
    if (params.patch.status !== undefined) updatePayload.status = params.patch.status;
    if (params.patch.date !== undefined) updatePayload.date = Timestamp.fromDate(params.patch.date);

    tx.update(docRef, updatePayload);
  });

  const updated = await docRef.get();
  const serialized = serializeDoc(updated);
  if (!serialized) {
    throw new NoticeDalError("NOT_FOUND", "Notice not found.");
  }
  return toStaffNoticeRecord(serialized);
}

/**
 * Deletes a notice inside a transaction after enforcing Admin or Faculty ownership.
 */
export async function deleteNoticeByStaff(params: {
  noticeId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
}): Promise<void> {
  const validId = validateNoticeDocId(params.noticeId);
  const db = getAdminFirestore();
  const docRef = getTypedCollection<NoticeDoc>(COLLECTIONS.NOTICES).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new NoticeDalError("NOT_FOUND", "Notice not found.");
    }

    if (params.callerRole === "FACULTY" && existing.authorUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new NoticeDalError("NOT_FOUND", "Notice not found.");
      }
      throw new NoticeDalError("FORBIDDEN", "You can only delete notices you created.");
    }

    tx.delete(docRef);
  });
}

export type RoutineDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN";

export class RoutineDalError extends Error {
  readonly code: RoutineDalErrorCode;

  constructor(code: RoutineDalErrorCode, message: string) {
    super(message);
    this.name = "RoutineDalError";
    this.code = code;
  }
}

const ROUTINE_STATUS_INPUT_MAP: Readonly<Record<string, RoutineStatus>> = {
  published: "PUBLISHED",
  draft: "DRAFT",
  archived: "ARCHIVED",
};

/**
 * Normalizes routine status tokens (`PUBLISHED`, `Published`, `DRAFT`, `Draft`, `ARCHIVED`, `Archived`).
 */
export function normalizeRoutineStatus(rawStatus: string): RoutineStatus | null {
  const key = rawStatus.trim().toLowerCase();
  return ROUTINE_STATUS_INPUT_MAP[key] ?? null;
}

export interface PublicRoutineRecord {
  id: string;
  className: string | null;
  type: RoutineType;
  title: string;
  schedule: string | null;
  pdfUrl: string | null;
  status: RoutineStatus;
  facultyName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffRoutineRecord extends PublicRoutineRecord {
  facultyUid: string;
  pdfStoragePath: string | null;
}

function toPublicRoutineRecord(doc: WithId<RoutineDoc>): PublicRoutineRecord {
  const canonicalStatus: RoutineStatus =
    doc.status === "PUBLISHED" || doc.status === "ARCHIVED" ? doc.status : "DRAFT";

  return {
    id: doc.id,
    className: doc.className ?? null,
    type: doc.type === "EXAM" ? "EXAM" : "CLASS",
    title: doc.title,
    schedule: doc.schedule ?? null,
    pdfUrl: doc.pdfUrl ?? null,
    status: canonicalStatus,
    facultyName: doc.facultyName,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffRoutineRecord(doc: WithId<RoutineDoc>): StaffRoutineRecord {
  return {
    ...toPublicRoutineRecord(doc),
    facultyUid: doc.facultyUid,
    pdfStoragePath: doc.pdfStoragePath ?? null,
  };
}

function isCallerAllowedToReadRoutine(
  routineData: Pick<RoutineDoc, "status" | "facultyUid">,
  callerRole: UserRole | null,
  callerUid: string | null
): boolean {
  if (callerRole === "ADMIN") {
    return true;
  }
  if (callerRole === "FACULTY") {
    return (
      routineData.status === "PUBLISHED" ||
      (Boolean(callerUid) && routineData.facultyUid === callerUid)
    );
  }
  return routineData.status === "PUBLISHED";
}

function normalizeOptionalRoutineClassName(rawClassName?: string | null): string | null {
  if (rawClassName === undefined || rawClassName === null) {
    return null;
  }
  const normalized = normalizeClassName(rawClassName);
  if (!normalized) {
    return null;
  }
  if (!ALLOWED_CLASS_SET.has(normalized)) {
    throw new RoutineDalError(
      "INVALID_INPUT",
      "Class must be one of V, VI, VII, VIII, IX, or X."
    );
  }
  return normalized;
}

function validateRoutineDocId(rawId: string, label = "routine ID"): string {
  try {
    return assertValidFirestoreDocId(rawId, label);
  } catch (err) {
    throw new RoutineDalError(
      "INVALID_INPUT",
      err instanceof Error ? err.message : `Invalid ${label}.`
    );
  }
}

/**
 * Lists routines according to caller permissions with deterministic `(createdAt DESC, __name__ DESC)` pagination.
 */
export async function listRoutinesForCaller(params: {
  callerRole: UserRole | null;
  callerUid: string | null;
  className?: string;
  type?: RoutineType;
  status?: RoutineStatus;
  mine?: boolean;
  limit?: number;
  cursorId?: string;
}): Promise<{
  routines: Array<PublicRoutineRecord | StaffRoutineRecord>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { callerRole, callerUid, type, status, mine = false } = params;
  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";

  if (!isStaff && (status === "DRAFT" || status === "ARCHIVED" || mine)) {
    throw new RoutineDalError(
      "FORBIDDEN",
      "Only Faculty or Admin may view draft, archived, or authored routines."
    );
  }

  let normalizedClass: string | undefined;
  if (params.className !== undefined) {
    const cleaned = normalizeClassName(params.className);
    if (cleaned && cleaned !== "ALL") {
      if (!ALLOWED_CLASS_SET.has(cleaned)) {
        throw new RoutineDalError(
          "INVALID_INPUT",
          "Class filter must be ALL or one of V, VI, VII, VIII, IX, or X."
        );
      }
      normalizedClass = cleaned;
    }
  }

  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const col = getTypedCollection<RoutineDoc>(COLLECTIONS.ROUTINES);

  let cursorSnap: DocumentSnapshot<RoutineDoc> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = validateRoutineDocId(params.cursorId, "pagination cursor");
    cursorSnap = await col.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new RoutineDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      !isCallerAllowedToReadRoutine(cursorData, callerRole, callerUid) ||
      (normalizedClass && normalizeClassName(cursorData.className) !== normalizedClass) ||
      (type && cursorData.type !== type) ||
      (status && cursorData.status !== status) ||
      (mine && cursorData.facultyUid !== callerUid)
    ) {
      throw new RoutineDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active routine filters."
      );
    }
  }

  const executeOrderedQuery = async (
    filters: Array<[keyof RoutineDoc & string, string]>
  ): Promise<Array<WithId<RoutineDoc>>> => {
    let query: Query<RoutineDoc> = col;
    for (const [field, value] of filters) {
      query = query.where(field, "==", value);
    }
    query = query.orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");
    if (cursorSnap) {
      query = query.startAfter(cursorSnap);
    }
    return runSerializedQuery(query.limit(limit + 1));
  };

  let fetched: Array<WithId<RoutineDoc>>;

  if (!isStaff) {
    const filters: Array<[keyof RoutineDoc & string, string]> = [["status", "PUBLISHED"]];
    if (normalizedClass) filters.push(["className", normalizedClass]);
    if (type) filters.push(["type", type]);
    fetched = await executeOrderedQuery(filters);
  } else if (callerRole === "ADMIN") {
    const filters: Array<[keyof RoutineDoc & string, string]> = [];
    if (mine && callerUid) filters.push(["facultyUid", callerUid]);
    if (status) filters.push(["status", status]);
    if (normalizedClass) filters.push(["className", normalizedClass]);
    if (type) filters.push(["type", type]);
    fetched = await executeOrderedQuery(filters);
  } else {
    if (!callerUid) {
      throw new RoutineDalError("FORBIDDEN", "Authenticated faculty UID is required.");
    }

    if (mine) {
      const filters: Array<[keyof RoutineDoc & string, string]> = [["facultyUid", callerUid]];
      if (status) filters.push(["status", status]);
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (type) filters.push(["type", type]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "DRAFT" || status === "ARCHIVED") {
      // Faculty may inspect only their own DRAFT or ARCHIVED routines.
      const filters: Array<[keyof RoutineDoc & string, string]> = [
        ["facultyUid", callerUid],
        ["status", status],
      ];
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (type) filters.push(["type", type]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "PUBLISHED") {
      const filters: Array<[keyof RoutineDoc & string, string]> = [["status", "PUBLISHED"]];
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (type) filters.push(["type", type]);
      fetched = await executeOrderedQuery(filters);
    } else {
      // Default faculty feed: PUBLISHED routines + caller's own DRAFT routines.
      const pubFilters: Array<[keyof RoutineDoc & string, string]> = [["status", "PUBLISHED"]];
      const ownDraftFilters: Array<[keyof RoutineDoc & string, string]> = [
        ["facultyUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (normalizedClass) {
        pubFilters.push(["className", normalizedClass]);
        ownDraftFilters.push(["className", normalizedClass]);
      }
      if (type) {
        pubFilters.push(["type", type]);
        ownDraftFilters.push(["type", type]);
      }

      const [publishedDocs, ownDraftDocs] = await Promise.all([
        executeOrderedQuery(pubFilters),
        executeOrderedQuery(ownDraftFilters),
      ]);

      const mergedMap = new Map<string, WithId<RoutineDoc>>();
      for (const doc of publishedDocs) mergedMap.set(doc.id, doc);
      for (const doc of ownDraftDocs) mergedMap.set(doc.id, doc);

      fetched = Array.from(mergedMap.values()).sort((a, b) => {
        const createdDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        if (createdDiff !== 0) return createdDiff;
        return b.id.localeCompare(a.id);
      });
    }
  }

  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  return {
    routines: page.map((doc) => (isStaff ? toStaffRoutineRecord(doc) : toPublicRoutineRecord(doc))),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single routine if accessible to the caller; throws `NOT_FOUND` for hidden private records.
 */
export async function getRoutineByIdForCaller(params: {
  routineId: string;
  callerRole: UserRole | null;
  callerUid: string | null;
}): Promise<PublicRoutineRecord | StaffRoutineRecord> {
  const validId = validateRoutineDocId(params.routineId);
  const doc = await getDocById<RoutineDoc>(COLLECTIONS.ROUTINES, validId);
  if (!doc || !isCallerAllowedToReadRoutine(doc, params.callerRole, params.callerUid)) {
    throw new RoutineDalError("NOT_FOUND", "Routine not found.");
  }

  const isStaff = params.callerRole === "ADMIN" || params.callerRole === "FACULTY";
  return isStaff ? toStaffRoutineRecord(doc) : toPublicRoutineRecord(doc);
}

/**
 * Creates a `routines` document with normalized className and server-derived authorship.
 */
export async function createRoutineByStaff(params: {
  className: string | null;
  type: RoutineType;
  title: string;
  schedule: string | null;
  pdfUrl: string | null;
  status: RoutineStatus;
  facultyUid: string;
  facultyName: string;
}): Promise<StaffRoutineRecord> {
  const normalizedClass = normalizeOptionalRoutineClassName(params.className);
  const col = getTypedCollection<RoutineDoc>(COLLECTIONS.ROUTINES);
  const docRef = col.doc();
  const now = FieldValue.serverTimestamp();

  await docRef.set({
    className: normalizedClass,
    type: params.type,
    title: params.title,
    schedule: params.schedule,
    pdfUrl: params.pdfUrl,
    pdfStoragePath: null,
    status: params.status,
    facultyUid: params.facultyUid,
    facultyName: params.facultyName,
    createdAt: now,
    updatedAt: now,
  } as unknown as RoutineDoc);

  const created = await docRef.get();
  const serialized = serializeDoc(created);
  if (!serialized) {
    throw new Error("Created routine could not be reloaded.");
  }
  return toStaffRoutineRecord(serialized);
}

/**
 * Updates a routine inside a transaction after enforcing Admin or Faculty ownership.
 */
export async function updateRoutineByStaff(params: {
  routineId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  patch: {
    className?: string | null;
    type?: RoutineType;
    title?: string;
    schedule?: string | null;
    pdfUrl?: string | null;
    status?: RoutineStatus;
  };
}): Promise<StaffRoutineRecord> {
  const validId = validateRoutineDocId(params.routineId);
  const hasClassPatch = params.patch.className !== undefined;
  const normalizedClass = hasClassPatch
    ? normalizeOptionalRoutineClassName(params.patch.className)
    : undefined;

  const db = getAdminFirestore();
  const docRef = getTypedCollection<RoutineDoc>(COLLECTIONS.ROUTINES).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new RoutineDalError("NOT_FOUND", "Routine not found.");
    }

    if (params.callerRole === "FACULTY" && existing.facultyUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new RoutineDalError("NOT_FOUND", "Routine not found.");
      }
      throw new RoutineDalError("FORBIDDEN", "You can only update routines you created.");
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (hasClassPatch) updatePayload.className = normalizedClass ?? null;
    if (params.patch.type !== undefined) updatePayload.type = params.patch.type;
    if (params.patch.title !== undefined) updatePayload.title = params.patch.title;
    if (params.patch.schedule !== undefined) updatePayload.schedule = params.patch.schedule;
    if (params.patch.pdfUrl !== undefined) updatePayload.pdfUrl = params.patch.pdfUrl;
    if (params.patch.status !== undefined) updatePayload.status = params.patch.status;

    tx.update(docRef, updatePayload);
  });

  const updated = await docRef.get();
  const serialized = serializeDoc(updated);
  if (!serialized) {
    throw new RoutineDalError("NOT_FOUND", "Routine not found.");
  }
  return toStaffRoutineRecord(serialized);
}

/**
 * Deletes a routine inside a transaction after enforcing Admin or Faculty ownership.
 */
export async function deleteRoutineByStaff(params: {
  routineId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
}): Promise<void> {
  const validId = validateRoutineDocId(params.routineId);
  const db = getAdminFirestore();
  const docRef = getTypedCollection<RoutineDoc>(COLLECTIONS.ROUTINES).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new RoutineDalError("NOT_FOUND", "Routine not found.");
    }

    if (params.callerRole === "FACULTY" && existing.facultyUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new RoutineDalError("NOT_FOUND", "Routine not found.");
      }
      throw new RoutineDalError("FORBIDDEN", "You can only delete routines you created.");
    }

    tx.delete(docRef);
  });
}

export type MediaDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN";

export class MediaDalError extends Error {
  readonly code: MediaDalErrorCode;

  constructor(code: MediaDalErrorCode, message: string) {
    super(message);
    this.name = "MediaDalError";
    this.code = code;
  }
}

export type MediaCollection = typeof COLLECTIONS.STUDY_MATERIALS | typeof COLLECTIONS.VIDEOS;

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/**
 * Validates and normalizes supported YouTube inputs (raw 11-char ID, watch URL, short youtu.be URL, embed/shorts/live URL)
 * into a canonical 11-char `videoId` and safe HTTPS embed URL. Rejects arbitrary/untrusted domains and non-HTTPS schemes.
 */
export function normalizeYouTubeVideoInput(
  rawInput: string
): { videoId: string; embedUrl: string } | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 512 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }

  if (YOUTUBE_ID_REGEX.test(trimmed)) {
    return {
      videoId: trimmed,
      embedUrl: `https://www.youtube.com/embed/${trimmed}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  let candidateId: string | null = null;

  if (host === "youtu.be") {
    const match = /^\/([a-zA-Z0-9_-]{11})\/?$/.exec(parsed.pathname);
    if (match) candidateId = match[1];
  } else if (YOUTUBE_HOSTS.has(host)) {
    if (parsed.pathname === "/watch") {
      const v = parsed.searchParams.get("v");
      if (v && YOUTUBE_ID_REGEX.test(v)) candidateId = v;
    } else {
      const match = /^\/(embed|shorts|live)\/([a-zA-Z0-9_-]{11})\/?$/.exec(parsed.pathname);
      if (match) candidateId = match[2];
    }
  }

  if (!candidateId || !YOUTUBE_ID_REGEX.test(candidateId)) {
    return null;
  }

  return {
    videoId: candidateId,
    embedUrl: `https://www.youtube.com/embed/${candidateId}`,
  };
}

/**
 * Validates optional PDF attachment display filenames for study materials.
 */
export function isSafePdfFileName(rawName: string): boolean {
  const trimmed = rawName.trim();
  if (
    !trimmed ||
    trimmed.length > 255 ||
    /[\u0000-\u001f\u007f/\\:]/.test(trimmed) ||
    trimmed.includes("..")
  ) {
    return false;
  }
  return trimmed.toLowerCase().endsWith(".pdf");
}

/**
 * Normalizes publication statuses (`PUBLISHED`, `Published`, `DRAFT`, `Draft`, `ARCHIVED`, `Archived`).
 */
export function normalizePublicationStatus(rawStatus: string): PublicationStatus | null {
  return normalizeRoutineStatus(rawStatus);
}

export interface PublicStudyMaterialRecord {
  id: string;
  className: string;
  subject: string;
  title: string;
  description: string | null;
  fileUrl: string;
  fileName: string | null;
  status: PublicationStatus;
  facultyName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffStudyMaterialRecord extends PublicStudyMaterialRecord {
  facultyUid: string;
  fileStoragePath: string | null;
}

export interface PublicVideoRecord {
  id: string;
  className: string;
  subject: string;
  title: string;
  description: string | null;
  videoUrl: string;
  videoId: string;
  embedUrl: string;
  pdfUrl: string | null;
  status: PublicationStatus;
  facultyName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffVideoRecord extends PublicVideoRecord {
  facultyUid: string;
  pdfStoragePath: string | null;
}

function toPublicStudyMaterialRecord(doc: WithId<StudyMaterialDoc>): PublicStudyMaterialRecord {
  const status: PublicationStatus =
    doc.status === "PUBLISHED" || doc.status === "ARCHIVED" ? doc.status : "DRAFT";

  return {
    id: doc.id,
    className: doc.className,
    subject: doc.subject,
    title: doc.title,
    description: doc.description ?? null,
    fileUrl: doc.fileUrl,
    fileName: doc.fileName ?? null,
    status,
    facultyName: doc.facultyName,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffStudyMaterialRecord(doc: WithId<StudyMaterialDoc>): StaffStudyMaterialRecord {
  return {
    ...toPublicStudyMaterialRecord(doc),
    facultyUid: doc.facultyUid,
    fileStoragePath: doc.fileStoragePath ?? null,
  };
}

function toPublicVideoRecord(doc: WithId<VideoDoc>): PublicVideoRecord {
  const status: PublicationStatus =
    doc.status === "PUBLISHED" || doc.status === "ARCHIVED" ? doc.status : "DRAFT";
  const resolvedId =
    doc.videoId && YOUTUBE_ID_REGEX.test(doc.videoId)
      ? doc.videoId
      : normalizeYouTubeVideoInput(doc.videoUrl)?.videoId ?? doc.videoUrl;

  return {
    id: doc.id,
    className: doc.className,
    subject: doc.subject,
    title: doc.title,
    description: doc.description ?? null,
    videoUrl: resolvedId,
    videoId: resolvedId,
    embedUrl: `https://www.youtube.com/embed/${resolvedId}`,
    pdfUrl: doc.pdfUrl ?? null,
    status,
    facultyName: doc.facultyName,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffVideoRecord(doc: WithId<VideoDoc>): StaffVideoRecord {
  return {
    ...toPublicVideoRecord(doc),
    facultyUid: doc.facultyUid,
    pdfStoragePath: doc.pdfStoragePath ?? null,
  };
}

type MediaDocUnion = StudyMaterialDoc | VideoDoc;
type PublicMediaUnion = PublicStudyMaterialRecord | PublicVideoRecord;
type StaffMediaUnion = StaffStudyMaterialRecord | StaffVideoRecord;

function projectMediaRecord(
  collectionName: MediaCollection,
  doc: WithId<MediaDocUnion>,
  isStaff: boolean
): PublicMediaUnion | StaffMediaUnion {
  if (collectionName === COLLECTIONS.STUDY_MATERIALS) {
    const mat = doc as WithId<StudyMaterialDoc>;
    return isStaff ? toStaffStudyMaterialRecord(mat) : toPublicStudyMaterialRecord(mat);
  }
  const vid = doc as WithId<VideoDoc>;
  return isStaff ? toStaffVideoRecord(vid) : toPublicVideoRecord(vid);
}

function isCallerAllowedToReadMedia(
  data: Pick<MediaDocUnion, "status" | "facultyUid">,
  callerRole: UserRole | null,
  callerUid: string | null
): boolean {
  if (callerRole === "ADMIN") return true;
  if (callerRole === "FACULTY") {
    return data.status === "PUBLISHED" || (Boolean(callerUid) && data.facultyUid === callerUid);
  }
  return data.status === "PUBLISHED";
}

function validateMediaDocId(rawId: string, label = "record ID"): string {
  try {
    return assertValidFirestoreDocId(rawId, label);
  } catch (err) {
    throw new MediaDalError(
      "INVALID_INPUT",
      err instanceof Error ? err.message : `Invalid ${label}.`
    );
  }
}

function normalizeRequiredMediaClassName(rawClassName: string): string {
  const normalized = normalizeClassName(rawClassName);
  if (!ALLOWED_CLASS_SET.has(normalized)) {
    throw new MediaDalError("INVALID_INPUT", "Class must be one of V, VI, VII, VIII, IX, or X.");
  }
  return normalized;
}

/**
 * Lists study materials or videos with role-scoped visibility and deterministic `(createdAt DESC, __name__ DESC)` pagination.
 */
export async function listMediaItemsForCaller(params: {
  collectionName: MediaCollection;
  callerRole: UserRole | null;
  callerUid: string | null;
  className?: string;
  subject?: string;
  status?: PublicationStatus;
  mine?: boolean;
  limit?: number;
  cursorId?: string;
}): Promise<{
  items: Array<PublicMediaUnion | StaffMediaUnion>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { collectionName, callerRole, callerUid, status, mine = false } = params;
  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";

  if (!isStaff && (status === "DRAFT" || status === "ARCHIVED" || mine)) {
    throw new MediaDalError(
      "FORBIDDEN",
      "Only Faculty or Admin may view draft, archived, or authored records."
    );
  }

  let normalizedClass: string | undefined;
  if (params.className !== undefined) {
    const cleaned = normalizeClassName(params.className);
    if (cleaned && cleaned !== "ALL") {
      normalizedClass = normalizeRequiredMediaClassName(cleaned);
    }
  }

  const rawSubject = params.subject?.trim();
  const normalizedSubject =
    rawSubject && rawSubject.toUpperCase() !== "ALL" ? rawSubject : undefined;

  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const col = getTypedCollection<MediaDocUnion>(collectionName);

  let cursorSnap: DocumentSnapshot<MediaDocUnion> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = validateMediaDocId(params.cursorId, "pagination cursor");
    cursorSnap = await col.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new MediaDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      !isCallerAllowedToReadMedia(cursorData, callerRole, callerUid) ||
      (normalizedClass && normalizeClassName(cursorData.className) !== normalizedClass) ||
      (normalizedSubject && cursorData.subject !== normalizedSubject) ||
      (status && cursorData.status !== status) ||
      (mine && cursorData.facultyUid !== callerUid)
    ) {
      throw new MediaDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active filters."
      );
    }
  }

  const executeOrderedQuery = async (
    filters: Array<[string, string]>
  ): Promise<Array<WithId<MediaDocUnion>>> => {
    let query: Query<MediaDocUnion> = col;
    for (const [field, value] of filters) {
      query = query.where(field, "==", value);
    }
    query = query.orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");
    if (cursorSnap) {
      query = query.startAfter(cursorSnap);
    }
    return runSerializedQuery(query.limit(limit + 1));
  };

  let fetched: Array<WithId<MediaDocUnion>>;

  if (!isStaff) {
    const filters: Array<[string, string]> = [["status", "PUBLISHED"]];
    if (normalizedClass) filters.push(["className", normalizedClass]);
    if (normalizedSubject) filters.push(["subject", normalizedSubject]);
    fetched = await executeOrderedQuery(filters);
  } else if (callerRole === "ADMIN") {
    const filters: Array<[string, string]> = [];
    if (mine && callerUid) filters.push(["facultyUid", callerUid]);
    if (status) filters.push(["status", status]);
    if (normalizedClass) filters.push(["className", normalizedClass]);
    if (normalizedSubject) filters.push(["subject", normalizedSubject]);
    fetched = await executeOrderedQuery(filters);
  } else {
    if (!callerUid) {
      throw new MediaDalError("FORBIDDEN", "Authenticated faculty UID is required.");
    }

    if (mine) {
      const filters: Array<[string, string]> = [["facultyUid", callerUid]];
      if (status) filters.push(["status", status]);
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (normalizedSubject) filters.push(["subject", normalizedSubject]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "DRAFT" || status === "ARCHIVED") {
      const filters: Array<[string, string]> = [
        ["facultyUid", callerUid],
        ["status", status],
      ];
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (normalizedSubject) filters.push(["subject", normalizedSubject]);
      fetched = await executeOrderedQuery(filters);
    } else if (status === "PUBLISHED") {
      const filters: Array<[string, string]> = [["status", "PUBLISHED"]];
      if (normalizedClass) filters.push(["className", normalizedClass]);
      if (normalizedSubject) filters.push(["subject", normalizedSubject]);
      fetched = await executeOrderedQuery(filters);
    } else {
      const pubFilters: Array<[string, string]> = [["status", "PUBLISHED"]];
      const ownDraftFilters: Array<[string, string]> = [
        ["facultyUid", callerUid],
        ["status", "DRAFT"],
      ];
      if (normalizedClass) {
        pubFilters.push(["className", normalizedClass]);
        ownDraftFilters.push(["className", normalizedClass]);
      }
      if (normalizedSubject) {
        pubFilters.push(["subject", normalizedSubject]);
        ownDraftFilters.push(["subject", normalizedSubject]);
      }

      const [publishedDocs, ownDraftDocs] = await Promise.all([
        executeOrderedQuery(pubFilters),
        executeOrderedQuery(ownDraftFilters),
      ]);

      const mergedMap = new Map<string, WithId<MediaDocUnion>>();
      for (const doc of publishedDocs) mergedMap.set(doc.id, doc);
      for (const doc of ownDraftDocs) mergedMap.set(doc.id, doc);

      fetched = Array.from(mergedMap.values()).sort((a, b) => {
        const createdDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        if (createdDiff !== 0) return createdDiff;
        return b.id.localeCompare(a.id);
      });
    }
  }

  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  return {
    items: page.map((doc) => projectMediaRecord(collectionName, doc, isStaff)),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single study material or video if readable by caller (`NOT_FOUND` for hidden private records).
 */
export async function getMediaItemByIdForCaller(params: {
  collectionName: MediaCollection;
  itemId: string;
  callerRole: UserRole | null;
  callerUid: string | null;
}): Promise<PublicMediaUnion | StaffMediaUnion> {
  const validId = validateMediaDocId(params.itemId);
  const doc = await getDocById<MediaDocUnion>(params.collectionName, validId);
  if (!doc || !isCallerAllowedToReadMedia(doc, params.callerRole, params.callerUid)) {
    throw new MediaDalError("NOT_FOUND", "Record not found.");
  }

  const isStaff = params.callerRole === "ADMIN" || params.callerRole === "FACULTY";
  return projectMediaRecord(params.collectionName, doc, isStaff);
}

/**
 * Creates a study material document with normalized className and server-derived authorship.
 */
export async function createStudyMaterialByStaff(params: {
  className: string;
  subject: string;
  title: string;
  description: string | null;
  fileUrl: string;
  fileName: string | null;
  status: PublicationStatus;
  facultyUid: string;
  facultyName: string;
}): Promise<StaffStudyMaterialRecord> {
  const normalizedClass = normalizeRequiredMediaClassName(params.className);
  const col = getTypedCollection<StudyMaterialDoc>(COLLECTIONS.STUDY_MATERIALS);
  const docRef = col.doc();
  const now = FieldValue.serverTimestamp();

  await docRef.set({
    className: normalizedClass,
    subject: params.subject,
    title: params.title,
    description: params.description,
    fileUrl: params.fileUrl,
    fileStoragePath: null,
    fileName: params.fileName,
    status: params.status,
    facultyUid: params.facultyUid,
    facultyName: params.facultyName,
    createdAt: now,
    updatedAt: now,
  } as unknown as StudyMaterialDoc);

  const created = await docRef.get();
  const serialized = serializeDoc(created);
  if (!serialized) {
    throw new Error("Created study material could not be reloaded.");
  }
  return toStaffStudyMaterialRecord(serialized);
}

/**
 * Creates a video tutorial document with normalized YouTube ID and server-derived authorship.
 */
export async function createVideoByStaff(params: {
  className: string;
  subject: string;
  title: string;
  description: string | null;
  videoId: string;
  pdfUrl: string | null;
  status: PublicationStatus;
  facultyUid: string;
  facultyName: string;
}): Promise<StaffVideoRecord> {
  const normalizedClass = normalizeRequiredMediaClassName(params.className);
  const col = getTypedCollection<VideoDoc>(COLLECTIONS.VIDEOS);
  const docRef = col.doc();
  const now = FieldValue.serverTimestamp();

  await docRef.set({
    className: normalizedClass,
    subject: params.subject,
    title: params.title,
    description: params.description,
    videoUrl: params.videoId,
    videoId: params.videoId,
    pdfUrl: params.pdfUrl,
    pdfStoragePath: null,
    status: params.status,
    facultyUid: params.facultyUid,
    facultyName: params.facultyName,
    createdAt: now,
    updatedAt: now,
  } as unknown as VideoDoc);

  const created = await docRef.get();
  const serialized = serializeDoc(created);
  if (!serialized) {
    throw new Error("Created video could not be reloaded.");
  }
  return toStaffVideoRecord(serialized);
}

/**
 * Updates a study material or video inside a transaction after enforcing Admin or Faculty ownership.
 */
export async function updateMediaItemByStaff(params: {
  collectionName: MediaCollection;
  itemId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  patch: {
    className?: string;
    subject?: string;
    title?: string;
    description?: string | null;
    fileUrl?: string;
    fileName?: string | null;
    videoId?: string;
    pdfUrl?: string | null;
    status?: PublicationStatus;
  };
}): Promise<StaffMediaUnion> {
  const validId = validateMediaDocId(params.itemId);
  const normalizedClass =
    params.patch.className !== undefined
      ? normalizeRequiredMediaClassName(params.patch.className)
      : undefined;

  const db = getAdminFirestore();
  const docRef = getTypedCollection<MediaDocUnion>(params.collectionName).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new MediaDalError("NOT_FOUND", "Record not found.");
    }

    if (params.callerRole === "FACULTY" && existing.facultyUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new MediaDalError("NOT_FOUND", "Record not found.");
      }
      throw new MediaDalError("FORBIDDEN", "You can only update records you created.");
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (normalizedClass !== undefined) updatePayload.className = normalizedClass;
    if (params.patch.subject !== undefined) updatePayload.subject = params.patch.subject;
    if (params.patch.title !== undefined) updatePayload.title = params.patch.title;
    if (params.patch.description !== undefined) updatePayload.description = params.patch.description;
    if (params.patch.status !== undefined) updatePayload.status = params.patch.status;

    if (params.collectionName === COLLECTIONS.STUDY_MATERIALS) {
      if (params.patch.fileUrl !== undefined) updatePayload.fileUrl = params.patch.fileUrl;
      if (params.patch.fileName !== undefined) updatePayload.fileName = params.patch.fileName;
    } else {
      if (params.patch.videoId !== undefined) {
        updatePayload.videoId = params.patch.videoId;
        updatePayload.videoUrl = params.patch.videoId;
      }
      if (params.patch.pdfUrl !== undefined) updatePayload.pdfUrl = params.patch.pdfUrl;
    }

    tx.update(docRef, updatePayload);
  });

  const updated = await docRef.get();
  const serialized = serializeDoc(updated);
  if (!serialized) {
    throw new MediaDalError("NOT_FOUND", "Record not found.");
  }
  return projectMediaRecord(params.collectionName, serialized, true) as StaffMediaUnion;
}

/**
 * Deletes a study material or video inside a transaction after enforcing Admin or Faculty ownership.
 */
export async function deleteMediaItemByStaff(params: {
  collectionName: MediaCollection;
  itemId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
}): Promise<void> {
  const validId = validateMediaDocId(params.itemId);
  const db = getAdminFirestore();
  const docRef = getTypedCollection<MediaDocUnion>(params.collectionName).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new MediaDalError("NOT_FOUND", "Record not found.");
    }

    if (params.callerRole === "FACULTY" && existing.facultyUid !== params.callerUid) {
      if (existing.status !== "PUBLISHED") {
        throw new MediaDalError("NOT_FOUND", "Record not found.");
      }
      throw new MediaDalError("FORBIDDEN", "You can only delete records you created.");
    }

    tx.delete(docRef);
  });
}

export type AttendanceDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN";

export class AttendanceDalError extends Error {
  readonly code: AttendanceDalErrorCode;

  constructor(code: AttendanceDalErrorCode, message: string) {
    super(message);
    this.name = "AttendanceDalError";
    this.code = code;
  }
}

export interface StudentAttendanceRecord {
  id: string;
  studentUid: string | null;
  studentId: string;
  studentName: string;
  className: string;
  rollNumber: string | null;
  date: string;
  dateKey: string;
  status: AttendanceStatus;
  remarks: string | null;
  markedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffAttendanceRecord extends StudentAttendanceRecord {
  markedByUid: string;
}

export function parseAttendanceDateKey(
  rawDate: string
): { dateKey: string; timestamp: Timestamp } | null {
  return parseStrictIsoDateOnly(rawDate);
}

function toStudentAttendanceRecord(doc: WithId<AttendanceDoc>): StudentAttendanceRecord {
  return {
    id: doc.id,
    studentUid: doc.studentUid ?? null,
    studentId: doc.studentId,
    studentName: doc.studentName,
    className: doc.className,
    rollNumber: doc.rollNumber ?? null,
    date: doc.date,
    dateKey: doc.dateKey,
    status: doc.status,
    remarks: doc.remarks ?? null,
    markedByName: doc.markedByName ?? "Faculty Member",
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffAttendanceRecord(doc: WithId<AttendanceDoc>): StaffAttendanceRecord {
  return {
    ...toStudentAttendanceRecord(doc),
    markedByUid: doc.markedByUid,
  };
}

function validateAttendanceDocId(rawId: string, label = "attendance ID"): string {
  try {
    return assertValidFirestoreDocId(rawId, label);
  } catch (err) {
    throw new AttendanceDalError(
      "INVALID_INPUT",
      err instanceof Error ? err.message : `Invalid ${label}.`
    );
  }
}

function normalizeRequiredAttendanceClass(rawClassName: string): string {
  const normalized = normalizeClassName(rawClassName);
  if (!ALLOWED_CLASS_SET.has(normalized)) {
    throw new AttendanceDalError(
      "INVALID_INPUT",
      "Class must be one of V, VI, VII, VIII, IX, or X."
    );
  }
  return normalized;
}

/**
 * Resolves the normalized list of classes a Faculty user is authorized to manage.
 * Fails closed (`[]`) when `assignedClasses` is unset or empty.
 */
export async function getFacultyAuthorizedClasses(facultyUid: string): Promise<string[]> {
  const userDoc = await getDocById<UserDoc>(COLLECTIONS.USERS, facultyUid);
  if (
    !userDoc ||
    userDoc.role !== "FACULTY" ||
    userDoc.approvalStatus !== "APPROVED" ||
    userDoc.accountStatus !== "ACTIVE"
  ) {
    throw new AttendanceDalError("FORBIDDEN", "Caller is not an active approved faculty member.");
  }

  if (!Array.isArray(userDoc.assignedClasses)) {
    return [];
  }

  const normalized = userDoc.assignedClasses
    .map((c) => normalizeClassName(c))
    .filter((c) => ALLOWED_CLASS_SET.has(c));

  return Array.from(new Set(normalized));
}

async function assertStaffClassAuthorization(
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">,
  callerUid: string,
  targetClass: string
): Promise<string> {
  const normalizedTarget = normalizeRequiredAttendanceClass(targetClass);
  if (callerRole === "ADMIN") {
    return normalizedTarget;
  }

  const authorizedClasses = await getFacultyAuthorizedClasses(callerUid);
  if (!authorizedClasses.includes(normalizedTarget)) {
    throw new AttendanceDalError(
      "FORBIDDEN",
      "You are not authorized to access or mark attendance for this class."
    );
  }
  return normalizedTarget;
}

/**
 * Lists attendance records with strict role, class-authorization, and ownership filtering.
 */
export async function listAttendanceForCaller(params: {
  callerRole: UserRole;
  callerUid: string;
  callerUsername: string;
  callerClassName: string | null;
  className?: string;
  date?: string;
  studentUid?: string;
  studentId?: string;
  status?: AttendanceStatus;
  markedByUid?: string;
  limit?: number;
  cursorId?: string;
}): Promise<{
  records: Array<StudentAttendanceRecord | StaffAttendanceRecord>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { callerRole, callerUid } = params;
  if (!callerUid || !callerUid.trim()) {
    throw new AttendanceDalError("FORBIDDEN", "Authenticated session UID is required.");
  }
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 50);
  const col = getTypedCollection<AttendanceDoc>(COLLECTIONS.ATTENDANCE);

  let dateKeyFilter: string | undefined;
  if (params.date !== undefined) {
    const parsed = parseAttendanceDateKey(params.date);
    if (!parsed) {
      throw new AttendanceDalError("INVALID_INPUT", "Invalid date filter. Expected YYYY-MM-DD.");
    }
    dateKeyFilter = parsed.dateKey;
  }

  let effectiveClassFilter: string | undefined;
  let effectiveStudentUidFilter = params.studentUid?.trim() || undefined;
  let effectiveStudentIdFilter = params.studentId?.trim()
    ? normalizeUsername(params.studentId)
    : undefined;
  const effectiveMarkedByFilter = params.markedByUid?.trim() || undefined;

  if (callerRole === "STUDENT") {
    if (effectiveStudentUidFilter && effectiveStudentUidFilter !== callerUid) {
      throw new AttendanceDalError(
        "FORBIDDEN",
        "Students may only view their own attendance records."
      );
    }
    if (effectiveStudentIdFilter && effectiveStudentIdFilter !== normalizeUsername(params.callerUsername)) {
      throw new AttendanceDalError(
        "FORBIDDEN",
        "Students may only view their own attendance records."
      );
    }
    if (params.className) {
      const requestedClass = normalizeRequiredAttendanceClass(params.className);
      const callerNormClass = normalizeClassName(params.callerClassName);
      if (!callerNormClass || requestedClass !== callerNormClass) {
        throw new AttendanceDalError(
          "FORBIDDEN",
          "Students may only view attendance for their own class."
        );
      }
    }
    if (effectiveMarkedByFilter) {
      throw new AttendanceDalError("FORBIDDEN", "Insufficient permissions for markedByUid filter.");
    }

    effectiveStudentUidFilter = callerUid;
    effectiveStudentIdFilter = undefined;
  } else if (callerRole === "FACULTY") {
    const authorizedClasses = await getFacultyAuthorizedClasses(callerUid);
    if (authorizedClasses.length === 0) {
      throw new AttendanceDalError(
        "FORBIDDEN",
        "No classes are assigned to your faculty account for attendance."
      );
    }

    if (params.className !== undefined) {
      const requestedClass = normalizeRequiredAttendanceClass(params.className);
      if (!authorizedClasses.includes(requestedClass)) {
        throw new AttendanceDalError(
          "FORBIDDEN",
          "You are not authorized to view attendance for this class."
        );
      }
      effectiveClassFilter = requestedClass;
    } else if (authorizedClasses.length === 1) {
      effectiveClassFilter = authorizedClasses[0];
    } else {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Please specify a className within your authorized classes."
      );
    }
  } else if (callerRole === "ADMIN") {
    if (params.className !== undefined) {
      const cleaned = normalizeClassName(params.className);
      if (cleaned && cleaned !== "ALL") {
        effectiveClassFilter = normalizeRequiredAttendanceClass(cleaned);
      }
    }
  }

  let cursorSnap: DocumentSnapshot<AttendanceDoc> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = validateAttendanceDocId(params.cursorId, "pagination cursor");
    cursorSnap = await col.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new AttendanceDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      (callerRole === "STUDENT" && (!cursorData.studentUid || cursorData.studentUid !== callerUid)) ||
      (effectiveClassFilter && normalizeClassName(cursorData.className) !== effectiveClassFilter) ||
      (dateKeyFilter && cursorData.dateKey !== dateKeyFilter) ||
      (effectiveStudentUidFilter && cursorData.studentUid !== effectiveStudentUidFilter) ||
      (effectiveStudentIdFilter && normalizeUsername(cursorData.studentId) !== effectiveStudentIdFilter) ||
      (params.status && cursorData.status !== params.status) ||
      (effectiveMarkedByFilter && cursorData.markedByUid !== effectiveMarkedByFilter)
    ) {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active attendance filters."
      );
    }
  }

  let query: Query<AttendanceDoc> = col;
  if (effectiveClassFilter) query = query.where("className", "==", effectiveClassFilter);
  if (dateKeyFilter) query = query.where("dateKey", "==", dateKeyFilter);
  if (effectiveStudentUidFilter) query = query.where("studentUid", "==", effectiveStudentUidFilter);
  if (effectiveStudentIdFilter) query = query.where("studentId", "==", effectiveStudentIdFilter);
  if (params.status) query = query.where("status", "==", params.status);
  if (effectiveMarkedByFilter) query = query.where("markedByUid", "==", effectiveMarkedByFilter);

  if (dateKeyFilter) {
    query = query.orderBy("studentName", "asc").orderBy(FieldPath.documentId(), "asc");
  } else {
    query = query.orderBy("date", "desc").orderBy(FieldPath.documentId(), "desc");
  }

  if (cursorSnap) {
    query = query.startAfter(cursorSnap);
  }

  const fetched = await runSerializedQuery(query.limit(limit + 1));
  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";
  return {
    records: page.map((doc) =>
      isStaff ? toStaffAttendanceRecord(doc) : toStudentAttendanceRecord(doc)
    ),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single attendance record if accessible to caller; returns `NOT_FOUND` for hidden records.
 */
export async function getAttendanceByIdForCaller(params: {
  attendanceId: string;
  callerRole: UserRole;
  callerUid: string;
}): Promise<StudentAttendanceRecord | StaffAttendanceRecord> {
  const validId = validateAttendanceDocId(params.attendanceId);
  const doc = await getDocById<AttendanceDoc>(COLLECTIONS.ATTENDANCE, validId);
  if (!doc) {
    throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
  }

  if (params.callerRole === "STUDENT") {
    if (!doc.studentUid || doc.studentUid !== params.callerUid) {
      throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
    }
    return toStudentAttendanceRecord(doc);
  }

  if (params.callerRole === "FACULTY") {
    const authorizedClasses = await getFacultyAuthorizedClasses(params.callerUid);
    if (!authorizedClasses.includes(normalizeClassName(doc.className))) {
      throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
    }
  }

  return toStaffAttendanceRecord(doc);
}

/**
 * Atomically resolves student identities from Firestore `users`, verifies class membership and ownership,
 * and marks/updates daily class attendance inside a transaction.
 */
export async function upsertAttendanceBatchForCaller(params: {
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  callerName: string;
  className: string;
  date: string;
  records: Array<{
    studentUid?: string;
    studentId?: string;
    status: AttendanceStatus;
    remarks?: string | null;
  }>;
}): Promise<{ savedCount: number; dateKey: string; className: string; records: StaffAttendanceRecord[] }> {
  const normalizedClass = await assertStaffClassAuthorization(
    params.callerRole,
    params.callerUid,
    params.className
  );

  const parsedDate = parseAttendanceDateKey(params.date);
  if (!parsedDate) {
    throw new AttendanceDalError("INVALID_INPUT", "Invalid attendance date. Expected YYYY-MM-DD.");
  }

  const db = getAdminFirestore();
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);
  const usernamesCol = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES);
  const attendanceCol = getTypedCollection<AttendanceDoc>(COLLECTIONS.ATTENDANCE);

  // Resolve each target student strictly from live Firestore `users` and `usernames`.
  interface ResolvedAttendanceTarget {
    user: WithId<UserDoc>;
    status: AttendanceStatus;
    remarks: string | null;
    docRef: ReturnType<CollectionReference<AttendanceDoc>["doc"]>;
  }

  const resolvedTargets: ResolvedAttendanceTarget[] = [];
  const seenUids = new Set<string>();

  for (const item of params.records) {
    let targetUid = item.studentUid?.trim() || null;

    if (!targetUid && item.studentId?.trim()) {
      const mappingSnap = await usernamesCol.doc(normalizeUsername(item.studentId)).get();
      const mapping = mappingSnap.exists ? mappingSnap.data() : null;
      if (!mapping) {
        throw new AttendanceDalError(
          "INVALID_INPUT",
          `Student account not found for identifier '${item.studentId.trim()}'.`
        );
      }
      targetUid = mapping.uid;
    } else if (targetUid && item.studentId?.trim()) {
      const mappingSnap = await usernamesCol.doc(normalizeUsername(item.studentId)).get();
      const mapping = mappingSnap.exists ? mappingSnap.data() : null;
      if (!mapping || mapping.uid !== targetUid) {
        throw new AttendanceDalError(
          "INVALID_INPUT",
          "Provided studentUid and studentId do not match the same student account."
        );
      }
    }

    if (!targetUid) {
      throw new AttendanceDalError("INVALID_INPUT", "Each record requires studentUid or studentId.");
    }

    if (seenUids.has(targetUid)) {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Duplicate student entries are not allowed in the same attendance batch."
      );
    }
    seenUids.add(targetUid);

    const studentUser = await getDocById<UserDoc>(COLLECTIONS.USERS, targetUid);
    if (
      !studentUser ||
      studentUser.role !== "STUDENT" ||
      studentUser.approvalStatus !== "APPROVED" ||
      studentUser.accountStatus !== "ACTIVE"
    ) {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Attendance can only be marked for approved, active student accounts."
      );
    }

    if (normalizeClassName(studentUser.className) !== normalizedClass) {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        `Student '${studentUser.username}' belongs to Class ${studentUser.className || "Unassigned"}, not Class ${normalizedClass}.`
      );
    }

    const safeUid = studentUser.uid.replace(/[^a-zA-Z0-9_-]/g, "_");
    const docId = `${normalizedClass}_${parsedDate.dateKey}_${safeUid}`;
    resolvedTargets.push({
      user: studentUser,
      status: item.status,
      remarks: item.remarks ?? null,
      docRef: attendanceCol.doc(docId),
    });
  }

  // Re-verify live student states and existing ownership inside an atomic transaction.
  await db.runTransaction(async (tx) => {
    const userRefs = resolvedTargets.map((t) => usersCol.doc(t.user.uid));
    const attendanceRefs = resolvedTargets.map((t) => t.docRef);

    const [liveUserSnaps, existingAttSnaps] = await Promise.all([
      tx.getAll(...userRefs),
      tx.getAll(...attendanceRefs),
    ]);

    const now = FieldValue.serverTimestamp();

    for (let i = 0; i < resolvedTargets.length; i += 1) {
      const target = resolvedTargets[i];
      const liveUser = liveUserSnaps[i].exists ? liveUserSnaps[i].data() : null;
      if (
        !liveUser ||
        liveUser.role !== "STUDENT" ||
        liveUser.approvalStatus !== "APPROVED" ||
        liveUser.accountStatus !== "ACTIVE" ||
        normalizeClassName(liveUser.className) !== normalizedClass
      ) {
        throw new AttendanceDalError(
          "INVALID_INPUT",
          "One or more student profiles changed or are ineligible for this class."
        );
      }

      const existingSnap = existingAttSnaps[i];
      const existingData = existingSnap.exists ? existingSnap.data() : null;

      if (
        existingData &&
        params.callerRole === "FACULTY" &&
        existingData.markedByUid !== params.callerUid
      ) {
        throw new AttendanceDalError(
          "FORBIDDEN",
          "Cannot modify existing attendance records marked by another faculty member."
        );
      }

      tx.set(target.docRef, {
        studentUid: liveUser.uid,
        studentId: liveUser.username,
        studentName: liveUser.name,
        className: normalizedClass,
        rollNumber: liveUser.rollNumber ?? null,
        date: parsedDate.timestamp,
        dateKey: parsedDate.dateKey,
        status: target.status,
        remarks: target.remarks,
        markedByUid: params.callerUid,
        markedByName: params.callerName,
        createdAt: existingData?.createdAt ?? now,
        updatedAt: now,
      } as unknown as AttendanceDoc);
    }
  });

  const savedSnaps = await db.getAll(...resolvedTargets.map((t) => t.docRef));
  const savedRecords: StaffAttendanceRecord[] = [];
  for (const snap of savedSnaps) {
    const serialized = serializeDoc(snap as DocumentSnapshot<AttendanceDoc>);
    if (serialized) {
      savedRecords.push(toStaffAttendanceRecord(serialized));
    }
  }

  return {
    savedCount: savedRecords.length,
    dateKey: parsedDate.dateKey,
    className: normalizedClass,
    records: savedRecords,
  };
}

/**
 * Updates a single attendance record inside a transaction after checking class authorization and ownership.
 */
export async function updateAttendanceByStaff(params: {
  attendanceId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  patch: {
    status?: AttendanceStatus;
    remarks?: string | null;
  };
}): Promise<StaffAttendanceRecord> {
  const validId = validateAttendanceDocId(params.attendanceId);
  const authorizedClasses =
    params.callerRole === "FACULTY" ? await getFacultyAuthorizedClasses(params.callerUid) : null;

  const db = getAdminFirestore();
  const docRef = getTypedCollection<AttendanceDoc>(COLLECTIONS.ATTENDANCE).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
    }

    if (params.callerRole === "FACULTY") {
      if (!authorizedClasses?.includes(normalizeClassName(existing.className))) {
        throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
      }
      if (existing.markedByUid !== params.callerUid) {
        throw new AttendanceDalError(
          "FORBIDDEN",
          "You can only modify attendance records you marked."
        );
      }
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.patch.status !== undefined) updatePayload.status = params.patch.status;
    if (params.patch.remarks !== undefined) updatePayload.remarks = params.patch.remarks;

    tx.update(docRef, updatePayload);
  });

  const updated = await docRef.get();
  const serialized = serializeDoc(updated);
  if (!serialized) {
    throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
  }
  return toStaffAttendanceRecord(serialized);
}

/**
 * Deletes a single attendance record inside a transaction after checking class authorization and ownership.
 */
export async function deleteAttendanceByStaff(params: {
  attendanceId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
}): Promise<void> {
  const validId = validateAttendanceDocId(params.attendanceId);
  const authorizedClasses =
    params.callerRole === "FACULTY" ? await getFacultyAuthorizedClasses(params.callerUid) : null;

  const db = getAdminFirestore();
  const docRef = getTypedCollection<AttendanceDoc>(COLLECTIONS.ATTENDANCE).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
    }

    if (params.callerRole === "FACULTY") {
      if (!authorizedClasses?.includes(normalizeClassName(existing.className))) {
        throw new AttendanceDalError("NOT_FOUND", "Attendance record not found.");
      }
      if (existing.markedByUid !== params.callerUid) {
        throw new AttendanceDalError(
          "FORBIDDEN",
          "You can only delete attendance records you marked."
        );
      }
    }

    tx.delete(docRef);
  });
}

export interface StudentRosterEntry {
  studentUid: string;
  studentName: string;
  className: string;
  rollNumber: string | null;
}

/**
 * Lists approved, active students for Admin or class-authorized Faculty with strict minimal field projection
 * (`studentUid`, `studentName`, `className`, `rollNumber`) and bounded pagination (`default 30, max 50`).
 */
export async function listStudentRosterForCaller(params: {
  callerRole: UserRole;
  callerUid: string;
  className?: string;
  limit?: number;
  cursorUid?: string;
}): Promise<{
  students: StudentRosterEntry[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { callerRole, callerUid } = params;
  if (callerRole !== "ADMIN" && callerRole !== "FACULTY") {
    throw new AttendanceDalError(
      "FORBIDDEN",
      "Only approved administrators and faculty may access student rosters."
    );
  }

  let effectiveClassFilter: string | undefined;
  let authorizedClasses: string[] = [];

  if (callerRole === "FACULTY") {
    authorizedClasses = await getFacultyAuthorizedClasses(callerUid);
    if (authorizedClasses.length === 0) {
      throw new AttendanceDalError(
        "FORBIDDEN",
        "No classes are assigned to your faculty account."
      );
    }

    if (params.className !== undefined) {
      const requestedClass = normalizeRequiredAttendanceClass(params.className);
      if (!authorizedClasses.includes(requestedClass)) {
        throw new AttendanceDalError(
          "FORBIDDEN",
          "You are not authorized to access the student roster for this class."
        );
      }
      effectiveClassFilter = requestedClass;
    } else if (authorizedClasses.length === 1) {
      effectiveClassFilter = authorizedClasses[0];
    } else {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Please specify a className within your authorized classes."
      );
    }
  } else if (params.className !== undefined) {
    const cleaned = normalizeClassName(params.className);
    if (cleaned && cleaned !== "ALL") {
      effectiveClassFilter = normalizeRequiredAttendanceClass(cleaned);
    }
  }

  const limit = Math.min(Math.max(params.limit ?? 30, 1), 50);
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);

  let cursorSnap: DocumentSnapshot<UserDoc> | null = null;
  if (params.cursorUid !== undefined) {
    const validCursorUid = validateAttendanceDocId(params.cursorUid, "pagination cursor");
    cursorSnap = await usersCol.doc(validCursorUid).get();
    if (!cursorSnap.exists) {
      throw new AttendanceDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      cursorData.role !== "STUDENT" ||
      cursorData.approvalStatus !== "APPROVED" ||
      cursorData.accountStatus !== "ACTIVE" ||
      (effectiveClassFilter && normalizeClassName(cursorData.className) !== effectiveClassFilter)
    ) {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active student roster filters."
      );
    }
  }

  let query: Query<UserDoc> = usersCol
    .where("role", "==", "STUDENT")
    .where("approvalStatus", "==", "APPROVED")
    .where("accountStatus", "==", "ACTIVE");

  if (effectiveClassFilter) {
    query = query.where("className", "==", effectiveClassFilter);
  }

  query = query.orderBy("name", "asc").orderBy(FieldPath.documentId(), "asc");
  if (cursorSnap) {
    query = query.startAfter(cursorSnap);
  }

  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const pageDocs = hasMore ? snapshot.docs.slice(0, limit) : snapshot.docs;

  const students: StudentRosterEntry[] = pageDocs.map((docSnap) => {
    const data = docSnap.data();
    return {
      studentUid: data.uid || docSnap.id,
      studentName: data.name,
      className: normalizeClassName(data.className) || "",
      rollNumber: data.rollNumber ?? null,
    };
  });

  const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;
  return { students, nextCursor, hasMore };
}

/**
 * Admin-only transactional update of `assignedClasses` on an approved, active FACULTY user document.
 * Preserves all existing user fields and never modifies `role`, `approvalStatus`, or `accountStatus`.
 */
export async function assignFacultyClassesByAdmin(params: {
  adminUid: string;
  targetUid: string;
  assignedClasses: string[];
}): Promise<{
  uid: string;
  assignedClasses: string[];
  updatedByUid: string;
  updatedAt: string | null;
}> {
  const adminUid = params.adminUid.trim();
  const targetUid = params.targetUid.trim();

  if (!adminUid || !targetUid) {
    throw new AttendanceDalError("INVALID_INPUT", "Both adminUid and targetUid are required.");
  }
  if (adminUid === targetUid) {
    throw new AttendanceDalError(
      "FORBIDDEN",
      "Administrators cannot modify their own class assignments through this endpoint."
    );
  }

  const normalizedClasses: string[] = [];
  const seen = new Set<string>();
  for (const rawClass of params.assignedClasses) {
    const normalized = normalizeRequiredAttendanceClass(rawClass);
    if (seen.has(normalized)) {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        `Duplicate class '${normalized}' is not allowed in assignedClasses.`
      );
    }
    seen.add(normalized);
    normalizedClasses.push(normalized);
  }

  const db = getAdminFirestore();
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);
  const adminRef = usersCol.doc(adminUid);
  const targetRef = usersCol.doc(targetUid);

  await db.runTransaction(async (tx) => {
    const [adminSnap, targetSnap] = await Promise.all([tx.get(adminRef), tx.get(targetRef)]);

    const liveAdmin = adminSnap.exists ? adminSnap.data() : null;
    if (
      !liveAdmin ||
      liveAdmin.role !== "ADMIN" ||
      liveAdmin.approvalStatus !== "APPROVED" ||
      liveAdmin.accountStatus !== "ACTIVE"
    ) {
      throw new AttendanceDalError("FORBIDDEN", "Caller is not an active approved administrator.");
    }

    const liveTarget = targetSnap.exists ? targetSnap.data() : null;
    if (!liveTarget) {
      throw new AttendanceDalError("NOT_FOUND", "Target user profile not found.");
    }

    if (liveTarget.role !== "FACULTY") {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Class assignments can only be set for FACULTY accounts."
      );
    }

    if (liveTarget.approvalStatus !== "APPROVED" || liveTarget.accountStatus !== "ACTIVE") {
      throw new AttendanceDalError(
        "INVALID_INPUT",
        "Target faculty account must be APPROVED and ACTIVE before assigning classes."
      );
    }

    tx.update(targetRef, {
      assignedClasses: normalizedClasses,
      updatedByUid: adminUid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  const updatedSnap = await targetRef.get();
  const updatedData = updatedSnap.data();
  return {
    uid: targetUid,
    assignedClasses: Array.isArray(updatedData?.assignedClasses)
      ? updatedData.assignedClasses
      : normalizedClasses,
    updatedByUid: adminUid,
    updatedAt: toIsoStringOrNull(updatedData?.updatedAt),
  };
}

export type ResultDalErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT";

export class ResultDalError extends Error {
  readonly code: ResultDalErrorCode;

  constructor(code: ResultDalErrorCode, message: string) {
    super(message);
    this.name = "ResultDalError";
    this.code = code;
  }
}

export const SUBJECTS_V_TO_VIII = [
  "Bengali",
  "English",
  "Mathematics",
  "History",
  "Geography",
  "Physical Science",
  "Life Science",
  "EVS",
  "Work Education",
  "Physical Education",
] as const;

export const SUBJECTS_IX_TO_X = [
  "Bengali",
  "English",
  "Mathematics",
  "Physical Science",
  "Life Science",
  "History",
  "Geography",
  "Computer Application",
  "Physical Education",
  "Work Education",
] as const;

export const ALL_OFFICIAL_RESULT_SUBJECTS: readonly string[] = Array.from(
  new Set([...SUBJECTS_V_TO_VIII, ...SUBJECTS_IX_TO_X])
);

export function getOfficialSubjectsForClass(className: string): readonly string[] {
  const normalized = normalizeClassName(className);
  return normalized === "IX" || normalized === "X" ? SUBJECTS_IX_TO_X : SUBJECTS_V_TO_VIII;
}

export interface SubjectMarkInputItem {
  subject: string;
  obtainedMarks: number;
  maxMarks: number;
}

export interface StudentResultRecord {
  id: string;
  studentUid: string;
  studentUsername: string;
  studentName: string;
  className: string;
  rollNumber: string | null;
  examType: string;
  academicSession: string;
  subjectMarks: Record<string, number>;
  subjectMaxMarks: Record<string, number>;
  totalMarks: number;
  maxMarks: number;
  percentage: number;
  grade: string | null;
  status: ResultStatus | null;
  remarks: string | null;
  enteredByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StaffResultRecord extends StudentResultRecord {
  enteredByUid: string;
}

function toStudentResultRecord(doc: WithId<ResultDoc>): StudentResultRecord {
  return {
    id: doc.id,
    studentUid: doc.studentUid,
    studentUsername: doc.studentUsername,
    studentName: doc.studentName,
    className: doc.className,
    rollNumber: doc.rollNumber ?? null,
    examType: doc.examType,
    academicSession: doc.academicSession,
    subjectMarks: doc.subjectMarks,
    subjectMaxMarks: doc.subjectMaxMarks ?? {},
    totalMarks: doc.totalMarks,
    maxMarks: doc.maxMarks,
    percentage: doc.percentage,
    grade: doc.grade ?? null,
    status: doc.status ?? null,
    remarks: doc.remarks ?? null,
    enteredByName: doc.enteredByName ?? "Faculty Member",
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toStaffResultRecord(doc: WithId<ResultDoc>): StaffResultRecord {
  return {
    ...toStudentResultRecord(doc),
    enteredByUid: doc.enteredByUid,
  };
}

function validateResultDocId(rawId: string, label = "result ID"): string {
  try {
    return assertValidFirestoreDocId(rawId, label);
  } catch (err) {
    throw new ResultDalError(
      "INVALID_INPUT",
      err instanceof Error ? err.message : `Invalid ${label}.`
    );
  }
}

function normalizeRequiredResultClass(rawClassName: string): string {
  const normalized = normalizeClassName(rawClassName);
  if (!ALLOWED_CLASS_SET.has(normalized)) {
    throw new ResultDalError("INVALID_INPUT", "Class must be one of V, VI, VII, VIII, IX, or X.");
  }
  return normalized;
}

export function normalizeExamTypeLabel(rawExamType: string): string {
  return rawExamType.trim().replace(/\s+/g, " ");
}

export function parseAcademicSessionLabel(rawSession?: string | null): string | null {
  if (typeof rawSession !== "string") return null;
  const trimmed = rawSession.trim();
  if (!trimmed) return null;

  const singleYearMatch = /^(\d{4})$/.exec(trimmed);
  if (singleYearMatch) {
    const year = Number(singleYearMatch[1]);
    return year >= 2000 && year <= 2100 ? trimmed : null;
  }

  const rangeMatch = /^(\d{4})-(\d{2}|\d{4})$/.exec(trimmed);
  if (!rangeMatch) return null;

  const startYear = Number(rangeMatch[1]);
  if (startYear < 2000 || startYear > 2100) return null;

  const endPart = rangeMatch[2];
  if (endPart.length === 4) {
    const endYear = Number(endPart);
    return endYear === startYear + 1 ? trimmed : null;
  }

  const endTwoDigits = Number(endPart);
  return endTwoDigits === (startYear + 1) % 100 ? trimmed : null;
}

export function normalizeAcademicSessionLabel(rawSession?: string | null): string {
  const parsed = parseAcademicSessionLabel(rawSession);
  if (!parsed) {
    throw new ResultDalError(
      "INVALID_INPUT",
      "academicSession is required and must use YYYY, YYYY-YYYY, or YYYY-YY format (consecutive years between 2000 and 2100)."
    );
  }
  return parsed;
}

function buildResultDocId(params: {
  className: string;
  academicSession: string;
  examType: string;
  studentUid: string;
}): string {
  const safeSession = params.academicSession.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  const safeExamSlug = params.examType
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  const examHash = createHash("sha256")
    .update(`${params.academicSession.toLowerCase()}|${params.examType.toLowerCase()}`)
    .digest("hex")
    .slice(0, 8);
  const safeUid = params.studentUid.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${params.className}_${safeSession}_${safeExamSlug}_${examHash}_${safeUid}`;
}

/**
 * Validates subject marks strictly against the class's official curriculum and computes
 * `totalMarks`, `maxMarks`, and `percentage` server-side.
 */
export function validateAndComputeResultMarks(
  className: string,
  entries: SubjectMarkInputItem[]
): {
  subjectMarks: Record<string, number>;
  subjectMaxMarks: Record<string, number>;
  totalMarks: number;
  maxMarks: number;
  percentage: number;
} {
  const officialSubjects = getOfficialSubjectsForClass(className);
  const officialSet: ReadonlySet<string> = new Set(officialSubjects);

  const subjectMarks: Record<string, number> = {};
  const subjectMaxMarks: Record<string, number> = {};
  const seen = new Set<string>();

  let sumObtained = 0;
  let sumMax = 0;

  for (const item of entries) {
    const subjectName = item.subject.trim();
    if (!officialSet.has(subjectName)) {
      throw new ResultDalError(
        "INVALID_INPUT",
        `Subject '${subjectName}' is not part of Class ${className} curriculum.`
      );
    }
    if (seen.has(subjectName)) {
      throw new ResultDalError(
        "INVALID_INPUT",
        `Duplicate marks entry for subject '${subjectName}'.`
      );
    }
    seen.add(subjectName);

    if (!Number.isFinite(item.maxMarks) || item.maxMarks <= 0 || item.maxMarks > 1000) {
      throw new ResultDalError(
        "INVALID_INPUT",
        `Maximum marks for '${subjectName}' must be a positive number up to 1000.`
      );
    }
    if (!Number.isFinite(item.obtainedMarks) || item.obtainedMarks < 0) {
      throw new ResultDalError(
        "INVALID_INPUT",
        `Obtained marks for '${subjectName}' must be non-negative.`
      );
    }
    if (item.obtainedMarks > item.maxMarks) {
      throw new ResultDalError(
        "INVALID_INPUT",
        `Obtained marks (${item.obtainedMarks}) for '${subjectName}' cannot exceed maximum marks (${item.maxMarks}).`
      );
    }

    const roundedObtained = Math.round(item.obtainedMarks * 100) / 100;
    const roundedMax = Math.round(item.maxMarks * 100) / 100;

    subjectMarks[subjectName] = roundedObtained;
    subjectMaxMarks[subjectName] = roundedMax;
    sumObtained += roundedObtained;
    sumMax += roundedMax;
  }

  const missingSubjects = officialSubjects.filter((sub) => !seen.has(sub));
  if (missingSubjects.length > 0) {
    throw new ResultDalError(
      "INVALID_INPUT",
      `Missing marks for required Class ${className} subject(s): ${missingSubjects.join(", ")}.`
    );
  }

  if (sumMax <= 0) {
    throw new ResultDalError("INVALID_INPUT", "Total maximum marks must be positive.");
  }

  const totalMarks = Math.round(sumObtained * 100) / 100;
  const maxMarks = Math.round(sumMax * 100) / 100;
  const percentage = Math.round((totalMarks / maxMarks) * 10000) / 100;

  return { subjectMarks, subjectMaxMarks, totalMarks, maxMarks, percentage };
}

async function assertStaffResultClassAuthorization(
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">,
  callerUid: string,
  targetClass: string
): Promise<string> {
  const normalizedTarget = normalizeRequiredResultClass(targetClass);
  if (callerRole === "ADMIN") {
    return normalizedTarget;
  }

  const authorizedClasses = await getFacultyAuthorizedClasses(callerUid).catch((err) => {
    if (err instanceof AttendanceDalError) {
      throw new ResultDalError(err.code, err.message);
    }
    throw err;
  });

  if (!authorizedClasses.includes(normalizedTarget)) {
    throw new ResultDalError(
      "FORBIDDEN",
      "You are not authorized to access or manage results for this class."
    );
  }
  return normalizedTarget;
}

/**
 * Lists examination results according to strict role, class, and ownership scope with pagination (`default 30, min 1, max 50`).
 */
export async function listResultsForCaller(params: {
  callerRole: UserRole;
  callerUid: string;
  callerUsername: string;
  callerClassName: string | null;
  callerRollNumber?: string | null;
  className?: string;
  examType?: string;
  academicSession?: string;
  subject?: string;
  studentUid?: string;
  studentUsername?: string;
  enteredByUid?: string;
  limit?: number;
  cursorId?: string;
}): Promise<{
  results: Array<StudentResultRecord | StaffResultRecord>;
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const { callerRole, callerUid } = params;
  if (!callerUid || !callerUid.trim()) {
    throw new ResultDalError("FORBIDDEN", "Authenticated session UID is required.");
  }

  const limit = Math.min(Math.max(params.limit ?? 30, 1), 50);
  const col = getTypedCollection<ResultDoc>(COLLECTIONS.RESULTS);

  const normalizedExam =
    params.examType && params.examType.trim().toUpperCase() !== "ALL"
      ? normalizeExamTypeLabel(params.examType)
      : undefined;

  const normalizedSession =
    params.academicSession !== undefined
      ? normalizeAcademicSessionLabel(params.academicSession)
      : undefined;

  const normalizedSubject =
    params.subject && params.subject.trim().toUpperCase() !== "ALL"
      ? params.subject.trim()
      : undefined;

  if (normalizedSubject && !ALL_OFFICIAL_RESULT_SUBJECTS.includes(normalizedSubject)) {
    throw new ResultDalError("INVALID_INPUT", `Unknown subject '${normalizedSubject}'.`);
  }

  let effectiveClassFilter: string | undefined;
  let effectiveClassInFilter: string[] | undefined;
  let effectiveStudentUidFilter = params.studentUid?.trim() || undefined;
  let effectiveStudentUsernameFilter = params.studentUsername?.trim()
    ? normalizeUsername(params.studentUsername)
    : undefined;
  let effectiveEnteredByFilter = params.enteredByUid?.trim() || undefined;

  if (callerRole === "STUDENT") {
    if (effectiveStudentUidFilter && effectiveStudentUidFilter !== callerUid) {
      throw new ResultDalError("FORBIDDEN", "Students may only view their own results.");
    }
    if (
      effectiveStudentUsernameFilter &&
      effectiveStudentUsernameFilter !== normalizeUsername(params.callerUsername)
    ) {
      throw new ResultDalError("FORBIDDEN", "Students may only view their own results.");
    }
    if (params.className) {
      const requestedClass = normalizeRequiredResultClass(params.className);
      const callerNormClass = normalizeClassName(params.callerClassName);
      if (!callerNormClass || requestedClass !== callerNormClass) {
        throw new ResultDalError("FORBIDDEN", "Students may only view results for their own class.");
      }
    }
    if (effectiveEnteredByFilter) {
      throw new ResultDalError("FORBIDDEN", "Insufficient permissions for enteredByUid filter.");
    }

    effectiveStudentUidFilter = callerUid;
    effectiveStudentUsernameFilter = undefined;
  } else if (callerRole === "FACULTY") {
    let authorizedClasses: string[];
    try {
      authorizedClasses = await getFacultyAuthorizedClasses(callerUid);
    } catch (err) {
      if (err instanceof AttendanceDalError) {
        throw new ResultDalError(err.code, err.message);
      }
      throw err;
    }

    if (authorizedClasses.length === 0) {
      throw new ResultDalError(
        "FORBIDDEN",
        "No classes are assigned to your faculty account."
      );
    }

    if (params.className !== undefined) {
      const requestedClass = normalizeRequiredResultClass(params.className);
      if (!authorizedClasses.includes(requestedClass)) {
        throw new ResultDalError(
          "FORBIDDEN",
          "You are not authorized to view results for this class."
        );
      }
      effectiveClassFilter = requestedClass;
    } else if (authorizedClasses.length === 1) {
      effectiveClassFilter = authorizedClasses[0];
    } else {
      throw new ResultDalError(
        "INVALID_INPUT",
        "Please specify a className within your authorized classes."
      );
    }

    if (effectiveEnteredByFilter && effectiveEnteredByFilter !== callerUid) {
      throw new ResultDalError(
        "FORBIDDEN",
        "Faculty may only view results they entered themselves."
      );
    }
    effectiveEnteredByFilter = callerUid;
  } else if (callerRole === "ADMIN") {
    if (params.className !== undefined) {
      const cleaned = normalizeClassName(params.className);
      if (cleaned && cleaned !== "ALL") {
        effectiveClassFilter = normalizeRequiredResultClass(cleaned);
      }
    }
  }

  if (normalizedSubject) {
    if (effectiveClassFilter) {
      if (!getOfficialSubjectsForClass(effectiveClassFilter).includes(normalizedSubject)) {
        throw new ResultDalError(
          "INVALID_INPUT",
          `Subject '${normalizedSubject}' is not taught in Class ${effectiveClassFilter}.`
        );
      }
    } else if (normalizedSubject === "EVS") {
      effectiveClassInFilter = ["V", "VI", "VII", "VIII"];
    } else if (normalizedSubject === "Computer Application") {
      effectiveClassInFilter = ["IX", "X"];
    }
  }

  let cursorSnap: DocumentSnapshot<ResultDoc> | null = null;
  if (params.cursorId !== undefined) {
    const validCursorId = validateResultDocId(params.cursorId, "pagination cursor");
    cursorSnap = await col.doc(validCursorId).get();
    if (!cursorSnap.exists) {
      throw new ResultDalError("INVALID_INPUT", "Invalid pagination cursor.");
    }
    const cursorData = cursorSnap.data();
    if (
      !cursorData ||
      (callerRole === "STUDENT" && (!cursorData.studentUid || cursorData.studentUid !== callerUid)) ||
      (callerRole === "FACULTY" && cursorData.enteredByUid !== callerUid) ||
      (effectiveClassFilter && normalizeClassName(cursorData.className) !== effectiveClassFilter) ||
      (effectiveClassInFilter &&
        !effectiveClassInFilter.includes(normalizeClassName(cursorData.className))) ||
      (normalizedExam && cursorData.examType !== normalizedExam) ||
      (normalizedSession && cursorData.academicSession !== normalizedSession) ||
      (effectiveStudentUidFilter && cursorData.studentUid !== effectiveStudentUidFilter) ||
      (effectiveStudentUsernameFilter &&
        normalizeUsername(cursorData.studentUsername) !== effectiveStudentUsernameFilter) ||
      (effectiveEnteredByFilter && cursorData.enteredByUid !== effectiveEnteredByFilter)
    ) {
      throw new ResultDalError(
        "INVALID_INPUT",
        "Pagination cursor does not match the active result filters."
      );
    }
  }

  let query: Query<ResultDoc> = col;
  if (effectiveClassFilter) {
    query = query.where("className", "==", effectiveClassFilter);
  } else if (effectiveClassInFilter) {
    query = query.where("className", "in", effectiveClassInFilter);
  }
  if (normalizedExam) query = query.where("examType", "==", normalizedExam);
  if (normalizedSession) query = query.where("academicSession", "==", normalizedSession);
  if (effectiveStudentUidFilter) query = query.where("studentUid", "==", effectiveStudentUidFilter);
  if (effectiveStudentUsernameFilter) {
    query = query.where("studentUsername", "==", effectiveStudentUsernameFilter);
  }
  if (effectiveEnteredByFilter) query = query.where("enteredByUid", "==", effectiveEnteredByFilter);

  query = query.orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");
  if (cursorSnap) {
    query = query.startAfter(cursorSnap);
  }

  const fetched = await runSerializedQuery(query.limit(limit + 1));
  const hasMore = fetched.length > limit;
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].id : null;

  const isStaff = callerRole === "ADMIN" || callerRole === "FACULTY";
  return {
    results: page.map((doc) => (isStaff ? toStaffResultRecord(doc) : toStudentResultRecord(doc))),
    nextCursor,
    hasMore,
  };
}

/**
 * Fetches a single result record if accessible to caller; returns `NOT_FOUND` for hidden records.
 */
export async function getResultByIdForCaller(params: {
  resultId: string;
  callerRole: UserRole;
  callerUid: string;
}): Promise<StudentResultRecord | StaffResultRecord> {
  const validId = validateResultDocId(params.resultId);
  const doc = await getDocById<ResultDoc>(COLLECTIONS.RESULTS, validId);
  if (!doc) {
    throw new ResultDalError("NOT_FOUND", "Result record not found.");
  }

  if (params.callerRole === "STUDENT") {
    if (!doc.studentUid || doc.studentUid !== params.callerUid) {
      throw new ResultDalError("NOT_FOUND", "Result record not found.");
    }
    return toStudentResultRecord(doc);
  }

  if (params.callerRole === "FACULTY") {
    let authorizedClasses: string[];
    try {
      authorizedClasses = await getFacultyAuthorizedClasses(params.callerUid);
    } catch (err) {
      if (err instanceof AttendanceDalError) {
        throw new ResultDalError(err.code, err.message);
      }
      throw err;
    }

    if (
      !authorizedClasses.includes(normalizeClassName(doc.className)) ||
      doc.enteredByUid !== params.callerUid
    ) {
      throw new ResultDalError("NOT_FOUND", "Result record not found.");
    }
  }

  return toStaffResultRecord(doc);
}

/**
 * Creates a result record inside a Firestore transaction, preventing duplicates per
 * `(studentUid, className, examType, academicSession)` and computing totals server-side.
 */
export async function createResultByStaff(params: {
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  callerName: string;
  studentUid?: string;
  studentUsername?: string;
  className: string;
  examType: string;
  academicSession: string;
  subjectEntries: SubjectMarkInputItem[];
  remarks: string | null;
  adminOverrideStatus?: ResultStatus | null;
  adminOverrideGrade?: string | null;
}): Promise<StaffResultRecord> {
  const normalizedClass = await assertStaffResultClassAuthorization(
    params.callerRole,
    params.callerUid,
    params.className
  );
  const examType = normalizeExamTypeLabel(params.examType);
  const academicSession = normalizeAcademicSessionLabel(params.academicSession);

  if (
    params.callerRole !== "ADMIN" &&
    (params.adminOverrideStatus !== undefined || params.adminOverrideGrade !== undefined)
  ) {
    throw new ResultDalError(
      "FORBIDDEN",
      "Only administrators may supply an explicit grade or PASS/FAIL override."
    );
  }

  const computed = validateAndComputeResultMarks(normalizedClass, params.subjectEntries);

  const db = getAdminFirestore();
  const usersCol = getTypedCollection<UserDoc>(COLLECTIONS.USERS);
  const usernamesCol = getTypedCollection<UsernameMappingDoc>(COLLECTIONS.USERNAMES);
  const resultsCol = getTypedCollection<ResultDoc>(COLLECTIONS.RESULTS);

  let targetUid = params.studentUid?.trim() || null;
  if (!targetUid && params.studentUsername?.trim()) {
    const mapSnap = await usernamesCol.doc(normalizeUsername(params.studentUsername)).get();
    const mapping = mapSnap.exists ? mapSnap.data() : null;
    if (!mapping) {
      throw new ResultDalError("INVALID_INPUT", "Student account not found for provided username.");
    }
    targetUid = mapping.uid;
  } else if (targetUid && params.studentUsername?.trim()) {
    const mapSnap = await usernamesCol.doc(normalizeUsername(params.studentUsername)).get();
    const mapping = mapSnap.exists ? mapSnap.data() : null;
    if (!mapping || mapping.uid !== targetUid) {
      throw new ResultDalError(
        "INVALID_INPUT",
        "Provided studentUid and studentUsername do not match the same account."
      );
    }
  }

  if (!targetUid) {
    throw new ResultDalError("INVALID_INPUT", "studentUid or studentUsername is required.");
  }

  const docId = buildResultDocId({
    className: normalizedClass,
    academicSession,
    examType,
    studentUid: targetUid,
  });

  const userRef = usersCol.doc(targetUid);
  const resultRef = resultsCol.doc(docId);

  await db.runTransaction(async (tx) => {
    const [studentSnap, existingResultSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(resultRef),
    ]);

    const liveStudent = studentSnap.exists ? studentSnap.data() : null;
    if (
      !liveStudent ||
      liveStudent.role !== "STUDENT" ||
      liveStudent.approvalStatus !== "APPROVED" ||
      liveStudent.accountStatus !== "ACTIVE"
    ) {
      throw new ResultDalError(
        "INVALID_INPUT",
        "Results can only be entered for approved, active student accounts."
      );
    }

    if (normalizeClassName(liveStudent.className) !== normalizedClass) {
      throw new ResultDalError(
        "INVALID_INPUT",
        `Student '${liveStudent.username}' belongs to Class ${liveStudent.className || "Unassigned"}, not Class ${normalizedClass}.`
      );
    }

    if (existingResultSnap.exists) {
      throw new ResultDalError(
        "CONFLICT",
        "A result record already exists for this student, class, examination, and academic session."
      );
    }

    const now = FieldValue.serverTimestamp();
    tx.set(resultRef, {
      studentUid: liveStudent.uid,
      studentUsername: liveStudent.username,
      studentName: liveStudent.name,
      className: normalizedClass,
      rollNumber: liveStudent.rollNumber ?? null,
      examType,
      academicSession,
      subjectMarks: computed.subjectMarks,
      subjectMaxMarks: computed.subjectMaxMarks,
      totalMarks: computed.totalMarks,
      maxMarks: computed.maxMarks,
      percentage: computed.percentage,
      grade: params.callerRole === "ADMIN" ? (params.adminOverrideGrade ?? null) : null,
      status: params.callerRole === "ADMIN" ? (params.adminOverrideStatus ?? null) : null,
      remarks: params.remarks,
      enteredByUid: params.callerUid,
      enteredByName: params.callerName,
      createdAt: now,
      updatedAt: now,
    } as unknown as ResultDoc);
  });

  const createdSnap = await resultRef.get();
  const serialized = serializeDoc(createdSnap);
  if (!serialized) {
    throw new Error("Created result record could not be reloaded.");
  }
  return toStaffResultRecord(serialized);
}

/**
 * Updates an existing result record inside a transaction after checking Admin or Faculty class/owner scope
 * and recomputing totals server-side.
 */
export async function updateResultByStaff(params: {
  resultId: string;
  callerRole: Extract<UserRole, "ADMIN" | "FACULTY">;
  callerUid: string;
  subjectEntries?: SubjectMarkInputItem[];
  remarks?: string | null;
  adminOverrideStatus?: ResultStatus | null;
  adminOverrideGrade?: string | null;
}): Promise<StaffResultRecord> {
  const validId = validateResultDocId(params.resultId);

  if (
    params.callerRole !== "ADMIN" &&
    (params.adminOverrideStatus !== undefined || params.adminOverrideGrade !== undefined)
  ) {
    throw new ResultDalError(
      "FORBIDDEN",
      "Only administrators may supply an explicit grade or PASS/FAIL override."
    );
  }

  let authorizedClasses: string[] | null = null;
  if (params.callerRole === "FACULTY") {
    try {
      authorizedClasses = await getFacultyAuthorizedClasses(params.callerUid);
    } catch (err) {
      if (err instanceof AttendanceDalError) {
        throw new ResultDalError(err.code, err.message);
      }
      throw err;
    }
  }

  const db = getAdminFirestore();
  const resultRef = getTypedCollection<ResultDoc>(COLLECTIONS.RESULTS).doc(validId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(resultRef);
    const existing = snap.exists ? snap.data() : null;
    if (!existing) {
      throw new ResultDalError("NOT_FOUND", "Result record not found.");
    }

    if (params.callerRole === "FACULTY") {
      if (!authorizedClasses?.includes(normalizeClassName(existing.className))) {
        throw new ResultDalError("NOT_FOUND", "Result record not found.");
      }
      if (existing.enteredByUid !== params.callerUid) {
        throw new ResultDalError(
          "FORBIDDEN",
          "You can only modify results you entered."
        );
      }
    }

    const updatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (params.subjectEntries !== undefined) {
      const computed = validateAndComputeResultMarks(existing.className, params.subjectEntries);
      updatePayload.subjectMarks = computed.subjectMarks;
      updatePayload.subjectMaxMarks = computed.subjectMaxMarks;
      updatePayload.totalMarks = computed.totalMarks;
      updatePayload.maxMarks = computed.maxMarks;
      updatePayload.percentage = computed.percentage;
    }

    if (params.remarks !== undefined) {
      updatePayload.remarks = params.remarks;
    }

    if (params.callerRole === "ADMIN") {
      if (params.adminOverrideStatus !== undefined) {
        updatePayload.status = params.adminOverrideStatus;
      }
      if (params.adminOverrideGrade !== undefined) {
        updatePayload.grade = params.adminOverrideGrade;
      }
    }

    tx.update(resultRef, updatePayload);
  });

  const updatedSnap = await resultRef.get();
  const serialized = serializeDoc(updatedSnap);
  if (!serialized) {
    throw new ResultDalError("NOT_FOUND", "Result record not found.");
  }
  return toStaffResultRecord(serialized);
}

/**
 * Admin-only transactional deletion of an examination result record.
 */
export async function deleteResultByAdmin(params: {
  resultId: string;
  adminUid: string;
}): Promise<void> {
  const validId = validateResultDocId(params.resultId);
  const db = getAdminFirestore();
  const adminRef = getTypedCollection<UserDoc>(COLLECTIONS.USERS).doc(params.adminUid);
  const resultRef = getTypedCollection<ResultDoc>(COLLECTIONS.RESULTS).doc(validId);

  await db.runTransaction(async (tx) => {
    const [adminSnap, resultSnap] = await Promise.all([tx.get(adminRef), tx.get(resultRef)]);
    const liveAdmin = adminSnap.exists ? adminSnap.data() : null;
    if (
      !liveAdmin ||
      liveAdmin.role !== "ADMIN" ||
      liveAdmin.approvalStatus !== "APPROVED" ||
      liveAdmin.accountStatus !== "ACTIVE"
    ) {
      throw new ResultDalError("FORBIDDEN", "Only active approved administrators may delete results.");
    }

    if (!resultSnap.exists) {
      throw new ResultDalError("NOT_FOUND", "Result record not found.");
    }

    tx.delete(resultRef);
  });
}
