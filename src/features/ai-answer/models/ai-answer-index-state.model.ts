import mongoose, { Schema } from "mongoose";

const aiAnswerIndexStateSchema = new Schema(
  {
    answerId: {
      type: Schema.Types.ObjectId,
      ref: "AiAnswer",
      required: true,
    },
    contentHash: { type: String, required: true },
    chunkerVersion: { type: String, required: true },
    model: { type: String, required: true },
    representationVersion: { type: String, required: true },
    status: {
      type: String,
      enum: ["PENDING", "PROCESSING", "READY", "FAILED"],
      default: "PENDING",
      required: true,
    },
    chunkCount: { type: Number, min: 0, default: 0 },
    dimensions: { type: Number, min: 1 },
    indexedAt: Date,
    indexingError: String,
    indexingLeaseId: String,
    indexingLeaseExpiresAt: Date,
  },
  {
    timestamps: true,
  },
);

aiAnswerIndexStateSchema.index(
  {
    answerId: 1,
    contentHash: 1,
    chunkerVersion: 1,
    model: 1,
    representationVersion: 1,
  },
  { unique: true },
);
aiAnswerIndexStateSchema.index({ status: 1, indexingLeaseExpiresAt: 1 });

export default mongoose.model(
  "AiAnswerIndexState",
  aiAnswerIndexStateSchema,
  "ai_answer_index_states",
);
