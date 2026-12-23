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
	`auto_delete` integer DEFAULT 1 NOT NULL,
	`auto_kick` integer DEFAULT 1 NOT NULL,
	`threshold` real DEFAULT 95 NOT NULL,
	`observe` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "valid_threshold" CHECK("__new_branches"."threshold" between 90 and 100)
);

INSERT INTO `__new_branches`("chat", "title", "inviter", "membership", "revision", "changed_at", "leave_after", "supergroup", "ai", "auto_delete", "auto_kick", "threshold", "observe") SELECT "chat", "title", "inviter", "membership", "revision", "changed_at", "leave_after", "supergroup", "ai", "auto_delete", "auto_kick", max(90, "threshold"), 0 FROM `branches`;
DROP TABLE `branches`;
ALTER TABLE `__new_branches` RENAME TO `branches`;
PRAGMA foreign_keys=ON;
CREATE INDEX `branches_membership` ON `branches` (`membership`,`leave_after`);
