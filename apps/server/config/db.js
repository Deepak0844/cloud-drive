import mongoose from "mongoose";

// Models
import Folder from "#models/Folder.js";

// Config
import EnvConfig from "#config/env.js";

// Utils
import logger from "#utils/logger.js";

/**
 * Drops the original folder-name index, which also covered trashed folders. Mongoose creates its
 * replacement (see models/Folder.js) but never removes an index that is no longer declared.
 */
export async function dropLegacyFolderNameIndex() {
  const indexes = await Folder.collection.indexes().catch(() => []); // collection may not exist yet
  if (indexes.some((index) => index.name === "name_1_user_1_parent_1")) {
    await Folder.collection.dropIndex("name_1_user_1_parent_1");
    logger.info("Dropped legacy folder name index");
  }
}

export default async function connectToDatabase() {
  try {
    await mongoose.connect(EnvConfig.MONGODB_URI, { dbName: "cloud-drive" });
    logger.info("✅ Connected to MongoDB");
    await dropLegacyFolderNameIndex();
  } catch (err) {
    logger.error("❌ MongoDB connection error:", err);
  }
}
