-- SubStop Pro: a copy of the person's subscriptions, so SubStop can email them
-- 1 day before a charge (the main list still lives in their browser).
CREATE TABLE reminders (
  user_id TEXT NOT NULL,
  sub_id TEXT NOT NULL,
  name TEXT NOT NULL,
  price REAL NOT NULL,
  currency TEXT NOT NULL,
  cycle TEXT NOT NULL,
  next_charge TEXT NOT NULL,
  last_sent TEXT,
  PRIMARY KEY (user_id, sub_id)
);
