import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import { getWebSetting, listCollection, setWebSetting } from "@/lib/firestore-dal";
import { COLLECTIONS, type WebSettingDoc } from "@/types/firestore.types";

/**
 * Explicit allowlist of public CMS keys verified from existing frontend consumers:
 * - welcome_message: src/app/page.tsx, src/app/dashboard/admin/page.tsx
 * - hoi_message: src/app/page.tsx, src/app/hoi-desk/page.tsx, src/app/dashboard/admin/page.tsx
 * - school_stats: src/app/page.tsx
 * - school_history: src/app/about/history/page.tsx
 */
const PUBLIC_WEB_SETTING_KEYS = [
  "welcome_message",
  "hoi_message",
  "school_stats",
  "school_history",
] as const;

type PublicWebSettingKey = (typeof PUBLIC_WEB_SETTING_KEYS)[number];

const PUBLIC_KEY_SET: ReadonlySet<string> = new Set<PublicWebSettingKey>(
  PUBLIC_WEB_SETTING_KEYS
);

const MAX_SETTING_KEY_LENGTH = 64;
const MAX_SETTING_VALUE_LENGTH = 20_000;

const settingKeySchema = z
  .string()
  .trim()
  .min(1, "Setting key is required")
  .max(MAX_SETTING_KEY_LENGTH, `Setting key must not exceed ${MAX_SETTING_KEY_LENGTH} characters`)
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
    "Setting key may only contain letters, numbers, underscores, and hyphens"
  )
  .refine((key) => !key.startsWith("__"), "Reserved setting key prefix is not allowed");

const postSettingBodySchema = z
  .object({
    key: settingKeySchema,
    value: z.union([
      z.string(),
      z.number().finite(),
      z.boolean(),
      z.record(z.string(), z.unknown()),
      z.array(z.unknown()),
    ]),
  })
  .strict();

function isPublicSettingKey(key: string): boolean {
  return PUBLIC_KEY_SET.has(key);
}

function normalizeSettingValue(
  rawValue: z.infer<typeof postSettingBodySchema>["value"]
): string | null {
  const stringValue = typeof rawValue === "string" ? rawValue : JSON.stringify(rawValue);
  if (
    typeof stringValue !== "string" ||
    stringValue.includes("\u0000") ||
    stringValue.trim().length === 0 ||
    stringValue.length > MAX_SETTING_VALUE_LENGTH
  ) {
    return null;
  }
  return stringValue;
}

/**
 * GET /api/firebase-auth/settings
 * - Unauthenticated, STUDENT, and FACULTY callers may read only explicitly allowlisted public CMS keys.
 * - Approved, active ADMIN callers may read all settings (including private administrative keys and metadata).
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const hasKeyParam = searchParams.has("key");
    const rawKey = searchParams.get("key");

    const session = await getApprovedFirebaseSession(req);
    const isAdmin = session?.role === "ADMIN";

    if (hasKeyParam) {
      const parsedKey = settingKeySchema.safeParse(rawKey ?? "");
      if (!parsedKey.success) {
        return NextResponse.json(
          { success: false, error: parsedKey.error.issues[0]?.message || "Invalid setting key" },
          { status: 400 }
        );
      }

      const key = parsedKey.data;

      // Enforce allowlist before touching Firestore so private key existence is never leaked.
      if (!isAdmin && !isPublicSettingKey(key)) {
        return NextResponse.json(
          { success: false, error: "Forbidden" },
          { status: 403 }
        );
      }

      const setting = await getWebSetting(key);

      if (isAdmin) {
        return NextResponse.json({
          success: true,
          data: setting ? setting.value : null,
          metadata: setting
            ? {
                key: setting.key,
                updatedByUid: setting.updatedByUid ?? null,
                createdAt: setting.createdAt,
                updatedAt: setting.updatedAt,
              }
            : null,
        });
      }

      return NextResponse.json({
        success: true,
        data: setting ? setting.value : null,
      });
    }

    if (isAdmin) {
      const allSettings = await listCollection<WebSettingDoc>(
        COLLECTIONS.WEB_SETTINGS,
        "key",
        "asc"
      );

      const settingsMap: Record<string, string> = {};
      const items = allSettings.map((doc) => {
        settingsMap[doc.key] = doc.value;
        return {
          key: doc.key,
          value: doc.value,
          updatedByUid: doc.updatedByUid ?? null,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
        };
      });

      return NextResponse.json({
        success: true,
        data: settingsMap,
        items,
      });
    }

    // Public, Student, and Faculty callers fetch only allowlisted public CMS documents directly.
    const publicDocs = await Promise.all(
      PUBLIC_WEB_SETTING_KEYS.map((publicKey) => getWebSetting(publicKey))
    );

    const publicMap: Record<string, string> = {};
    for (const doc of publicDocs) {
      if (doc && isPublicSettingKey(doc.key)) {
        publicMap[doc.key] = doc.value;
      }
    }

    return NextResponse.json({
      success: true,
      data: publicMap,
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Failed to load settings" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/firebase-auth/settings
 * - Admin-only upsert of a `web_settings/{key}` entry.
 * - Derives `updatedByUid` strictly from the verified Firebase Admin session.
 */
export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const body = await parseJsonBodyWithLimit(req, 65_536);
    const parsed = postSettingBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid settings payload",
        },
        { status: 400 }
      );
    }

    const normalizedValue = normalizeSettingValue(parsed.data.value);
    if (normalizedValue === null) {
      return NextResponse.json(
        {
          success: false,
          error: `Setting value must be non-empty and at most ${MAX_SETTING_VALUE_LENGTH} characters`,
        },
        { status: 400 }
      );
    }

    await setWebSetting(parsed.data.key, normalizedValue, authResult.session.uid);
    const saved = await getWebSetting(parsed.data.key);

    return NextResponse.json({
      success: true,
      data: saved ?? {
        key: parsed.data.key,
        value: normalizedValue,
        updatedByUid: authResult.session.uid,
      },
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Failed to save setting" },
      { status: 500 }
    );
  }
}
