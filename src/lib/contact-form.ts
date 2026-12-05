import { z } from "zod";

export const contactFields = ["name", "email", "subject", "message"] as const;
export type ContactField = (typeof contactFields)[number];

export const contactLimits = {
  name: { min: 2, max: 100 },
  email: { max: 200 },
  subject: { min: 3, max: 160 },
  message: { min: 10, max: 5000 },
};

export const contactSchema = z.object({
  name: z.string().trim().min(contactLimits.name.min).max(contactLimits.name.max),
  email: z.string().trim().max(contactLimits.email.max).pipe(z.email()),
  subject: z.string().trim().min(contactLimits.subject.min).max(contactLimits.subject.max),
  message: z.string().trim().min(contactLimits.message.min).max(contactLimits.message.max),
  locale: z.enum(["fr", "ar", "en"]).default("fr"),
  requestId: z.string().uuid().optional(),
}).strict();

export function invalidContactFields(error: z.ZodError) {
  return contactFields.filter(field => error.issues.some(issue => issue.path[0] === field));
}
