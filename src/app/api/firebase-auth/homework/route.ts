import { createFacultyTaskCollectionHandlers } from "@/lib/firebase-task-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, POST } = createFacultyTaskCollectionHandlers({
  collectionName: COLLECTIONS.HOMEWORKS,
  singularLabel: "homework",
  pluralLabel: "homework",
  defaultDeadlineHours: 24,
});
