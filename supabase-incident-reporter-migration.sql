-- ============================================================================
-- FACTORYOPS INCIDENT REPORTER IDENTITY MIGRATION
-- Purpose: Add nullable reported_by_user_id column to public.incidents
-- Historical records remain untouched with NULL reported_by_user_id.
-- ============================================================================

ALTER TABLE public.incidents
ADD COLUMN IF NOT EXISTS reported_by_user_id TEXT;

-- Index for efficient filtering of incidents reported by a specific user
CREATE INDEX IF NOT EXISTS idx_incidents_reported_by_user_id
ON public.incidents (reported_by_user_id);

-- Index for factory-scoped personal incident queries
CREATE INDEX IF NOT EXISTS idx_incidents_factory_reporter
ON public.incidents (factory_id, reported_by_user_id);
