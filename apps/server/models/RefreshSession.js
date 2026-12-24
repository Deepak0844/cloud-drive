import mongoose from "mongoose";

/**
 * One signed-in device. Tokens are stored only as SHA-256 hashes.
 */
const refreshSessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Shared by sessions that grew out of the same login, so a stolen token can revoke all of them
    family: { type: String, required: true, index: true },
    token_hash: { type: String, required: true, unique: true },
    previous_token_hash: { type: String, default: null, index: true },
    rotated_at: { type: Date, default: null },
    expires_at: { type: Date, required: true },
  },
  { timestamps: true }
);

// MongoDB removes expired sessions itself
refreshSessionSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("RefreshSession", refreshSessionSchema);
