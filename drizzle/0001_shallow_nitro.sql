DROP INDEX `team_members_tenant_email_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `team_members_tenant_email_unique` ON `team_members` (`tenant_id`,`email`);
