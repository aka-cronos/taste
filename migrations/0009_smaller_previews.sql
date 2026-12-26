-- Previews are now at most 600 px wide, not 800. Marks the images that have
-- one as pending, so the backfill remakes their lighter versions. Until it
-- does, they keep showing the versions they have.
UPDATE item_media SET variants_at = NULL WHERE preview_key IS NOT NULL;
