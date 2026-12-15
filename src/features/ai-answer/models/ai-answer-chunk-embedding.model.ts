import mongoose, { Schema } from "mongoose";

const aiAnswerChunkEmbeddingSchema = new Schema(
  {
    chunkId: {
      type: Schema.Types.ObjectId,
      ref: "AiAnswerChunk",
      required: true,
    },
    model: { type: String, required: true },
    dimensions: { type: Number, min: 1, required: true },
    representationVersion: { type: String, required: true },
    vector: { type: [Number], required: true },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      versionKey: false,
      transform: (_, ret) => {
        const { _id, ...document } = ret;
        return { ...document, id: _id };
      },
    },
  },
);

aiAnswerChunkEmbeddingSchema.index(
  { chunkId: 1, model: 1, representationVersion: 1 },
  { unique: true },
);
aiAnswerChunkEmbeddingSchema.index({ model: 1, representationVersion: 1 });

export default mongoose.model(
  "AiAnswerChunkEmbedding",
  aiAnswerChunkEmbeddingSchema,
  "ai_answer_chunk_embeddings",
);
