import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALLOWED_CLASS_NAMES,
  ALL_OFFICIAL_RESULT_SUBJECTS,
  normalizeClassName,
  normalizeExamTypeLabel,
  parseAcademicSessionLabel,
  ResultDalError,
  type SubjectMarkInputItem,
} from "@/lib/firestore-dal";

export const RESULT_STATUS_VALUES = ["PASS", "FAIL"] as const;

const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);
const OFFICIAL_SUBJECT_LOOKUP = new Map<string, string>(
  ALL_OFFICIAL_RESULT_SUBJECTS.map((subject) => [subject.toLowerCase(), subject])
);

export const resultIdSchema = z
  .string()
  .trim()
  .min(1, "Result ID is required")
  .max(160, "Invalid result ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid result ID"
  );

export const resultClassSchema = z
  .string()
  .trim()
  .min(1, "Class name is required")
  .max(20, "Class name is too long")
  .refine((val) => ALLOWED_CLASS_SET.has(normalizeClassName(val)), {
    message: "Class must be one of V, VI, VII, VIII, IX, or X",
  });

export const resultQueryClassSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((val) => {
    const normalized = normalizeClassName(val);
    return normalized === "ALL" || ALLOWED_CLASS_SET.has(normalized);
  }, "Class filter must be ALL or one of V, VI, VII, VIII, IX, or X");

export const resultExamTypeSchema = z
  .string()
  .trim()
  .min(2, "Exam type is required")
  .max(100, "Exam type must not exceed 100 characters")
  .refine((val) => !/[\u0000-\u001f\u007f]/.test(val), "Exam type contains invalid characters")
  .transform((val) => normalizeExamTypeLabel(val));

export const resultAcademicSessionSchema = z
  .string({ error: "Academic session is required" })
  .trim()
  .min(4, "Academic session must be at least 4 characters")
  .max(20, "Academic session must not exceed 20 characters")
  .refine(
    (val) => !/[\u0000-\u001f\u007f]/.test(val),
    "Academic session contains invalid characters"
  )
  .refine((val) => parseAcademicSessionLabel(val) !== null, {
    message:
      "Academic session must use YYYY, YYYY-YYYY, or YYYY-YY format (consecutive years between 2000 and 2100)",
  })
  .transform((val) => parseAcademicSessionLabel(val)!);

export const resultSubjectFilterSchema = z
  .string()
  .trim()
  .min(1, "Subject filter must not be empty")
  .max(80, "Subject filter is too long")
  .refine(
    (val) => val.toUpperCase() === "ALL" || OFFICIAL_SUBJECT_LOOKUP.has(val.toLowerCase()),
    {
      message: "Unknown school curriculum subject",
    }
  )
  .transform((val) =>
    val.toUpperCase() === "ALL" ? "ALL" : (OFFICIAL_SUBJECT_LOOKUP.get(val.toLowerCase()) ?? val)
  );

export const subjectEntrySchema = z
  .object({
    subject: z.string().trim().min(1, "Subject name is required").max(80, "Subject name is too long"),
    obtainedMarks: z
      .number()
      .finite("Obtained marks must be a finite number")
      .min(0, "Obtained marks cannot be negative"),
    maxMarks: z
      .number()
      .finite("Maximum marks must be a finite number")
      .positive("Maximum marks must be greater than zero")
      .max(1000, "Maximum marks must not exceed 1000"),
  })
  .strict();

export const subjectEntriesSchema = z
  .array(subjectEntrySchema)
  .min(1, "At least one subject mark entry is required")
  .max(20, "Too many subject entries");

export const subjectMarksRecordSchema = z.record(
  z.string().trim().min(1, "Subject name is required").max(80, "Subject name is too long"),
  z
    .number()
    .finite("Obtained marks must be a finite number")
    .min(0, "Obtained marks cannot be negative")
);

export const subjectMaxMarksRecordSchema = z.record(
  z.string().trim().min(1, "Subject name is required").max(80, "Subject name is too long"),
  z
    .number()
    .finite("Maximum marks must be a finite number")
    .positive("Maximum marks must be greater than zero")
    .max(1000, "Maximum marks must not exceed 1000")
);

export const resultRemarksSchema = z
  .string()
  .trim()
  .max(500, "Remarks must not exceed 500 characters")
  .refine((val) => !/[\u0000-\u001f\u007f]/.test(val), "Remarks contain invalid characters")
  .nullable()
  .optional();

export const adminOverrideStatusSchema = z.enum(RESULT_STATUS_VALUES).nullable().optional();

export const adminOverrideGradeSchema = z
  .string()
  .trim()
  .min(1, "Grade cannot be an empty string; pass null to clear")
  .max(20, "Grade must not exceed 20 characters")
  .refine((val) => !/[\u0000-\u001f\u007f]/.test(val), "Grade contains invalid characters")
  .nullable()
  .optional();

export function normalizeResultRemarks(
  value: string | null | undefined
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function extractSubjectEntriesFromPayload(payload: {
  subjects?: SubjectMarkInputItem[];
  subjectMarks?: Record<string, number>;
  subjectMaxMarks?: Record<string, number>;
}): { entries: SubjectMarkInputItem[] } | { error: string } {
  const hasStructuredSubjects = payload.subjects !== undefined;
  const hasRecordMarks = payload.subjectMarks !== undefined;
  const hasRecordMaxMarks = payload.subjectMaxMarks !== undefined;

  if (hasStructuredSubjects && (hasRecordMarks || hasRecordMaxMarks)) {
    return {
      error: "Provide either 'subjects' array or 'subjectMarks'/'subjectMaxMarks', not both",
    };
  }

  if (hasStructuredSubjects) {
    return { entries: payload.subjects! };
  }

  if (!hasRecordMarks) {
    if (hasRecordMaxMarks) {
      return { error: "'subjectMaxMarks' requires 'subjectMarks' to be provided" };
    }
    return { error: "Either 'subjects' or 'subjectMarks' must be provided" };
  }

  const markKeys = Object.keys(payload.subjectMarks!);
  if (markKeys.length === 0) {
    return { error: "At least one subject mark entry is required" };
  }

  if (payload.subjectMaxMarks) {
    const normalizedMarkKeys = new Set(markKeys.map((k) => k.trim().toLowerCase()));
    for (const maxKey of Object.keys(payload.subjectMaxMarks)) {
      if (!normalizedMarkKeys.has(maxKey.trim().toLowerCase())) {
        return {
          error: `subjectMaxMarks contains '${maxKey}' which is missing from subjectMarks`,
        };
      }
    }
  }

  const maxLookup = new Map<string, number>();
  if (payload.subjectMaxMarks) {
    for (const [k, v] of Object.entries(payload.subjectMaxMarks)) {
      maxLookup.set(k.trim().toLowerCase(), v);
    }
  }

  const entries: SubjectMarkInputItem[] = markKeys.map((subject) => ({
    subject,
    obtainedMarks: payload.subjectMarks![subject],
    maxMarks: maxLookup.get(subject.trim().toLowerCase()) ?? 100,
  }));

  return { entries };
}

export function mapResultDalError(err: ResultDalError): NextResponse {
  const status =
    err.code === "FORBIDDEN"
      ? 403
      : err.code === "NOT_FOUND"
        ? 404
        : err.code === "CONFLICT"
          ? 409
          : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}
