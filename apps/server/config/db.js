import mongoose from "mongoose";

// Models
import File from "#models/File.js";
import Folder from "#models/Folder.js";

// Config
import EnvConfig from "#config/env.js";

// Utils
import logger from "#utils/logger.js";

// Indexes that were replaced by better ones. Mongoose creates new indexes but never removes old ones.
const REPLACED_INDEXES = [
  { model: Folder, name: "name_1_user_1_parent_1" }, // also covered trashed folders
  { model: File, name: "user_1_is_deleted_1" },
  { model: File, name: "user_1_last_opened_at_-1" },
];

/** Drops replaced indexes that still exist in the database. */
export async function dropReplacedIndexes() {
  for (const { model, name } of REPLACED_INDEXES) {
    const indexes = await model.collection.indexes().catch(() => []); // collection may not exist yet
    if (indexes.some((index) => index.name === name)) {
      await model.collection.dropIndex(name);
      logger.info(`Dropped replaced index ${name}`);
    }
  }
}

/** Connects to MongoDB. Mongoose does not repeat a failed first attempt, so the caller has to handle it. */
export default async function connectToDatabase() {
  try {
    await mongoose.connect(EnvConfig.MONGODB_URI, { dbName: "cloud-drive" });
    logger.info("✅ Connected to MongoDB");
  } catch (ex) {
    logger.error("❌ MongoDB connection error:", ex);
    throw ex;
  }
  await dropReplacedIndexes().catch((ex) => logger.error("Could not drop replaced indexes:", ex));
}
