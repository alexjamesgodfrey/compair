-- Keep only a timestamp and reaction symbol for voters. The source identities
-- and sticker media remain on the operator's Mac.
CREATE TABLE reaction_events(
 upload TEXT NOT NULL REFERENCES uploads,
 ordinal INTEGER NOT NULL,
 at INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('add','remove')),
 emoji TEXT NOT NULL,
 PRIMARY KEY(upload,ordinal)
);
ALTER TABLE events ADD COLUMN fit_through INTEGER;
ALTER TABLE events ADD COLUMN model TEXT;
CREATE TRIGGER safe_moderation BEFORE INSERT ON events WHEN NEW.kind IN ('exclude','restore') BEGIN
 SELECT CASE WHEN NEW.actor=NEW.voter THEN raise(ABORT,'ineligible actor') END;
 SELECT CASE WHEN NEW.kind='restore' AND EXISTS(
   SELECT 1 FROM events v JOIN shots sh ON sh.entry IN(v.a,v.b) JOIN uploads u ON u.id=sh.upload
   WHERE v.kind='choice' AND v.year=NEW.year AND v.voter=NEW.voter AND u.owner=v.voter
     AND NOT EXISTS (SELECT 1 FROM events a WHERE a.kind='undo' AND a.aid=v.aid)
 ) THEN raise(ABORT,'ineligible authorship') END;
END;
CREATE TRIGGER safe_link BEFORE UPDATE OF owner ON uploads WHEN NEW.owner<>OLD.owner BEGIN
 SELECT CASE WHEN EXISTS(
   SELECT 1 FROM live_votes v JOIN shots sh ON sh.entry IN(v.a,v.b)
   WHERE sh.upload=NEW.id AND v.voter=NEW.owner AND v.year=NEW.year
 ) THEN raise(ABORT,'ineligible authorship') END;
END;
CREATE TABLE rating_history(
 snapshot TEXT PRIMARY KEY REFERENCES snapshots,
 year INTEGER NOT NULL,
 cutoff INTEGER NOT NULL,
 final INTEGER NOT NULL,
 ratings TEXT NOT NULL
);
CREATE INDEX history_by_year ON rating_history(year,cutoff,final);
CREATE TRIGGER index_history AFTER INSERT ON snapshots BEGIN
 INSERT INTO rating_history(snapshot,year,cutoff,final,ratings)
 SELECT NEW.id,NEW.year,NEW.cutoff,NEW.final,
   json_group_object(json_extract(value,'$.id'),json_extract(value,'$.score')) FROM json_each(NEW.scores);
END;
INSERT INTO rating_history(snapshot,year,cutoff,final,ratings)
 SELECT s.id,s.year,s.cutoff,s.final,
 (SELECT json_group_object(json_extract(value,'$.id'),json_extract(value,'$.score')) FROM json_each(s.scores))
 FROM snapshots s;
CREATE INDEX active_outcomes ON events(year,id) WHERE kind IN('choice','undo','exclude','restore');
