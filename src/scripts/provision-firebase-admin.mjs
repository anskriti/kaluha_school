/**
 * Backend-only Firebase Admin SDK provisioning CLI for school Administrator accounts.
 * Never exposed via HTTP or public routes; requires service-account credentials in .env.local.
 *
 * Usage (PowerShell):
 *   $env:ADMIN_USERNAME="school_admin"
 *   $env:ADMIN_EMAIL="admin@example.edu.in"
 *   $env:ADMIN_NAME="Headmaster / Administrator"
 *   $env:ADMIN_MOBILE="9876543210"
 *   $env:ADMIN_PASSWORD="<12+ char strong password>"
 *   node src/scripts/provision-firebase-admin.mjs --confirm
 */

import nextEnv from "@next/env";
const { loadEnvConfig } = nextEnv;
import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

if (typeof window !== "undefined") {
  throw new Error("Admin provisioning script can only run in a backend Node.js process.");
}

function printUsage() {
  console.log(`Backend-only Firebase Admin Provisioning CLI
Required environment variables:
  ADMIN_USERNAME   3-32 lowercase letters, numbers, or underscores
  ADMIN_EMAIL      Valid administrator email address
  ADMIN_NAME       Full display name (3-120 chars)
  ADMIN_MOBILE     10-digit mobile number
  ADMIN_PASSWORD   Strong password (minimum 12 characters)

Required flag:
  --confirm        Explicitly confirms creating an approved ADMIN account in Firebase Auth & Firestore`);
}

function getRequiredEnvVar(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function validateInputs() {
  const username = getRequiredEnvVar("ADMIN_USERNAME").toLowerCase();
  const email = getRequiredEnvVar("ADMIN_EMAIL").toLowerCase();
  const name = getRequiredEnvVar("ADMIN_NAME");
  const mobile = getRequiredEnvVar("ADMIN_MOBILE");
  const password = process.env.ADMIN_PASSWORD || "";

  if (!/^[a-z0-9_]{3,32}$/.test(username)) {
    throw new Error("ADMIN_USERNAME must be 3-32 lowercase letters, numbers, or underscores.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("ADMIN_EMAIL must be a valid email address.");
  }
  if (name.length < 3 || name.length > 120) {
    throw new Error("ADMIN_NAME must be between 3 and 120 characters.");
  }
  if (!/^[0-9]{10}$/.test(mobile)) {
    throw new Error("ADMIN_MOBILE must be exactly 10 digits.");
  }
  if (password.length < 12 || password.length > 128) {
    throw new Error("ADMIN_PASSWORD must be between 12 and 128 characters.");
  }

  return { username, email, name, mobile, password };
}

function initAdmin() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

  if (getApps().length > 0) {
    return getApp();
  }

  const projectId = getRequiredEnvVar("FIREBASE_PROJECT_ID");
  const clientEmail = getRequiredEnvVar("FIREBASE_CLIENT_EMAIL");
  const privateKey = getRequiredEnvVar("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n");

  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--help") || args.has("-h")) {
    printUsage();
    return;
  }

  if (!args.has("--confirm")) {
    printUsage();
    console.error("\nAborted: pass --confirm to provision an ADMIN account.");
    process.exitCode = 1;
    return;
  }

  initAdmin();
  const input = validateInputs();

  const auth = getAuth();
  const db = getFirestore();
  const usersCol = db.collection("users");
  const usernamesCol = db.collection("usernames");

  const [usernamePre, emailPre, mobilePre] = await Promise.all([
    usernamesCol.doc(input.username).get(),
    usersCol.where("email", "==", input.email).limit(1).get(),
    usersCol.where("mobile", "==", input.mobile).limit(1).get(),
  ]);

  if (usernamePre.exists || !emailPre.empty || !mobilePre.empty) {
    throw new Error("An account with the supplied username, email, or mobile already exists.");
  }

  const userRecord = await auth.createUser({
    email: input.email,
    password: input.password,
    displayName: input.name,
    emailVerified: true,
    disabled: false,
  });

  try {
    await auth.setCustomUserClaims(userRecord.uid, {
      role: "ADMIN",
      approvalStatus: "APPROVED",
      accountStatus: "ACTIVE",
      username: input.username,
    });

    await db.runTransaction(async (tx) => {
      const usernameRef = usernamesCol.doc(input.username);
      const userRef = usersCol.doc(userRecord.uid);

      const [usernameSnap, emailSnap, mobileSnap] = await Promise.all([
        tx.get(usernameRef),
        tx.get(usersCol.where("email", "==", input.email).limit(1)),
        tx.get(usersCol.where("mobile", "==", input.mobile).limit(1)),
      ]);

      if (usernameSnap.exists || !emailSnap.empty || !mobileSnap.empty) {
        throw new Error("Account uniqueness conflict inside Firestore transaction.");
      }

      const now = FieldValue.serverTimestamp();
      tx.set(userRef, {
        uid: userRecord.uid,
        username: input.username,
        authEmail: input.email,
        email: input.email,
        name: input.name,
        mobile: input.mobile,
        role: "ADMIN",
        approvalStatus: "APPROVED",
        accountStatus: "ACTIVE",
        verified: true,
        otpResendCount: 0,
        lastOtpSentAt: null,
        remarks: null,
        reviewedByUid: null,
        reviewedAt: null,
        className: null,
        fatherName: null,
        rollNumber: null,
        dob: null,
        directoryId: null,
        employeeId: null,
        assignedClasses: [],
        photoUrl: null,
        photoStoragePath: null,
        legacySource: null,
        legacyId: null,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(usernameRef, {
        username: input.username,
        uid: userRecord.uid,
        authEmail: input.email,
        role: "ADMIN",
        approvalStatus: "APPROVED",
        accountStatus: "ACTIVE",
        createdAt: now,
      });
    });

    console.log(
      JSON.stringify({
        success: true,
        uid: userRecord.uid,
        username: input.username,
        role: "ADMIN",
        approvalStatus: "APPROVED",
        accountStatus: "ACTIVE",
      })
    );
  } catch (err) {
    try {
      await auth.deleteUser(userRecord.uid);
    } catch {
      await auth.updateUser(userRecord.uid, { disabled: true }).catch(() => {});
    }
    throw err;
  }
}

main().catch((err) => {
  console.error("Admin provisioning failed:", err?.message || "Unknown error");
  process.exit(1);
});
