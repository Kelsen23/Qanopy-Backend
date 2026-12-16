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

const knowledgeChunkSchema = new Schema(
  {
    documentId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeDocument",
      required: true,
    },
    revisionId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeDocumentRevision",
      required: true,
    },
    sourceId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeSource",
      required: true,
    },
    chunkIndex: { type: Number, required: true, min: 0 },
    chunkHash: { type: String, required: true },
    text: { type: String, required: true },
    headingPath: { type: [String], default: [] },
    codeFragment: codeFragmentSchema,
    contentType: {
      type: String,
      enum: ["PROSE", "CODE", "TABLE", "WARNING", "LIST", "OTHER"],
      required: true,
    },
    canonicalUrl: { type: String, required: true },
    title: { type: String, required: true },
    publisher: { type: String, required: true },
    sourceType: {
      type: String,
      enum: ["OFFICIAL_DOCS", "THIRD_PARTY"],
      required: true,
    },
    technology: String,
    versions: { type: [String], default: [] },
    chunkerVersion: { type: String, required: true },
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

knowledgeChunkSchema.index(
  { revisionId: 1, chunkerVersion: 1, chunkIndex: 1 },
  { unique: true },
);
knowledgeChunkSchema.index({ sourceId: 1, documentId: 1, revisionId: 1 });

export default mongoose.model(
  "KnowledgeChunk",
  knowledgeChunkSchema,
  "knowledge_chunks",
);
