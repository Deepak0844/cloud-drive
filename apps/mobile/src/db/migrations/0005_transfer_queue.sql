ALTER TABLE `transfers` ADD `error_message` text;--> statement-breakpoint
ALTER TABLE `transfers` ADD `cloud_file_id` text;--> statement-breakpoint
ALTER TABLE `transfers` ADD `requires_wifi` integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE `transfers` ADD `requires_charging` integer DEFAULT 0;--> statement-breakpoint
-- failures from before the update must not appear as new ones in the transfers sheet
UPDATE `transfers` SET `status` = 'cancelled' WHERE `status` = 'failed' AND `id` NOT LIKE 'photo-%';
