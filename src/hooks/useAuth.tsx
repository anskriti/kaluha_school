"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

export interface PortalUser {
  id?: string;
  uid: string;
  username: string;
  name: string;
  email?: string;
  mobile?: string;
  phone?: string;
  role: "ADMIN" | "FACULTY" | "STUDENT";
  user_role?: string;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED";
  accountStatus: "ACTIVE" | "DISABLED";
  className: string | null;
  fatherName?: string | null;
  rollNumber?: string | null;
  dob?: string | null;
  directoryId: string | null;
  directory_record?: string | null;
  employeeId?: string | null;
  assignedClasses?: string[];
}

interface Session {
  user: PortalUser;
}

interface AuthContextProps {
  session: Session | null;
  status: "loading" | "authenticated" | "unauthenticated";
  login: (usernameOrEmail: string, password: string) => Promise<{ user: PortalUser }>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextProps | undefined>(undefined);

function mapUserFields(raw: Record<string, unknown>): PortalUser {
  const role = (raw.role as PortalUser["role"]) || "STUDENT";
  const mobile = typeof raw.mobile === "string" ? raw.mobile : typeof raw.phone === "string" ? raw.phone : undefined;
  return {
    id: String(raw.uid ?? raw.id ?? ""),
    uid: String(raw.uid ?? ""),
    username: String(raw.username ?? ""),
    name: String(raw.name ?? ""),
    email: typeof raw.email === "string" ? raw.email : undefined,
    mobile,
    phone: mobile,
    role,
    user_role: role === "FACULTY" ? "teacher" : role.toLowerCase(),
    approvalStatus: (raw.approvalStatus as PortalUser["approvalStatus"]) || "APPROVED",
    accountStatus: (raw.accountStatus as PortalUser["accountStatus"]) || "ACTIVE",
    className: typeof raw.className === "string" ? raw.className : null,
    fatherName: typeof raw.fatherName === "string" ? raw.fatherName : null,
    rollNumber: typeof raw.rollNumber === "string" ? raw.rollNumber : null,
    dob: typeof raw.dob === "string" ? raw.dob : null,
    directoryId: typeof raw.directoryId === "string" ? raw.directoryId : null,
    directory_record: typeof raw.directoryId === "string" ? raw.directoryId : null,
    employeeId: typeof raw.employeeId === "string" ? raw.employeeId : null,
    assignedClasses: Array.isArray(raw.assignedClasses)
      ? raw.assignedClasses.filter((c): c is string => typeof c === "string")
      : [],
  };
}

async function fetchVerifiedFirebaseProfile(): Promise<PortalUser | null> {
  const sessionRes = await fetch("/api/firebase-auth/session", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!sessionRes.ok) {
    return null;
  }
  const sessionPayload = await sessionRes.json().catch(() => null);
  if (!sessionPayload?.success || !sessionPayload.user) {
    return null;
  }

  // Enrich with full self-profile fields (rollNumber, assignedClasses, mobile, email).
  const profileRes = await fetch("/api/firebase-auth/profile", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (profileRes.ok) {
    const profilePayload = await profileRes.json().catch(() => null);
    if (profilePayload?.success && profilePayload.data) {
      return mapUserFields(profilePayload.data);
    }
  }

  return mapUserFields(sessionPayload.user);
}

export function FirebaseAuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<"loading" | "authenticated" | "unauthenticated">("loading");

  const syncState = useCallback(async () => {
    try {
      const user = await fetchVerifiedFirebaseProfile();
      if (user) {
        setSession({ user });
        setStatus("authenticated");
      } else {
        setSession(null);
        setStatus("unauthenticated");
      }
    } catch {
      setSession(null);
      setStatus("unauthenticated");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const syncFromCookie = () => {
      fetchVerifiedFirebaseProfile()
        .then((user) => {
          if (!active) return;
          if (user) {
            setSession({ user });
            setStatus("authenticated");
          } else {
            setSession(null);
            setStatus("unauthenticated");
          }
        })
        .catch(() => {
          if (!active) return;
          setSession(null);
          setStatus("unauthenticated");
        });
    };

    syncFromCookie();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        syncFromCookie();
      }
    };

    window.addEventListener("focus", syncFromCookie);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      active = false;
      window.removeEventListener("focus", syncFromCookie);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, []);

  const login = async (usernameOrEmail: string, password: string) => {
    setStatus("loading");
    try {
      const res = await fetch("/api/firebase-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          identifier: usernameOrEmail,
          password,
        }),
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success || !payload.user) {
        setSession(null);
        setStatus("unauthenticated");
        throw new Error(payload?.error || "Invalid username/email or password");
      }

      const fullProfile = (await fetchVerifiedFirebaseProfile()) ?? mapUserFields(payload.user);
      setSession({ user: fullProfile });
      setStatus("authenticated");
      return { user: fullProfile };
    } catch (error) {
      setSession(null);
      setStatus("unauthenticated");
      throw error;
    }
  };

  const logout = async () => {
    try {
      await fetch("/api/firebase-auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } catch {
      // Ignore network errors while clearing client session state.
    }
    if (typeof window !== "undefined") {
      document.cookie = "pb_auth=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
    }
    setSession(null);
    setStatus("unauthenticated");
  };

  const refreshSession = async () => {
    await syncState();
  };

  return (
    <AuthContext.Provider value={{ session, status, login, logout, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

// Keep legacy provider name exported so existing layout wrappers remain compatible.
export const PocketBaseAuthProvider = FirebaseAuthProvider;

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within FirebaseAuthProvider");
  }
  return context;
}

export function useSession() {
  const { session, status } = useAuth();
  return {
    data: session,
    status,
  };
}

export async function signOut() {
  try {
    await fetch("/api/firebase-auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
  } catch {
    // Ignore errors before redirecting to login.
  }
  if (typeof window !== "undefined") {
    document.cookie = "pb_auth=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
    window.location.href = "/login";
  }
}
