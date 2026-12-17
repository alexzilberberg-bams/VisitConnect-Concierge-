CREATE TABLE `membership_charges` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`amount_cents` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`provider_ref` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `membership_charges_membership` ON `membership_charges` (`tenant_id`,`membership_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_charges_provider_ref` ON `membership_charges` (`tenant_id`,`provider_ref`);--> statement-breakpoint
CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`request_id` text,
	`member_name` text NOT NULL,
	`member_dob` text NOT NULL,
	`member_phone` text NOT NULL,
	`plan_id` text NOT NULL,
	`plan_name` text NOT NULL,
	`interval` text NOT NULL,
	`amount_cents` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`provider_ref` text,
	`current_period_end` text,
	`cancel_at_period_end` text DEFAULT '0' NOT NULL,
	`failed_attempts` text DEFAULT '0' NOT NULL,
	`last_attempt_at` text,
	`version` text NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `memberships_member` ON `memberships` (`tenant_id`,`member_phone`);--> statement-breakpoint
CREATE INDEX `memberships_request` ON `memberships` (`tenant_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `memberships_renewal` ON `memberships` (`tenant_id`,`status`,`current_period_end`);