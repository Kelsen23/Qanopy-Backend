import mongoose, { Schema } from "mongoose";

const codeFragmentSchema = new Schema(
  {
    blockId: { type: String, required: true },
    language: String,
    startOffset: { type: Number, min: 0, required: true },
    endOffset: { type: Number, min: 0, required: true },
    fragmentIndex: { type: Number, min: 1, required: true },
    fragmentCount: { type: Number, min: 1, required: true },
  },
  { _id: false },
);

const aiAnswerChunkSchema = new Schema(
  {
    answerId: {
      type: Schema.Types.ObjectId,
      ref: "AiAnswer",
      required: true,
    },
    questionId: {
      type: Schema.Types.ObjectId,
      ref: "Question",
      required: true,
    },
    questionVersion: { type: Number, min: 1, required: true },
    aiAnswerVersion: { type: Number, min: 1, required: true },
    contentHash: { type: String, required: true },
    chunkerVersion: { type: String, required: true },
    chunkIndex: { type: Number, min: 0, required: true },
    text: { type: String, required: true },
    embeddingInput: { type: String, required: true },
    headingPath: { type: [String], default: [] },
    codeFragment: codeFragmentSchema,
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

aiAnswerChunkSchema.index(
  { answerId: 1, contentHash: 1, chunkerVersion: 1, chunkIndex: 1 },
  { unique: true },
);
aiAnswerChunkSchema.index({
  questionId: 1,
  questionVersion: 1,
  chunkerVersion: 1,
});

export default mongoose.model(
  "AiAnswerChunk",
  aiAnswerChunkSchema,
  "ai_answer_chunks",
);
