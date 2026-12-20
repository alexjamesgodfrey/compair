-- Old choices and skips remain immutable. A drawn choice has no winner.
ALTER TABLE events ADD COLUMN is_draw INTEGER NOT NULL DEFAULT 0
 CHECK(is_draw=0 OR (is_draw=1 AND kind='choice' AND winner IS NULL));
ALTER TABLE events ADD COLUMN replay_of INTEGER REFERENCES events(id);
-- A normal deal can never repeat. Replays require a single-use instruction
-- from a validated undo and a new assignment, expiry and idempotency key.
CREATE TABLE replay_queue(
 year INTEGER NOT NULL REFERENCES seasons, voter TEXT NOT NULL REFERENCES people,
 source INTEGER PRIMARY KEY REFERENCES events(id), priority INTEGER NOT NULL
);
CREATE INDEX next_replay ON replay_queue(year,voter,priority DESC);
-- A normal pair stays exclusive. A member must also be able to revisit
-- their own decision while another member has since drawn that same pair.
-- Keep those short-lived replay holds separate from the ordinary lease.
CREATE TABLE replay_holds(
 year INTEGER NOT NULL, voter TEXT NOT NULL, aid TEXT NOT NULL UNIQUE,
 lo TEXT NOT NULL, hi TEXT NOT NULL, expires INTEGER NOT NULL,
 PRIMARY KEY(year,voter)
);
CREATE VIEW current_holds AS
 SELECT * FROM holds UNION ALL SELECT * FROM replay_holds;
CREATE VIEW eligible_replays AS
 SELECT q.year,q.voter,q.priority,e.id,e.a,e.b FROM replay_queue q JOIN events e ON e.id=q.source
 WHERE NOT EXISTS(SELECT 1 FROM shots sh JOIN uploads u ON u.id=sh.upload
   WHERE u.owner=q.voter AND sh.entry IN(e.a,e.b))
 AND (SELECT count(*) FROM entries WHERE live=1 AND year=q.year AND id IN(e.a,e.b))=2;
CREATE TRIGGER next_assignment BEFORE INSERT ON events WHEN NEW.kind='assign' BEGIN
 SELECT CASE WHEN NEW.replay_of IS NOT (SELECT id FROM eligible_replays
    WHERE year=NEW.year AND voter=NEW.voter ORDER BY priority DESC LIMIT 1)
    THEN raise(ABORT,'stale replay') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM current_holds WHERE year=NEW.year AND expires>NEW.at
   AND (voter=NEW.voter OR (NEW.replay_of IS NULL AND lo=min(NEW.a,NEW.b) AND hi=max(NEW.a,NEW.b))))
   THEN raise(ABORT,'reserved ballot') END;
END;
CREATE TRIGGER reserve_v3 AFTER INSERT ON events WHEN NEW.kind='assign' BEGIN
 DELETE FROM holds WHERE expires<=NEW.at;
 DELETE FROM replay_holds WHERE expires<=NEW.at;
 INSERT INTO holds SELECT NEW.year,NEW.voter,NEW.aid,min(NEW.a,NEW.b),max(NEW.a,NEW.b),NEW.expires
 WHERE NEW.replay_of IS NULL;
 INSERT INTO replay_holds SELECT NEW.year,NEW.voter,NEW.aid,min(NEW.a,NEW.b),max(NEW.a,NEW.b),NEW.expires
 WHERE NEW.replay_of IS NOT NULL;
END;
DROP TRIGGER reserve;
CREATE TRIGGER release_replay AFTER INSERT ON events WHEN NEW.kind IN ('choice','skip','exclude') BEGIN
 DELETE FROM replay_holds WHERE year=NEW.year AND voter=NEW.voter AND (NEW.kind='exclude' OR aid=NEW.aid);
END;
CREATE UNIQUE INDEX first_assignment ON events(year,voter,min(a,b),max(a,b))
 WHERE kind='assign' AND replay_of IS NULL;
CREATE UNIQUE INDEX replay_once ON events(replay_of) WHERE replay_of IS NOT NULL;
CREATE TRIGGER replay_guard BEFORE INSERT ON events WHEN NEW.replay_of IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.kind<>'assign' OR NOT EXISTS(
   SELECT 1 FROM replay_queue q JOIN events e ON e.id=q.source
   WHERE q.year=NEW.year AND q.voter=NEW.voter AND q.source=NEW.replay_of
    AND e.kind='assign' AND e.year=q.year AND e.voter=q.voter AND e.a=NEW.a AND e.b=NEW.b
    AND NOT EXISTS(SELECT 1 FROM live_votes v WHERE v.year=q.year AND v.voter=q.voter
      AND min(v.a,v.b)=min(e.a,e.b) AND max(v.a,v.b)=max(e.a,e.b))
 ) THEN raise(ABORT,'stale replay') END;
