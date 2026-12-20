CREATE TRIGGER catch_late_writes BEFORE INSERT ON events WHEN NEW.kind IN('exclude','restore') BEGIN
 SELECT CASE WHEN NEW.prior IS NOT (SELECT current_snapshot FROM seasons WHERE year=NEW.year)
 OR (NOT EXISTS(SELECT 1 FROM events WHERE revision=NEW.revision) AND
 (SELECT cutoff FROM snapshots WHERE id=NEW.prior) <> coalesce((SELECT max(id) FROM events WHERE year=NEW.year AND kind IN('choice','undo','exclude','restore')),0))
 THEN raise(ABORT,'stale snapshot') END;
END;
CREATE INDEX correction_revision ON events(revision) WHERE revision IS NOT NULL;
CREATE INDEX active_people ON memberships(person);
CREATE INDEX snapshot_by_season ON snapshots(year,final,cutoff);
