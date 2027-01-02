// Production asset reads. Route registration and middleware stay in index.js.
export function createAssetQueries(pool) {
  async function list(req, res) {
    try {
      const result = await pool.query(`
      SELECT
        a.id,
        l.code AS line,
        a.line_id,
        a.model,
        a.serial_number,
        a.description,
        a.active,
        a.idle_since   -- ✅ ADD THIS
      FROM assets a
      JOIN lines l ON l.id = a.line_id
      WHERE a.active = true
      ORDER BY l.code, a.model, a.serial_number
    `);

      res.json(result.rows);
    } catch (err) {
      console.error("GET /assets ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  }

  async function models(req, res) {
    try {
      const result = await pool.query(`
      SELECT DISTINCT model
      FROM assets
      WHERE active = true
        AND model IS NOT NULL
        AND model <> ''
      ORDER BY model ASC
    `);

      const models = result.rows.map(r => r.model);

      res.json(models);

    } catch (err) {
      console.error("GET /asset-models ERROR:", err.message);
      res.status(500).json({ error: err.message });
    }
  }

  async function photo(req, res) {
    const assetId = Number(req.params.id);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      return res.status(400).json({ error: "Invalid Asset ID" });
    }

    try {
      const { rows: [row] } = await pool.query(`
          SELECT
            id,
            model,
            serial_number

          FROM assets

          WHERE id = $1

          LIMIT 1
          `, [assetId]);
      if (!row) return res.status(404).json({ error: "Asset not found" });
      const asset = { id: row.id, model: row.model, serial_number: row.serial_number };

      // Return metadata only. The existing attachment route signs the R2 URL.
      const { rows: [specific] } = await pool.query(`
          SELECT
            id,
            entity_type,
            entity_id,
            file_name,
            mime_type,
            file_size,
            purpose,
            scope,
            model,
            uploaded_at

          FROM attachments

          WHERE entity_type =
                'ASSET'

            AND entity_id = $1

            AND purpose =
                'PRIMARY_PHOTO'

            AND scope =
                'ASSET'

          ORDER BY
            uploaded_at DESC,
            id DESC

          LIMIT 1
          `, [assetId]);
      if (specific) return res.json({ source: "ASSET", asset, photo: specific });

      const { rows: [shared] } = await pool.query(`
          SELECT
            id,
            entity_type,
            entity_id,
            file_name,
            mime_type,
            file_size,
            purpose,
            scope,
            model,
            uploaded_at

          FROM attachments

          WHERE entity_type =
                'ASSET'

            AND purpose =
                'PRIMARY_PHOTO'

            AND scope =
                'MODEL'

            AND UPPER(
                  BTRIM(model)
                ) =
                UPPER(
                  BTRIM($1)
                )

          ORDER BY
            uploaded_at DESC,
            id DESC

          LIMIT 1
          `, [asset.model]);
      return res.json({ source: shared ? "MODEL" : null, asset, photo: shared ?? null });
    } catch (err) {
      console.error("GET /assets/:id/photo ERROR:", err);
      return res.status(500).json({ error: err.message || "Failed to load Asset photo" });
    }
  }

  async function locations(req, res) {
    try {
      const assetId = Number(req.params.id);

      if (!Number.isInteger(assetId) || assetId <= 0) {
        return res.status(400).json({
          error: 'Invalid asset id'
        });
      }

      const result = await pool.query(
        `
      SELECT
          TRIM(section) AS section,
          TRIM(unit) AS unit,
          COUNT(*)::int AS usage_count
      FROM maintenance_tasks
      WHERE asset_id = $1

        -- Exclude soft-deleted tasks
        AND deleted_at IS NULL

        -- Valid Section
        AND section IS NOT NULL
        AND TRIM(section) <> ''
        AND LOWER(TRIM(section)) <> '__new__'

        -- Valid Unit
        AND unit IS NOT NULL
        AND TRIM(unit) <> ''
        AND LOWER(TRIM(unit)) <> '__new__'

      GROUP BY
          TRIM(section),
          TRIM(unit)

      ORDER BY
          TRIM(section),
          TRIM(unit)
      `,
        [assetId]
      );

      // ----------------------------------------------------------
      // Case-insensitive deduplication.
      // Example:
      // "Τροφοδότης" and "ΤΡΟΦΟΔΟΤΗΣ"
      // are treated as the same Section/Unit combination.
      //
      // If duplicates exist, keep the version with the highest usage.
      // ----------------------------------------------------------
      const locationMap = new Map();

      for (const row of result.rows) {
        const section = row.section?.trim();
        const unit = row.unit?.trim();

        if (!section || !unit) continue;

        const key =
          `${section.toLocaleLowerCase('el-GR')}|||${unit.toLocaleLowerCase('el-GR')}`;

        const existing = locationMap.get(key);

        if (!existing || row.usage_count > existing.usage_count) {
          locationMap.set(key, {
            section,
            unit,
            usage_count: row.usage_count
          });
        }
      }

      const locations = Array.from(locationMap.values())
        .sort((a, b) => {
          const sectionCompare = a.section.localeCompare(
            b.section,
            'el',
            { sensitivity: 'base' }
          );

          if (sectionCompare !== 0) return sectionCompare;

          return a.unit.localeCompare(
            b.unit,
            'el',
            { sensitivity: 'base' }
          );
        });

      return res.json({
        asset_id: assetId,
        locations
      });

    } catch (err) {
      console.error('GET /assets/:id/locations error:', err);

      return res.status(500).json({
        error: 'Failed to load asset locations'
      });
    }
  }

  async function incidents(req, res) {
    const assetId = Number(req.params.id);
    if (!Number.isSafeInteger(assetId) || assetId <= 0) {
      return res.status(400).json({ error: "Invalid Asset ID" });
    }
    res.setHeader("Cache-Control", "no-store");
    try {
      const { rows } = await pool.query(`
      WITH asset AS (SELECT id FROM assets WHERE id=$1),
      work AS (
        SELECT parent.kind,parent.id,
          COUNT(*)::int AS work_total,
          COUNT(*) FILTER(WHERE t.status='Done')::int AS work_done,
          COUNT(*) FILTER(WHERE t.status<>'Done')::int AS work_open,
          SUM(t.duration_min) AS estimated_minutes,
          COUNT(*) FILTER(WHERE t.duration_min IS NULL)::int AS estimated_missing,
          SUM(e.duration_minutes) FILTER(WHERE t.status='Done') AS actual_minutes,
          COUNT(*) FILTER(WHERE t.status='Done' AND e.duration_minutes IS NOT NULL)::int AS actual_recorded,
          COUNT(*) FILTER(WHERE t.status='Done' AND e.duration_minutes IS NULL)::int AS actual_missing
        FROM maintenance_tasks t
        CROSS JOIN LATERAL (VALUES('BD',t.breakdown_id),('SM',t.scheduled_maintenance_id)) parent(kind,id)
        LEFT JOIN LATERAL (
          SELECT x.duration_minutes FROM task_executions x
          WHERE x.task_id=t.id AND x.asset_id=t.asset_id
          ORDER BY x.executed_at DESC NULLS LAST,x.id DESC LIMIT 1
        ) e ON TRUE
        WHERE t.asset_id=$1 AND t.deleted_at IS NULL AND parent.id IS NOT NULL
        GROUP BY parent.kind,parent.id
      ), incidents AS (
        SELECT 'BD'::text AS kind,b.id,b.asset_id,b.title,b.status,b.started_at AS start_at,
          b.closed_at AS end_at,
          b.status='CLOSED' AND NULLIF(BTRIM(b.root_cause),'') IS NULL AS root_cause_pending,
          CASE WHEN b.verified_down_seconds IS NOT NULL THEN b.verified_down_seconds
               WHEN dt.intervals>0 THEN dt.seconds ELSE NULL END AS down_seconds,
          CASE WHEN b.verified_down_seconds IS NOT NULL THEN 'VERIFIED'
               WHEN dt.intervals>0 THEN 'RECORDED' ELSE 'MISSING' END AS downtime_mode
        FROM breakdowns b JOIN asset a ON a.id=b.asset_id
        LEFT JOIN LATERAL (
          SELECT COUNT(*) AS intervals,
            SUM(GREATEST(EXTRACT(EPOCH FROM (
              LEAST(COALESCE(h.ended_at,NOW()),COALESCE(b.closed_at,NOW()))-h.started_at
            )),0)) AS seconds
          FROM breakdown_state_history h WHERE h.breakdown_id=b.id AND h.state='DOWN'
        ) dt ON TRUE
        UNION ALL
        SELECT 'SM',s.id,s.asset_id,s.title,s.status,
          COALESCE(s.actual_started_at,s.scheduled_start_at),s.actual_closed_at,
          false,NULL::numeric,NULL::text
        FROM scheduled_maintenance s JOIN asset a ON a.id=s.asset_id
      )
      SELECT EXISTS(SELECT 1 FROM asset) AS asset_exists,
        COALESCE((SELECT jsonb_agg(to_jsonb(result)) FROM (
          SELECT i.*,COALESCE(w.work_total,0) AS work_total,
            COALESCE(w.work_done,0) AS work_done,COALESCE(w.work_open,0) AS work_open,
            w.estimated_minutes,COALESCE(w.estimated_missing,0) AS estimated_missing,
            w.actual_minutes,COALESCE(w.actual_recorded,0) AS actual_recorded,
            COALESCE(w.actual_missing,0) AS actual_missing
          FROM incidents i LEFT JOIN work w ON w.kind=i.kind AND w.id=i.id
        ) result),'[]'::jsonb) AS incidents
    `, [assetId]);
      if (!rows[0]?.asset_exists) return res.status(404).json({ error: "Asset not found" });
      return res.json({
        asset_id: assetId,
        incidents: rows[0].incidents,
        updated_at: new Date().toISOString()
      });
    } catch (error) {
      console.error("Asset incidents:", error);
      return res.status(500).json({ error: "Could not load Asset Incidents" });
    }
  }

  return { list, models, photo, locations, incidents };
}
