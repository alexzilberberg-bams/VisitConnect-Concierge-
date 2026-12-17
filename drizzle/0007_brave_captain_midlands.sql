CREATE TABLE `booked_slots` (
	`slot_key` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`request_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `booked_slots_request` ON `booked_slots` (`tenant_id`,`request_id`);--> statement-breakpoint
CREATE TABLE `payment_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`request_id` text NOT NULL,
	`amount_cents` text NOT NULL,
	`description` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`provider_ref` text,
	`version` text NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL,
	`paid_at` text
);
--> statement-breakpoint
CREATE INDEX `payment_requests_request` ON `payment_requests` (`tenant_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `payment_requests_created` ON `payment_requests` (`tenant_id`,`created_at`);