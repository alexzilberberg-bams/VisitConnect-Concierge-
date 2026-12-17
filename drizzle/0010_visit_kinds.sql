ALTER TABLE `checkin_passes` ADD `visit_kind` text DEFAULT 'in-person' NOT NULL;--> statement-breakpoint
ALTER TABLE `checkin_passes` ADD `visit_address` text;--> statement-breakpoint
ALTER TABLE `checkin_passes` ADD `en_route_at` text;--> statement-breakpoint
ALTER TABLE `checkin_passes` ADD `eta_minutes` text;