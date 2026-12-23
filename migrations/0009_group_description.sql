ALTER TABLE `branches` ADD `description` text;
ALTER TABLE `branches` ADD `refresh_after` integer DEFAULT 0 NOT NULL;