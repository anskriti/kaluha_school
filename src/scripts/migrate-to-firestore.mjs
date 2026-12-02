import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import nextEnv from "@next/env";
import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const { loadEnvConfig } = nextEnv;
const EXPECTED_PROJECT_ID = "kaluhahignschool";

const DEFAULT_PRISMA_DB = path.resolve(process.cwd(), "prisma/dev.db");
const DEFAULT_PB_SCHOOL_DB =
  process.env.PB_SCHOOL_DB_PATH ||
  "C:/Users/91964/Downloads/pocketbase_0.39.9_windows_amd64/school_pocketbase/pb_data/data.db";
const DEFAULT_PB_LEGACY_DB =
  process.env.PB_LEGACY_DB_PATH ||
  "C:/Users/91964/Downloads/pocketbase_0.39.9_windows_amd64/pb_data/data.db";

function openReadOnlyDb(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  return new DatabaseSync(dbPath, { readOnly: true });
}

function queryAll(db, tableName) {
  if (!db) return [];
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  if (!exists) return [];
  return db.prepare(`SELECT * FROM "${tableName}"`).all();
}

const APPROVED_EMPLOYEE_IDS = [
  "EMP001",
  "EMP002",
  "EMP003",
  "EMP004",
  "EMP005",
  "EMP006",
  "EMP007",
  "EMP008",
  "EMP009",
  "EMP010",
  "EMP012",
  "EMP013",
  "EMP014",
  "EMP015",
];

const EXCLUDED_DIRECTORY_REASONS = {
  EMP011: "Retired - excluded from active 14-teacher migration scope",
  EMP016: "No longer at the school - excluded from active 14-teacher migration scope",
};

function buildTeacherDirectoryPlan(schoolPbDb, legacyPbDb, prismaDb) {
  const directoryRows = queryAll(schoolPbDb, "teacher_directory");
  const approvedSet = new Set(APPROVED_EMPLOYEE_IDS);
  const rowsByEmployeeId = new Map(
    directoryRows.map((dir) => [String(dir.employee_id || "").trim().toUpperCase(), dir])
  );

  // Include only the 14 approved active teachers (EMP001-EMP010, EMP012-EMP015),
  // re-sequenced with displayOrder 1..14 and strictly limited to public directory fields.
  const included = APPROVED_EMPLOYEE_IDS.map((empId, index) => {
    const dir = rowsByEmployeeId.get(empId);
    if (!dir) {
      throw new Error(`Missing approved teacher_directory record: ${empId}`);
    }
    return {
      docId: dir.employee_id,
      employeeId: dir.employee_id,
      name: String(dir.name || "").trim(),
      designation: String(dir.designation || "").trim(),
      qualification: String(dir.qualification || "").trim(),
      subjects: String(dir.subject_role || "").trim(),
      imageUrl: null,
      imageStoragePath: null,
      isActive: Boolean(dir.is_active),
      displayOrder: index + 1,
      joinDate: null,
    };
  });

  const excludedDirectoryRows = directoryRows
    .filter((dir) => !approvedSet.has(String(dir.employee_id || "").trim().toUpperCase()))
    .sort((a, b) => String(a.employee_id).localeCompare(String(b.employee_id)))
    .map((dir) => {
      const empId = String(dir.employee_id || "").trim().toUpperCase();
      return {
        source: "school_pb.teacher_directory",
        id: dir.id,
        employeeId: dir.employee_id,
        name: dir.name,
        reason: EXCLUDED_DIRECTORY_REASONS[empId] || "Excluded from approved 14-teacher scope",
      };
    });

  const excluded = [
    ...excludedDirectoryRows,
    ...queryAll(prismaDb, "Teacher").map((t) => ({
      source: "prisma.Teacher",
      id: t.id,
      name: t.name,
      reason: "Excluded placeholder/sample Prisma teacher record",
    })),
    ...queryAll(schoolPbDb, "teachers").map((t) => ({
      source: "school_pb.teachers",
      id: t.id,
      name: t.name,
      reason: "Excluded duplicate teachers table with synthetic email/phone",
    })),
    ...queryAll(legacyPbDb, "teachers").map((t) => ({
      source: "pb_legacy.teachers",
      id: t.id,
      name: t.name,
      reason: "Excluded duplicate legacy teachers table with synthetic email/phone",
    })),
  ];

  return {
    targetCollection: "teacher_directory",
    selectedFields: [
      "docId",
      "employeeId",
      "name",
      "designation",
      "qualification",
      "subjects",
      "isActive",
      "displayOrder",
    ],
    included,
    excluded,
  };
}

