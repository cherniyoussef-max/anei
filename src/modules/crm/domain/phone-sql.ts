import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/**
 * Shared SQL port of `normalizeWhatsAppPhone` (ASCII digits, 8-digit Tunisian
 * local rule, 11..15 total digits). Kept as a single helper so broadcasts,
 * pipeline reporting KPIs, and migrations never drift on phone normalization.
 */
export function normalizeWhatsAppPhoneSql(phoneCol: SQLWrapper): SQL {
  return sql`case
    when ${phoneCol} is null or ${phoneCol} = '' then null
    else (
      select case when length(v.norm) between 11 and 15 then v.norm else null end
      from (
        select case
          when length(d.digits) = 8 and left(d.digits, 3) <> '216' and strpos(${phoneCol}, '+') = 0
            then '216' || d.digits
          else d.digits
        end as norm
        from (select regexp_replace(${phoneCol}, '[^0123456789]', '', 'g') as digits) d
      ) v
    )
  end`;
}
