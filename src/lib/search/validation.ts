import { z } from "zod";
import { normalizeSearchText } from "@/lib/search/normalize";
import { SEARCH_ENTITY_TYPES, type SearchFilterType } from "@/lib/search/types";
import type { Locale } from "@/types";

const INVISIBLE_CONTROL_RE = /[\u0000-\u001F\u007F\u200B-\u200F\uFEFF\u061C\u202A-\u202E\u2066-\u2069]/g;

export const searchQuerySchema = z.object({
  q: z
    .string()
    .transform((val) => val.normalize("NFKC").replace(INVISIBLE_CONTROL_RE, "").trim())
    .refine((val) => val.length >= 2, {
      message: "Search query must be at least 2 characters",
    })
    .refine((val) => val.length <= 100, {
      message: "Search query must be at most 100 characters",
    })
    .refine((val) => normalizeSearchText(val).length >= 1, {
      message: "Search query must contain searchable characters",
    }),
  locale: z.enum(["fr", "ar", "en"]).default("fr"),
  type: z.enum(["all", ...SEARCH_ENTITY_TYPES]).default("all"),
  limit: z.coerce.number().int().min(1).max(20).default(3),
});

export type ValidatedSearchParams = {
  q: string;
  locale: Locale;
  type: SearchFilterType;
  limit: number;
};

export function parseSearchUrlParams(searchParams: URLSearchParams) {
  return searchQuerySchema.safeParse({
    q: searchParams.get("q") ?? "",
    locale: searchParams.get("locale") ?? undefined,
    type: searchParams.get("type") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });
}