END;
CREATE TRIGGER replay_used AFTER INSERT ON events WHEN NEW.kind='assign' AND NEW.replay_of IS NOT NULL BEGIN
 DELETE FROM replay_queue WHERE source=NEW.replay_of;
END;
CREATE TRIGGER enqueue_replay AFTER INSERT ON events WHEN NEW.kind='undo' BEGIN
 -- A second undo pushes the displaced pair onto the same stack.
 INSERT INTO replay_queue(year,voter,source,priority)
   SELECT NEW.year,NEW.voter,e.id,NEW.id*2 FROM current_holds h JOIN events e ON e.aid=h.aid AND e.kind='assign'
    WHERE h.year=NEW.year AND h.voter=NEW.voter AND h.expires>NEW.at;
 INSERT INTO replay_queue(year,voter,source,priority)
   SELECT NEW.year,NEW.voter,e.id,NEW.id*2+1 FROM events e WHERE e.aid=NEW.aid AND e.kind='assign';
 DELETE FROM holds WHERE year=NEW.year AND voter=NEW.voter;
 DELETE FROM replay_holds WHERE year=NEW.year AND voter=NEW.voter;
END;
CREATE TRIGGER retire_replays AFTER INSERT ON events WHEN NEW.kind='exclude' BEGIN
 DELETE FROM replay_queue WHERE year=NEW.year AND voter=NEW.voter;
END;
DROP INDEX no_repeat;

CREATE TRIGGER ballot_guard_v3 BEFORE INSERT ON events WHEN NEW.kind IN('assign','choice','undo','skip') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE year=NEW.year AND active=1 AND opens<=NEW.at AND closes>NEW.at
 AND closes>CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER)) THEN raise(ABORT,'closed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM excluded WHERE year=NEW.year AND voter=NEW.voter) OR NOT EXISTS(SELECT 1 FROM people p JOIN memberships m ON m.person=p.id WHERE m.year=NEW.year AND p.id=NEW.voter AND (p.consent=1 OR (p.invited=1 AND EXISTS(SELECT 1 FROM seasons pvt WHERE pvt.year=NEW.year AND pvt.enrollment=0)))) THEN raise(ABORT,'ineligible') END;
 SELECT CASE WHEN NEW.kind<>'undo' AND ((SELECT count(*) FROM entries WHERE year=NEW.year AND live=1 AND id IN(NEW.a,NEW.b))<>2 OR EXISTS(
 SELECT 1 FROM shots s JOIN uploads u ON u.id=s.upload WHERE s.entry IN(NEW.a,NEW.b) AND u.owner=NEW.voter
 )) THEN raise(ABORT,'ineligible') END;
 SELECT CASE WHEN NEW.kind IN ('choice','skip') AND NOT EXISTS(
 SELECT 1 FROM current_holds h JOIN events m ON m.aid=h.aid AND m.kind='assign'
 WHERE h.year=NEW.year AND h.voter=NEW.voter AND h.aid=NEW.aid AND m.a=NEW.a AND m.b=NEW.b AND h.expires>NEW.at)
 THEN raise(ABORT,'expired') END;
 SELECT CASE WHEN NEW.kind='choice' AND NEW.is_draw=0 AND (NEW.winner IS NULL OR NEW.winner NOT IN(NEW.a,NEW.b)) THEN raise(ABORT,'invalid winner') END;
 SELECT CASE WHEN NEW.kind='undo' AND NOT EXISTS(SELECT 1 FROM live_votes WHERE year=NEW.year AND voter=NEW.voter AND aid=NEW.aid AND id=(SELECT max(id) FROM live_votes WHERE year=NEW.year AND voter=NEW.voter)) THEN raise(ABORT,'invalid undo') END;
END;
DROP TRIGGER ballot_guard_v2;

-- Access to original scenes is independent of enrollment or an invitation.
-- It is empty until the organizer supplies an explicit, private allowlist.
CREATE TABLE original_members(
 year INTEGER NOT NULL REFERENCES seasons, person TEXT NOT NULL REFERENCES people,
 PRIMARY KEY(year,person)
);
-- Profiles contain either an independent random seed or the member's
-- metadata-free 96 x 96 RGB thumbnail. No user-supplied markup or URLs.
CREATE TABLE avatars(
 person TEXT PRIMARY KEY REFERENCES people,
 seed TEXT NOT NULL DEFAULT (lower(hex(randomblob(12)))),
 pixels TEXT CHECK(pixels IS NULL OR (length(pixels)=36864 AND pixels NOT GLOB '*[^a-zA-Z0-9+/]*'))
);
CREATE TRIGGER default_avatar AFTER INSERT ON people BEGIN
 INSERT INTO avatars(person) VALUES(NEW.id);
END;
INSERT INTO avatars(person) SELECT id FROM people;
