CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`data_json` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_events_tenant_created_idx` ON `audit_events` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `intake_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`data_json` text NOT NULL,
	`status` text NOT NULL,
	`priority` text NOT NULL,
	`assignee` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `intake_requests_tenant_created_idx` ON `intake_requests` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `intake_requests_status_idx` ON `intake_requests` (`tenant_id`,`status`);--> statement-breakpoint
CREATE TABLE `team_members` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `team_members_tenant_email_idx` ON `team_members` (`tenant_id`,`email`);--> statement-breakpoint
CREATE TABLE `tenant_state` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`profile_json` text NOT NULL,
	`steps_json` text NOT NULL,
	`published_at` text NOT NULL,
	`updated_at` text NOT NULL
);

