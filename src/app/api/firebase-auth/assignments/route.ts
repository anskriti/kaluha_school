import { createFacultyTaskCollectionHandlers } from "@/lib/firebase-task-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, POST } = createFacultyTaskCollectionHandlers({
  collectionName: COLLECTIONS.ASSIGNMENTS,
  singularLabel: "assignment",
  pluralLabel: "assignments",
  defaultDeadlineHours: 48,
});
