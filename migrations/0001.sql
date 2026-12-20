PRAGMA foreign_keys = ON;
CREATE TABLE seasons(
 year INTEGER PRIMARY KEY, opens INTEGER NOT NULL, closes INTEGER NOT NULL,
 enrollment INTEGER NOT NULL DEFAULT 0 CHECK(enrollment IN (0,1)),
 active INTEGER NOT NULL DEFAULT 0, current_snapshot TEXT,
 CHECK(closes>opens)
);
INSERT INTO seasons(year,opens,closes,active) VALUES (2026,1767225600000,1798250400000,1);
CREATE TABLE people(
 id TEXT PRIMARY KEY, alias TEXT NOT NULL COLLATE NOCASE UNIQUE, role TEXT NOT NULL DEFAULT 'member',
 invited INTEGER NOT NULL DEFAULT 0, consent INTEGER NOT NULL DEFAULT 0, credits INTEGER NOT NULL DEFAULT 0,
 joined INTEGER, CHECK(role IN ('member','admin'))
);
CREATE TABLE identities(
 hash TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, version INTEGER NOT NULL DEFAULT 1,
 disabled INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT (unixepoch()*1000)
);
CREATE TABLE clerk_accounts(sub TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people);
CREATE TABLE memberships(year INTEGER NOT NULL REFERENCES seasons, person TEXT NOT NULL REFERENCES people, PRIMARY KEY(year,person));
CREATE TABLE uploads(
 id TEXT PRIMARY KEY, year INTEGER NOT NULL REFERENCES seasons, owner TEXT NOT NULL REFERENCES people,
 source_id INTEGER NOT NULL, uploaded TEXT NOT NULL, reactions TEXT NOT NULL, status TEXT NOT NULL,
 UNIQUE(year,source_id)
);
CREATE TABLE entries(id TEXT PRIMARY KEY, year INTEGER NOT NULL REFERENCES seasons, label TEXT NOT NULL, region TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shots(
 id TEXT PRIMARY KEY, entry TEXT NOT NULL REFERENCES entries, upload TEXT NOT NULL REFERENCES uploads,
 box TEXT NOT NULL, ordinal INTEGER NOT NULL, approved INTEGER NOT NULL CHECK(approved IN(0,1)),
 UNIQUE(entry,upload)
);
CREATE INDEX shot_entry ON shots(entry,approved,ordinal);
CREATE INDEX shot_upload ON shots(upload);
CREATE TABLE events(
 id INTEGER PRIMARY KEY AUTOINCREMENT, year INTEGER NOT NULL REFERENCES seasons, voter TEXT NOT NULL REFERENCES people,
 kind TEXT NOT NULL CHECK(kind IN('assign','choice','skip','undo','exclude','restore')),
 at INTEGER NOT NULL DEFAULT (CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER)),
 aid TEXT, idem TEXT NOT NULL, a TEXT REFERENCES entries, b TEXT REFERENCES entries,
 winner TEXT REFERENCES entries, policy TEXT, probability REAL, predicted_by TEXT,
 expires INTEGER, duration INTEGER, actor TEXT REFERENCES people, reason TEXT, prior TEXT, revision TEXT,
 UNIQUE(year,voter,idem), CHECK(a IS NULL OR a<>b)
);
CREATE INDEX ledger ON events(year,kind,id);
CREATE INDEX by_voter ON events(year,voter,kind,id);
CREATE UNIQUE INDEX assignment ON events(aid) WHERE kind='assign';
CREATE UNIQUE INDEX answered ON events(aid) WHERE kind IN('choice','skip');
CREATE UNIQUE INDEX undone ON events(aid) WHERE kind='undo';
CREATE UNIQUE INDEX no_repeat ON events(year,voter,min(a,b),max(a,b)) WHERE kind='assign';
CREATE TABLE holds(
 year INTEGER NOT NULL, voter TEXT NOT NULL, aid TEXT NOT NULL UNIQUE, lo TEXT NOT NULL, hi TEXT NOT NULL, expires INTEGER NOT NULL,
 PRIMARY KEY(year,voter), UNIQUE(year,lo,hi)
);
CREATE VIEW excluded AS SELECT e.year,e.voter FROM events e WHERE kind='exclude' AND NOT EXISTS(
 SELECT 1 FROM events x WHERE x.year=e.year AND x.voter=e.voter AND x.kind='restore' AND x.id>e.id
);
CREATE VIEW live_votes AS SELECT e.* FROM events e WHERE e.kind='choice' AND NOT EXISTS(
 SELECT 1 FROM events x WHERE x.kind='undo' AND x.aid=e.aid
) AND NOT EXISTS(SELECT 1 FROM excluded x WHERE x.year=e.year AND x.voter=e.voter);
CREATE TABLE snapshots(
 id TEXT PRIMARY KEY, year INTEGER NOT NULL REFERENCES seasons, cutoff INTEGER NOT NULL,
 previous TEXT REFERENCES snapshots, final INTEGER NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()*1000),
 version TEXT NOT NULL, policy TEXT NOT NULL, meta TEXT NOT NULL, scores TEXT NOT NULL,
 active_ids TEXT NOT NULL, UNIQUE(year,cutoff,final)
);
CREATE INDEX seasons_history ON snapshots(year,cutoff);
CREATE TABLE audit(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, year INTEGER NOT NULL, actor TEXT NOT NULL REFERENCES people,
 action TEXT NOT NULL, target TEXT, reason TEXT NOT NULL, at INTEGER NOT NULL DEFAULT (unixepoch()*1000)
);
CREATE TABLE limits(key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE signals(year INTEGER NOT NULL,voter TEXT NOT NULL,net TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(year,voter,net));
CREATE TRIGGER append_only BEFORE UPDATE ON events BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER keep_events BEFORE DELETE ON events BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER audit_only BEFORE UPDATE ON audit BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER keep_audit BEFORE DELETE ON audit BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER keep_snapshots BEFORE DELETE ON snapshots BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER fixed_snapshots BEFORE UPDATE ON snapshots BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER ballot_guard BEFORE INSERT ON events WHEN NEW.kind IN('assign','choice','undo','skip') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE year=NEW.year AND active=1 AND opens<=NEW.at AND closes>NEW.at
 AND closes>CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER)) THEN raise(ABORT,'closed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM excluded WHERE year=NEW.year AND voter=NEW.voter) OR NOT EXISTS(SELECT 1 FROM people p JOIN memberships m ON m.person=p.id WHERE m.year=NEW.year AND p.id=NEW.voter AND p.consent=1) THEN raise(ABORT,'ineligible') END;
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
CREATE TRIGGER reserve AFTER INSERT ON events WHEN NEW.kind='assign' BEGIN
 DELETE FROM holds WHERE expires<=NEW.at;
 INSERT INTO holds VALUES(NEW.year,NEW.voter,NEW.aid,min(NEW.a,NEW.b),max(NEW.a,NEW.b),NEW.expires);
END;
CREATE TRIGGER release AFTER INSERT ON events WHEN NEW.kind IN ('choice','skip','exclude') BEGIN
 DELETE FROM holds WHERE year=NEW.year AND voter=NEW.voter AND (NEW.kind='exclude' OR aid=NEW.aid);
END;
CREATE TRIGGER admin_guard BEFORE INSERT ON events WHEN NEW.kind IN ('exclude','restore') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM people WHERE id=NEW.actor AND role='admin') OR coalesce(length(trim(NEW.reason)),0)<4 THEN raise(ABORT,'audit required') END;
 SELECT CASE WHEN (NEW.kind='exclude')=EXISTS(SELECT 1 FROM excluded WHERE year=NEW.year AND voter=NEW.voter) THEN raise(ABORT,'stale') END;
END;
CREATE TRIGGER publish_guard BEFORE INSERT ON snapshots BEGIN
 SELECT CASE WHEN NEW.previous IS NOT (SELECT current_snapshot FROM seasons WHERE year=NEW.year)
 OR NEW.cutoff<>coalesce((SELECT max(id) FROM events WHERE year=NEW.year AND kind IN('choice','undo','exclude','restore')),0)
 OR NEW.final<>((SELECT closes FROM seasons WHERE year=NEW.year)<=CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER))
 OR json_array_length(NEW.active_ids)<>(SELECT count(*) FROM live_votes WHERE year=NEW.year)
 OR json_array_length(NEW.scores)<>(SELECT count(*) FROM entries WHERE year=NEW.year AND live=1)
 THEN raise(ABORT,'stale snapshot') END;
END;
CREATE TRIGGER publish AFTER INSERT ON snapshots BEGIN
 UPDATE seasons SET current_snapshot=NEW.id WHERE year=NEW.year;
END;
