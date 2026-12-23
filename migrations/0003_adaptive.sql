CREATE TABLE `memberships` (
	`chat` integer NOT NULL,
	`member` integer NOT NULL,
	`joined` integer,
	`changed` integer NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`chat`, `member`)
);

CREATE TABLE `posts` (
	`chat` integer NOT NULL,
	`member` integer NOT NULL,
	`published` integer NOT NULL,
	`message` integer NOT NULL,
	PRIMARY KEY(`chat`, `member`, `published`, `message`)
);

CREATE INDEX `posts_expiry` ON `posts` (`published`);
ALTER TABLE `consents` ADD `profile` integer DEFAULT 0 NOT NULL;
ALTER TABLE `consents` ADD `granted` integer DEFAULT 0 NOT NULL;
ALTER TABLE `incidents` ADD `sanction` text;
ALTER TABLE `incidents` ADD `mute_until` integer;
ALTER TABLE `incidents` ADD `activity` text;
ALTER TABLE `incidents` ADD `recommendation` text;
CREATE INDEX `incidents_member` ON `incidents` (`chat`,`member`,`created`);