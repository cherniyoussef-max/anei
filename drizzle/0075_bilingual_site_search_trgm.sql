-- Additive bilingual (French + Arabic) search normalization & pg_trgm GIN indexes.
-- Non-destructive: creates extensions, immutable normalization function, and partial GIN indexes
-- over public/published catalog records only.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE OR REPLACE FUNCTION public.anei_normalize_search(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $fn$
  SELECT btrim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            lower(
              replace(
                replace(
                  replace(
                    replace(
                      replace(
                        translate(
                          regexp_replace(
                            input,
                            '[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\uFEFF\u061C\u202A-\u202E\u2066-\u2069]',
                            '',
                            'g'
                          ),
                          'أإآٱةىؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖØòóôõöøÙÚÛÜùúûüÝŸýÿ',
                          'اااايهوي01234567890123456789aaaaaaaaaaaacceeeeeeeeiiiiiiiinnoooooooooooouuuuuuuuyyyy'
                        ),
                        'Œ', 'oe'
                      ),
                      'œ', 'oe'
                    ),
                    'Æ', 'ae'
                  ),
                  'æ', 'ae'
                ),
                'ß', 'ss'
              )
            ),
            '(^|[^[:alnum:]])(?:l|d|qu|c|j|m|n|s|t)[''’ʼ`](?=[[:alnum:]])',
            '\1',
            'gi'
          ),
          '[^[:alnum:]\s]+',
          ' ',
          'g'
        ),
        '(^|\s)ال([\u0600-\u06FF]{2,})',
        '\1\2',
        'g'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$fn$;

CREATE INDEX IF NOT EXISTS courses_search_norm_trgm_idx
  ON courses
  USING gin (
    public.anei_normalize_search(
      title_fr || ' ' || title_ar || ' ' || summary_fr || ' ' || summary_ar || ' ' || trainer_name || ' ' || category
    ) gin_trgm_ops
  )
  WHERE published = true;

CREATE INDEX IF NOT EXISTS course_modules_search_norm_trgm_idx
  ON course_modules
  USING gin (
    public.anei_normalize_search(
      title_fr || ' ' || title_ar || ' ' || description_fr || ' ' || description_ar
    ) gin_trgm_ops
  );

CREATE INDEX IF NOT EXISTS resources_search_norm_trgm_idx
  ON resources
  USING gin (
    public.anei_normalize_search(
      title_fr || ' ' || title_ar || ' ' || description_fr || ' ' || description_ar || ' ' || audience_fr || ' ' || audience_ar || ' ' || type
    ) gin_trgm_ops
  )
  WHERE published = true;

CREATE INDEX IF NOT EXISTS news_posts_search_norm_trgm_idx
  ON news_posts
  USING gin (
    public.anei_normalize_search(
      title_fr || ' ' || title_ar || ' ' || excerpt_fr || ' ' || excerpt_ar || ' ' || tag_fr || ' ' || tag_ar || ' ' || content_fr || ' ' || content_ar
    ) gin_trgm_ops
  )
  WHERE published = true;

CREATE INDEX IF NOT EXISTS avs_profiles_search_norm_trgm_idx
  ON avs_profiles
  USING gin (
    public.anei_normalize_search(
      display_name || ' ' || specialty_fr || ' ' || specialty_ar || ' ' || city_fr || ' ' || city_ar || ' ' || governorate_fr || ' ' || governorate_ar || ' ' || bio_fr || ' ' || bio_ar || ' ' || coalesce(workplace_name, '')
    ) gin_trgm_ops
  )
  WHERE visible = true;
