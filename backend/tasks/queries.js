// Active Production work only. Completed tasks contribute to PP progress,
// while the execution history remains a separate endpoint.
const activeTasksSql = `
      SELECT
        mt.id,
        mt.breakdown_id,
        mt.scheduled_maintenance_id,
        ppv.id::text AS preventive_package_visit_id,
        pp.id::text AS preventive_package_id,
        COALESCE(ppv.definition_snapshot->>'title', pp.title) AS preventive_package_title,
        COALESCE((ppv.definition_snapshot->>'interval_months')::int, pp.interval_months) AS preventive_package_interval_months,
        ppv.cycle_due_date::text AS preventive_package_cycle_due_date,
        ppvt.task_order AS preventive_package_task_order,
        (SELECT count(*)::int
         FROM preventive_package_visit_tasks summary_link
         JOIN maintenance_tasks summary_task ON summary_task.id = summary_link.task_id
         WHERE summary_link.visit_id = ppv.id AND summary_task.deleted_at IS NULL
        ) AS preventive_package_task_count,
        (SELECT count(*)::int
         FROM preventive_package_visit_tasks summary_link
         JOIN maintenance_tasks summary_task ON summary_task.id = summary_link.task_id
         WHERE summary_link.visit_id = ppv.id AND summary_task.deleted_at IS NULL
           AND summary_task.status = 'Done'
        ) AS preventive_package_done_count,
        mt.planned_start_at,
        mt.asset_id,
        mt.task,
        mt.status,
        mt.due_date,
        mt.completed_at,
        mt.completed_by,
        mt.section,
        mt.unit,
        mt.type,
        mt.frequency_hours,
        mt.duration_min,
        mt.is_planned,
        mt.notes,
        mt.impact,

        /* =================================================
          PREVENTIVE SHARED ATTACHMENT FLAG

          True when this Preventive Task has at least
          one linked shared Preventive attachment.
        ================================================= */

        EXISTS (
          SELECT 1

          FROM preventive_rule_attachment_links pral

          WHERE pral.task_id = mt.id
        ) AS has_preventive_attachments,

        /* =================================================
           MAINTENANCE REPORT SOURCE

           If this Task was created from a Maintenance Report,
           expose the linked Report ID and formatted MR code.
        ================================================= */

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

        a.name AS asset_name,
        a.model AS machine_name,
        a.serial_number,
        a.idle_since AS asset_idle_since,
        l.code AS line_code

      FROM maintenance_tasks mt

      LEFT JOIN preventive_package_visit_tasks ppvt
        ON ppvt.task_id = mt.id
      LEFT JOIN preventive_package_visits ppv
        ON ppv.id = ppvt.visit_id
      LEFT JOIN preventive_package_assignments ppa
        ON ppa.id = ppv.assignment_id
      LEFT JOIN preventive_packages pp
        ON pp.id = ppa.package_id

      JOIN assets a
        ON a.id = mt.asset_id

      JOIN lines l
        ON l.id = a.line_id

      /* =================================================
         MAINTENANCE REPORT SOURCE LINK

         Maintenance Reports store the ID of the Planned Task
         created during conversion in maintenance_task_id.
      ================================================= */

      LEFT JOIN maintenance_reports mr
        ON mr.maintenance_task_id = mt.id

      WHERE
        mt.status IN ('Planned', 'Overdue')
        AND mt.deleted_at IS NULL
        AND a.active = true

      ORDER BY mt.due_date ASC
    `;

export function createTaskQueries(pool) {
  async function list(req, res) {
    try {
      const { rows } = await pool.query(activeTasksSql);
      res.json(rows);
    } catch (err) {
      console.error("GET /tasks ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  }

  return { list };
}
