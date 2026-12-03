const { z } = require("zod");

const loginSchema = z.object({
    tenantSlug: z.string()
        .trim()
        .toLowerCase()
        .min(1)
        .max(50)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    email: z.string()
        .trim()
        .email()
        .transform((email) => email.toLowerCase()),
    password: z.string()
        .min(1)
        .refine((password) => Buffer.byteLength(password, "utf8") <= 72, {
            message: "Password must be 72 bytes or fewer"
        })
}).strict();

const emptyBodySchema = z.object({}).strict();

module.exports = { loginSchema, emptyBodySchema };