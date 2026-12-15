DROP INDEX IF EXISTS avs_profiles_search_norm_trgm_idx;
DROP INDEX IF EXISTS news_posts_search_norm_trgm_idx;
DROP INDEX IF EXISTS resources_search_norm_trgm_idx;
DROP INDEX IF EXISTS course_modules_search_norm_trgm_idx;
DROP INDEX IF EXISTS courses_search_norm_trgm_idx;
DROP FUNCTION IF EXISTS public.anei_normalize_search(text);
