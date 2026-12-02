import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  ALLOWED_CLASS_NAMES,
  createFacultyTaskByStaff,
  deleteFacultyTaskByStaff,
  type FacultyTaskCollection,
  getFacultyAuthorizedClasses,
  getFacultyTaskByIdForCaller,
  isAllowedProjectStorageUrl,
  listFacultyTasksForCaller,
  normalizeClassName,
  parseStrictEventDate,
  TaskDalError,
  updateFacultyTaskByStaff,
} from "@/lib/firestore-dal";

const TASK_STATUSES = ["PUBLISHED", "DRAFT"] as const;
const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);

const classNameSchema = z
  .string()
  .trim()
  .min(1, "Class name is required")
  .max(20, "Class name is too long")
  .refine((val) => ALLOWED_CLASS_SET.has(normalizeClassName(val)), {
    message: "Class must be one of V, VI, VII, VIII, IX, or X",
  });

const queryClassNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((val) => {
    const normalized = normalizeClassName(val);
    return normalized === "ALL" || ALLOWED_CLASS_SET.has(normalized);
  }, "Class filter must be ALL or one of V, VI, VII, VIII, IX, or X");

const taskIdSchema = z
  .string()
  .trim()
  .min(1, "Record ID is required")
  .max(128, "Invalid record ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid record ID"
  );

const optionalStorageFileUrlSchema = z
  .string()
  .trim()
  .max(2048, "File URL is too long")
  .url("Invalid file URL")
  .refine(
    isAllowedProjectStorageUrl,
    "File URL must be an HTTPS Firebase Storage URL for project kaluhahignschool"
  )
  .nullable()
  .optional();

const listQuerySchema = z.object({
  className: queryClassNameSchema.optional(),
  subject: z.string().trim().min(1).max(80).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  mine: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().trim().min(1).max(128).optional(),
});

