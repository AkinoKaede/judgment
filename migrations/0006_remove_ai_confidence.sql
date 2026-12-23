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
	`observe` integer DEFAULT 0 NOT NULL
);

INSERT INTO `__new_branches`("chat", "title", "inviter", "membership", "revision", "changed_at", "leave_after", "supergroup", "ai", "rules", "version", "observe") SELECT "chat", "title", "inviter", "membership", "revision", "changed_at", "leave_after", "supergroup", "ai", "rules", "version", "observe" FROM `branches`;
DROP TABLE `branches`;
ALTER TABLE `__new_branches` RENAME TO `branches`;
PRAGMA foreign_keys=ON;
CREATE INDEX `branches_membership` ON `branches` (`membership`,`leave_after`);
ALTER TABLE `incidents` DROP COLUMN `risk`;
UPDATE `incidents` SET `recommendation` = json_remove(`recommendation`, '$.probability') WHERE `recommendation` IS NOT NULL;
