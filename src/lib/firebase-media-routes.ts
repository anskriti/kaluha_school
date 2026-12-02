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
  createStudyMaterialByStaff,
  createVideoByStaff,
  deleteMediaItemByStaff,
  getFacultyAuthorizedClasses,
  getMediaItemByIdForCaller,
  isAllowedProjectStorageUrl,
  isSafePdfFileName,
  listMediaItemsForCaller,
  type MediaCollection,
  MediaDalError,
  normalizeClassName,
  normalizePublicationStatus,
  normalizeYouTubeVideoInput,
  updateMediaItemByStaff,
} from "@/lib/firestore-dal";
import { COLLECTIONS } from "@/types/firestore.types";

const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);

const mediaIdSchema = z
  .string()
  .trim()
  .min(1, "Record ID is required")
  .max(128, "Invalid record ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid record ID"
  );

const requiredClassSchema = z
  .string()
  .trim()
  .min(1, "Class name is required")
  .max(20, "Class name is too long")
  .refine((val) => ALLOWED_CLASS_SET.has(normalizeClassName(val)), {
    message: "Class must be one of V, VI, VII, VIII, IX, or X",
  });

const queryClassSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((val) => {
    const normalized = normalizeClassName(val);
    return normalized === "ALL" || ALLOWED_CLASS_SET.has(normalized);
  }, "Class filter must be ALL or one of V, VI, VII, VIII, IX, or X");

const publicationStatusSchema = z
  .string()
  .trim()
  .min(1, "Status is required")
  .max(20, "Status is too long")
  .refine((val) => normalizePublicationStatus(val) !== null, {
    message: "Invalid status. Must be PUBLISHED, DRAFT, or ARCHIVED",
  });

const listMediaQuerySchema = z.object({
  className: queryClassSchema.optional(),
  subject: z.string().trim().min(1).max(80).optional(),
  status: publicationStatusSchema.optional(),
  mine: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().trim().min(1).max(128).optional(),
});

const storageFileUrlSchema = z
  .string()
  .trim()
  .min(1, "File URL is required")
  .max(2048, "File URL is too long")
  .url("Invalid file URL")
  .refine(
    isAllowedProjectStorageUrl,
    "File URL must be an HTTPS Firebase Storage URL for project kaluhahignschool"
  );

const optionalNullableStoragePdfUrlSchema = storageFileUrlSchema.nullable().optional();

const safePdfFileNameSchema = z
  .string()
  .trim()
  .min(1, "File name cannot be empty")
  .max(255, "File name is too long")
  .refine(isSafePdfFileName, "File name must be a safe PDF filename ending in .pdf")
  .nullable()
  .optional();

const youtubeVideoInputSchema = z
  .string()
  .trim()
  .min(1, "YouTube video URL or ID is required")
  .max(512, "Video URL is too long")
  .refine((val) => normalizeYouTubeVideoInput(val) !== null, {
    message:
      "Video must be a valid YouTube video ID or HTTPS YouTube URL (youtube.com, youtube-nocookie.com, or youtu.be)",
  });

const createMaterialSchema = z
  .object({
    className: requiredClassSchema,
    subject: z.string().trim().min(2, "Subject is required").max(80),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(200),
    description: z.string().trim().max(4000).nullable().optional(),
    fileUrl: storageFileUrlSchema,
    fileName: safePdfFileNameSchema,
    status: publicationStatusSchema.optional(),
  })
  .strict();

const putMaterialSchema = z
  .object({
    className: requiredClassSchema,
    subject: z.string().trim().min(2, "Subject is required").max(80),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(200),
    description: z.string().trim().max(4000).nullable().optional(),
    fileUrl: storageFileUrlSchema,
    fileName: safePdfFileNameSchema,
    status: publicationStatusSchema,
  })
  .strict();

const patchMaterialSchema = z
  .object({
    className: requiredClassSchema.optional(),
    subject: z.string().trim().min(2, "Subject must be at least 2 characters").max(80).optional(),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(200).optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    fileUrl: storageFileUrlSchema.optional(),
    fileName: safePdfFileNameSchema,
    status: publicationStatusSchema.optional(),
  })
  .strict();

const createVideoSchema = z
  .object({
    className: requiredClassSchema,
    subject: z.string().trim().min(2, "Subject is required").max(80),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(200),
    description: z.string().trim().max(4000).nullable().optional(),
    videoUrl: youtubeVideoInputSchema,
    pdfUrl: optionalNullableStoragePdfUrlSchema,
    status: publicationStatusSchema.optional(),
  })
  .strict();

const putVideoSchema = z
  .object({
    className: requiredClassSchema,
    subject: z.string().trim().min(2, "Subject is required").max(80),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(200),
    description: z.string().trim().max(4000).nullable().optional(),
    videoUrl: youtubeVideoInputSchema,
    pdfUrl: optionalNullableStoragePdfUrlSchema,
    status: publicationStatusSchema,
  })
  .strict();

