import { createFacultyTaskItemHandlers } from "@/lib/firebase-task-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, PUT, PATCH, DELETE } = createFacultyTaskItemHandlers({
  collectionName: COLLECTIONS.ASSIGNMENTS,
  singularLabel: "assignment",
  pluralLabel: "assignments",
  defaultDeadlineHours: 48,
});
