require("dotenv").config();
const { z } = require("zod");

const secretSchema = z.string().refine(
    (value) => Buffer.byteLength(value, "utf8") >= 32,
    "must be at least 32 bytes"
);

const envSchema = z.object({
    MONGODB_URI: z.string().trim().min(1, "is required"),
    JWT_SECRET: secretSchema,
    JWT_REFRESH_SECRET: secretSchema,
    PORT: z.coerce.number().int().positive().default(5000),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10000)
}).superRefine((env, ctx) => {
    if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
        ctx.addIssue({
            code: "custom",
            path: ["JWT_REFRESH_SECRET"],
            message: "must differ from JWT_SECRET"
        });
    }
});

const validateEnv = () => {
    const result = envSchema.safeParse(process.env);

    if (!result.success) {
        const details = result.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; ");

        throw new Error(`Invalid environment configuration: ${details}`);
    }

    return result.data;
};

module.exports = { validateEnv };