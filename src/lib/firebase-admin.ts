import "server-only";

import { cert, getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

if (typeof window !== "undefined") {
  throw new Error("firebase-admin cannot be imported in a client-side environment.");
}

function getRequiredEnv(name: "FIREBASE_PROJECT_ID" | "FIREBASE_CLIENT_EMAIL" | "FIREBASE_PRIVATE_KEY"): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required Firebase Admin environment variable: ${name}`);
  }
  return value;
}

/**
 * Returns the singleton Firebase Admin App instance, initializing it once on the server.
 */
export function getFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  const projectId = getRequiredEnv("FIREBASE_PROJECT_ID");
  const clientEmail = getRequiredEnv("FIREBASE_CLIENT_EMAIL");
  // Normalize literal "\n" sequences from .env files into real PEM line breaks.
  const privateKey = getRequiredEnv("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n");

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

/**
 * Returns the Firestore Admin client bound to the singleton Firebase Admin App.
 */
export function getAdminFirestore(): Firestore {
  return getFirestore(getFirebaseAdminApp());
}

/**
 * Returns the Firebase Auth Admin client bound to the singleton Firebase Admin App.
 */
export function getAdminAuth(): Auth {
  return getAuth(getFirebaseAdminApp());
}
