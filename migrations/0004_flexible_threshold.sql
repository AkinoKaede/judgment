PRAGMA foreign_keys=OFF;
CREATE TABLE `__new_branches` (
	`chat` integer PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`inviter` integer,
	`membership` text DEFAULT 'left' NOT NULL,
	`revision` integer NOT NULL,
	`changed_at` integer NOT NULL,
	`leave_after` integer DEFAULT 0 NOT NULL,
	`supergroup` integer DEFAULT 0 NOT NULL,
	`ai` integer DEFAULT 1 NOT NULL,
	`rules` text NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`threshold` real DEFAULT 95 NOT NULL,
	`observe` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "valid_threshold" CHECK("__new_branches"."threshold" between 0 and 100)
);

INSERT INTO `__new_branches`("chat", "title", "inviter", "membership", "revision", "changed_at", "leave_after", "supergroup", "ai", "rules", "version", "threshold", "observe") SELECT "chat", "title", "inviter", "membership", "revision", "changed_at", "leave_after", "supergroup", "ai", "rules", "version", "threshold", "observe" FROM `branches`;
UPDATE `__new_branches`
SET "rules" = '{"scam":"adaptive","solicitation":"adaptive","repeat":"adaptive","invite":"adaptive"}',
    "version" = "version" + 1
WHERE "version" = "revision" AND "rules" IN (
    '{"scam":"adaptive","solicitation":"adaptive","repeat":"adaptive","invite":"log"}',
    '{"scam":"eject","solicitation":"eject","repeat":"eject","invite":"log"}',
    '{"scam":"remove","solicitation":"remove","repeat":"remove","invite":"log"}'
);
DROP TABLE `branches`;
ALTER TABLE `__new_branches` RENAME TO `branches`;
PRAGMA foreign_keys=ON;
CREATE INDEX `branches_membership` ON `branches` (`membership`,`leave_after`);
