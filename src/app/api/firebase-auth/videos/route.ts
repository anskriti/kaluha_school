import { createMediaCollectionHandlers } from "@/lib/firebase-media-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, POST } = createMediaCollectionHandlers({
  collectionName: COLLECTIONS.VIDEOS,
  singularLabel: "video",
  pluralLabel: "videos",
});
