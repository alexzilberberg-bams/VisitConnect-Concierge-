CREATE TABLE `practice_results_baseline` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`manual_minutes` text NOT NULL,
	`visitconnect_minutes` text NOT NULL,
	`hourly_cost` text NOT NULL,
	`revision` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
