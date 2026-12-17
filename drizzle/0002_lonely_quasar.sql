CREATE TABLE `staff_access_policy` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`policy_json` text NOT NULL,
	`revision` text NOT NULL
);
