import { createMediaCollectionHandlers } from "@/lib/firebase-media-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, POST } = createMediaCollectionHandlers({
  collectionName: COLLECTIONS.STUDY_MATERIALS,
  singularLabel: "study material",
  pluralLabel: "study materials",
});
