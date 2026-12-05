import mongoose, { Schema } from "mongoose";

const knowledgeDocumentSchema = new Schema(
  {
    sourceId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeSource",
      required: true,
    },
    canonicalUrl: { type: String, required: true },
    urlHash: { type: String, required: true },
    title: { type: String, required: true },
    publisher: { type: String, required: true },
    sourceType: {
      type: String,
      enum: ["OFFICIAL_DOCS", "THIRD_PARTY"],
      required: true,
    },
    technology: String,
    versions: { type: [String], default: [] },
    status: {
      type: String,
      enum: ["ACTIVE", "DISABLED", "MISSING_PENDING_VERIFICATION", "REMOVED"],
      required: true,
      default: "DISABLED",
    },
    activeRevisionId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeDocumentRevision",
      default: null,
    },
    desiredRevisionId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeDocumentRevision",
      default: null,
    },
    lastSeenAt: Date,
    lastCrawledAt: Date,
    missingSince: Date,
    missingConfirmationCount: { type: Number, min: 0, default: 0 },
    lastMissingRunId: String,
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

knowledgeDocumentSchema.index({ sourceId: 1, urlHash: 1 }, { unique: true });
knowledgeDocumentSchema.index({ sourceId: 1, status: 1, lastCrawledAt: 1 });
knowledgeDocumentSchema.index({ activeRevisionId: 1 });
knowledgeDocumentSchema.index({ updatedAt: -1 });

export default mongoose.model(
  "KnowledgeDocument",
  knowledgeDocumentSchema,
  "knowledge_documents",
);