function buildExcludedUsersReport(prismaDb, schoolPbDb, legacyPbDb) {
  const sources = [
    ["prisma.User", queryAll(prismaDb, "User")],
    ["school_pb.users", queryAll(schoolPbDb, "users")],
    ["school_pb.students", queryAll(schoolPbDb, "students")],
    ["school_pb.teacher_auth", queryAll(schoolPbDb, "teacher_auth")],
    ["pb_legacy.users", queryAll(legacyPbDb, "users")],
    ["pb_legacy.students", queryAll(legacyPbDb, "students")],
    ["pb_legacy.teachers_auth", queryAll(legacyPbDb, "teachers_auth")],
  ];

  const excluded = [];
  for (const [source, rows] of sources) {
    for (const row of rows) {
      excluded.push({
        source,
        id: row.id,
        username: String(row.username || "").trim() || null,
        role: String(row.role || "").trim() || null,
        reason: "Excluded all user/login accounts and passwords per finalized migration scope",
      });
    }
  }

  return {
    includedCount: 0,
    excludedCount: excluded.length,
    included: [],
    excluded,
  };
}

function buildExcludedOtherDataReport(prismaDb, schoolPbDb, legacyPbDb) {
  const otherSources = [
    ["prisma.Notice", queryAll(prismaDb, "Notice")],
    ["prisma.Event", queryAll(prismaDb, "Event")],
    ["prisma.SMCMember", queryAll(prismaDb, "SMCMember")],
    ["prisma.ManagingCommitteeMember", queryAll(prismaDb, "ManagingCommitteeMember")],
    ["prisma.WebSetting", queryAll(prismaDb, "WebSetting")],
    ["prisma.Homework", queryAll(prismaDb, "Homework")],
    ["prisma.Assignment", queryAll(prismaDb, "Assignment")],
    ["prisma.StudyMaterial", queryAll(prismaDb, "StudyMaterial")],
    ["prisma.Result", queryAll(prismaDb, "Result")],
    ["prisma.Application", queryAll(prismaDb, "Application")],
    ["prisma.ContactRequest", queryAll(prismaDb, "ContactRequest")],
    ["prisma.AlumniProfile", queryAll(prismaDb, "AlumniProfile")],
    ["prisma.Feedback", queryAll(prismaDb, "Feedback")],
    ["prisma.Complaint", queryAll(prismaDb, "Complaint")],
    ["prisma.NewsletterSubscriber", queryAll(prismaDb, "NewsletterSubscriber")],
    ["school_pb.complaints", queryAll(schoolPbDb, "complaints")],
    ["pb_legacy.feedbacks", queryAll(legacyPbDb, "feedbacks")],
    ["pb_legacy.bookings", queryAll(legacyPbDb, "bookings")],
    ["pb_legacy.admins_astroverse", queryAll(legacyPbDb, "admins_astroverse")],
  ];

  return otherSources
    .filter(([, rows]) => rows.length > 0)
    .map(([source, rows]) => ({
      source,
      count: rows.length,
      reason: "Excluded non-directory test/seed/template data per finalized migration scope",
    }));
}

function initFirebaseAdmin() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim()?.replace(/\\n/g, "\n");

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Missing FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, or FIREBASE_PRIVATE_KEY.");
  }
  if (projectId !== EXPECTED_PROJECT_ID) {
    throw new Error(`Refusing to run against unexpected project '${projectId}' (expected '${EXPECTED_PROJECT_ID}').`);
  }

  if (getApps().length > 0) {
    return getApp();
  }

  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
}

async function inspectLiveFirestoreState(db, includedTeachers) {
  const existingColsSnap = await db.listCollections();
  const existingCollections = [];
  for (const col of existingColsSnap) {
    const snap = await col.get();
    existingCollections.push({ collection: col.id, count: snap.size });
  }

  const schoolAdminMap = await db.collection("usernames").doc("schooladmin").get();
  const schoolAdminUid = schoolAdminMap.exists ? schoolAdminMap.data()?.uid : null;
  const schoolAdminUser = schoolAdminUid ? await db.collection("users").doc(schoolAdminUid).get() : null;

  const existingTeacherIds = [];
  for (const teacher of includedTeachers) {
    const snap = await db.collection("teacher_directory").doc(teacher.docId).get();
    if (snap.exists) existingTeacherIds.push(teacher.docId);
  }

  return {
    projectId: EXPECTED_PROJECT_ID,
    existingCollections,
    schoolAdminPreserved: Boolean(
      schoolAdminMap.exists &&
        schoolAdminUser?.exists &&
        schoolAdminUser.data()?.role === "ADMIN" &&
        schoolAdminUser.data()?.approvalStatus === "APPROVED" &&
        schoolAdminUser.data()?.accountStatus === "ACTIVE"
    ),
    existingTeacherDocsCount: existingTeacherIds.length,
    existingTeacherIds,
  };
}