const createTaskSchema = z
  .object({
    className: classNameSchema,
    subject: z.string().trim().min(2, "Subject is required").max(80),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(160),
    instruction: z.string().trim().min(2, "Instruction is required").max(4000),
    fileUrl: optionalStorageFileUrlSchema,
    status: z.enum(TASK_STATUSES).default("DRAFT"),
    deadline: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

const putTaskSchema = z
  .object({
    className: classNameSchema,
    subject: z.string().trim().min(2, "Subject is required").max(80),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(160),
    instruction: z.string().trim().min(2, "Instruction is required").max(4000),
    fileUrl: optionalStorageFileUrlSchema,
    status: z.enum(TASK_STATUSES).optional(),
    deadline: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

const patchTaskSchema = z
  .object({
    className: classNameSchema.optional(),
    subject: z.string().trim().min(2, "Subject must be at least 2 characters").max(80).optional(),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(160).optional(),
    instruction: z
      .string()
      .trim()
      .min(2, "Instruction must be at least 2 characters")
      .max(4000)
      .optional(),
    fileUrl: optionalStorageFileUrlSchema,
    status: z.enum(TASK_STATUSES).optional(),
    deadline: z
      .string()
      .trim()
      .min(1, "Deadline cannot be empty")
      .max(64)
      .refine((val) => parseStrictEventDate(val) !== null, {
        message: "Deadline must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)",
      })
      .optional(),
  })
  .strict();

export interface FacultyTaskRouteConfig {
  collectionName: FacultyTaskCollection;
  singularLabel: "homework" | "assignment";
  pluralLabel: "homework" | "assignments";
  defaultDeadlineHours: number;
}

function mapTaskDalError(err: TaskDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}

function resolveOptionalDeadline(
  rawDeadline: string | null | undefined,
  defaultHours?: number
): { deadline?: Date; error?: string } {
  if (rawDeadline === undefined || rawDeadline === null || rawDeadline.trim() === "") {
    if (defaultHours !== undefined) {
      return { deadline: new Date(Date.now() + defaultHours * 60 * 60 * 1000) };
    }
    return {};
  }

  const parsed = parseStrictEventDate(rawDeadline);
  if (!parsed) {
    return { error: "Deadline must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)" };
  }
  return { deadline: parsed };
}

/**
 * Builds collection-level `GET` and `POST` Next.js handlers for `homeworks` or `assignments`.
 */
export function createFacultyTaskCollectionHandlers(config: FacultyTaskRouteConfig) {
  async function GET(req: NextRequest) {
    try {
      const { searchParams } = new URL(req.url);
      const parsedQuery = listQuerySchema.safeParse({
        className: searchParams.get("className") ?? undefined,
        subject: searchParams.get("subject") ?? undefined,
        status: searchParams.get("status") ?? undefined,
        mine: searchParams.get("mine") ?? undefined,
        limit: searchParams.get("limit") ?? undefined,
        cursor: searchParams.get("cursor") ?? undefined,
      });

      if (!parsedQuery.success) {
        return NextResponse.json(
          {
            success: false,
            error: parsedQuery.error.issues[0]?.message || "Invalid query parameters",
          },
          { status: 400 }
        );
      }

      const session = await getApprovedFirebaseSession(req);
      const result = await listFacultyTasksForCaller({
        collectionName: config.collectionName,
        callerRole: session?.role ?? null,
        callerUid: session?.uid ?? null,
        className: parsedQuery.data.className,
        subject: parsedQuery.data.subject,
        status: parsedQuery.data.status,
        mine: parsedQuery.data.mine === "true",
        limit: parsedQuery.data.limit,
        cursorId: parsedQuery.data.cursor,
      });

      return NextResponse.json({
        success: true,
        data: result.items,
        pagination: {
          limit: parsedQuery.data.limit,
          nextCursor: result.nextCursor,
          hasMore: result.hasMore,
        },
      });
    } catch (err) {
      if (err instanceof TaskDalError) {
        return mapTaskDalError(err);
      }
      if (err instanceof FirebaseAuthGuardError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json(
        { success: false, error: `Failed to load ${config.pluralLabel}` },
        { status: 500 }
      );
    }
  }

  async function POST(req: NextRequest) {
    try {
      const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
      if (authResult.errorResponse) {
        return authResult.errorResponse;
      }

      const rawBody = await parseJsonBodyWithLimit(req, 16_384);
      const parsedBody = createTaskSchema.safeParse(rawBody);
      if (!parsedBody.success) {
        return NextResponse.json(
          {
            success: false,
            error: parsedBody.error.issues[0]?.message || `Invalid ${config.singularLabel} payload`,
          },
          { status: 400 }
        );
      }

      const resolved = resolveOptionalDeadline(
        parsedBody.data.deadline,
        config.defaultDeadlineHours
      );
      if (resolved.error || !resolved.deadline) {
        return NextResponse.json(
          { success: false, error: resolved.error || "Invalid deadline" },
          { status: 400 }
        );
      }

      const targetNormalizedClass = normalizeClassName(parsedBody.data.className);
      if (authResult.session.role === "FACULTY") {
        const assigned = await getFacultyAuthorizedClasses(authResult.session.uid);
        if (!assigned.includes(targetNormalizedClass)) {
          return NextResponse.json(
            {
              success: false,
              error: `You are not assigned to manage ${config.singularLabel} for Class ${targetNormalizedClass}.`,
            },
            { status: 403 }
          );
        }
      }

      const created = await createFacultyTaskByStaff({
        collectionName: config.collectionName,
        className: parsedBody.data.className,
        subject: parsedBody.data.subject,
        title: parsedBody.data.title,
        instruction: parsedBody.data.instruction,
        fileUrl: parsedBody.data.fileUrl ?? null,
        status: parsedBody.data.status,
        deadline: resolved.deadline,
        facultyUid: authResult.session.uid,
        facultyName: authResult.session.name,
      });

      return NextResponse.json({ success: true, data: created }, { status: 201 });
    } catch (err) {
      if (err instanceof TaskDalError) {
        return mapTaskDalError(err);
      }
      if (err instanceof FirebaseAuthGuardError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json(
        { success: false, error: `Failed to create ${config.singularLabel}` },
        { status: 500 }
      );
    }
  }

  return { GET, POST };
}

/**
 * Builds item-level `GET`, `PUT`, `PATCH`, and `DELETE` Next.js handlers for `homeworks/[id]` or `assignments/[id]`.
 */
export function createFacultyTaskItemHandlers(config: FacultyTaskRouteConfig) {
  async function GET(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
  ) {
    try {
      const { id: rawId } = await context.params;
      const parsedId = taskIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return NextResponse.json(
          { success: false, error: `Invalid ${config.singularLabel} ID` },
          { status: 400 }
        );
      }

      const session = await getApprovedFirebaseSession(req);
      const item = await getFacultyTaskByIdForCaller({
        collectionName: config.collectionName,
        taskId: parsedId.data,
        callerRole: session?.role ?? null,
        callerUid: session?.uid ?? null,
      });

      return NextResponse.json({ success: true, data: item });
    } catch (err) {
      if (err instanceof TaskDalError) {
        return mapTaskDalError(err);
      }
      if (err instanceof FirebaseAuthGuardError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json(
        { success: false, error: `Failed to load ${config.singularLabel}` },
        { status: 500 }
      );
    }
  }

  async function handleUpdate(
    req: NextRequest,
    context: { params: Promise<{ id: string }> },
    mode: "PUT" | "PATCH"
  ) {
    try {
      const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
      if (authResult.errorResponse) {
        return authResult.errorResponse;
      }

      const { id: rawId } = await context.params;
      const parsedId = taskIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return NextResponse.json(
          { success: false, error: `Invalid ${config.singularLabel} ID` },
          { status: 400 }
        );
      }

      const rawBody = await parseJsonBodyWithLimit(req, 16_384);
      const parsedBody =
        mode === "PUT" ? putTaskSchema.safeParse(rawBody) : patchTaskSchema.safeParse(rawBody);

      if (!parsedBody.success) {
        return NextResponse.json(
          {
            success: false,
            error:
              parsedBody.error.issues[0]?.message ||
              `Invalid ${config.singularLabel} update fields`,
          },
          { status: 400 }
        );
      }

      if (mode === "PATCH" && Object.keys(parsedBody.data).length === 0) {
        return NextResponse.json(
          { success: false, error: "At least one updatable field must be provided" },
          { status: 400 }
        );
      }

      const resolvedDeadline = resolveOptionalDeadline(parsedBody.data.deadline);
      if (resolvedDeadline.error) {
        return NextResponse.json(
          { success: false, error: resolvedDeadline.error },
          { status: 400 }
        );
      }

      if (authResult.session.role === "FACULTY" && parsedBody.data.className !== undefined) {
        const targetNormalizedClass = normalizeClassName(parsedBody.data.className);
        const assigned = await getFacultyAuthorizedClasses(authResult.session.uid);
        if (!assigned.includes(targetNormalizedClass)) {
          return NextResponse.json(
            {
              success: false,
              error: `You are not assigned to manage ${config.singularLabel} for Class ${targetNormalizedClass}.`,
            },
            { status: 403 }
          );
        }
      }

      const updated = await updateFacultyTaskByStaff({
        collectionName: config.collectionName,
        taskId: parsedId.data,
        callerRole: authResult.session.role as "ADMIN" | "FACULTY",
        callerUid: authResult.session.uid,
        patch: {
          className: parsedBody.data.className,
          subject: parsedBody.data.subject,
          title: parsedBody.data.title,
          instruction: parsedBody.data.instruction,
          fileUrl: parsedBody.data.fileUrl,
          status: parsedBody.data.status,
          deadline: resolvedDeadline.deadline,
        },
      });

      return NextResponse.json({ success: true, data: updated });
    } catch (err) {
      if (err instanceof TaskDalError) {
        return mapTaskDalError(err);
      }
      if (err instanceof FirebaseAuthGuardError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json(
        { success: false, error: `Failed to update ${config.singularLabel}` },
        { status: 500 }
      );
    }
  }

  async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    return handleUpdate(req, context, "PUT");
  }

  async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    return handleUpdate(req, context, "PATCH");
  }

  async function DELETE(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
  ) {
    try {
      const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
      if (authResult.errorResponse) {
        return authResult.errorResponse;
      }

      const { id: rawId } = await context.params;
      const parsedId = taskIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return NextResponse.json(
          { success: false, error: `Invalid ${config.singularLabel} ID` },
          { status: 400 }
        );
      }

      await deleteFacultyTaskByStaff({
        collectionName: config.collectionName,
        taskId: parsedId.data,
        callerRole: authResult.session.role as "ADMIN" | "FACULTY",
        callerUid: authResult.session.uid,
      });

      return NextResponse.json({
        success: true,
        message: `${config.singularLabel} deleted successfully`,
      });
    } catch (err) {
      if (err instanceof TaskDalError) {
        return mapTaskDalError(err);
      }
      if (err instanceof FirebaseAuthGuardError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json(
        { success: false, error: `Failed to delete ${config.singularLabel}` },
        { status: 500 }
      );
    }
  }

  return { GET, PUT, PATCH, DELETE };
}
