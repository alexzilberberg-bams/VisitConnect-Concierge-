ALTER TABLE `staff_accounts` ADD `mfa_secret` text;--> statement-breakpoint
ALTER TABLE `staff_accounts` ADD `mfa_enabled_at` text;--> statement-breakpoint
ALTER TABLE `staff_accounts` ADD `mfa_last_step` text;--> statement-breakpoint
ALTER TABLE `staff_accounts` ADD `mfa_pending_secret` text;--> statement-breakpoint
ALTER TABLE `staff_accounts` ADD `mfa_pending_expires` text;--> statement-breakpoint
ALTER TABLE `staff_sessions` ADD `last_seen_at` text;