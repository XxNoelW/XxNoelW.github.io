-- EDUW Account: one login shared by every EDUW site.
-- eduw_id links a SubStop user to their central EDUW Account.
-- People who only ever sign in with EDUW have no SubStop password (empty hash).

ALTER TABLE users ADD COLUMN eduw_id TEXT;
CREATE UNIQUE INDEX idx_users_eduw_id ON users (eduw_id);
