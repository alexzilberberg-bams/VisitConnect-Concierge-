CREATE TABLE `text_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`request_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`provider_ref` text,
	`body` text NOT NULL,
	`error` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `text_messages_request` ON `text_messages` (`tenant_id`,`request_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `text_opt_outs` (
	`tenant_id` text NOT NULL,
	`phone_hash` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `text_opt_outs_phone` ON `text_opt_outs` (`tenant_id`,`phone_hash`);--> statement-breakpoint
CREATE TABLE `text_reminders` (
	`request_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`remind_at` text NOT NULL,
	`appointment_at` text NOT NULL,
	`origin` text NOT NULL,
	`status` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `text_reminders_due` ON `text_reminders` (`status`,`remind_at`);