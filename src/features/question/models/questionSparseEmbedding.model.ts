import mongoose, { Schema } from "mongoose";

const questionSparseEmbeddingSchema = new Schema(
  {
    questionId: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },
    version: { type: Number, required: true, min: 1 },

    indices: { type: [Number], required: true },
    values: { type: [Number], required: true },

    model: { type: String, required: true },
    representationVersion: { type: String, required: true },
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

questionSparseEmbeddingSchema.index(
  { questionId: 1, version: 1, model: 1, representationVersion: 1 },
  { unique: true },
);
questionSparseEmbeddingSchema.index({
  representationVersion: 1,
  model: 1,
  questionId: 1,
  version: 1,
});

export default mongoose.model(
  "QuestionSparseEmbedding",
  questionSparseEmbeddingSchema,
  "question_sparse_embeddings",
);
