-- What ملوك الفوازير remembers between nights on Cloudflare (D1). The Node
-- server keeps the same things as files in data/ (src/lib/server/crews.ts,
-- flags.ts and stats.ts).

-- Crews: the groups of friends whose seen questions the game remembers. The
-- default crew, "main", has no row until it is renamed (it never is).
CREATE TABLE crews (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

-- The questions each crew has been asked, and when (milliseconds since 1970).
CREATE TABLE seen (
  crew TEXT NOT NULL,
  question TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (crew, question)
) WITHOUT ROWID;

-- Questions the host reported as wrong or unclear: never asked again.
CREATE TABLE flagged (
  question TEXT PRIMARY KEY,
  at INTEGER NOT NULL
) WITHOUT ROWID;

-- How each question has gone at the table, across every crew: answers (n),
-- right answers (r), the difficulty it was written with (label) and, once it
-- has 12 answers, the one it has earned (1 when 70% or more get it right, 2
-- from 35%, else 3).
CREATE TABLE stats (
  question TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  r INTEGER NOT NULL,
  label INTEGER NOT NULL,
  earned INTEGER
) WITHOUT ROWID;

-- Only the questions that now play at another difficulty, so reading them is cheap.
CREATE INDEX stats_moved ON stats (question) WHERE earned IS NOT NULL AND earned <> label;

-- Which option people picked (its English text), per question.
CREATE TABLE picks (
  question TEXT NOT NULL,
  pick TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (question, pick)
) WITHOUT ROWID;
