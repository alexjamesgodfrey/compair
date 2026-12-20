-- A separate capability for adding photos. No reports, administration or
-- direct bucket access. A new install or restored database starts empty.
CREATE TABLE plate_publishers(
 year INTEGER NOT NULL,
 person TEXT NOT NULL,
 account TEXT NOT NULL REFERENCES clerk_accounts(sub),
 identity_hash TEXT NOT NULL REFERENCES identities(hash),
 granted INTEGER NOT NULL DEFAULT (unixepoch()*1000),
 revoked INTEGER CHECK(revoked IS NULL OR revoked>=granted),
 device TEXT UNIQUE CHECK(device IS NULL OR length(device)=64),
 expires INTEGER,
 CHECK((device IS NULL)=(expires IS NULL)),
 PRIMARY KEY(year,person),
 FOREIGN KEY(year,person) REFERENCES memberships(year,person)
);
