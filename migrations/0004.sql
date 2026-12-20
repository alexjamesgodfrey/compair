-- Each receipt reflects the exact active ledger immediately before and after
-- one decision, independent of what else has happened by the time it is read.
CREATE TABLE rating_receipts(
 event INTEGER PRIMARY KEY REFERENCES events,
 before_a REAL NOT NULL,after_a REAL NOT NULL,
 before_b REAL NOT NULL,after_b REAL NOT NULL,
 model TEXT NOT NULL
);
CREATE TRIGGER receipt_only BEFORE UPDATE ON rating_receipts BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE TRIGGER keep_receipt BEFORE DELETE ON rating_receipts BEGIN SELECT raise(ABORT,'immutable'); END;
CREATE INDEX undo_at ON events(year,aid,id) WHERE kind='undo';
CREATE INDEX eligibility_at ON events(year,voter,id) WHERE kind IN('exclude','restore');
