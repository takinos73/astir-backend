import { historyBounds } from "../infrastructure/workspace.js";

// Asset View and central History share the same projection, including PP and attachments.
function historySql(bounds, assetFilter) {
  return `
      SELECT
        e.id,
        e.task_id,
        e.executed_at,
        e.executed_by,
        e.technician_id,
        e.notes AS notes,
        e.updated_at,
        e.duration_minutes AS duration_min,
        e.prev_due_date,

        t.task,
        t.section,
        t.unit,
        t.type,
        t.impact,
        t.is_planned,
        t.frequency_hours,

        /* =====================================================
           MAINTENANCE INCIDENT REFERENCES

           breakdown_id:
             Parent Breakdown for Restoration Tasks.

           scheduled_maintenance_id:
             Parent Scheduled Maintenance for Planned Tasks.

           Both references are returned to History so the
           frontend can display BD-xxxxx or SM-xxxxx.

           Neither reference changes the execution type,
           task completion or Breakdown downtime.
        ===================================================== */

        t.breakdown_id,
        t.scheduled_maintenance_id,
        ppv.id::text AS preventive_package_visit_id,
        pp.id::text AS preventive_package_id,
        COALESCE(ppv.definition_snapshot->>'title', pp.title) AS preventive_package_title,
        COALESCE((ppv.definition_snapshot->>'interval_months')::int, pp.interval_months) AS preventive_package_interval_months,
        ppv.cycle_due_date::text AS preventive_package_cycle_due_date,
        ppvt.task_order AS preventive_package_task_order,
        (SELECT count(*)::int
         FROM preventive_package_visit_tasks visit_link
         JOIN maintenance_tasks visit_task ON visit_task.id = visit_link.task_id
         WHERE visit_link.visit_id = ppv.id AND visit_task.deleted_at IS NULL
        ) AS preventive_package_task_count,
        (SELECT COALESCE(sum(visit_execution.duration_minutes), 0)
         FROM preventive_package_visit_tasks visit_link
         JOIN maintenance_tasks visit_task ON visit_task.id = visit_link.task_id
         JOIN task_executions visit_execution ON visit_execution.task_id = visit_task.id
         WHERE visit_link.visit_id = ppv.id AND visit_task.deleted_at IS NULL
        ) AS preventive_package_duration_min,
        b.title AS breakdown_title,
        sm.title AS scheduled_maintenance_title,

        /* =====================================================
           MAINTENANCE REPORT SOURCE

           If the executed Task was originally created from a
           Maintenance Report, expose the linked Report ID and
           formatted MR-xxxxx code.

           The existing relation remains:
           maintenance_reports.maintenance_task_id = task.id
        ===================================================== */

        mr.id AS maintenance_report_id,

        CASE
          WHEN mr.id IS NOT NULL
            THEN
              'MR-' ||
              LPAD(
                mr.id::text,
                5,
                '0'
              )
          ELSE NULL
        END AS maintenance_report_code,

        /* =====================================================
           TASK ATTACHMENTS

           Count attachments owned by the Task.

           History uses this only as a lightweight indicator.
           No files or signed URLs are loaded here.
        ===================================================== */

        (
          SELECT COUNT(*)
          FROM attachments att
          WHERE att.entity_type = 'TASK'
            AND att.entity_id = t.id
        )::int AS attachment_count,

        /* =====================================================
          PREVENTIVE SHARED ATTACHMENTS

          Count shared Preventive attachments linked
          to this Task.

          This is separate from the existing generic
          attachments table used by Planned / BD Tasks.
        ===================================================== */

        (
          SELECT COUNT(*)

          FROM preventive_rule_attachment_links pral

          WHERE pral.task_id = t.id
        )::int AS preventive_attachment_count,

        a.model AS machine,
        a.serial_number,
        l.code AS line

      FROM task_executions e

      JOIN maintenance_tasks t
        ON t.id = e.task_id

      LEFT JOIN preventive_package_visit_tasks ppvt
        ON ppvt.task_id = t.id
      LEFT JOIN preventive_package_visits ppv
        ON ppv.id = ppvt.visit_id
      LEFT JOIN preventive_package_assignments ppa
        ON ppa.id = ppv.assignment_id
      LEFT JOIN preventive_packages pp
        ON pp.id = ppa.package_id

      LEFT JOIN breakdowns b
        ON b.id = t.breakdown_id

      LEFT JOIN scheduled_maintenance sm
        ON sm.id = t.scheduled_maintenance_id

      JOIN assets a
        ON a.id = e.asset_id

      JOIN lines l
        ON l.id = a.line_id

      /* =====================================================
         MAINTENANCE REPORT SOURCE LINK

         A Maintenance Report stores the ID of the Planned Task
         created during conversion in maintenance_task_id.

         LEFT JOIN preserves all normal Tasks and executions.
      ===================================================== */

      LEFT JOIN maintenance_reports mr
        ON mr.maintenance_task_id = t.id

      /* =====================================================
         HISTORY CUTOVER

         Hide old legacy Breakdown executions ONLY when
         the legacy task has already been migrated into
         the new Breakdown / Restoration model.

         No legacy data is deleted.
         Restoration executions remain visible.
      ===================================================== */

      WHERE NOT (
        t.is_planned = FALSE
        AND t.breakdown_id IS NULL
        AND EXISTS (
          SELECT 1
          FROM breakdowns b_migrated
          WHERE b_migrated.legacy_task_id = t.id
        )
      )

      ${bounds.length ? "AND e.executed_at >= $1::timestamptz AND e.executed_at < $2::timestamptz" : ""}
      ${assetFilter}
      ORDER BY e.executed_at DESC
    `;
}

// Completed counts all recorded executions, including legacy rows hidden in History.
const countSql = `
      SELECT COUNT(*)::int AS completed
      FROM task_executions
    `;

export function createExecutionHistory(pool) {
  async function list(req, res) {
    try {
      const bounds = historyBounds(req.query);
      if (!bounds) return res.status(400).json({ error: "Invalid execution period" });

      const { assetId } = req.query;
      const params = [...bounds];
      let assetFilter = "";
      if (assetId !== undefined) {
        if (typeof assetId !== "string" || !/^[1-9]\d*$/.test(assetId) ||
            !Number.isSafeInteger(Number(assetId))) {
          return res.status(400).json({ error: "Invalid asset ID" });
        }
        params.push(assetId);
        assetFilter = "AND e.asset_id = $" + params.length + "::bigint";
      }

      const { rows } = await pool.query(historySql(bounds, assetFilter), params);
      res.json(rows);
    } catch (err) {
      console.error("GET /executions ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  }

  async function count(req, res) {
    try {
      const { rows } = await pool.query(countSql);
      res.json(rows[0]);
    } catch (err) {
      console.error("GET /executions/count ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  }

  return { list, count };
}
