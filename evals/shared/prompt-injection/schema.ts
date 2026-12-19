import z from "zod";

const promptInjectionRiskSchema = z.enum(["NONE", "LOW", "MEDIUM", "HIGH"]);

export { promptInjectionRiskSchema };
