import dotenv from "dotenv";

import { PrismaClient } from "../../generated/prisma/client.js";

import { prismaConfigSchema } from "./validations/prisma.schema.js";

dotenv.config();

prismaConfigSchema.parse(process.env);

const prisma = new PrismaClient();

export default prisma;
