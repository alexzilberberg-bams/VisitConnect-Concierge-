CREATE TABLE `checkin_passes` (
	`request_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`appointment_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`forms_version` text NOT NULL,
	`status` text NOT NULL,
	`version` text NOT NULL,
	`arrived_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checkin_passes_token_hash_unique` ON `checkin_passes` (`token_hash`);