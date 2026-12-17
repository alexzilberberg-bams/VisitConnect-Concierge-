CREATE TABLE `staff_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`version` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_accounts_email` ON `staff_accounts` (`tenant_id`,`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_accounts_username` ON `staff_accounts` (`tenant_id`,`username`);--> statement-breakpoint
CREATE TABLE `staff_login_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `staff_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`account_id` text NOT NULL,
	`version` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `staff_sessions_account` ON `staff_sessions` (`tenant_id`,`account_id`);