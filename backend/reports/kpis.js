// Keep the two registration points in their original positions in the Express stack.
export function mountMaintenanceKpis(app, pool) {
  /*================================================
   KPI – ESTIMATED WORKLOAD (NEXT 7 DAYS)
  =================================================*/
  app.get("/kpis/workload/next-7-days", async (req, res) => {
    try {
      const { rows } = await pool.query(`
      SELECT
        COALESCE(SUM(duration_min), 0)::int AS total_minutes
      FROM maintenance_tasks
      WHERE
        duration_min IS NOT NULL
        AND status != 'Done'
        AND deleted_at IS NULL
        AND due_date >= CURRENT_DATE
        AND due_date < CURRENT_DATE + INTERVAL '7 days'
    `);

      res.json(rows[0]); // { total_minutes: 123 }
    } catch (err) {
      console.error("GET /kpis/workload/next-7-days ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  });
  /*================================================
   KPI – OVERDUE WORKLOAD
  =================================================*/
  app.get("/kpis/workload/overdue", async (req, res) => {
    try {
      const { rows } = await pool.query(`
      SELECT
        COALESCE(SUM(duration_min), 0)::int AS total_minutes
      FROM maintenance_tasks
      WHERE
        duration_min IS NOT NULL
        AND status != 'Done'
        AND due_date < CURRENT_DATE
        AND deleted_at IS NULL
    `);

      res.json(rows[0]); // { total_minutes: xxx }
    } catch (err) {
      console.error("GET /kpis/workload/overdue ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  });
  /*================================================
   KPI – PLANNING MIX (PLANNED vs UNPLANNED WORKLOAD)
  =================================================*/
  app.get("/kpis/planning-mix", async (req, res) => {
    try {
      const { rows } = await pool.query(`
      SELECT
        COALESCE(SUM(CASE WHEN is_planned = true  THEN duration_min END), 0)::int AS planned_minutes,
        COALESCE(SUM(CASE WHEN is_planned = false THEN duration_min END), 0)::int AS unplanned_minutes
      FROM maintenance_tasks
      WHERE
        duration_min IS NOT NULL
        AND status != 'Done'
        AND deleted_at IS NULL
    `);

      res.json(rows[0]);
      // { planned_minutes: xxx, unplanned_minutes: yyy }
    } catch (err) {
      console.error("GET /kpis/planning-mix ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  });
  /*================================================
   KPI – TOP ASSETS BY OVERDUE WORKLOAD (WITH COUNT)
  =================================================*/
  app.get("/kpis/overdue/top-assets", async (req, res) => {
    try {
      const { rows } = await pool.query(`
      SELECT
        a.model AS machine_name,
        a.serial_number,
        l.code AS line_code,
        COUNT(mt.id)::int AS pending_tasks,
        SUM(mt.duration_min)::int AS total_minutes
      FROM maintenance_tasks mt
      JOIN assets a ON a.id = mt.asset_id
      JOIN lines l ON l.id = a.line_id
      WHERE
        mt.duration_min IS NOT NULL
        AND mt.status != 'Done'
        AND mt.due_date < CURRENT_DATE
        AND mt.deleted_at IS NULL
      GROUP BY a.model, a.serial_number, l.code
      ORDER BY total_minutes DESC
      LIMIT 5
    `);

      res.json(rows);
    } catch (err) {
      console.error("GET /kpis/overdue/top-assets ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  /*================================================
   KPI – MAINTENANCE WORKLOAD MIX

   New CMMS model:

   - Preventive
   - Planned
   - Restoration
   - Legacy Unplanned

   IMPORTANT:
   Legacy Unplanned remains visible during
   the transition / migration period.
  =================================================*/

  app.get("/kpis/workload-mix", async (req, res) => {

    try {

      const { rows } =
        await pool.query(`
        SELECT

          /* =========================
             PREVENTIVE WORK
          ========================= */

          COALESCE(
            SUM(
              CASE
                WHEN
                  mt.breakdown_id IS NULL
                  AND (COALESCE(mt.frequency_hours, 0) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))
                THEN mt.duration_min
                ELSE 0
              END
            ),
            0
          )::int AS preventive_minutes,


          /* =========================
             PLANNED ONE-OFF WORK
          ========================= */

          COALESCE(
            SUM(
              CASE
                WHEN
                  mt.breakdown_id IS NULL
                  AND (COALESCE(mt.frequency_hours, 0) = 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))
                  AND mt.is_planned = true
                THEN mt.duration_min
                ELSE 0
              END
            ),
            0
          )::int AS planned_minutes,


          /* =========================
             RESTORATION WORK

             Any maintenance task linked
             to a new Breakdown incident.
          ========================= */

          COALESCE(
            SUM(
              CASE
                WHEN
                  mt.breakdown_id IS NOT NULL
                THEN mt.duration_min
                ELSE 0
              END
            ),
            0
          )::int AS restoration_minutes,


          /* =========================
             LEGACY UNPLANNED

             Old Breakdown-as-Task model.
             Keep during migration only.
          ========================= */

          COALESCE(
            SUM(
              CASE
                WHEN
                  mt.breakdown_id IS NULL
                  AND mt.is_planned = false
              AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id)
                THEN mt.duration_min
                ELSE 0
              END
            ),
            0
          )::int AS legacy_unplanned_minutes,


          /* =========================
             TOTAL OPEN WORKLOAD
          ========================= */

          COALESCE(
            SUM(mt.duration_min),
            0
          )::int AS total_minutes


        FROM maintenance_tasks mt

        WHERE
          mt.duration_min IS NOT NULL

          AND mt.status != 'Done'

          AND mt.deleted_at IS NULL
      `);


      res.json(rows[0]);


    } catch (err) {

      console.error(
        "GET /kpis/workload-mix ERROR:",
        err.message
      );

      res.status(500).json({
        error: err.message
      });

    }

  });

  /*================================================
   KPI – BREAKDOWN SUMMARY
   DT Model v1

   Source:
     breakdowns = Breakdown incidents
     breakdown_state_history = raw Machine State history

   Rules:
     - Incident count comes from breakdowns
     - Active = OPEN + IN_PROGRESS
     - Effective DOWN =
         Verified DOWN when available
         otherwise Recorded DOWN
     - Average DOWN uses CLOSED incidents only

   Restoration Task duration is NOT downtime.
  =================================================*/

  app.get("/kpis/breakdowns/summary", async (req, res) => {

    try {

      const { rows } =
        await pool.query(`
        WITH breakdown_downtime AS (

          SELECT
            b.id,
            b.status,

            /* =========================
               RECORDED DOWN

               Sum raw DOWN intervals,
               clipped to Breakdown end.
            ========================= */

            COALESCE(
              (
                SELECT
                  SUM(
                    GREATEST(
                      EXTRACT(
                        EPOCH FROM (
                          LEAST(
                            COALESCE(
                              bsh.ended_at,
                              NOW()
                            ),
                            COALESCE(
                              b.closed_at,
                              NOW()
                            )
                          )
                          - bsh.started_at
                        )
                      ),
                      0
                    )
                  )

                FROM breakdown_state_history bsh

                WHERE
                  bsh.breakdown_id = b.id
                  AND bsh.state = 'DOWN'
              ),
              0
            ) AS recorded_down_seconds,


            /* =========================
               VERIFIED DOWN
            ========================= */

            b.verified_down_seconds

          FROM breakdowns b
        ),

        effective_downtime AS (

          SELECT
            id,
            status,

            /* =========================
               CANONICAL EFFECTIVE DOWN

               NULL verified value:
                 use Recorded

               0 verified value:
                 explicitly verified
                 zero downtime
            ========================= */

            COALESCE(
              verified_down_seconds,
              recorded_down_seconds
            ) AS effective_down_seconds

          FROM breakdown_downtime
        )


        SELECT

          /* =========================
             ALL BREAKDOWN INCIDENTS
          ========================= */

          COUNT(*)::int
            AS total_incidents,


          /* =========================
             ACTIVE INCIDENTS

             OPEN + IN_PROGRESS
          ========================= */

          COUNT(*) FILTER (
            WHERE status IN (
              'OPEN',
              'IN_PROGRESS'
            )
          )::int
            AS active_incidents,


          /* =========================
             CLOSED INCIDENTS
          ========================= */

          COUNT(*) FILTER (
            WHERE status = 'CLOSED'
          )::int
            AS closed_incidents,


          /* =========================
             TOTAL EFFECTIVE DOWN

             All incidents, including
             currently active ones.
          ========================= */

          COALESCE(
            SUM(
              effective_down_seconds
            ),
            0
          )::bigint
            AS total_effective_down_seconds,


          /* =========================
             CLOSED EFFECTIVE DOWN

             Useful denominator/source
             for closed-breakdown metrics.
          ========================= */

          COALESCE(
            SUM(
              effective_down_seconds
            ) FILTER (
              WHERE status = 'CLOSED'
            ),
            0
          )::bigint
            AS closed_effective_down_seconds,


          /* =========================
             AVG EFFECTIVE DOWN
             PER CLOSED BREAKDOWN

             Not called MTTR.
          ========================= */

          COALESCE(
            ROUND(
              AVG(
                effective_down_seconds
              ) FILTER (
                WHERE status = 'CLOSED'
              )
            ),
            0
          )::bigint
            AS avg_effective_down_seconds

        FROM effective_downtime
      `);


      res.json(rows[0]);


    } catch (err) {

      console.error(
        "GET /kpis/breakdowns/summary ERROR:",
        err.message
      );

      res.status(500).json({
        error: err.message
      });

    }

  });

  /*================================================
   KPI – MAINTENANCE EXECUTION MIX

   Counts completed maintenance executions.

   New CMMS model:
     - Preventive
     - Planned
     - Restoration
     - Legacy Unplanned

   IMPORTANT:
     Restoration is identified FIRST by
     maintenance_tasks.breakdown_id.

     Legacy Unplanned remains temporarily
     until historical migration is complete.
  =================================================*/

  app.get("/kpis/execution-mix", async (req, res) => {

    try {

      const { rows } =
        await pool.query(`
        SELECT

          /* =========================
             TOTAL EXECUTIONS
          ========================= */

          COUNT(te.id)::int
            AS total_executions,


          /* =========================
             PREVENTIVE

             Recurring maintenance task
             not linked to a Breakdown.
          ========================= */

          COUNT(te.id) FILTER (
            WHERE
              mt.breakdown_id IS NULL
              AND (COALESCE(
                mt.frequency_hours,
                0
              ) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))
          )::int
            AS preventive_executions,


          /* =========================
             PLANNED

             One-off planned work,
             not linked to a Breakdown.
          ========================= */

          COUNT(te.id) FILTER (
            WHERE
              mt.breakdown_id IS NULL
              AND (COALESCE(
                mt.frequency_hours,
                0
              ) = 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))
              AND mt.is_planned = true
          )::int
            AS planned_executions,


          /* =========================
             RESTORATION

             Any execution whose parent
             maintenance task belongs to
             a new Breakdown incident.

             breakdown_id takes priority
             over is_planned.
          ========================= */

          COUNT(te.id) FILTER (
            WHERE
              mt.breakdown_id IS NOT NULL
          )::int
            AS restoration_executions,


          /* =========================
             LEGACY UNPLANNED

             Old Breakdown-as-Task model.

             Temporary category until
             legacy migration is complete.
          ========================= */

          COUNT(te.id) FILTER (
            WHERE
              mt.breakdown_id IS NULL
              AND mt.is_planned = false
              AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id)
          )::int
            AS legacy_unplanned_executions


        FROM task_executions te

        JOIN maintenance_tasks mt
          ON mt.id = te.task_id
      `);


      res.json(rows[0]);


    } catch (err) {

      console.error(
        "GET /kpis/execution-mix ERROR:",
        err.message
      );

      res.status(500).json({
        error: err.message
      });

    }

  });

  /* =========================================================
     REPORT - BREAKDOWN PERFORMANCE

     Used by Completed Maintenance Report.

     Filters:
     - from : Breakdown started_at >= from
     - to   : Breakdown started_at < to + 1 day
     - line : Asset line

     IMPORTANT:
     Technician is intentionally NOT a filter here.

     Effective DOWN:
     Verified DOWN if available,
     otherwise Recorded DOWN.

     Average Effective DOWN:
     CLOSED incidents only.
  ========================================================= */

  app.get("/kpis/breakdowns/report-summary", async (req, res) => {

      try {

        const {
          from,
          to,
          line
        } = req.query;


        const params = [];
        const conditions = [];


        /* =========================
           DATE FROM
        ========================= */

        if (from) {

          params.push(from);

          conditions.push(
            `b.started_at >= $${params.length}::date`
          );

        }


        /* =========================
           DATE TO

           Exclusive next-day boundary
           so the complete "to" date
           is included.
        ========================= */

        if (to) {

          params.push(to);

          conditions.push(
            `b.started_at < ` +
            `($${params.length}::date + INTERVAL '1 day')`
          );

        }

            /* =========================
            LINE FILTER

            Breakdown
            → Asset
            → Line
          ========================= */

          if (
            line &&
            String(line).trim() !== "" &&
            String(line).toLowerCase() !== "all"
          ) {

            params.push(
              String(line).trim()
            );

            conditions.push(
              `l.name = $${params.length}`
            );

          }


        const whereSql =
          conditions.length
            ? `WHERE ${conditions.join(" AND ")}`
            : "";


        const sql = `
        WITH breakdown_dt AS (

          SELECT
            b.id,
            b.status,
            b.started_at,
            b.closed_at,

            /* =====================================================
              RECORDED DOWN

              Sum all raw Machine State intervals where state=DOWN.

              For an interval that is still open:
              - CLOSED Breakdown → clip at closed_at
              - Active Breakdown → clip at NOW()

              Raw Machine State History is never modified here.
            ===================================================== */

            COALESCE(
              SUM(
                CASE

                  WHEN bsh.state = 'DOWN'
                  THEN
                    GREATEST(
                      0,
                      EXTRACT(
                        EPOCH FROM (
                          LEAST(
                            COALESCE(
                              bsh.ended_at,
                              b.closed_at,
                              NOW()
                            ),
                            COALESCE(
                              b.closed_at,
                              NOW()
                            )
                          )
                          -
                          bsh.started_at
                        )
                      )
                    )

                  ELSE 0

                END
              ),
              0
            )::bigint
              AS recorded_down_seconds,


            /* =====================================================
              VERIFIED DOWN

              NULL = no Admin verification/correction.
              When present it overrides Recorded DOWN
              for Effective DOWN calculations.
            ===================================================== */

            b.verified_down_seconds


          FROM breakdowns b


          /* -----------------------------------------------------
            Breakdown -> Asset
          ----------------------------------------------------- */

          JOIN assets a
            ON a.id = b.asset_id


          /* -----------------------------------------------------
            Asset -> Production Line

            assets.line_id references lines.id
          ----------------------------------------------------- */

          LEFT JOIN lines l
            ON l.id = a.line_id


          /* -----------------------------------------------------
            Breakdown -> Machine State History
          ----------------------------------------------------- */

          LEFT JOIN breakdown_state_history bsh
            ON bsh.breakdown_id = b.id


          /* -----------------------------------------------------
            Dynamic report filters:

            Date From
            Date To
            Line
          ----------------------------------------------------- */

          ${whereSql}


          GROUP BY
            b.id,
            b.status,
            b.started_at,
            b.closed_at,
            b.verified_down_seconds

        ),


        /* =======================================================
          EFFECTIVE DOWN

          Admin Verified DOWN has priority.

          If there is no verification:
          Effective DOWN = Recorded DOWN
        ======================================================= */

        effective_dt AS (

          SELECT
            id,
            status,
            started_at,
            closed_at,

            COALESCE(
              verified_down_seconds,
              recorded_down_seconds
            )::bigint
              AS effective_down_seconds

          FROM breakdown_dt

        )


        /* =======================================================
          BREAKDOWN PERFORMANCE SUMMARY
        ======================================================= */

        SELECT


          /* -----------------------------------------------------
            All Breakdown incidents in selected report period
          ----------------------------------------------------- */

          COUNT(*)::int
            AS total_incidents,


          /* -----------------------------------------------------
            Closed incidents
          ----------------------------------------------------- */

          COUNT(*) FILTER (
            WHERE status = 'CLOSED'
          )::int
            AS closed_incidents,


          /* -----------------------------------------------------
            Currently active incidents
          ----------------------------------------------------- */

          COUNT(*) FILTER (
            WHERE status IN (
              'OPEN',
              'IN_PROGRESS'
            )
          )::int
            AS active_incidents,


          /* -----------------------------------------------------
            Effective DOWN for ALL incidents.

            Includes currently active incidents.
          ----------------------------------------------------- */

          COALESCE(
            SUM(
              effective_down_seconds
            ),
            0
          )::bigint
            AS total_effective_down_seconds,


          /* -----------------------------------------------------
            Effective DOWN from CLOSED incidents only
          ----------------------------------------------------- */

          COALESCE(
            SUM(
              effective_down_seconds
            ) FILTER (
              WHERE status = 'CLOSED'
            ),
            0
          )::bigint
            AS closed_effective_down_seconds,


          /* -----------------------------------------------------
            AVG EFFECTIVE DOWN / CLOSED INCIDENT

            IMPORTANT:
            This is NOT labelled MTTR.

            It represents:
            Closed Effective DOWN
            ---------------------
            Closed Incidents
          ----------------------------------------------------- */

          COALESCE(
            ROUND(
              AVG(
                effective_down_seconds
              ) FILTER (
                WHERE status = 'CLOSED'
              )
            ),
            0
          )::bigint
            AS avg_effective_down_seconds,


          /* -----------------------------------------------------
            MTTR

            Mean Time To Restore

            Average elapsed time:
            started_at -> closed_at

            CLOSED incidents only.
          ----------------------------------------------------- */

          COALESCE(
            ROUND(
              AVG(
                EXTRACT(
                  EPOCH FROM (
                    closed_at - started_at
                  )
                )
              ) FILTER (
                WHERE status = 'CLOSED'
                  AND closed_at IS NOT NULL
              )
            ),
            0
          )::bigint
            AS mttr_seconds


        FROM effective_dt
      `;


        const { rows } =
          await pool.query(
            sql,
            params
          );


        res.json(
          rows[0]
        );

      } catch (err) {

        console.error(
          "GET /kpis/breakdowns/report-summary error:",
          err
        );

        res.status(500).json({
          error:
            "Failed to calculate breakdown report summary"
        });

      }

    }
  );

  /* =========================================================
     REPORT - BREAKDOWN PERFORMANCE BY LINE

     Used by Completed Maintenance Report.

     Filters:
     - from
     - to
     - optional line

     Effective DOWN:
     verified_down_seconds if available,
     otherwise Recorded DOWN.

     IMPORTANT:
     This is NOT MTTR.
  ========================================================= */

  app.get("/kpis/breakdowns/report-by-line", async (req, res) => {

      try {

        const {
          from,
          to,
          line
        } = req.query;


        const params = [];
        const conditions = [];


        /* =========================
           DATE FROM
        ========================= */

        if (from) {

          params.push(from);

          conditions.push(
            `b.started_at >= $${params.length}::date`
          );

        }


        /* =========================
           DATE TO
        ========================= */

        if (to) {

          params.push(to);

          conditions.push(
            `b.started_at < ` +
            `($${params.length}::date + INTERVAL '1 day')`
          );

        }


        /* =========================
           LINE FILTER
        ========================= */

        if (
          line &&
          String(line).trim() !== "" &&
          String(line).toLowerCase() !== "all"
        ) {

          params.push(
            String(line).trim()
          );

          conditions.push(
            `l.name = $${params.length}`
          );

        }


        const whereSql =
          conditions.length
            ? `WHERE ${conditions.join(" AND ")}`
            : "";


        const sql = `
        WITH breakdown_dt AS (

          SELECT

            b.id,
            b.status,
            b.closed_at,

            l.name AS line,

            COALESCE(
              SUM(
                CASE

                  WHEN bsh.state = 'DOWN'
                  THEN
                    GREATEST(
                      0,
                      EXTRACT(
                        EPOCH FROM (
                          LEAST(
                            COALESCE(
                              bsh.ended_at,
                              b.closed_at,
                              NOW()
                            ),
                            COALESCE(
                              b.closed_at,
                              NOW()
                            )
                          )
                          -
                          bsh.started_at
                        )
                      )
                    )

                  ELSE 0

                END
              ),
              0
            )::bigint
              AS recorded_down_seconds,


            b.verified_down_seconds


          FROM breakdowns b


          JOIN assets a
            ON a.id = b.asset_id


          LEFT JOIN lines l
            ON l.id = a.line_id


          LEFT JOIN breakdown_state_history bsh
            ON bsh.breakdown_id = b.id


          ${whereSql}


          GROUP BY
            b.id,
            b.status,
            b.closed_at,
            l.name,
            b.verified_down_seconds

        ),


        effective_dt AS (

          SELECT

            id,
            status,
            line,

            COALESCE(
              verified_down_seconds,
              recorded_down_seconds
            )::bigint
              AS effective_down_seconds

          FROM breakdown_dt

        )


        SELECT

          COALESCE(
            line,
            '—'
          ) AS line,


          COUNT(*)::int
            AS total_incidents,


          COUNT(*) FILTER (
            WHERE status = 'CLOSED'
          )::int
            AS closed_incidents,


          COUNT(*) FILTER (
            WHERE status IN (
              'OPEN',
              'IN_PROGRESS'
            )
          )::int
            AS active_incidents,


          COALESCE(
            SUM(
              effective_down_seconds
            ),
            0
          )::bigint
            AS total_effective_down_seconds,


          COALESCE(
            SUM(
              effective_down_seconds
            ) FILTER (
              WHERE status = 'CLOSED'
            ),
            0
          )::bigint
            AS closed_effective_down_seconds,


          COALESCE(
            ROUND(
              AVG(
                effective_down_seconds
              ) FILTER (
                WHERE status = 'CLOSED'
              )
            ),
            0
          )::bigint
            AS avg_effective_down_seconds


        FROM effective_dt


        GROUP BY
          line


        ORDER BY
          line
      `;


        const { rows } =
          await pool.query(
            sql,
            params
          );


        res.json(rows);

      } catch (err) {

        console.error(
          "GET /kpis/breakdowns/report-by-line error:",
          err
        );

        res.status(500).json({
          error:
            "Failed to calculate breakdown performance by line"
        });

      }

    }
  );
}

export function mountMttrKpi(app, pool) {
  /* =====================================================
      KPIs - MTTR (Mean Time To Repair) per Asset
  ===================================================== */

  app.get("/kpis/mttr", async (req, res) => {
    try {
      const result = await pool.query(`
      SELECT
        a.id AS asset_id,
        a.serial_number,
        a.model,
        l.code AS line,
        ROUND(AVG(e.duration_minutes)) AS mttr_minutes,
        COUNT(*) AS breakdown_count
      FROM task_executions e
      JOIN maintenance_tasks t ON t.id = e.task_id
      JOIN assets a ON a.id = e.asset_id
      JOIN lines l ON l.id = a.line_id
      WHERE t.is_planned = false
        AND e.duration_minutes IS NOT NULL
      GROUP BY a.id, a.serial_number, a.model, l.code
      ORDER BY mttr_minutes DESC
    `);

      res.json(result.rows);
    } catch (err) {
      console.error("GET /kpis/mttr ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  });
}
