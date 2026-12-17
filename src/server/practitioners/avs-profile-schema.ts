import { z } from "zod";

export const avsProfilePatchSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    cityFr: z.string().trim().min(2).max(120),
    cityAr: z.string().trim().min(2).max(120),
    governorateFr: z.string().trim().min(2).max(100),
    governorateAr: z.string().trim().min(2).max(100),
    specialtyFr: z.string().trim().min(2).max(180),
    specialtyAr: z.string().trim().min(2).max(180),
    availabilityFr: z.string().trim().min(2).max(180),
    availabilityAr: z.string().trim().min(2).max(180),
    interventionDomains: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    pedagogicalMethods: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    schoolsCoveredFr: z.string().trim().max(300).optional(),
    schoolsCoveredAr: z.string().trim().max(300).optional(),
    hourlyRateTnd: z.coerce.number().min(5).max(300).optional(),
    experienceYears: z.coerce.number().int().min(0).max(50).optional(),
    phone: z.string().trim().max(30).optional(),
    email: z.union([z.literal(""), z.string().trim().email().max(200)]).optional(),
    bioFr: z.string().trim().max(3000).optional(),
    bioAr: z.string().trim().max(3000).optional(),
    addressFr: z.string().trim().max(200).optional(),
    addressAr: z.string().trim().max(200).optional(),
  })
  .strict();

export function normalizeAvsProfileEmail(email: string | undefined): string | undefined {
  if (!email) return undefined;
  const trimmed = email.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
