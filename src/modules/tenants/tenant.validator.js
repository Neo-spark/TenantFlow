const { z } = require("zod");

const createTenantSchema = z.object({
    name: z.string().trim().min(2).max(100),
    slug: z.string()
        .trim()
        .min(1)
        .max(50)
        .regex(/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/),
    owner: z.object({
        name: z.string().trim().min(2).max(100),
        email: z.string().trim().email().transform((email) => email.toLowerCase()),
        password: z.string()
            .min(12)
            .refine((password) => Buffer.byteLength(password, "utf8") <= 72, {
                message: "Password must be 72 bytes or fewer"
            })
    }).strict()
}).strict();

module.exports = { createTenantSchema };