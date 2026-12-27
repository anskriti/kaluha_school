import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  createTeacherDirectoryEntry,
  FacultyDirectoryLinkError,
  isAllowedTeacherImageUrl,
  listPublicTeacherDirectory,
} from "@/lib/firestore-dal";

const getTeachersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  cursor: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[a-zA-Z0-9_-]+$/, "Invalid cursor format")
    .optional(),
});

const createTeacherSchema = z
  .object({
    employeeId: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[a-zA-Z0-9_-]+$/, "Invalid employee ID format"),
    name: z.string().trim().min(2, "Teacher name is required").max(120),
    designation: z.string().trim().min(2, "Designation is required").max(80),
    qualification: z.string().trim().max(120).default(""),
    subjects: z.string().trim().max(200).default(""),
    imageUrl: z
      .string()
      .trim()
      .max(2048, "Image URL is too long")
      .url("Invalid image URL")
      .refine(
        isAllowedTeacherImageUrl,
        "Image URL must be an HTTPS Firebase Storage URL for project kaluhahignschool"
      )
      .nullable()
      .optional(),
    isActive: z.boolean().optional(),
    displayOrder: z.number().int().min(1).max(9999).default(99),
    joinDate: z.string().trim().max(32).nullable().optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const parsed = getTeachersQuerySchema.safeParse({
      q: sp.get("q") || sp.get("search") || undefined,
      limit: sp.get("limit") || undefined,
      cursor: sp.get("cursor") || undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid teacher directory query",
        },
        { status: 400 }
      );
    }

    const result = await listPublicTeacherDirectory({
      search: parsed.data.q,
      limit: parsed.data.limit,
      cursorEmployeeId: parsed.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.teachers,
      pagination: {
        limit: parsed.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof FacultyDirectoryLinkError && err.code === "INVALID_INPUT") {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    const sensitiveEnvValues = Object.entries(process.env)
      .filter(
        ([envKey, envVal]) =>
          typeof envVal === "string" &&
          envVal.length >= 6 &&
          /(KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|EMAIL|PRIVATE)/i.test(envKey)
      )
      .flatMap(([, envVal]) => {
        const raw = envVal as string;
        const normalized = raw.replace(/\\n/g, "\n");
        return normalized !== raw ? [raw, normalized] : [raw];
      });
    const sensitivePattern =
      /-----BEGIN|PRIVATE KEY|MII[A-Za-z0-9+/=]{16,}|AIza[0-9A-Za-z_-]{10,}|ya29\.|eyJ[A-Za-z0-9_-]{8,}\.|Bearer\s+\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(private_key|privateKey|password|secret|credential|api[_-]?key|token)\s*[:=]\s*\S+/i;
    const isSensitive = (val: string) =>
      sensitivePattern.test(val) || sensitiveEnvValues.some((secret) => val.includes(secret));
    const sanitizeLabel = (val: string, fallback: string) => {
      const clean = val.split(/\r?\n/)[0]?.trim() || fallback;
      return isSensitive(val) ? "Redacted" : clean.slice(0, 64);
    };

    const name = sanitizeLabel(err instanceof Error ? err.name : "UnknownError", "UnknownError");
    const rawCode =
      typeof err === "object" && err !== null && "code" in err && err.code !== undefined
        ? String(err.code)
        : undefined;
    const code = rawCode !== undefined ? sanitizeLabel(rawCode, "UNKNOWN") : undefined;
    const rawMessage = err instanceof Error ? err.message : String(err);
    const firstLine = rawMessage.split(/\r?\n/)[0]?.trim() || "Unexpected server error";
    const message = isSensitive(rawMessage)
      ? "Sensitive error details redacted"
      : firstLine.slice(0, 200);
    const diagnostic = {
      name,
      ...(code !== undefined ? { code } : {}),
      message,
    };

    console.error("[TEACHER_DIRECTORY_GET_ERROR]", diagnostic);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to load teacher directory",
        diagnostic,
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const rawBody = await parseJsonBodyWithLimit(req, 8192);
    const parsed = createTeacherSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid teacher directory entry",
        },
        { status: 400 }
      );
    }

    const created = await createTeacherDirectoryEntry(parsed.data);
    return NextResponse.json(
      {
        success: true,
        data: created,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    if (err instanceof FacultyDirectoryLinkError) {
      const status =
        err.code === "ALREADY_LINKED" ? 409 : err.code === "INVALID_INPUT" ? 400 : 500;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to create teacher directory entry" },
      { status: 500 }
    );
  }
}
