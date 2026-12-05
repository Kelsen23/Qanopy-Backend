import mongoose, { Schema } from "mongoose";

const userInterestSchema = new Schema(
  {
    userId: { type: String, required: true },
    interests: {
      type: [
        {
          tag: { type: String, required: true },
          score: { type: Number, default: 0, min: 0 },
        },
      ],
      default: [],
    },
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

userInterestSchema.index({ userId: 1 }, { unique: true });

export default mongoose.model(
  "UserInterest",
  userInterestSchema,
  "user_interests",
);
