-- Operator-managed, season-specific grants. A reused phone number or a
-- replacement login must never inherit access to private reports.
CREATE TABLE record_readers(
 year INTEGER NOT NULL,
 person TEXT NOT NULL,
 account TEXT NOT NULL REFERENCES clerk_accounts(sub),
 identity_hash TEXT NOT NULL REFERENCES identities(hash),
 granted INTEGER NOT NULL DEFAULT (unixepoch()*1000),
 revoked INTEGER CHECK(revoked IS NULL OR revoked>=granted),
 PRIMARY KEY(year,person),
 FOREIGN KEY(year,person) REFERENCES memberships(year,person)
);
