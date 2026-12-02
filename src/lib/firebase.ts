"use client";

import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

function assertClientEnvironment(): void {
  if (typeof window === "undefined") {
    throw new Error("src/lib/firebase.ts is client-side only and cannot execute on the server.");
  }
}

function getValidatedFirebaseConfig(): FirebaseOptions {
  // Access NEXT_PUBLIC_* statically so Next.js inlines public config into client bundles.
  const entries = [
    ["NEXT_PUBLIC_FIREBASE_API_KEY", process.env.NEXT_PUBLIC_FIREBASE_API_KEY],
    ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN],
    ["NEXT_PUBLIC_FIREBASE_PROJECT_ID", process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID],
    ["NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET],
    ["NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID", process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID],
    ["NEXT_PUBLIC_FIREBASE_APP_ID", process.env.NEXT_PUBLIC_FIREBASE_APP_ID],
  ] as const;

  const missing = entries
    .filter(([, value]) => !value || !value.trim())
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new Error(
      `Missing required Firebase client environment variable(s): ${missing.join(", ")}`
    );
  }

  return {
    apiKey: entries[0][1]!.trim(),
    authDomain: entries[1][1]!.trim(),
    projectId: entries[2][1]!.trim(),
    storageBucket: entries[3][1]!.trim(),
    messagingSenderId: entries[4][1]!.trim(),
    appId: entries[5][1]!.trim(),
  };
}

let cachedAuth: Auth | null = null;
let cachedFirestore: Firestore | null = null;

/**
 * Returns the singleton Firebase Client App instance for browser usage.
 */
export function getFirebaseClientApp(): FirebaseApp {
  assertClientEnvironment();

  if (getApps().length > 0) {
    return getApp();
  }

  return initializeApp(getValidatedFirebaseConfig());
}

/**
 * Returns the singleton Firebase Client Auth instance bound to the client app.
 */
export function getFirebaseClientAuth(): Auth {
  assertClientEnvironment();

  if (!cachedAuth) {
    cachedAuth = getAuth(getFirebaseClientApp());
  }

  return cachedAuth;
}

/**
 * Returns the singleton Firebase Client Firestore instance bound to the client app.
 */
export function getFirebaseClientFirestore(): Firestore {
  assertClientEnvironment();

  if (!cachedFirestore) {
    cachedFirestore = getFirestore(getFirebaseClientApp());
  }

  return cachedFirestore;
}
