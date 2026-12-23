ALTER TABLE branches ADD rules text NOT NULL DEFAULT '{"scam":"log","solicitation":"log","repeat":"log","invite":"log"}';
ALTER TABLE branches ADD version integer DEFAULT 0 NOT NULL;
UPDATE branches SET rules = CASE
  WHEN auto_delete=1 AND auto_kick=1 AND supergroup=1
    THEN '{"scam":"eject","solicitation":"eject","repeat":"eject","invite":"log"}'
  WHEN auto_delete=1
    THEN '{"scam":"remove","solicitation":"remove","repeat":"remove","invite":"log"}'
  ELSE rules END;
ALTER TABLE branches DROP COLUMN auto_delete;
ALTER TABLE branches DROP COLUMN auto_kick;
