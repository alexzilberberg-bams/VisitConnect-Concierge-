CREATE TABLE `google_oauth_flows` (
	`state_hash` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`nonce` text NOT NULL,
	`verifier` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `google_oauth_flows_expiry` ON `google_oauth_flows` (`expires_at`);