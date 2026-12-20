-- Contributors may judge their own entries. Install all replacement guards
-- before retiring the earlier ones. No table contents or receipts change.
-- The previous Worker can still query the old eligible_replays view.
CREATE VIEW replay_candidates AS
 SELECT q.year,q.voter,q.priority,e.id,e.a,e.b FROM replay_queue q JOIN events e ON e.id=q.source
 WHERE (SELECT count(*) FROM entries WHERE live=1 AND year=q.year AND id IN(e.a,e.b))=2;
CREATE TRIGGER next_assignment_v2 BEFORE INSERT ON events WHEN NEW.kind='assign' BEGIN
 SELECT CASE WHEN NEW.replay_of IS NOT (SELECT id FROM replay_candidates
    WHERE year=NEW.year AND voter=NEW.voter ORDER BY priority DESC LIMIT 1)
    THEN raise(ABORT,'stale replay') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM current_holds WHERE year=NEW.year AND expires>NEW.at
   AND (voter=NEW.voter OR (NEW.replay_of IS NULL AND lo=min(NEW.a,NEW.b) AND hi=max(NEW.a,NEW.b))))
   THEN raise(ABORT,'reserved ballot') END;
END;
CREATE TRIGGER safe_moderation_v2 BEFORE INSERT ON events WHEN NEW.kind IN ('exclude','restore') BEGIN
 SELECT CASE WHEN NEW.actor=NEW.voter THEN raise(ABORT,'ineligible actor') END;
END;
-- A new photo credit can affect the mix on either side for any voter.
-- Replan only the affected speculative pairs. Preserve live and undone pairs.
CREATE TRIGGER refresh_previews AFTER UPDATE OF owner ON uploads WHEN NEW.owner<>OLD.owner BEGIN
 DELETE FROM upcoming WHERE year=NEW.year AND EXISTS(
   SELECT 1 FROM shots s WHERE s.upload=NEW.id AND s.entry IN(upcoming.lo,upcoming.hi)
 );
END;
CREATE TRIGGER ballot_guard_v4 BEFORE INSERT ON events WHEN NEW.kind IN('assign','choice','undo','skip') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE year=NEW.year AND active=1 AND opens<=NEW.at AND closes>NEW.at
 AND closes>CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER)) THEN raise(ABORT,'closed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM excluded WHERE year=NEW.year AND voter=NEW.voter) OR NOT EXISTS(SELECT 1 FROM people p JOIN memberships m ON m.person=p.id WHERE m.year=NEW.year AND p.id=NEW.voter AND (p.consent=1 OR (p.invited=1 AND EXISTS(SELECT 1 FROM seasons pvt WHERE pvt.year=NEW.year AND pvt.enrollment=0)))) THEN raise(ABORT,'ineligible') END;
 SELECT CASE WHEN NEW.kind<>'undo' AND
   (SELECT count(*) FROM entries WHERE year=NEW.year AND live=1 AND id IN(NEW.a,NEW.b))<>2
   THEN raise(ABORT,'ineligible') END;
 SELECT CASE WHEN NEW.kind IN ('choice','skip') AND NOT EXISTS(
 SELECT 1 FROM current_holds h JOIN events m ON m.aid=h.aid AND m.kind='assign'
 WHERE h.year=NEW.year AND h.voter=NEW.voter AND h.aid=NEW.aid AND m.a=NEW.a AND m.b=NEW.b AND h.expires>NEW.at)
 THEN raise(ABORT,'expired') END;
 SELECT CASE WHEN NEW.kind='choice' AND NEW.is_draw=0 AND (NEW.winner IS NULL OR NEW.winner NOT IN(NEW.a,NEW.b)) THEN raise(ABORT,'invalid winner') END;
 SELECT CASE WHEN NEW.kind='undo' AND NOT EXISTS(SELECT 1 FROM live_votes WHERE year=NEW.year AND voter=NEW.voter AND aid=NEW.aid AND id=(SELECT max(id) FROM live_votes WHERE year=NEW.year AND voter=NEW.voter)) THEN raise(ABORT,'invalid undo') END;
END;

DROP TRIGGER relink_previews;
DROP TRIGGER safe_link;
DROP TRIGGER safe_moderation;
DROP TRIGGER next_assignment;
DROP TRIGGER ballot_guard_v3;