async function main() {
  const isExecute = process.argv.includes("--execute");

  const prismaDb = openReadOnlyDb(DEFAULT_PRISMA_DB);
  const schoolPbDb = openReadOnlyDb(DEFAULT_PB_SCHOOL_DB);
  const legacyPbDb = openReadOnlyDb(DEFAULT_PB_LEGACY_DB);

  try {
    const teacherDirectory = buildTeacherDirectoryPlan(schoolPbDb, legacyPbDb, prismaDb);
    const users = buildExcludedUsersReport(prismaDb, schoolPbDb, legacyPbDb);
    const excludedOtherData = buildExcludedOtherDataReport(prismaDb, schoolPbDb, legacyPbDb);

    initFirebaseAdmin();
    const db = getFirestore();
    const preState = await inspectLiveFirestoreState(db, teacherDirectory.included);

    if (!preState.schoolAdminPreserved) {
      throw new Error("Verified schooladmin Admin account was not found in active approved state. Aborting.");
    }

    if (!isExecute) {
      const report = {
        mode: "DRY_RUN_READ_ONLY",
        firebaseWritesAttempted: 0,
        authAccountsMigrated: 0,
        livePreCheck: preState,
        sources: {
          prisma: Boolean(prismaDb),
          schoolPocketBase: Boolean(schoolPbDb),
          legacyPocketBase: Boolean(legacyPbDb),
        },
        schemaCollectionsStatus: {
          alreadyPopulated: preState.existingCollections,
          willPopulateNow: [{ collection: "teacher_directory", documentsToCreate: teacherDirectory.included.length - preState.existingTeacherDocsCount }],
          readyOnDemandCollections: [
            "otp_verifications",
            "faculty_directory_links",
            "web_settings",
            "notices",
            "events",
            "routines",
            "homeworks",
            "assignments",
            "study_materials",
            "videos",
            "attendance",
            "results",
            "applications",
            "complaints",
            "contact_requests",
            "alumni_profiles",
            "feedbacks",
            "newsletter_subscribers",
            "smc_members",
            "managing_committee_members",
          ],
        },
        summaryCounts: {
          teacherDirectoryIncluded: teacherDirectory.included.length,
          teacherDirectoryExcluded: teacherDirectory.excluded.length,
          userAccountsIncluded: users.includedCount,
          userAccountsExcluded: users.excludedCount,
          otherExcludedRecords: excludedOtherData.reduce((sum, entry) => sum + entry.count, 0),
        },
        teacher_directory: teacherDirectory,
        users,
        excludedOtherData,
      };

      console.log(JSON.stringify(report, null, 2));
      return;
    }

    const batch = db.batch();
    let createdCount = 0;
    const skippedExisting = [];

    for (const teacher of teacherDirectory.included) {
      const docRef = db.collection("teacher_directory").doc(teacher.docId);
      const snap = await docRef.get();
      if (snap.exists) {
        skippedExisting.push(teacher.docId);
        continue;
      }

      const now = FieldValue.serverTimestamp();
      batch.set(docRef, {
        employeeId: teacher.employeeId,
        name: teacher.name,
        designation: teacher.designation,
        qualification: teacher.qualification,
        subjects: teacher.subjects,
        imageUrl: null,
        imageStoragePath: null,
        isActive: teacher.isActive,
        displayOrder: teacher.displayOrder,
        joinDate: null,
        createdAt: now,
        updatedAt: now,
      });
      createdCount += 1;
    }

    if (createdCount > 0) {
      await batch.commit();
    }

    const postState = await inspectLiveFirestoreState(db, teacherDirectory.included);

    console.log(
      JSON.stringify(
        {
          mode: "EXECUTED",
          projectId: EXPECTED_PROJECT_ID,
          teacherDirectoryCreated: createdCount,
          teacherDirectorySkippedExisting: skippedExisting,
          postVerification: postState,
          excludedSummary: {
            teacherDirectoryExcluded: teacherDirectory.excluded.length,
            userAccountsExcluded: users.excludedCount,
            otherExcludedRecords: excludedOtherData.reduce((sum, entry) => sum + entry.count, 0),
          },
        },
        null,
        2
      )
    );
  } finally {
    prismaDb?.close();
    schoolPbDb?.close();
    legacyPbDb?.close();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err?.message || err);
  process.exit(1);
});
