-- Speculative crops are short-lived. There is still only one active ballot
-- per member. Nothing in this table contributes to votes or assignment history.
CREATE TABLE upcoming(
 seq INTEGER PRIMARY KEY,
 year INTEGER NOT NULL REFERENCES seasons,
 voter TEXT NOT NULL REFERENCES people,
 lo TEXT NOT NULL REFERENCES entries,
 hi TEXT NOT NULL REFERENCES entries,
 expires INTEGER NOT NULL,
 CHECK(lo<hi), UNIQUE(year,lo,hi)
);
CREATE INDEX ahead_by_voter ON upcoming(year,voter,seq);
CREATE TRIGGER consume_preview AFTER INSERT ON events WHEN NEW.kind='assign' BEGIN
 DELETE FROM upcoming WHERE year=NEW.year AND lo=min(NEW.a,NEW.b) AND hi=max(NEW.a,NEW.b);
END;
CREATE TRIGGER clear_previews AFTER INSERT ON events WHEN NEW.kind='exclude' BEGIN
 DELETE FROM upcoming WHERE year=NEW.year AND voter=NEW.voter;
END;
CREATE TRIGGER relink_previews AFTER UPDATE OF owner ON uploads WHEN NEW.owner<>OLD.owner BEGIN
 DELETE FROM upcoming WHERE year=NEW.year AND voter=NEW.owner AND EXISTS(
   SELECT 1 FROM shots s WHERE s.upload=NEW.id AND s.entry IN(upcoming.lo,upcoming.hi)
 );
END;

-- Install the full replacement guard before retiring the old trigger.
-- The Worker can additionally require acknowledgement for private invites.
-- Open enrollment and non-invited members always need explicit acknowledgement.
CREATE TRIGGER ballot_guard_v2 BEFORE INSERT ON events WHEN NEW.kind IN('assign','choice','undo','skip') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE year=NEW.year AND active=1 AND opens<=NEW.at AND closes>NEW.at
 AND closes>CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER)) THEN raise(ABORT,'closed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM excluded WHERE year=NEW.year AND voter=NEW.voter) OR NOT EXISTS(SELECT 1 FROM people p JOIN memberships m ON m.person=p.id WHERE m.year=NEW.year AND p.id=NEW.voter AND (p.consent=1 OR (p.invited=1 AND EXISTS(SELECT 1 FROM seasons pvt WHERE pvt.year=NEW.year AND pvt.enrollment=0)))) THEN raise(ABORT,'ineligible') END;
 SELECT CASE WHEN NEW.kind<>'undo' AND ((SELECT count(*) FROM entries WHERE year=NEW.year AND live=1 AND id IN(NEW.a,NEW.b))<>2 OR EXISTS(
 SELECT 1 FROM shots s JOIN uploads u ON u.id=s.upload WHERE s.entry IN(NEW.a,NEW.b) AND u.owner=NEW.voter
 )) THEN raise(ABORT,'ineligible') END;
 SELECT CASE WHEN NEW.kind IN ('choice','skip') AND NOT EXISTS(
 SELECT 1 FROM holds h JOIN events m ON m.aid=h.aid AND m.kind='assign'
 WHERE h.year=NEW.year AND h.voter=NEW.voter AND h.aid=NEW.aid AND m.a=NEW.a AND m.b=NEW.b AND h.expires>NEW.at)
 THEN raise(ABORT,'expired') END;
 SELECT CASE WHEN NEW.kind='choice' AND (NEW.winner IS NULL OR NEW.winner NOT IN(NEW.a,NEW.b)) THEN raise(ABORT,'invalid winner') END;
 SELECT CASE WHEN NEW.kind='undo' AND NOT EXISTS(SELECT 1 FROM live_votes WHERE year=NEW.year AND voter=NEW.voter AND aid=NEW.aid AND id=(SELECT max(id) FROM live_votes WHERE year=NEW.year AND voter=NEW.voter)) THEN raise(ABORT,'invalid undo') END;
END;
DROP TRIGGER ballot_guard;
