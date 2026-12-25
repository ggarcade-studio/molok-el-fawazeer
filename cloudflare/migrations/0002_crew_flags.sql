-- Questions a crew's host reported as wrong or unclear. Only that crew stops being
-- asked them: anyone can host a game, so one report must not take a question away
-- from everyone. (To take one out for everyone, add it to `flagged` by hand.)
CREATE TABLE crew_flags (
  crew TEXT NOT NULL,
  question TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (crew, question)
) WITHOUT ROWID;
