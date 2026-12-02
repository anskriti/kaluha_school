import { createMediaItemHandlers } from "@/lib/firebase-media-routes";
import { COLLECTIONS } from "@/types/firestore.types";

export const { GET, PUT, PATCH, DELETE } = createMediaItemHandlers({
  collectionName: COLLECTIONS.VIDEOS,
  singularLabel: "video",
  pluralLabel: "videos",
});
