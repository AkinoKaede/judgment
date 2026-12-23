CREATE TABLE `branches` (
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
	`threshold` integer DEFAULT 90 NOT NULL,
	CONSTRAINT "valid_threshold" CHECK("branches"."threshold" between 80 and 100)
);

CREATE INDEX `branches_membership` ON `branches` (`membership`,`leave_after`);
CREATE TABLE `budget` (
	`day` integer PRIMARY KEY NOT NULL,
	`spent` real NOT NULL
);

CREATE TABLE `consents` (
	`chat` integer NOT NULL,
	`member` integer NOT NULL,
	PRIMARY KEY(`chat`, `member`)
);

CREATE TABLE `deliveries` (
	`chat` integer NOT NULL,
	`message` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`published` integer NOT NULL,
	PRIMARY KEY(`chat`, `message`)
);

CREATE INDEX `deliveries_expiry` ON `deliveries` (`published`);
CREATE INDEX `deliveries_window` ON `deliveries` (`chat`,`fingerprint`,`published`);
CREATE TABLE `incidents` (
	`chat` integer NOT NULL,
	`message` integer NOT NULL,
	`member` integer NOT NULL,
	`revision` integer NOT NULL,
	`author` text NOT NULL,
	`signal` text NOT NULL,
	`risk` real,
	`status` text DEFAULT 'pending' NOT NULL,
	`removal` integer DEFAULT 0 NOT NULL,
	`reviewed` integer DEFAULT 0 NOT NULL,
	`hidden` integer DEFAULT 0 NOT NULL,
	`lease` integer DEFAULT 0 NOT NULL,
	`created` integer NOT NULL,
	PRIMARY KEY(`chat`, `message`)
);

CREATE INDEX `incidents_queue` ON `incidents` (`chat`,`status`,`created`);
CREATE INDEX `incidents_created` ON `incidents` (`created`);
CREATE INDEX `incidents_reviewed` ON `incidents` (`chat`,`reviewed`,`created`);
CREATE TABLE `passes` (
	`ticket` text PRIMARY KEY NOT NULL,
	`chat` integer NOT NULL,
	`applicant` integer NOT NULL,
	`query_id` text,
	`update_id` integer NOT NULL,
	`created` integer NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`lease` integer DEFAULT 0 NOT NULL
);

CREATE UNIQUE INDEX `passes_query_id_unique` ON `passes` (`query_id`);
CREATE UNIQUE INDEX `passes_update_id_unique` ON `passes` (`update_id`);
CREATE UNIQUE INDEX `passes_applicant` ON `passes` (`chat`,`applicant`);
CREATE INDEX `passes_created` ON `passes` (`created`);