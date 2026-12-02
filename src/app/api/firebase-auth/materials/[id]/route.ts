import { createMediaItemHandlers } from "@/lib/firebase-media-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, PUT, PATCH, DELETE } = createMediaItemHandlers({
  collectionName: COLLECTIONS.STUDY_MATERIALS,
  singularLabel: "study material",
  pluralLabel: "study materials",
});