const patchVideoSchema = z
  .object({
    className: requiredClassSchema.optional(),
    subject: z.string().trim().min(2, "Subject must be at least 2 characters").max(80).optional(),
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(200).optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    videoUrl: youtubeVideoInputSchema.optional(),
    pdfUrl: optionalNullableStoragePdfUrlSchema,
    status: publicationStatusSchema.optional(),
  })
  .strict();

export interface MediaRouteConfig {
  collectionName: MediaCollection;
  singularLabel: "study material" | "video";
  pluralLabel: "study materials" | "videos";
}

function mapMediaDalError(err: MediaDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}

function normalizeOptionalDescription(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Builds collection-level `GET` and `POST` Next.js handlers for `study_materials` or `videos`.
 */
export function createMediaCollectionHandlers(config: MediaRouteConfig) {
  const isMaterial = config.collectionName === COLLECTIONS.STUDY_MATERIALS;

  async function GET(req: NextRequest) {
    try {
      const { searchParams } = new URL(req.url);
      const parsedQuery = listMediaQuerySchema.safeParse({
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

      const statusFilter = parsedQuery.data.status
        ? normalizePublicationStatus(parsedQuery.data.status) ?? undefined
        : undefined;

      const session = await getApprovedFirebaseSession(req);
      const result = await listMediaItemsForCaller({
        collectionName: config.collectionName,
        callerRole: session?.role ?? null,
        callerUid: session?.uid ?? null,
        className: parsedQuery.data.className,
        subject: parsedQuery.data.subject,
        status: statusFilter,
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
      if (err instanceof MediaDalError) return mapMediaDalError(err);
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
      if (authResult.errorResponse) return authResult.errorResponse;

      const rawBody = await parseJsonBodyWithLimit(req, 16_384);

      if (isMaterial) {
        const parsed = createMaterialSchema.safeParse(rawBody);
        if (!parsed.success) {
          return NextResponse.json(
            {
              success: false,
              error: parsed.error.issues[0]?.message || "Invalid study material payload",
            },
            { status: 400 }
          );
        }

        const status = parsed.data.status
          ? normalizePublicationStatus(parsed.data.status)
          : "DRAFT";
        if (!status) {
          return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
        }

        const targetNormalizedClass = normalizeClassName(parsed.data.className);
        if (authResult.session.role === "FACULTY") {
          const assigned = await getFacultyAuthorizedClasses(authResult.session.uid);
          if (!assigned.includes(targetNormalizedClass)) {
            return NextResponse.json(
              {
                success: false,
                error: `You are not assigned to upload study materials for Class ${targetNormalizedClass}.`,
              },
              { status: 403 }
            );
          }
        }

        const created = await createStudyMaterialByStaff({
          className: parsed.data.className,
          subject: parsed.data.subject,
          title: parsed.data.title,
          description: normalizeOptionalDescription(parsed.data.description) ?? null,
          fileUrl: parsed.data.fileUrl,
          fileName: parsed.data.fileName ?? null,
          status,
          facultyUid: authResult.session.uid,
          facultyName: authResult.session.name,
        });

        return NextResponse.json({ success: true, data: created }, { status: 201 });
      }

      const parsed = createVideoSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          {
            success: false,
            error: parsed.error.issues[0]?.message || "Invalid video payload",
          },
          { status: 400 }
        );
      }

      const status = parsed.data.status ? normalizePublicationStatus(parsed.data.status) : "DRAFT";
      if (!status) {
        return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
      }

      const normalizedYt = normalizeYouTubeVideoInput(parsed.data.videoUrl);
      if (!normalizedYt) {
        return NextResponse.json({ success: false, error: "Invalid YouTube URL" }, { status: 400 });
      }

      const created = await createVideoByStaff({
        className: parsed.data.className,
        subject: parsed.data.subject,
        title: parsed.data.title,
        description: normalizeOptionalDescription(parsed.data.description) ?? null,
        videoId: normalizedYt.videoId,
        pdfUrl: parsed.data.pdfUrl ?? null,
        status,
        facultyUid: authResult.session.uid,
        facultyName: authResult.session.name,
      });

      return NextResponse.json({ success: true, data: created }, { status: 201 });
    } catch (err) {
      if (err instanceof MediaDalError) return mapMediaDalError(err);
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
 * Builds item-level `GET`, `PUT`, `PATCH`, and `DELETE` Next.js handlers for `study_materials/[id]` or `videos/[id]`.
 */
export function createMediaItemHandlers(config: MediaRouteConfig) {
  const isMaterial = config.collectionName === COLLECTIONS.STUDY_MATERIALS;

  async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
      const { id: rawId } = await context.params;
      const parsedId = mediaIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return NextResponse.json(
          { success: false, error: `Invalid ${config.singularLabel} ID` },
          { status: 400 }
        );
      }

      const session = await getApprovedFirebaseSession(req);
      const item = await getMediaItemByIdForCaller({
        collectionName: config.collectionName,
        itemId: parsedId.data,
        callerRole: session?.role ?? null,
        callerUid: session?.uid ?? null,
      });

      return NextResponse.json({ success: true, data: item });
    } catch (err) {
      if (err instanceof MediaDalError) return mapMediaDalError(err);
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
      if (authResult.errorResponse) return authResult.errorResponse;

      const { id: rawId } = await context.params;
      const parsedId = mediaIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return NextResponse.json(
          { success: false, error: `Invalid ${config.singularLabel} ID` },
          { status: 400 }
        );
      }

      const rawBody = await parseJsonBodyWithLimit(req, 16_384);

      if (isMaterial) {
        const parsed =
          mode === "PUT"
            ? putMaterialSchema.safeParse(rawBody)
            : patchMaterialSchema.safeParse(rawBody);
        if (!parsed.success) {
          return NextResponse.json(
            {
              success: false,
              error: parsed.error.issues[0]?.message || "Invalid study material update fields",
            },
            { status: 400 }
          );
        }
        if (mode === "PATCH" && Object.keys(parsed.data).length === 0) {
          return NextResponse.json(
            { success: false, error: "At least one updatable field must be provided" },
            { status: 400 }
          );
        }

        const status = parsed.data.status
          ? normalizePublicationStatus(parsed.data.status)
          : undefined;
        if (parsed.data.status !== undefined && !status) {
          return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
        }

        if (authResult.session.role === "FACULTY" && parsed.data.className !== undefined) {
          const targetNormalizedClass = normalizeClassName(parsed.data.className);
          const assigned = await getFacultyAuthorizedClasses(authResult.session.uid);
          if (!assigned.includes(targetNormalizedClass)) {
            return NextResponse.json(
              {
                success: false,
                error: `You are not assigned to update study materials for Class ${targetNormalizedClass}.`,
              },
              { status: 403 }
            );
          }
        }

        const updated = await updateMediaItemByStaff({
          collectionName: config.collectionName,
          itemId: parsedId.data,
          callerRole: authResult.session.role as "ADMIN" | "FACULTY",
          callerUid: authResult.session.uid,
          patch: {
            className: parsed.data.className,
            subject: parsed.data.subject,
            title: parsed.data.title,
            description: normalizeOptionalDescription(parsed.data.description),
            fileUrl: parsed.data.fileUrl,
            fileName: parsed.data.fileName,
            status: status ?? undefined,
          },
        });

        return NextResponse.json({ success: true, data: updated });
      }

      const parsed =
        mode === "PUT" ? putVideoSchema.safeParse(rawBody) : patchVideoSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          {
            success: false,
            error: parsed.error.issues[0]?.message || "Invalid video update fields",
          },
          { status: 400 }
        );
      }
      if (mode === "PATCH" && Object.keys(parsed.data).length === 0) {
        return NextResponse.json(
          { success: false, error: "At least one updatable field must be provided" },
          { status: 400 }
        );
      }

      const status = parsed.data.status
        ? normalizePublicationStatus(parsed.data.status)
        : undefined;
      if (parsed.data.status !== undefined && !status) {
        return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
      }

      let videoId: string | undefined;
      if (parsed.data.videoUrl !== undefined) {
        const normalizedYt = normalizeYouTubeVideoInput(parsed.data.videoUrl);
        if (!normalizedYt) {
          return NextResponse.json(
            { success: false, error: "Invalid YouTube URL" },
            { status: 400 }
          );
        }
        videoId = normalizedYt.videoId;
      }

      const updated = await updateMediaItemByStaff({
        collectionName: config.collectionName,
        itemId: parsedId.data,
        callerRole: authResult.session.role as "ADMIN" | "FACULTY",
        callerUid: authResult.session.uid,
        patch: {
          className: parsed.data.className,
          subject: parsed.data.subject,
          title: parsed.data.title,
          description: normalizeOptionalDescription(parsed.data.description),
          videoId,
          pdfUrl: parsed.data.pdfUrl,
          status: status ?? undefined,
        },
      });

      return NextResponse.json({ success: true, data: updated });
    } catch (err) {
      if (err instanceof MediaDalError) return mapMediaDalError(err);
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

  async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
      const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
      if (authResult.errorResponse) return authResult.errorResponse;

      const { id: rawId } = await context.params;
      const parsedId = mediaIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return NextResponse.json(
          { success: false, error: `Invalid ${config.singularLabel} ID` },
          { status: 400 }
        );
      }

      await deleteMediaItemByStaff({
        collectionName: config.collectionName,
        itemId: parsedId.data,
        callerRole: authResult.session.role as "ADMIN" | "FACULTY",
        callerUid: authResult.session.uid,
      });

      return NextResponse.json({
        success: true,
        message: `${config.singularLabel} deleted successfully`,
      });
    } catch (err) {
      if (err instanceof MediaDalError) return mapMediaDalError(err);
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
