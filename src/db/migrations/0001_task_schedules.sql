CREATE TABLE "equipment_task_schedules" (
	"equipment_id" text NOT NULL,
	"task_id" text NOT NULL,
	"last_done_at" timestamp,
	"starts_at" timestamp,
	"entered_by" text,
	"entered_at" timestamp,
	CONSTRAINT "equipment_task_schedules_equipment_id_task_id_pk" PRIMARY KEY("equipment_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "maintenance_logs" ADD COLUMN "completed_task_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "equipment_task_schedules" ADD CONSTRAINT "equipment_task_schedules_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
-- Carry the last check of each item over to its tasks. Tasks with a longer interval than the item
-- itself get no row: nobody recorded when they were really done, so their due date is unknown.
WITH item_tasks AS (
	SELECT
		e.id AS equipment_id,
		task->>'id' AS task_id,
		CASE WHEN task->>'intervalDays' ~ '^\d{1,4}$' THEN (task->>'intervalDays')::integer ELSE 0 END AS interval_days
	FROM "equipment" e
	JOIN "global_models" m ON m.id = e.model_id
	CROSS JOIN LATERAL jsonb_array_elements(
		CASE
			WHEN jsonb_typeof(e.custom_checks) = 'array' THEN e.custom_checks
			WHEN jsonb_typeof(m.periodical_checks) = 'array' THEN m.periodical_checks
			ELSE '[]'::jsonb
		END
	) AS task
	WHERE task->>'id' IS NOT NULL
),
timed_tasks AS (
	SELECT equipment_id, task_id, interval_days FROM item_tasks WHERE interval_days > 0
	UNION ALL
	-- Must match GENERAL_TASK_ID in src/taskSchedule.ts
	SELECT e.id, 'general-check', e.maintenance_frequency FROM "equipment" e
	WHERE NOT EXISTS (
		SELECT 1 FROM item_tasks t WHERE t.equipment_id = e.id AND t.interval_days > 0
	)
)
INSERT INTO "equipment_task_schedules" ("equipment_id", "task_id", "last_done_at", "starts_at")
SELECT
	e.id,
	t.task_id,
	e.last_check_date,
	CASE WHEN e.last_check_date IS NULL
		THEN COALESCE(e.next_check_date - make_interval(days => e.maintenance_frequency), e.created_at)
	END
FROM timed_tasks t
JOIN "equipment" e ON e.id = t.equipment_id
WHERE t.interval_days <= e.maintenance_frequency
ON CONFLICT DO NOTHING;
