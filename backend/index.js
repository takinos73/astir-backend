// index.js — ASTIR CMMS Backend (Render) ✅
// Supports: Tasks, Assets, Breakdowns, Scheduled Maintenance,
// Production Reporting, Attachments, Documentation PDF, Frontend SPA

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import pool from "./db.js";
import { historyBounds } from "./infrastructure/workspace.js";
import { mountUtilities } from "./infrastructure/utilities.js";
import { mountPersonal } from "./auth/personal.js";
import path from "path";
import multer from "multer";
import fs from "fs";
import { randomUUID, timingSafeEqual, createHash } from "crypto";
import { AsyncLocalStorage } from "node:async_hooks";

import {
  S3Client,
  ListObjectsV2Command,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand
} from "@aws-sdk/client-s3";

import {
  getSignedUrl
} from "@aws-sdk/s3-request-presigner";

// Display metadata only: preserve the visit snapshot and do not set task frequency_hours.
function preventivePackageDisplayJoinSQL(taskAlias) {
  return `LEFT JOIN LATERAL (
    SELECT v.id::text AS preventive_package_visit_id, p.id::text AS preventive_package_id,
           COALESCE((v.definition_snapshot->>'interval_months')::int, p.interval_months) AS preventive_package_interval_months
    FROM preventive_package_visit_tasks link
    JOIN preventive_package_visits v ON v.id = link.visit_id
    JOIN preventive_package_assignments a ON a.id = v.assignment_id
    JOIN preventive_packages p ON p.id = a.package_id
    WHERE link.task_id = ${taskAlias}.id
    ORDER BY v.id DESC LIMIT 1
  ) pp_display ON TRUE`;
}
function preventiveTaskFrequencyLabel(task) {
  if (task.preventive_package_visit_id) {
    const months = Number(task.preventive_package_interval_months);
    return Number.isInteger(months) && months > 0
      ? "Every " + months + (months === 1 ? " month" : " months") : "Package frequency";
  }
  return Number(task.frequency_hours) > 0 ? task.frequency_hours + " h" : "—";
}

const WORKING_HOURS_PER_WEEK = 120;

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
const utilities = mountUtilities(app, pool);
mountPersonal(app,pool,utilities);

// -------------------
// Static Frontend
// -------------------
const frontendPath = path.join(process.cwd(), "..", "frontend");
app.use(express.static(frontendPath));

// -------------------
// Uploads (memory for Excel, disk for PDF)
/// -------------------
const uploadMem = multer({ storage: multer.memoryStorage() });

// PDF is stored on disk (Render ephemeral; OK for your demo workflow)
// If you later want DB storage or object storage, we’ll change this.
const pdfDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir, { recursive: true });

const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, pdfDir),
    filename: (req, file, cb) => cb(null, "masterplan.pdf"),
  }),
});

/* =====================================================
   CLOUDFLARE R2 CLIENT
===================================================== */

const r2Client =
  new S3Client({
    region:
      process.env.R2_REGION || "auto",

    endpoint:
      `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,

    credentials: {
      accessKeyId:
        process.env.R2_ACCESS_KEY_ID,

      secretAccessKey:
        process.env.R2_SECRET_ACCESS_KEY
    }
  });


/* =====================================================
   CMMS ATTACHMENTS — CONFIG
===================================================== */

const ATTACHMENT_MAX_FILES = 3;
const INCIDENT_ATTACHMENT_MAX_FILES = 5;

function getAttachmentMaxFiles(entityType) {
  return entityType === "BREAKDOWN" || entityType === "SCHEDULED_MAINTENANCE" || entityType === "PREVENTIVE_VISIT"
    ? INCIDENT_ATTACHMENT_MAX_FILES
    : ATTACHMENT_MAX_FILES;
}


const ATTACHMENT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;


const ATTACHMENT_ALLOWED_MIME_TYPES =
  new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
  ]);


const ATTACHMENT_ENTITY_CONFIG = {
  PREVENTIVE_VISIT: {
    table: "preventive_package_visits",
    folder: "preventive-visits"
  },


  TASK: {
    table:
      "maintenance_tasks",

    folder:
      "tasks"
  },

  ASSET: {
  table:
    "assets",

  folder:
    "assets"
},


  BREAKDOWN: {
    table:
      "breakdowns",

    folder:
      "breakdowns"
  },


  SCHEDULED_MAINTENANCE: {
    table:
      "scheduled_maintenance",

    folder:
      "scheduled-maintenance"
  },


  MAINTENANCE_REPORT: {
    table:
      "maintenance_reports",

    folder:
      "maintenance-reports"
  }
  

};


/* =====================================================
   CMMS ATTACHMENTS — MULTER
===================================================== */

const attachmentUpload =
  multer({
    storage:
      multer.memoryStorage(),

    limits: {
      files:
        INCIDENT_ATTACHMENT_MAX_FILES,

      /*
        Individual safety ceiling.

        The real rule is:
        MAX 8 MB TOTAL per entity.
      */
      fileSize:
        ATTACHMENT_MAX_TOTAL_BYTES
    },

    fileFilter: (
      req,
      file,
      cb
    ) => {

      if (
        !ATTACHMENT_ALLOWED_MIME_TYPES.has(
          file.mimetype
        )
      ) {

        return cb(
          new Error(
            "Only JPG, PNG, WEBP and PDF files are allowed"
          )
        );

      }


      cb(
        null,
        true
      );

    }
  });


/* =====================================================
   CMMS ATTACHMENTS — GENERIC HELPERS
===================================================== */


/* =====================
   NORMALIZE ENTITY TYPE
===================== */

function normalizeAttachmentEntityType(
  value
) {

  return String(
    value || ""
  )
    .trim()
    .toUpperCase()
    .replace(
      /[\s-]+/g,
      "_"
    );

}


/* =====================
   GET ENTITY CONFIG

   Only entity types defined in
   ATTACHMENT_ENTITY_CONFIG are accepted.
===================== */

function getAttachmentEntityConfig(
  entityType
) {

  const normalizedType =
    normalizeAttachmentEntityType(
      entityType
    );


  const config =
    ATTACHMENT_ENTITY_CONFIG[
      normalizedType
    ];


  if (!config) {

    throw new Error(
      "Unsupported attachment entity type"
    );

  }


  return {
    entityType:
      normalizedType,

    ...config
  };

}


/* =====================
   VALIDATE ENTITY ID
===================== */

function normalizeAttachmentEntityId(
  value
) {

  const entityId =
    Number(value);


  if (
    !Number.isInteger(entityId) ||
    entityId <= 0
  ) {

    throw new Error(
      "Invalid attachment entity ID"
    );

  }


  return entityId;

}


/* =====================
   CHECK ENTITY EXISTS

   db can be:
   - pool
   - transaction client
===================== */

async function assertAttachmentEntityExists(
  db,
  entityType,
  entityId
) {

  const config =
    getAttachmentEntityConfig(
      entityType
    );


  const normalizedId =
    normalizeAttachmentEntityId(entityId);
  if (config.entityType === "PREVENTIVE_VISIT" && !Number.isSafeInteger(normalizedId)) {
    throw new Error("Invalid attachment entity ID");
  }


  /*
    Table name is safe here because it
    comes ONLY from our internal config,
    never directly from user input.
  */

  const result =
    await db.query(
      `
      SELECT id

      FROM ${config.table}

      WHERE id = $1

      LIMIT 1
      FOR KEY SHARE
      `,
      [
        normalizedId
      ]
    );


  if (
    result.rows.length === 0
  ) {

    throw new Error(
      `${config.entityType} not found`
    );

  }


  return {
    entityType:
      config.entityType,

    entityId:
      normalizedId,

    table:
      config.table,

    folder:
      config.folder
  };

}


/* =====================
   LOAD CURRENT USAGE

   Returns:
   - file count
   - total bytes already stored
===================== */

async function getAttachmentUsage(
  db,
  entityType,
  entityId
) {

  const normalizedType =
    normalizeAttachmentEntityType(
      entityType
    );


  const normalizedId =
    normalizeAttachmentEntityId(
      entityId
    );


  const result =
    await db.query(
      `
      SELECT
        COUNT(*)::int
          AS file_count,

        COALESCE(
          SUM(file_size),
          0
        )::bigint
          AS total_bytes

      FROM attachments

      WHERE entity_type = $1
        AND entity_id = $2
      `,
      [
        normalizedType,
        normalizedId
      ]
    );


  return {
    fileCount:
      Number(
        result.rows[0]
          ?.file_count || 0
      ),

    totalBytes:
      Number(
        result.rows[0]
          ?.total_bytes || 0
      )
  };

}


/* =====================
   VALIDATE ATTACHMENT LIMITS

   Business rules:
   - Max 3 files per entity
   - Max 10 MB TOTAL per entity
===================== */

function validateAttachmentCapacity(
  existingUsage,
  files,
  maxFiles = ATTACHMENT_MAX_FILES
) {

  const incomingFiles =
    Array.isArray(files)
      ? files
      : [];


  if (
    incomingFiles.length === 0
  ) {

    throw new Error(
      "No attachment files provided"
    );

  }


  const incomingBytes =
    incomingFiles.reduce(
      (
        total,
        file
      ) =>
        total +
        Number(
          file.size || 0
        ),
      0
    );


  const finalFileCount =
    Number(
      existingUsage.fileCount || 0
    ) +
    incomingFiles.length;


  const finalTotalBytes =
    Number(
      existingUsage.totalBytes || 0
    ) +
    incomingBytes;


  if (
    finalFileCount >
    maxFiles
  ) {

    throw new Error(
      `Maximum ${maxFiles} attachments allowed`
    );

  }


  if (
    finalTotalBytes >
    ATTACHMENT_MAX_TOTAL_BYTES
  ) {

    throw new Error(
      "Maximum total attachment size is 8 MB"
    );

  }


  return {
    incomingFiles:
      incomingFiles.length,

    incomingBytes,

    finalFileCount,

    finalTotalBytes
  };

}


/* =====================
   SAFE FILE EXTENSION

   Extension is used only for
   R2 object naming.
===================== */

function getAttachmentExtension(
  fileName
) {

  const extension =
    path
      .extname(
        String(
          fileName || ""
        )
      )
      .toLowerCase();


  const allowedExtensions =
    new Set([
      ".jpg",
      ".jpeg",
      ".png",
      ".webp",
      ".pdf"
    ]);


  if (
    !allowedExtensions.has(
      extension
    )
  ) {

    return "";
  }


  return extension;

}


/* =====================
   BUILD R2 OBJECT KEY

   Examples:

   tasks/2014/<uuid>.jpg
   breakdowns/317/<uuid>.pdf
===================== */

function buildAttachmentFileKey(
  entityType,
  entityId,
  originalFileName
) {

  const config =
    getAttachmentEntityConfig(
      entityType
    );


  const normalizedId =
    normalizeAttachmentEntityId(
      entityId
    );


  const extension =
    getAttachmentExtension(
      originalFileName
    );


  const fileId =
    randomUUID();


  return (
    `${config.folder}/` +
    `${normalizedId}/` +
    `${fileId}${extension}`
  );

}

/* =========================================================
   BUILD PREVENTIVE RULE R2 OBJECT KEY

   Shared Preventive attachments are NOT owned
   by one specific Task.

   One physical file may be linked to many
   Preventive maintenance_tasks.

   Example:
   preventive-rules/<uuid>.pdf
========================================================= */

function buildPreventiveRuleAttachmentFileKey(
  originalFileName
) {

  /* =====================
     FILE EXTENSION
  ===================== */

  const extension =
    getAttachmentExtension(
      originalFileName
    );


  /* =====================
     UNIQUE FILE ID
  ===================== */

  const fileId =
    randomUUID();


  /* =====================
     SHARED R2 KEY
  ===================== */

  return (
    `preventive-rules/` +
    `${fileId}${extension}`
  );

}

/* =====================
   CLEAN ORIGINAL FILE NAME

   Used for display only.
   The original name is NOT
   used as the R2 object key.
===================== */

function cleanAttachmentFileName(
  fileName
) {

  const baseName =
    path.basename(
      String(
        fileName ||
        "attachment"
      )
    );


  return baseName
    .replace(
      /[\u0000-\u001F\u007F]/g,
      ""
    )
    .trim()
    .slice(
      0,
      255
    );

}
/* =====================================================
   CMMS ATTACHMENTS — GENERIC UPLOAD

   POST:
   /attachments/:entityType/:entityId

   Multipart field:
   files

   Optional:
   uploaded_by_id

   Rules:
   - Maximum 3 files per entity
   - Maximum 8 MB TOTAL per entity
   - JPG / JPEG / PNG / WEBP / PDF
===================================================== */

let cmmsAttachmentUploadHandler;
app.post( "/attachments/:entityType/:entityId",

  (req, res, next) => {
    const maxFiles = getAttachmentMaxFiles(normalizeAttachmentEntityType(req.params.entityType));
    attachmentUpload.array("files", maxFiles)(req, res, error => {
      if (maxFiles === INCIDENT_ATTACHMENT_MAX_FILES && error instanceof multer.MulterError) {
        const message = error.code === "LIMIT_FILE_SIZE"
          ? "Maximum total attachment size is 8 MB"
          : error.field === "files" || error.code === "LIMIT_FILE_COUNT"
            ? "Maximum " + maxFiles + " attachments allowed"
            : error.message;
        return res.status(400).json({ error: message });
      }
      return next(error);
    });
  },

  cmmsAttachmentUploadHandler = async (req, res) => {

    const client =
      await pool.connect();


    /*
      R2 objects successfully uploaded
      during this request.

      If something fails later,
      these objects will be deleted.
    */
    const uploadedR2Keys =
      [];

    /* ============================================================
      OLD PRIMARY PHOTO R2 KEYS

      Used only when replacing an existing Asset / Model photo.

      IMPORTANT:
      Old R2 files are NOT deleted immediately.

      We first:
      1. Replace the DB record inside the transaction.
      2. COMMIT successfully.
      3. Only then delete the old R2 object.

      This protects the existing photo if the new upload fails.
    ============================================================ */

    const oldPrimaryPhotoR2Keys =  [];

    let transactionCommitted = false;

    try {

      /* =====================
         NORMALIZE ENTITY
      ===================== */

      const entityType =
        normalizeAttachmentEntityType(
          req.params.entityType
        );


      const entityId =
        normalizeAttachmentEntityId(
          req.params.entityId
        );


      const files =
        Array.isArray(req.files)
          ? req.files
          : [];


      /* =====================
         FILES REQUIRED
      ===================== */

      if (
        files.length === 0
      ) {

        return res.status(400).json({
          error:
            "No attachment files provided"
        });

      }


      /* =====================
         START TRANSACTION
      ===================== */

      await client.query(
        "BEGIN"
      );


      /* =====================
         VERIFY PARENT ENTITY
      ===================== */

      const entity =
        await assertAttachmentEntityExists(
          client,
          entityType,
          entityId
        );

      /* ============================================================
        ASSET ATTACHMENT METADATA

        EXTENSION FOR ASSET PRIMARY PHOTOS.

        Generic attachments continue to work exactly as before.

        Only ASSET attachments may currently use:

        purpose = PRIMARY_PHOTO
        scope   = MODEL | ASSET

        IMPORTANT:
        For MODEL scope, the model is loaded from the Asset
        directly from the database.

        We do NOT trust a model value sent by frontend.
      ============================================================ */

      let attachmentPurpose =
        null;


      let attachmentScope =
        null;


      let attachmentModel =
        null;


      /* ============================================================
        HANDLE ASSET ATTACHMENT METADATA
      ============================================================ */

      if (
        entity.entityType === "ASSET"
      ) {

        /* ==========================================================
          NORMALIZE PURPOSE
        ========================================================== */

        const requestedPurpose =
          String(
            req.body?.purpose || ""
          )
            .trim()
            .toUpperCase();


        /*
          purpose is optional because ASSET attachments may later
          also contain normal documents.

          For now the only special purpose supported is:

          PRIMARY_PHOTO
        */

        if (requestedPurpose) {

          if (
            requestedPurpose !==
              "PRIMARY_PHOTO"
          ) {

            throw new Error(
              "Unsupported Asset attachment purpose"
            );

          }


          attachmentPurpose =
            requestedPurpose;

        }


        /* ==========================================================
          PRIMARY PHOTO RULES
        ========================================================== */

        if (
          attachmentPurpose ===
            "PRIMARY_PHOTO"
        ) {

          const requestedScope =
            String(
              req.body?.scope || ""
            )
              .trim()
              .toUpperCase();


          /* ========================================================
            VALIDATE PHOTO SCOPE

            Allowed:
            - MODEL
            - ASSET
          ======================================================== */

          if (
            requestedScope !== "MODEL" &&
            requestedScope !== "ASSET"
          ) {

            throw new Error(
              "Asset photo scope must be MODEL or ASSET"
            );

          }


          attachmentScope =
            requestedScope;


          /* ========================================================
            PRIMARY PHOTO = EXACTLY ONE FILE

            Generic attachments may still use up to 3 files.

            This restriction applies ONLY to PRIMARY_PHOTO.
          ======================================================== */

          if (
            files.length !== 1
          ) {

            throw new Error(
              "Primary Asset Photo requires exactly one image"
            );

          }


          /* ========================================================
            PRIMARY PHOTO MUST BE AN IMAGE

            PDFs remain allowed for normal attachments,
            but cannot be used as the primary Asset photo.
          ======================================================== */

          const photoFile =
            files[0];


          if (
            !String(
              photoFile?.mimetype || ""
            ).startsWith(
              "image/"
            )
          ) {

            throw new Error(
              "Primary Asset Photo must be an image"
            );

          }


          /* ========================================================
            MODEL SCOPE

            For MODEL photos we resolve the model directly
            from the assets table.

            Example:

            Asset:
            id    = 25
            model = PMC500

            Request:
            scope = MODEL

            Stored metadata:
            model = PMC500
          ======================================================== */

          if (
            attachmentScope === "MODEL"
          ) {

            const assetResult =
              await client.query(
                `
                SELECT
                  model

                FROM assets

                WHERE id = $1

                LIMIT 1
                `,
                [
                  entity.entityId
                ]
              );


            if (
              assetResult.rows.length === 0
            ) {

              throw new Error(
                "Asset not found"
              );

            }


            attachmentModel =
              String(
                assetResult.rows[0]
                  ?.model || ""
              )
                .trim();


            if (
              !attachmentModel
            ) {

              throw new Error(
                "Asset model is required for MODEL photo scope"
              );

            }

          }

        }

      }


      /* ============================================================
        PRIMARY PHOTO REPLACEMENT

        Runs ONLY for:

        entity_type = ASSET
        purpose     = PRIMARY_PHOTO

        RULES:

        ASSET scope:
        Replace the existing primary photo belonging specifically
        to this Asset.

        MODEL scope:
        Replace the existing shared primary photo for this model.

        IMPORTANT:

        At this stage we delete ONLY the old DATABASE row.

        We DO NOT delete the old R2 object yet.

        Why:

        If the new upload fails later, the transaction rolls back
        and the previous database attachment row is restored.

        The old R2 file therefore remains available.

        Old R2 cleanup happens ONLY AFTER successful COMMIT.
      ============================================================ */

      if (
        entity.entityType === "ASSET" &&
        attachmentPurpose ===
          "PRIMARY_PHOTO"
      ) {

        let existingPhotoResult =
          null;


        /* ==========================================================
          ASSET-SPECIFIC PRIMARY PHOTO

          Match:
          - entity_type = ASSET
          - purpose     = PRIMARY_PHOTO
          - scope       = ASSET
          - entity_id   = current Asset

          This replaces ONLY the photo override of this Asset.
        ========================================================== */

        if (
          attachmentScope === "ASSET"
        ) {

          existingPhotoResult =
            await client.query(
              `
              SELECT
                id,
                file_key

              FROM attachments

              WHERE entity_type =
                    'ASSET'

                AND purpose =
                    'PRIMARY_PHOTO'

                AND scope =
                    'ASSET'

                AND entity_id = $1

              FOR UPDATE
              `,
              [
                entity.entityId
              ]
            );

        }


        /* ==========================================================
          MODEL PRIMARY PHOTO

          Match:
          - entity_type = ASSET
          - purpose     = PRIMARY_PHOTO
          - scope       = MODEL
          - same normalized model

          IMPORTANT:

          entity_id does NOT matter for MODEL scope.

          Example:

          Existing PMC500 photo may have originally been uploaded
          while editing Asset ID 25.

          A replacement may later be uploaded while editing
          Asset ID 31.

          Both still represent the same PMC500 MODEL photo.
        ========================================================== */

        else if (
          attachmentScope === "MODEL"
        ) {

          existingPhotoResult =
            await client.query(
              `
              SELECT
                id,
                file_key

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

              FOR UPDATE
              `,
              [
                attachmentModel
              ]
            );

        }


        /* ==========================================================
          EXISTING MATCHING PHOTOS

          Normally there should be zero or one.

          We intentionally support multiple rows here so that
          accidental historical duplicates can also be cleaned.
        ========================================================== */

        const existingPhotos =
          Array.isArray(
            existingPhotoResult?.rows
          )
            ? existingPhotoResult.rows
            : [];


        /* ==========================================================
          REMEMBER OLD R2 KEYS

          Do NOT delete them yet.

          They will be deleted only after the new attachment
          has successfully committed to the database.
        ========================================================== */

        for (
          const photo
          of existingPhotos
        ) {

          if (
            photo?.file_key
          ) {

            oldPrimaryPhotoR2Keys.push(
              photo.file_key
            );

          }

        }


        /* ==========================================================
          BUILD OLD DATABASE ID LIST

          Only valid positive attachment IDs are included.
        ========================================================== */

        const existingPhotoIds =
          existingPhotos
            .map(
              photo =>
                Number(
                  photo?.id
                )
            )
            .filter(
              id =>
                Number.isInteger(id) &&
                id > 0
            );


        /* ==========================================================
          DELETE OLD DATABASE ROWS

          This happens INSIDE the active DB transaction.

          SUCCESS:
          - COMMIT permanently removes old row.
          - New attachment becomes the active primary photo.

          FAILURE:
          - ROLLBACK restores the previous attachment row.
          - Old R2 object remains untouched.

          This also means getAttachmentUsage() below sees the
          replacement correctly instead of counting old + new.
        ========================================================== */

        if (
          existingPhotoIds.length > 0
        ) {

          await client.query(
            `
            DELETE FROM attachments

            WHERE id =
              ANY($1::bigint[])
            `,
            [
              existingPhotoIds
            ]
          );

        }

      }


      /* =====================
         CURRENT ATTACHMENT USAGE
      ===================== */

      const maxFiles = getAttachmentMaxFiles(entity.entityType);
      if (maxFiles === INCIDENT_ATTACHMENT_MAX_FILES) {
        // Serialize simultaneous uploads before reading the remaining capacity.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          "cmms-attachments:" + entity.entityType + ":" + entity.entityId
        ]);
      }

      const currentUsage =
        await getAttachmentUsage(
          client,
          entity.entityType,
          entity.entityId
        );


      /* =====================
         VALIDATE LIMITS

         Existing files
         +
         incoming files
      ===================== */

      const capacity =
        validateAttachmentCapacity(
          currentUsage,
          files,
          maxFiles
        );


      /* =====================
         RESOLVE UPLOADER
      ===================== */

      let uploadedById =
        null;


      let uploadedBy =
        null;


      const requestedUploaderId =
        Number(
          req.body
            ?.uploaded_by_id
        );


      if (
        Number.isInteger(
          requestedUploaderId
        ) &&
        requestedUploaderId > 0
      ) {

        const technicianResult =
          await client.query(
            `
            SELECT
              id,
              name

            FROM technicians

            WHERE id = $1
              AND active = true

            LIMIT 1
            `,
            [
              requestedUploaderId
            ]
          );


        if (
          technicianResult.rows.length === 0
        ) {

          throw new Error(
            "Uploader not found or inactive"
          );

        }


        uploadedById =
          technicianResult.rows[0].id;


        uploadedBy =
          technicianResult.rows[0].name;

      }


      /* =====================
         UPLOAD FILES
      ===================== */

      const insertedAttachments =
        [];


      for (
        const file
        of files
      ) {

        /* =====================
           BUILD SAFE R2 KEY
        ===================== */

        const fileKey =
          buildAttachmentFileKey(
            entity.entityType,
            entity.entityId,
            file.originalname
          );


        const cleanFileName =
          cleanAttachmentFileName(
            file.originalname
          );


        /* =====================
           UPLOAD TO R2
        ===================== */

        await r2Client.send(
          new PutObjectCommand({
            Bucket:
              process.env.R2_BUCKET,

            Key:
              fileKey,

            Body:
              file.buffer,

            ContentType:
              file.mimetype
          })
        );


        /*
          Remember this immediately.

          If DB insert or another upload
          fails later, we remove it.
        */
        uploadedR2Keys.push(
          fileKey
        );

        /* ============================================================
          SAVE ATTACHMENT METADATA TO DB

          EXTENDED:

          Existing fields remain unchanged.

          New optional fields:
          - purpose
          - scope
          - model

          For all existing attachment types these will be NULL.

          Example MODEL photo:
          entity_type = ASSET
          entity_id   = 25
          purpose     = PRIMARY_PHOTO
          scope       = MODEL
          model       = PMC500

          Example ASSET-specific photo:
          entity_type = ASSET
          entity_id   = 25
          purpose     = PRIMARY_PHOTO
          scope       = ASSET
          model       = NULL
        ============================================================ */

        const insertResult =
          await client.query(
            `
            INSERT INTO attachments
              (
                entity_type,
                entity_id,
                file_key,
                file_name,
                mime_type,
                file_size,
                uploaded_by_id,
                uploaded_by,

                purpose,
                scope,
                model
              )

            VALUES
              (
                $1,$2,$3,$4,
                $5,$6,$7,$8,
                $9,$10,$11
              )

            RETURNING
              id,
              entity_type,
              entity_id,
              file_key,
              file_name,
              mime_type,
              file_size,
              uploaded_by_id,
              uploaded_by,

              purpose,
              scope,
              model,

              uploaded_at
            `,
            [
              entity.entityType,       // $1
              entity.entityId,         // $2
              fileKey,                 // $3
              cleanFileName,           // $4
              file.mimetype,           // $5
              Number(file.size),       // $6
              uploadedById,            // $7
              uploadedBy,              // $8

              attachmentPurpose,       // $9
              attachmentScope,         // $10
              attachmentModel          // $11
            ]
          );


        insertedAttachments.push(
          insertResult.rows[0]
        );

      }


      /* =====================
         COMMIT DB
      ===================== */

      await client.query(
        "COMMIT"
      );

      transactionCommitted = true;

      /* ============================================================
        DELETE REPLACED PRIMARY PHOTO FROM R2

        IMPORTANT:
        This happens ONLY AFTER successful DB COMMIT.

        At this point:
        - New photo exists in R2.
        - New attachment exists in DB.
        - Old attachment DB row has been removed.

        Therefore the old R2 object is no longer needed.

        If R2 cleanup fails:
        - The new photo remains valid.
        - We log the orphan object.
        - We do NOT fail the successful user operation.
      ============================================================ */

      for (
        const oldFileKey
        of oldPrimaryPhotoR2Keys
      ) {

        try {

          await r2Client.send(
            new DeleteObjectCommand({

              Bucket:
                process.env.R2_BUCKET,

              Key:
                oldFileKey

            })
          );


        } catch (deleteErr) {

          /*
            Do NOT rollback here.

            DB has already committed successfully and the
            new photo is valid.

            A failed delete only leaves an unused R2 object,
            which is safer than reporting the whole upload
            as failed.
          */

          console.error(
            "OLD PRIMARY PHOTO R2 CLEANUP ERROR:",
            oldFileKey,
            deleteErr
          );

        }

      }


      /* =====================
         SUCCESS
      ===================== */

      return res.status(201).json({

        message:
          "Attachments uploaded successfully",

        entity: {
          type:
            entity.entityType,

          id:
            entity.entityId
        },

        uploaded:
          insertedAttachments,

        usage: {
          fileCount:
            capacity.finalFileCount,

          totalBytes:
            capacity.finalTotalBytes,

          maxFiles,

          maxTotalBytes:
            ATTACHMENT_MAX_TOTAL_BYTES
        }

      });


    } catch (err) {

    /* ============================================================
      ROLLBACK

      Only possible / necessary before successful COMMIT.

      After COMMIT the database change is already permanent.
    ============================================================ */

    if (
      !transactionCommitted
    ) {

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (rollbackErr) {

        console.error(
          "ATTACHMENT DB ROLLBACK ERROR:",
          rollbackErr
        );

      }

    }

      /* ============================================================
        CLEAN NEW R2 OBJECTS AFTER FAILED TRANSACTION

        Only delete newly uploaded files if the database
        transaction did NOT commit.

        After COMMIT the attachments table already references
        these objects, so they must remain in R2.
      ============================================================ */

      if (
        !transactionCommitted
      ) {

        for (
          const fileKey
          of uploadedR2Keys
        ) {

          try {

            await r2Client.send(
              new DeleteObjectCommand({

                Bucket:
                  process.env.R2_BUCKET,

                Key:
                  fileKey

              })
            );


          } catch (deleteErr) {

            console.error(
              "ATTACHMENT R2 CLEANUP ERROR:",
              fileKey,
              deleteErr
            );

          }

        }

      }

      console.error(
        "POST /attachments ERROR:",
        err
      );


      /* =====================
         FRIENDLY ERRORS
      ===================== */

      if (
        err instanceof
        multer.MulterError
      ) {

        return res.status(400).json({
          error:
            err.message
        });

      }

      const message =
        err.message ||
        "Attachment upload failed";

      /* ============================================================
        FRIENDLY VALIDATION ERRORS

        EXTENDED:
        Includes the new Asset Photo validation messages.

        These are client/request errors and therefore return 400,
        not 500 Internal Server Error.
      ============================================================ */

      const isValidationError =

        message.includes(
          "Maximum"
        ) ||

        message.includes(
          "not found"
        ) ||

        message.includes(
          "Invalid"
        ) ||

        message.includes(
          "Unsupported"
        ) ||

        message.includes(
          "Only JPG"
        ) ||

        message.includes(
          "No attachment"
        ) ||

        /* =====================
          ASSET PHOTO VALIDATION
        ===================== */

        message.includes(
          "Asset photo scope"
        ) ||

        message.includes(
          "Primary Asset Photo"
        ) ||

        message.includes(
          "Asset model is required"
        );

      return res
        .status(
          isValidationError
            ? 400
            : 500
        )
        .json({
          error:
            message
        });


    } finally {

      client.release();

    }

  }
);

/* =====================================================
   CMMS ATTACHMENTS — SECURE OPEN

   GET:
   /attachments/:attachmentId/open

   Returns a temporary signed URL
   for the private R2 object.
===================================================== */

app.get( "/attachments/:attachmentId/open",
  async (req, res) => {

    try {

      /* =====================
         VALIDATE ATTACHMENT ID
      ===================== */

      const attachmentId =
        Number(
          req.params.attachmentId
        );


      if (
        !Number.isInteger(
          attachmentId
        ) ||
        attachmentId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid attachment ID"
        });

      }


      /* =====================
         LOAD ATTACHMENT
      ===================== */

      const result =
        await pool.query(
          `
          SELECT
            id,
            entity_type,
            entity_id,
            file_key,
            file_name,
            mime_type,
            file_size

          FROM attachments

          WHERE id = $1

          LIMIT 1
          `,
          [
            attachmentId
          ]
        );


      if (
        result.rows.length === 0
      ) {

        return res.status(404).json({
          error:
            "Attachment not found"
        });

      }


      const attachment =
        result.rows[0];


      /* =====================
         CREATE SIGNED URL

         Valid for 5 minutes.
      ===================== */

      const command =
        new GetObjectCommand({
          Bucket:
            process.env.R2_BUCKET,

          Key:
            attachment.file_key,

          ResponseContentType:
            attachment.mime_type,

          ResponseContentDisposition:
            `inline; filename="${String(
              attachment.file_name || "attachment"
            ).replace(/"/g, "")}"`
        });


      const signedUrl =
        await getSignedUrl(
          r2Client,
          command,
          {
            expiresIn:
              300
          }
        );


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        attachment: {
          id:
            attachment.id,

          fileName:
            attachment.file_name,

          mimeType:
            attachment.mime_type,

          fileSize:
            attachment.file_size
        },

        url:
          signedUrl,

        expiresIn:
          300

      });


    } catch (err) {

      console.error(
        "GET /attachments/:attachmentId/open ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message ||
          "Failed to open attachment"
      });

    }

  }
);

/* =====================================================
   PREVENTIVE SHARED ATTACHMENTS — SECURE OPEN

   GET:
   /preventive-attachments/:attachmentId/open

   Returns a temporary signed URL
   for the private shared Preventive R2 object.

   IMPORTANT:
   This is separate from the generic attachments table.
===================================================== */

app.get( "/preventive-attachments/:attachmentId/open",  async (req, res) => {

    try {

      /* =====================
         VALIDATE ATTACHMENT ID
      ===================== */

      const attachmentId =
        Number(
          req.params.attachmentId
        );


      if (
        !Number.isInteger(
          attachmentId
        ) ||
        attachmentId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid Preventive attachment ID"
        });

      }


      /* =====================
         LOAD PREVENTIVE ATTACHMENT
      ===================== */

      const result =
        await pool.query(
          `
          SELECT
            id,
            file_key,
            file_name,
            mime_type,
            file_size

          FROM preventive_rule_attachments

          WHERE id = $1

          LIMIT 1
          `,
          [
            attachmentId
          ]
        );


      if (
        result.rows.length === 0
      ) {

        return res.status(404).json({
          error:
            "Preventive attachment not found"
        });

      }


      const attachment =
        result.rows[0];


      /* =====================
         CREATE SIGNED URL

         Valid for 5 minutes.
      ===================== */

      const command =
        new GetObjectCommand({

          Bucket:
            process.env.R2_BUCKET,

          Key:
            attachment.file_key,

          ResponseContentType:
            attachment.mime_type,

          ResponseContentDisposition:
            `inline; filename="${String(
              attachment.file_name ||
              "attachment"
            ).replace(/"/g, "")}"`

        });


      const signedUrl =
        await getSignedUrl(
          r2Client,
          command,
          {
            expiresIn:
              300
          }
        );


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        attachment: {

          id:
            attachment.id,

          fileName:
            attachment.file_name,

          mimeType:
            attachment.mime_type,

          fileSize:
            attachment.file_size

        },

        url:
          signedUrl,

        expiresIn:
          300

      });


    } catch (err) {

      console.error(
        "GET /preventive-attachments/:attachmentId/open ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message ||
          "Failed to open Preventive attachment"
      });

    }

  }
);

/* =====================================================
   CMMS ATTACHMENTS — GET ENTITY ATTACHMENTS

   GET:
   /attachments/:entityType/:entityId

   Supports:
   - TASK
   - BREAKDOWN
   - SCHEDULED_MAINTENANCE
   - MAINTENANCE_REPORT
===================================================== */

app.get( "/attachments/:entityType/:entityId",

  async (req, res) => {

    try {

      /* =====================
         NORMALIZE ENTITY
      ===================== */

      const entityType =
        normalizeAttachmentEntityType(
          req.params.entityType
        );


      const entityId =
        normalizeAttachmentEntityId(
          req.params.entityId
        );


      /* =====================
         VERIFY ENTITY EXISTS
      ===================== */

      const entity =
        await assertAttachmentEntityExists(
          pool,
          entityType,
          entityId
        );


      /* =====================
         LOAD ATTACHMENTS
      ===================== */

      const result =
        await pool.query(
          `
          SELECT
            id,
            entity_type,
            entity_id,
            file_key,
            file_name,
            mime_type,
            file_size,
            uploaded_by_id,
            uploaded_by,
            uploaded_at

          FROM attachments

          WHERE entity_type = $1
            AND entity_id = $2

          ORDER BY
            uploaded_at ASC,
            id ASC
          `,
          [
            entity.entityType,
            entity.entityId
          ]
        );


      /* =====================
         CALCULATE USAGE
      ===================== */

      const totalBytes =
        result.rows.reduce(
          (
            total,
            attachment
          ) =>
            total +
            Number(
              attachment.file_size || 0
            ),
          0
        );


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        entity: {
          type:
            entity.entityType,

          id:
            entity.entityId
        },

        attachments:
          result.rows,

        usage: {
          fileCount:
            result.rows.length,

          totalBytes,

          maxFiles: getAttachmentMaxFiles(entity.entityType),

          maxTotalBytes:
            ATTACHMENT_MAX_TOTAL_BYTES
        }

      });


    } catch (err) {

      console.error(
        "GET /attachments ERROR:",
        err
      );


      const message =
        err.message ||
        "Failed to load attachments";


      const isValidationError =
        message.includes("not found") ||
        message.includes("Invalid") ||
        message.includes("Unsupported");


      return res
        .status(
          isValidationError
            ? 400
            : 500
        )
        .json({
          error:
            message
        });

    }

  }
);



// -------------------
// ALLOWED ROLES
// -------------------

const ALLOWED_TECHNICIAN_ROLES = [
  "Technician",
  "Planner",
  "Admin",
  "Manager",
  "Shift Foreman"
];

// -------------------
// Health
// -------------------
app.get("/api", (req, res) => {
  res.send("ASTIR Backend API Running!");
});

/* =====================================================
   R2 CONNECTION TEST
===================================================== */

app.get("/r2-test", async (req, res) => {

    try {

      const result =
        await r2Client.send(
          new ListObjectsV2Command({
            Bucket:
              process.env.R2_BUCKET,

            MaxKeys:
              5
          })
        );


      res.json({
        ok: true,

        bucket:
          process.env.R2_BUCKET,

        objectCount:
          result.KeyCount || 0,

        objects:
          (result.Contents || [])
            .map(
              item => ({
                key:
                  item.Key,

                size:
                  item.Size
              })
            )
      });


    } catch (error) {

      console.error(
        "R2 TEST ERROR:",
        error
      );


      res.status(500).json({
        ok: false,
        error:
          error.message
      });

    }

  }
);

// =====================
// AUTH: LOGIN
// =====================

app.post("/auth/login", async (req, res) => {

  try {

    const { password } =
      req.body || {};


    if (!password) {

      return res.status(400).json({
        error: "Password required"
      });

    }


    const result =
      await pool.query(
        `
        SELECT
          admin_password,
          planner_password,
          technician_password,
          manager_password

        FROM roles_config

        ORDER BY id DESC

        LIMIT 1
        `
      );


    if (!result.rows.length) {

      return res.status(500).json({
        error: "Roles not configured"
      });

    }


    const cfg =
      result.rows[0];


    let role = null;


    if (
      password === cfg.admin_password
    ) {

      role = "admin";

    }

    else if (
      password === cfg.planner_password
    ) {

      role = "planner";

    }

    else if (
      password === cfg.technician_password
    ) {

      role = "technician";

    }

    else if (
      password === cfg.manager_password
    ) {

      role = "manager";

    }


    if (!role) {

      return res.status(401).json({
        error: "Invalid access code"
      });

    }


    res.json({
      role
    });


  } catch (err) {

    console.error(
      "AUTH LOGIN ERROR:",
      err.message
    );


    res.status(500).json({
      error: "Auth error"
    });

  }

});

// =====================
// AUTH: LOGIN V2
// Technician + Role validation
// =====================

app.post("/auth/login-v2", async (req, res) => {

  try {

    const {
      technician_id,
      password
    } = req.body || {};


    /* =====================
       BASIC VALIDATION
    ===================== */

    const technicianId =
      Number(technician_id);


    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error: "Technician required"
      });

    }


    if (!password) {

      return res.status(400).json({
        error: "Password required"
      });

    }


    /* =====================
       GET LOGIN USER
    ===================== */

    const technicianResult =
      await pool.query(
        `
        SELECT
          id,
          name,
          role,
          active,
          is_user

        FROM technicians

        WHERE id = $1

        LIMIT 1
        `,
        [technicianId]
      );


    if (!technicianResult.rows.length) {

      return res.status(401).json({
        error: "Invalid credentials"
      });

    }


    const technician =
      technicianResult.rows[0];


    /* =====================
       USER MUST BE ACTIVE
       AND CMMS USER
    ===================== */

    if (
      technician.active !== true ||
      technician.is_user !== true
    ) {

      return res.status(401).json({
        error: "Invalid credentials"
      });

    }


    /* =====================
       NORMALIZE ROLE
    ===================== */

    const dbRole =
      String(
        technician.role || ""
      )
        .trim()
        .toLowerCase();


    const roleMap = {

      technician:
        "technician",

      supervisor:
        "planner",

      planner:
        "planner",

      admin:
        "admin",

      manager:
        "manager",

      shift_foreman:
        "shift_foreman",

      "shift foreman":
        "shift_foreman"

    };


    const role =
      roleMap[dbRole];


    if (!role) {

      return res.status(401).json({
        error: "Invalid user role"
      });

    }


    /* =====================
       GET ROLE PASSWORDS
    ===================== */

    const configResult =
      await pool.query(
        `
        SELECT
          admin_password,
          planner_password,
          technician_password,
          manager_password,
          shift_foreman_password

        FROM roles_config

        ORDER BY id DESC

        LIMIT 1
        `
      );


    if (!configResult.rows.length) {

      return res.status(500).json({
        error: "Roles not configured"
      });

    }


    const cfg =
      configResult.rows[0];


    /* =====================
       PASSWORD FOR USER ROLE
    ===================== */

    const rolePasswords = {

      technician:
        cfg.technician_password,

      planner:
        cfg.planner_password,

      admin:
        cfg.admin_password,

      manager:
        cfg.manager_password,

      shift_foreman:
        cfg.shift_foreman_password

    };


    const validPassword =
      rolePasswords[role];


    if (
      !validPassword ||
      password !== validPassword
    ) {

      return res.status(401).json({
        error: "Invalid credentials"
      });

    }


    /* =====================
       SUCCESS
    ===================== */

    const utilitySession = await utilities?.issue(technician.id, role, req, res);
    if (utilitySession) res.set("Cache-Control", "private, no-store");
    return res.json({

      success: true,

      technician_id:
        technician.id,

      technician_name:
        technician.name,

      ...utilitySession,
      role

    });


  } catch (err) {

    console.error(
      "AUTH LOGIN V2 ERROR:",
      err
    );


    return res.status(500).json({
      error: "Auth error"
    });

  }

});

// =====================
// MIDDLEWARE: REQUIRE ADMIN
// =====================

function requireAdmin(req, res, next) {
  const role = req.headers["x-cmms-role"];

  if (role !== "admin") {
    return res.status(403).json({ error: "Admin only" });
  }

  next();
}

// =====================
// AUTH: UPDATE CREDENTIALS (ADMIN)
// =====================
app.post("/auth/update-credentials", requireAdmin, async (req, res) => {
  try {
    const { admin, planner, technician } = req.body || {};

    if (!admin || !planner || !technician) {
      return res.status(400).json({ error: "All passwords required" });
    }

    await pool.query(
      `
      UPDATE roles_config
      SET admin_password = $1,
          planner_password = $2,
          technician_password = $3,
          updated_at = NOW()
      WHERE id = (
        SELECT id FROM roles_config ORDER BY id DESC LIMIT 1
      )
      `,
      [admin, planner, technician]
    );

    res.json({ success: true });

  } catch (err) {
    console.error("UPDATE CREDENTIALS ERROR:", err.message);
    res.status(500).json({ error: "Update failed" });
  }
});

/* =====================
   GET TECHNICIANS
===================== */

app.get("/technicians", async (req, res) => {

  try {

    const includeManagers =
      String(
        req.query.include_managers || ""
      )
        .trim()
        .toLowerCase() === "true";


    const conditions = [
      "active = true"
    ];


    if (!includeManagers) {

      conditions.push(
        "LOWER(TRIM(role)) <> 'manager'"
      );

    }


    const result =
      await pool.query(
        `
        SELECT
          id,
          name,
          role,
          phone,
          email,
          active,
          is_user

        FROM technicians

        WHERE ${conditions.join(" AND ")}

        ORDER BY name ASC
        `
      );


    res.json(
      result.rows
    );


  } catch (err) {

    console.error(
      "GET TECHNICIANS ERROR:",
      err
    );


    res.status(500).json({
      error: err.message
    });

  }

});

/* =====================
   CREATE TECHNICIAN
===================== */

app.post("/technicians", requireAdmin, async (req, res) => {

    const {
      name,
      role,
      phone,
      email,
      is_user
    } = req.body;


    /* =====================
       VALIDATE NAME
    ===================== */

    if (!name) {

      return res.status(400).json({
        error:
          "Name is required"
      });

    }


    const cleanName =
      String(name)
        .trim();


    if (!cleanName) {

      return res.status(400).json({
        error:
          "Name is required"
      });

    }


    /* =====================
       VALIDATE ROLE
    ===================== */

    const cleanRole =
      String(
        role || "Technician"
      ).trim();


    if (
      !ALLOWED_TECHNICIAN_ROLES.includes(
        cleanRole
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid technician role"
      });

    }


    try {

      /* =====================
         CHECK EXISTING TECHNICIAN
      ===================== */

      const existing =
        await pool.query(
          `
          SELECT
            id,
            active

          FROM technicians

          WHERE LOWER(name) =
                LOWER($1)
          `,
          [cleanName]
        );


      if (
        existing.rowCount > 0
      ) {

        const tech =
          existing.rows[0];


        /* =====================
           REACTIVATE INACTIVE
        ===================== */

        if (!tech.active) {

          const reactivate =
            await pool.query(
              `
              UPDATE technicians

              SET
                active = true,
                role = $2,
                phone = $3,
                email = $4,
                is_user = $5

              WHERE id = $1

              RETURNING
                id,
                name,
                role,
                phone,
                email,
                active,
                is_user
              `,
              [
                tech.id,
                cleanRole,
                phone || null,
                email || null,
                is_user === true
              ]
            );


          return res.json(
            reactivate.rows[0]
          );

        }


        return res.status(409).json({
          error:
            "Technician already exists"
        });

      }


      /* =====================
         INSERT NEW TECHNICIAN
      ===================== */

      const result =
        await pool.query(
          `
          INSERT INTO technicians
            (
              name,
              role,
              phone,
              email,
              active,
              is_user
            )

          VALUES
            (
              $1,
              $2,
              $3,
              $4,
              true,
              $5
            )

          RETURNING
            id,
            name,
            role,
            phone,
            email,
            active,
            is_user
          `,
          [
            cleanName,
            cleanRole,
            phone || null,
            email || null,
            is_user === true
          ]
        );


      return res.json(
        result.rows[0]
      );


    } catch (err) {

      console.error(
        "POST /technicians ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message
      });

    }

  }
);

/* =====================
   UPDATE TECHNICIAN
===================== */

app.patch("/technicians/:id", requireAdmin, async (req, res) => {

    const technicianId =
      Number(
        req.params.id
      );


    if (
      !Number.isInteger(
        technicianId
      ) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Technician ID"
      });

    }


    const {
      name,
      role,
      phone,
      email,
      active,
      is_user
    } = req.body;


    /* =====================
       VALIDATE NAME
    ===================== */

    if (!name) {

      return res.status(400).json({
        error:
          "Name is required"
      });

    }


    const cleanName =
      String(name)
        .trim();


    if (!cleanName) {

      return res.status(400).json({
        error:
          "Name is required"
      });

    }


    /* =====================
       VALIDATE ROLE
    ===================== */

    const cleanRole =
      String(
        role || "Technician"
      ).trim();


    if (
      !ALLOWED_TECHNICIAN_ROLES.includes(
        cleanRole
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid technician role"
      });

    }


    try {

      const result =
        await pool.query(
          `
          UPDATE technicians

          SET
            name = $1,
            role = $2,
            phone = $3,
            email = $4,
            active = $5,
            is_user = $6

          WHERE id = $7

          RETURNING
            id,
            name,
            role,
            phone,
            email,
            active,
            is_user
          `,
          [
            cleanName,
            cleanRole,
            phone || null,
            email || null,
            active !== false,
            is_user === true,
            technicianId
          ]
        );


      if (
        result.rowCount === 0
      ) {

        return res.status(404).json({
          error:
            "Technician not found"
        });

      }


      return res.json(
        result.rows[0]
      );


    } catch (err) {

      console.error(
        "PATCH /technicians/:id ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message
      });

    }

  }
);

/* =====================
   SOFT DELETE TECHNICIAN
===================== */
app.delete(
  "/technicians/:id",
  requireAdmin,
  async (req, res) => {
    const { id } = req.params;

    try {
      const result = await pool.query(
        `
        UPDATE technicians
        SET
          active = false,
          is_user = false
        WHERE id = $1
        RETURNING id
        `,
        [id]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          error: "Technician not found"
        });
      }

      res.json({ success: true });

    } catch (err) {
      console.error(
        "DELETE /technicians ERROR:",
        err
      );

      res.status(500).json({
        error: err.message
      });
    }
  }
);

/* =====================
   GET LINES
===================== */
app.get("/lines", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id, code, name
      FROM lines
      ORDER BY code
    `);

    res.json(result.rows);
  } catch (err) {
    console.error("GET /lines ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   BREAKDOWNS API
   New Breakdown Management System
   ---------------------------------------------------------
   IMPORTANT:
   - This module runs in parallel with the legacy breakdown flow.
   - Existing /tasks and /executions routes remain unchanged.
   - A Breakdown represents a failure INCIDENT.
   - Restoration work will later be linked through:
         maintenance_tasks.breakdown_id
   ========================================================= */

/* =========================================================
   CREATE BREAKDOWN
   POST /breakdowns

   Creates a new breakdown incident.

   DEFAULT MACHINE STATE:
   - Every new Breakdown starts with Machine State = DOWN
   - Machine State started_at is EXACTLY the same as
     Breakdown started_at

   This does NOT create:
   - maintenance task
   - task execution
   - restoration task

   Breakdown + initial Machine State are created
   in the same database transaction.
========================================================= */

app.post("/breakdowns", async (req, res) => {

  const client = await pool.connect();

  try {

const {
  asset_id,
  title,
  description,
  started_at,
  reported_by,
  reported_by_id,
  restoration_task
} = req.body || {};


    /* =====================
       VALIDATION
    ===================== */

    if (!asset_id) {
      return res.status(400).json({
        error: "Asset is required"
      });
    }

    if (!title || !String(title).trim()) {
      return res.status(400).json({
        error: "Breakdown title is required"
      });
    }

    /* =========================================================
   OPTIONAL INITIAL RESTORATION TASK

   LIVE Breakdown supports:

   PLANNED
   - Creates one open Restoration Task.
   - due_date cannot be earlier than Breakdown start.

   DONE
   - Creates one completed Restoration Task.
   - Creates one actual task execution.
   - executed_at must be between Breakdown start and NOW.

   No restoration_task:
   - Existing Breakdown-only behavior remains unchanged.
========================================================= */

let initialRestorationTask =
  null;


if (
  restoration_task &&
  typeof restoration_task === "object"
) {

  const mode =
    String(
      restoration_task.mode || ""
    )
      .trim()
      .toUpperCase();


  if (
    mode !== "PLANNED" &&
    mode !== "DONE"
  ) {

    return res.status(400).json({
      error:
        "Restoration Task mode must be PLANNED or DONE"
    });

  }


  const taskName =
    String(
      restoration_task.task || ""
    ).trim();


  if (!taskName) {

    return res.status(400).json({
      error:
        "Restoration Task is required"
    });

  }


  /* =====================
     BREAKDOWN START
  ===================== */

  const breakdownStartedAt =
    started_at
      ? new Date(started_at)
      : new Date();


  if (
    Number.isNaN(
      breakdownStartedAt.getTime()
    )
  ) {

    return res.status(400).json({
      error:
        "Invalid Breakdown start time"
    });

  }


  /* =====================
     IMPACT
  ===================== */

  const resolvedImpact =
    String(
      restoration_task.impact ||
      "normal"
    )
      .trim()
      .toLowerCase();


  const validImpacts = [
    "normal",
    "safety",
    "quality",
    "safety_quality"
  ];


  if (
    !validImpacts.includes(
      resolvedImpact
    )
  ) {

    return res.status(400).json({
      error:
        "Invalid Restoration Task Impact"
    });

  }


  /* =====================================================
     PLANNED
  ===================================================== */

  if (
    mode === "PLANNED"
  ) {

    let dueDate =
      null;


    if (
      restoration_task.due_date
    ) {

      dueDate =
        new Date(
          restoration_task.due_date
        );


      if (
        Number.isNaN(
          dueDate.getTime()
        )
      ) {

        return res.status(400).json({
          error:
            "Invalid Restoration Task Due Date"
        });

      }


      if (
        dueDate <
        breakdownStartedAt
      ) {

        return res.status(409).json({
          error:
            "Restoration Task Due Date cannot be earlier than Breakdown Start"
        });

      }

    }


    let estimatedDuration =
      null;


    if (
      restoration_task.duration_min !== undefined &&
      restoration_task.duration_min !== null &&
      restoration_task.duration_min !== ""
    ) {

      estimatedDuration =
        Number(
          restoration_task.duration_min
        );


      if (
        !Number.isFinite(
          estimatedDuration
        ) ||
        estimatedDuration < 0
      ) {

        return res.status(400).json({
          error:
            "Invalid estimated duration"
        });

      }

    }


    initialRestorationTask = {

      mode:
        "PLANNED",

      task:
        taskName,

      section:
        String(
          restoration_task.section || ""
        ).trim() || null,

      unit:
        String(
          restoration_task.unit || ""
        ).trim() || null,

      impact:
        resolvedImpact,

      due_date:
        dueDate
          ? dueDate.toISOString()
          : null,

      duration_min:
        estimatedDuration,

      notes:
        String(
          restoration_task.notes || ""
        ).trim() || null

    };

  }


  /* =====================================================
     DONE
  ===================================================== */

  if (
    mode === "DONE"
  ) {

    const technicianId =
      Number(
        restoration_task.technician_id
      );


    if (
      !Number.isInteger(
        technicianId
      ) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Technician is required"
      });

    }


    if (
      !restoration_task.executed_at
    ) {

      return res.status(400).json({
        error:
          "Actual completion time is required"
      });

    }


    const executedAt =
      new Date(
        restoration_task.executed_at
      );


    if (
      Number.isNaN(
        executedAt.getTime()
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid actual completion time"
      });

    }


    if (
      executedAt <
      breakdownStartedAt
    ) {

      return res.status(409).json({
        error:
          "Actual completion time cannot be earlier than Breakdown start"
      });

    }


    if (
      executedAt.getTime() >
      Date.now()
    ) {

      return res.status(400).json({
        error:
          "Actual completion time cannot be in the future"
      });

    }


    if (
      restoration_task.actual_duration_min === null ||
      restoration_task.actual_duration_min === undefined ||
      restoration_task.actual_duration_min === ""
    ) {

      return res.status(400).json({
        error:
          "Actual Duration is required"
      });

    }


    const actualDuration =
      Number(
        restoration_task.actual_duration_min
      );


    if (
      !Number.isInteger(
        actualDuration
      ) ||
      actualDuration < 0
    ) {

      return res.status(400).json({
        error:
          "Actual Duration must be a non-negative integer"
      });

    }


    initialRestorationTask = {

      mode:
        "DONE",

      task:
        taskName,

      section:
        String(
          restoration_task.section || ""
        ).trim() || null,

      unit:
        String(
          restoration_task.unit || ""
        ).trim() || null,

      impact:
        resolvedImpact,

      technician_id:
        technicianId,

      executed_at:
        executedAt,

      actual_duration_min:
        actualDuration,

      notes:
        String(
          restoration_task.notes || ""
        ).trim() || null

    };

  }

}

    /* =====================
       VERIFY ASSET
    ===================== */

    await client.query("BEGIN");
    const assetResult = await client.query(
      `
      SELECT id
      FROM assets
      WHERE id = $1 AND active FOR SHARE
      `,
      [asset_id]
    );

    if (assetResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        error: "Asset not found"
      });
    }




    /* =====================
       CREATE BREAKDOWN

       IMPORTANT:
       A new Breakdown does NOT automatically
       define the Machine State.

       The technician will explicitly select:
       DOWN / TRIAL / DEGRADED / RUNNING
       after the Breakdown has been created.
    ===================== */

    const result = await client.query(
      `
      INSERT INTO breakdowns (
        asset_id,
        title,
        description,
        status,
        started_at,
        reported_by,
        reported_by_id,
        created_at,
        updated_at
      )
      VALUES (
        $1,
        $2,
        $3,
        'OPEN',
        COALESCE($4::timestamptz, NOW()),
        $5,
        $6,
        NOW(),
        NOW()
      )
      RETURNING *
      `,
      [
        asset_id,
        String(title).trim(),
        description?.trim() || null,
        started_at || null,
        reported_by?.trim() || null,
        reported_by_id || null
      ]
    );


    const breakdown =
      result.rows[0];

    /* =========================================================
   CREATE OPTIONAL INITIAL RESTORATION TASK

   PLANNED:
   - Creates one Planned Restoration Task.
   - No execution is created.

   DONE:
   - Creates one completed Restoration Task.
   - Creates its actual execution.

   IMPORTANT:
   - Breakdown remains OPEN.
   - All records are inside the same transaction.
========================================================= */

let createdRestorationTask =
  null;


let createdRestorationExecution =
  null;


if (initialRestorationTask) {

  /* =====================================================
     PLANNED RESTORATION TASK
  ===================================================== */

  if (
    initialRestorationTask.mode ===
    "PLANNED"
  ) {

    const taskResult =
      await client.query(
        `
          INSERT INTO maintenance_tasks (
            asset_id,
            task,
            section,
            unit,
            type,
            impact,
            status,
            due_date,
            frequency_hours,
            duration_min,
            notes,
            is_planned,
            breakdown_id
          )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            'Restoration',
            $5,
            'Planned',
            $6,
            0,
            $7,
            $8,
            true,
            $9
          )
          RETURNING *
        `,
        [
          breakdown.asset_id,

          initialRestorationTask.task,

          initialRestorationTask.section,

          initialRestorationTask.unit,

          initialRestorationTask.impact,

          initialRestorationTask.due_date,

          initialRestorationTask.duration_min,

          initialRestorationTask.notes,

          breakdown.id
        ]
      );


    createdRestorationTask =
      taskResult.rows[0];

  }


  /* =====================================================
     COMPLETED RESTORATION TASK
  ===================================================== */

  if (
    initialRestorationTask.mode ===
    "DONE"
  ) {

    /* =====================
       VERIFY TECHNICIAN
    ===================== */

    const technicianResult =
      await client.query(
        `
          SELECT
            id,
            name

          FROM technicians

          WHERE
            id = $1
            AND active = true

          LIMIT 1
        `,
        [
          initialRestorationTask
            .technician_id
        ]
      );


    if (
      !technicianResult.rows.length
    ) {

      throw new Error(
        "Active Technician not found"
      );

    }


    const technician =
      technicianResult.rows[0];


    /* =====================
       CREATE DONE TASK
    ===================== */

    const taskResult =
      await client.query(
        `
          INSERT INTO maintenance_tasks (
            asset_id,
            task,
            section,
            unit,
            type,
            impact,
            status,
            due_date,
            frequency_hours,
            duration_min,
            notes,
            is_planned,
            breakdown_id,
            scheduled_maintenance_id,
            completed_by,
            completed_at
          )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            'Restoration',
            $5,
            'Done',
            NULL,
            0,
            NULL,
            $6,
            true,
            $7,
            NULL,
            $8,
            $9
          )
          RETURNING *
        `,
        [
          breakdown.asset_id,

          initialRestorationTask.task,

          initialRestorationTask.section,

          initialRestorationTask.unit,

          initialRestorationTask.impact,

          initialRestorationTask.notes,

          breakdown.id,

          technician.name,

          initialRestorationTask.executed_at
        ]
      );


    createdRestorationTask =
      taskResult.rows[0];


    /* =====================
       CREATE EXECUTION
    ===================== */

    const executionResult =
      await client.query(
        `
          INSERT INTO task_executions (
            task_id,
            asset_id,
            executed_by,
            technician_id,
            prev_due_date,
            executed_at,
            duration_minutes,
            notes
          )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            NULL,
            $5,
            $6,
            $7
          )
          RETURNING *
        `,
        [
          createdRestorationTask.id,

          breakdown.asset_id,

          technician.name,

          technician.id,

          initialRestorationTask.executed_at,

          initialRestorationTask
            .actual_duration_min,

          initialRestorationTask.notes
        ]
      );


    createdRestorationExecution =
      executionResult.rows[0];

  }

}

    /* =====================
      COMMIT DB
    ===================== */

    await client.query(
      "COMMIT"
    );


    /* =====================
       RESPONSE

       machine_state = null
       until explicitly selected
       by the technician.
    ===================== */

  return res.status(201).json({

    message:
      "Breakdown created successfully",

    breakdown,

    machine_state:
      null,

    restoration_task:
      createdRestorationTask,

    restoration_execution:
      createdRestorationExecution

  });


  } catch (err) {

    /* =====================
       ROLLBACK ON ERROR
    ===================== */

    try {
      await client.query("ROLLBACK");
    } catch (_) {}


    console.error(
      "POST /breakdowns error:",
      err
    );


    return res.status(500).json({
      error: "Failed to create breakdown"
    });


  } finally {

    /* =====================
       RELEASE DB CLIENT
    ===================== */

    client.release();

  }

});

// ============================================================
// POST /breakdowns/historical
//
// Creates a Breakdown that has ALREADY been restored.
//
// Use case:
// - Failure happened earlier (e.g. during night shift)
// - Technician restored the machine
// - Breakdown was not entered into CMMS at that time
// - It is entered later with the REAL failure/restoration times
//
// Result:
//
// Breakdown:
//   status     = CLOSED
//   started_at = actual failure time
//   closed_at  = actual restoration time
//
// Machine State:
//   DOWN
//   started_at = breakdown.started_at
//   ended_at   = breakdown.closed_at
//
// IMPORTANT:
// No active Machine State is ever created.
// Therefore a historical 35-minute Breakdown will NEVER
// temporarily appear as a 9-hour active Breakdown.
// ============================================================

app.post( "/breakdowns/historical", async (req, res) => {

    const client =
      await pool.connect();

    try {

    const {
      asset_id,
      title,
      description,
      started_at,
      restored_at,
      reported_by,
      reported_by_id,
      failure_cause,
      root_cause,
      corrective_action,
      restoration_task
    } = req.body || {};


  /* =====================
    BASIC VALIDATION
  ===================== */

  if (!asset_id) {

    return res.status(400).json({
      error: "Asset is required"
    });

  }


  if (
    !title ||
    !String(title).trim()
  ) {

    return res.status(400).json({
      error:
        "Breakdown title is required"
    });

  }


  if (!started_at) {

    return res.status(400).json({
      error:
        "Breakdown start time is required"
    });

  }


  if (!restored_at) {

    return res.status(400).json({
      error:
        "Restored time is required"
    });

  }


  /* =====================================================
    HISTORICAL RESTORATION TASK REQUIRED

    Historical Breakdown represents an incident
    that has already been restored.

    Therefore one completed Restoration Task
    must always be provided.
  ===================================================== */

  if (restoration_task !== undefined && restoration_task !== null &&
      (typeof restoration_task !== "object" || Array.isArray(restoration_task))) {
    return res.status(400).json({ error: "Invalid Restoration Task" });
  }

      /* =====================
         VALIDATE DATES
      ===================== */

      const startedDate =
        new Date(started_at);

      const restoredDate =
        new Date(restored_at);


      if (
        Number.isNaN(
          startedDate.getTime()
        )
      ) {

        return res.status(400).json({
          error:
            "Invalid Breakdown start time"
        });

      }


      if (
        Number.isNaN(
          restoredDate.getTime()
        )
      ) {

        return res.status(400).json({
          error:
            "Invalid restored time"
        });

      }


      if (
        restoredDate.getTime() <
        startedDate.getTime()
      ) {

        return res.status(400).json({
          error:
            "Restored time cannot be earlier than Breakdown start time"
        });

      }


      /*
        Historical Breakdown should not
        contain future timestamps.
      */

      const now =
        Date.now();


      if (
        startedDate.getTime() >
        now
      ) {

        return res.status(400).json({
          error:
            "Breakdown start time cannot be in the future"
        });

      }


      if (
        restoredDate.getTime() >
        now
      ) {

        return res.status(400).json({
          error:
            "Restored time cannot be in the future"
        });

      }

      /* =========================================================
        OPTIONAL INITIAL HISTORICAL RESTORATION TASK

        Historical Breakdown supports only a DONE task.

        The actual completion must be inside:
        Breakdown started_at -> restored_at
      ========================================================= */

      let initialRestorationTask =
        null;


      if (
        restoration_task &&
        typeof restoration_task === "object"
      ) {

        const mode =
          String(
            restoration_task.mode || ""
          )
            .trim()
            .toUpperCase();


        /* =====================
          HISTORICAL = DONE ONLY
        ===================== */

        if (
          mode !== "DONE"
        ) {

          return res.status(400).json({
            error:
              "Historical Breakdown Restoration Task must be DONE"
          });

        }


        /* =====================
          TASK NAME
        ===================== */

        const taskName =
          String(
            restoration_task.task || ""
          ).trim();


        if (!taskName) {

          return res.status(400).json({
            error:
              "Restoration Task is required"
          });

        }

        /* =====================================================
          HISTORICAL LOCATION REQUIRED

          A Historical Restoration Task must always
          identify both Section and Unit.
        ===================================================== */

        const section =
          String(
            restoration_task.section || ""
          ).trim();


        if (!section) {

          return res.status(400).json({
            error:
              "Section is required for a Historical Restoration Task"
          });

        }


        const unit =
          String(
            restoration_task.unit || ""
          ).trim();


        if (!unit) {

          return res.status(400).json({
            error:
              "Unit is required for a Historical Restoration Task"
          });

        }

        /* =====================
          IMPACT
        ===================== */

        const resolvedImpact =
          String(
            restoration_task.impact ||
            "normal"
          )
            .trim()
            .toLowerCase();


        const validImpacts = [
          "normal",
          "safety",
          "quality",
          "safety_quality"
        ];


        if (
          !validImpacts.includes(
            resolvedImpact
          )
        ) {

          return res.status(400).json({
            error:
              "Invalid Restoration Task Impact"
          });

        }

        /* =====================
          TECHNICIAN
        ===================== */

        const technicianId =
          Number(
            restoration_task.technician_id
          );


        if (
          !Number.isInteger(
            technicianId
          ) ||
          technicianId <= 0
        ) {

          return res.status(400).json({
            error:
              "Technician is required"
          });

        }


        /* =====================
          ACTUAL COMPLETION TIME
        ===================== */

        if (
          !restoration_task.executed_at
        ) {

          return res.status(400).json({
            error:
              "Actual completion time is required"
          });

        }


        const executedAt =
          new Date(
            restoration_task.executed_at
          );


        if (
          Number.isNaN(
            executedAt.getTime()
          )
        ) {

          return res.status(400).json({
            error:
              "Invalid actual completion time"
          });

        }


        /* =====================
          BREAKDOWN TIME WINDOW
        ===================== */

        if (
          executedAt <
            startedDate ||
          executedAt >
            restoredDate
        ) {

          return res.status(409).json({
            error:
              "Actual completion time must be within the Breakdown period"
          });

        }


        /* =====================
          ACTUAL DURATION
        ===================== */

        if (
          restoration_task.actual_duration_min === null ||
          restoration_task.actual_duration_min === undefined ||
          restoration_task.actual_duration_min === ""
        ) {

          return res.status(400).json({
            error:
              "Actual Duration is required"
          });

        }


        const actualDuration =
          Number(
            restoration_task.actual_duration_min
          );


        if (
          !Number.isInteger(
            actualDuration
          ) ||
          actualDuration < 0
        ) {

          return res.status(400).json({
            error:
              "Actual Duration must be a non-negative integer"
          });

        }


        initialRestorationTask = {

          mode:
            "DONE",

          task:
            taskName,

          section,

          unit,

          impact:
            resolvedImpact,

          technician_id:
            technicianId,

          executed_at:
            executedAt,

          actual_duration_min:
            actualDuration,

          notes:
            String(
              restoration_task.notes || ""
            ).trim() || null

        };

      }


      /* =====================
         VERIFY ASSET
      ===================== */

      await client.query("BEGIN");
      const assetResult =
        await client.query(
          `
          SELECT id
          FROM assets
          WHERE id = $1 AND active FOR SHARE
          `,
          [asset_id]
        );


      if (
        assetResult.rows.length === 0
      ) {

        await client.query("ROLLBACK");
        return res.status(404).json({
          error: "Asset not found"
        });

      }




      /* =====================
         CREATE CLOSED BREAKDOWN
      ===================== */

      const breakdownResult =
        await client.query(
          `
          INSERT INTO breakdowns (
            asset_id,
            title,
            description,
            status,
            started_at,
            closed_at,
            reported_by,
            reported_by_id,
            failure_cause,
            root_cause,
            corrective_action,
            created_at,
            updated_at
          )
          VALUES (
            $1,
            $2,
            $3,
            'CLOSED',
            $4::timestamptz,
            $5::timestamptz,
            $6,
            $7,
            $8,
            $9,
            $10,
            NOW(),
            NOW()
          )
          RETURNING *
          `,
          [
            asset_id,

            String(title).trim(),

            description?.trim() ||
              null,

            started_at,

            restored_at,

            reported_by?.trim() ||
              null,

            reported_by_id ||
              null,

            failure_cause?.trim() ||
              null,

            root_cause?.trim() ||
              null,

            corrective_action?.trim() ||
              null
          ]
        );


      const breakdown =
        breakdownResult.rows[0];

      /* =========================================================
        CREATE OPTIONAL COMPLETED RESTORATION TASK

        Historical Breakdown:
        - Task = DONE
        - due_date = NULL
        - frequency_hours = 0
        - prev_due_date = NULL
        - Actual execution is recorded
      ========================================================= */

      let createdRestorationTask =
        null;

      let createdRestorationExecution =
        null;


      if (initialRestorationTask) {

        /* =====================
          VERIFY TECHNICIAN

          Historical work may belong to a
          technician who is no longer active.
        ===================== */

        const technicianResult =
          await client.query(
            `
              SELECT
                id,
                name

              FROM technicians

              WHERE id = $1

              LIMIT 1
            `,
            [
              initialRestorationTask
                .technician_id
            ]
          );


        if (
          !technicianResult.rows.length
        ) {

          await client.query(
            "ROLLBACK"
          );

          return res.status(404).json({
            error:
              "Technician not found"
          });

        }


        const technician =
          technicianResult.rows[0];


        /* =====================
          CREATE DONE TASK
        ===================== */

        const taskResult =
          await client.query(
            `
              INSERT INTO maintenance_tasks (
                asset_id,
                task,
                section,
                unit,
                type,
                impact,
                status,
                due_date,
                frequency_hours,
                duration_min,
                notes,
                is_planned,
                breakdown_id,
                completed_by,
                completed_at
              )
              VALUES (
                $1,
                $2,
                $3,
                $4,
                'Restoration',
                $5,
                'Done',
                NULL,
                0,
                NULL,
                $6,
                true,
                $7,
                $8,
                $9
              )
              RETURNING *
            `,
            [
              breakdown.asset_id,

              initialRestorationTask.task,

              initialRestorationTask.section,

              initialRestorationTask.unit,

              initialRestorationTask.impact,

              initialRestorationTask.notes,

              breakdown.id,

              technician.name,

              initialRestorationTask.executed_at
            ]
          );


        createdRestorationTask =
          taskResult.rows[0];

        /* =====================
          CREATE ACTUAL EXECUTION
        ===================== */

        const executionResult =
          await client.query(
            `
              INSERT INTO task_executions (
                task_id,
                asset_id,
                executed_by,
                technician_id,
                prev_due_date,
                executed_at,
                duration_minutes,
                notes
              )
              VALUES (
                $1,
                $2,
                $3,
                $4,
                NULL,
                $5,
                $6,
                $7
              )
              RETURNING *
            `,
            [
              createdRestorationTask.id,

              breakdown.asset_id,

              technician.name,

              technician.id,

              initialRestorationTask.executed_at,

              initialRestorationTask
                .actual_duration_min,

              initialRestorationTask.notes
            ]
          );


        createdRestorationExecution =
          executionResult.rows[0];

      }


      /* =====================================================
         CREATE HISTORICAL MACHINE STATE

         Historical Breakdown gets exactly ONE state:

         DOWN
         actual failure → actual restoration

         No open/current Machine State exists.
      ===================================================== */

      const machineStateResult =
        await client.query(
          `
          INSERT INTO breakdown_state_history (
            breakdown_id,
            state,
            started_at,
            ended_at,
            changed_by,
            changed_by_id,
            created_at
          )
          VALUES (
            $1,
            'DOWN',
            $2,
            $3,
            $4,
            $5,
            NOW()
          )
          RETURNING *
          `,
          [
            breakdown.id,

            breakdown.started_at,

            breakdown.closed_at,

            reported_by?.trim() ||
              null,

            reported_by_id ||
              null
          ]
        );


      /* =====================
         COMMIT
      ===================== */

      await client.query("COMMIT");


      /* =====================
         RESPONSE
      ===================== */

      return res
        .status(201)
        .json({

          message:
            "Historical Breakdown created successfully",

          breakdown,

          machine_state:
            machineStateResult.rows[0],

          restoration_task:
            createdRestorationTask,

          restoration_execution:
            createdRestorationExecution

        });

    } catch (err) {

      /* =====================
         ROLLBACK
      ===================== */

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {}


      console.error(
        "POST /breakdowns/historical error:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to create historical Breakdown"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   GET BREAKDOWNS

   Returns Breakdown incidents for the main Breakdown list.

   IMPORTANT:
   - incident duration = started_at → closed_at / now
   - down_seconds = actual Machine State DOWN time
========================================================= */

/* Read-only Asset Incidents. Same read-access policy as the existing BD/SM lists. */
app.get('/assets/:id/incidents', async (req, res) => {
  const assetId=Number(req.params.id);
  if(!Number.isSafeInteger(assetId)||assetId<=0)return res.status(400).json({error:'Invalid Asset ID'});
  res.setHeader('Cache-Control','no-store');
  try {
    const {rows}=await pool.query(`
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
    `,[assetId]);
    if(!rows[0]?.asset_exists)return res.status(404).json({error:'Asset not found'});
    return res.json({asset_id:assetId,incidents:rows[0].incidents,updated_at:new Date().toISOString()});
  } catch(error) {
    console.error('Asset incidents:',error);
    return res.status(500).json({error:'Could not load Asset Incidents'});
  }
});

app.get("/breakdowns", async (req, res) => {

  try {

    const result = await pool.query(
      `
      SELECT
        b.id,
        b.asset_id,
        b.title,
        b.description,
        b.status,
        b.started_at,
        b.closed_at,
        b.reported_by,
        b.reported_by_id,
        b.failure_cause,
        b.root_cause,
        b.corrective_action,
        b.created_at,
        b.updated_at,
        (SELECT COUNT(*)::int FROM maintenance_tasks work
         WHERE work.breakdown_id = b.id AND work.deleted_at IS NULL) AS work_count,

        /* ===============================================
           VERIFIED / CORRECTED DOWNTIME
        =============================================== */

        b.verified_down_seconds,
        b.downtime_correction_reason,
        b.downtime_corrected_by,
        b.downtime_corrected_by_id,
        b.downtime_corrected_at,

        /* ===============================================
           ASSET
        =============================================== */

        a.model AS asset_model,
        a.serial_number AS asset_serial,
        a.line_id,

        l.name AS line_name,

        /* ===============================================
           DOWNTIME MODEL v1

           recorded_down_seconds
             = raw Machine State DOWN intervals

           verified_down_seconds
             = optional Admin correction

           effective_down_seconds
             = verified value when available
               otherwise recorded value

           down_seconds
             = legacy compatibility alias for frontend
               until frontend cutover is completed
        =============================================== */

        dt.recorded_down_seconds
          AS down_seconds,

        dt.recorded_down_seconds,

        COALESCE(
          b.verified_down_seconds,
          dt.recorded_down_seconds
        ) AS effective_down_seconds,
          CASE
            WHEN b.verified_down_seconds IS NOT NULL
              THEN 'VERIFIED'
            ELSE 'RECORDED'
          END AS downtime_mode

      FROM breakdowns b

      JOIN assets a
        ON a.id = b.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id


      /* ===============================================
         CALCULATE RECORDED MACHINE DOWN TIME ONCE
      =============================================== */

      LEFT JOIN LATERAL (

        SELECT
          COALESCE(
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
                    -
                    bsh.started_at
                  )
                ),
                0
              )
            ),
            0
          ) AS recorded_down_seconds

        FROM breakdown_state_history bsh

        WHERE
          bsh.breakdown_id = b.id
          AND bsh.state = 'DOWN'

      ) dt ON TRUE


      ORDER BY
        CASE b.status
          WHEN 'OPEN' THEN 1
          WHEN 'IN_PROGRESS' THEN 2
          WHEN 'CLOSED' THEN 3
          ELSE 4
        END,
        b.started_at DESC
      `
    );


    /* =====================
       RESPONSE
    ===================== */

    return res.json(
      result.rows
    );


  } catch (err) {

    console.error(
      "GET /breakdowns error:",
      err
    );


    return res.status(500).json({
      error:
        "Failed to load breakdowns"
    });

  }

});

/* =========================================================
   GET BREAKDOWN BY ID
   GET /breakdowns/:id

   Returns one Breakdown incident together with:
   - Asset / Line information
   - DT Model v1 downtime fields
========================================================= */

app.get("/breakdowns/:id", async (req, res) => {

  try {

    const breakdownId =
      Number(req.params.id);


    /* =====================
       VALIDATION
    ===================== */

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {

      return res.status(400).json({
        error: "Invalid breakdown id"
      });

    }


    /* =====================
       LOAD BREAKDOWN
    ===================== */

    const result = await pool.query(
      `
      SELECT
        b.id,
        b.asset_id,
        b.title,
        b.description,
        b.status,
        b.started_at,
        b.closed_at,
        b.reported_by,
        b.reported_by_id,
        b.failure_cause,
        b.root_cause,
        b.corrective_action,
        b.created_at,
        b.updated_at,

        /* ===============================================
           VERIFIED / CORRECTION DATA
        =============================================== */

        b.verified_down_seconds,
        b.downtime_correction_reason,
        b.downtime_corrected_by,
        b.downtime_corrected_by_id,
        b.downtime_corrected_at,

        /* ===============================================
           ASSET / LINE
        =============================================== */

        a.model AS asset_model,
        a.serial_number AS asset_serial,
        a.line_id,

        l.name AS line_name,

        /* ===============================================
           DT MODEL v1

           recorded_down_seconds:
             raw Machine State DOWN intervals

           effective_down_seconds:
             verified value when available,
             otherwise recorded value

           downtime_mode:
             VERIFIED or RECORDED
        =============================================== */

        dt.recorded_down_seconds,

        COALESCE(
          b.verified_down_seconds,
          dt.recorded_down_seconds
        ) AS effective_down_seconds,

        CASE
          WHEN b.verified_down_seconds IS NOT NULL
            THEN 'VERIFIED'
          ELSE 'RECORDED'
        END AS downtime_mode

      FROM breakdowns b

      JOIN assets a
        ON a.id = b.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id


      /* ===============================================
         RECORDED MACHINE DOWN TIME

         Closed interval:
           started_at → ended_at

         Active interval:
           started_at → NOW()

         CLOSED Breakdown safety:
           never count beyond closed_at
      =============================================== */

      LEFT JOIN LATERAL (

        SELECT
          COALESCE(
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
                    -
                    bsh.started_at
                  )
                ),
                0
              )
            ),
            0
          ) AS recorded_down_seconds

        FROM breakdown_state_history bsh

        WHERE
          bsh.breakdown_id = b.id
          AND bsh.state = 'DOWN'

      ) dt ON TRUE


      WHERE b.id = $1

      LIMIT 1
      `,
      [breakdownId]
    );


    /* =====================
       NOT FOUND
    ===================== */

    if (result.rows.length === 0) {

      return res.status(404).json({
        error: "Breakdown not found"
      });

    }


    /* =====================
       RESPONSE
    ===================== */

    return res.json(
      result.rows[0]
    );


  } catch (err) {

    console.error(
      "GET /breakdowns/:id error:",
      err
    );

    return res.status(500).json({
      error:
        "Failed to load breakdown"
    });

  }

});

/* =========================================================
   UPDATE BREAKDOWN
   PATCH /breakdowns/:id

   Editable incident information only.

   IMPORTANT:
   - Does NOT change Breakdown status.
   - Does NOT change closed_at.
   - Does NOT modify Machine State history.
   - Does NOT create / modify Restoration Tasks.
   - Does NOT create Task Executions.

   Lifecycle actions remain separate:
   START / CLOSE / REOPEN.
========================================================= */

app.patch("/breakdowns/:id", async (req, res) => {

  /* =====================
    AUTHORIZATION

    Edit Breakdown:
    Admin + Planner only
  ===================== */

  const role =
    String(
      req.headers["x-cmms-role"] || ""
    ).toLowerCase();

  const canEditBreakdown =
    role === "admin" ||
    role === "planner";

  if (!canEditBreakdown) {
    return res.status(403).json({
      error:
        "Admin or Planner access required"
    });
  }

    const client = await pool.connect();

  try {

    const breakdownId =
      Number(req.params.id);


    const {
      title,
      description,
      started_at,
      reported_by,
      reported_by_id,
      failure_cause,
      root_cause,
      corrective_action
    } = req.body;


    /* =====================
       VALIDATE ID
    ===================== */

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {

      return res.status(400).json({
        error: "Invalid breakdown id"
      });

    }


    await client.query("BEGIN");


    /* =====================
       LOAD + LOCK BREAKDOWN
    ===================== */

    const existingResult =
      await client.query(
        `
        SELECT *,to_jsonb(breakdowns) AS restore_edit_original
        FROM breakdowns
        WHERE id = $1
        FOR UPDATE
        `,
        [breakdownId]
      );


    if (!existingResult.rows.length) {

      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Breakdown not found"
      });

    }


    const existing =
      existingResult.rows[0];


    // Restore corrections are explicit, authorised, and audited independently of normal metadata edits.
    let resolvedClosedAt=existing.closed_at?new Date(existing.closed_at):null;
    let restoreChanged=false,restoreEditor=null,restoreStates=[];
    const rejectRestore=async(message,status=400)=>{await client.query('ROLLBACK');res.status(status).json({error:message});};
    if(Object.hasOwn(req.body,'closed_at')){
      if(String(existing.status).toUpperCase()!=='CLOSED'||!existing.closed_at){await rejectRestore('Restore Time may be edited only on a closed Breakdown.');return;}
      const restoreParts=typeof req.body.closed_at==='string'&&req.body.closed_at.match(/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/i);
      if(!restoreParts||Number(restoreParts[2])<1||Number(restoreParts[2])>12||Number(restoreParts[3])<1||Number(restoreParts[3])>new Date(Date.UTC(Number(restoreParts[1]),Number(restoreParts[2]),0)).getUTCDate()||!Number.isFinite(new Date(req.body.closed_at).getTime())){await rejectRestore('Enter a valid Restored At with timezone.');return;}
      resolvedClosedAt=new Date(req.body.closed_at);
      if(resolvedClosedAt.getTime()>Date.now()){await rejectRestore('Restored At cannot be in the future.');return;}
      restoreChanged=resolvedClosedAt.getTime()!==new Date(existing.closed_at).getTime();
      if(restoreChanged){
        if(!req.body.expected_closed_at||new Date(req.body.expected_closed_at).getTime()!==new Date(existing.closed_at).getTime()){await rejectRestore('Restore Time changed since this form opened. Reload Breakdown Details.',409);return;}
        if(typeof req.body.restore_correction_reason!=='string'||!req.body.restore_correction_reason.trim()||req.body.restore_correction_reason.length>2000){await rejectRestore('A reason is required to correct Restore Time.');return;}
        const editorId=Number(req.body.edited_by_id);
        if(!Number.isSafeInteger(editorId)||editorId<=0){await rejectRestore('Maintenance user is missing.',403);return;}
        const {rows:editors}=await client.query('SELECT id,name,role,active,is_user FROM technicians WHERE id=$1 FOR SHARE',[editorId]);
        restoreEditor=editors[0];
        if(!restoreEditor?.active||!restoreEditor.is_user||!['admin','planner'].includes(String(restoreEditor.role).toLowerCase())){await rejectRestore('Admin or Planner access required.',403);return;}
        const {rows:states}=await client.query('SELECT h.*,to_jsonb(h) AS audit_original FROM breakdown_state_history h WHERE breakdown_id=$1 ORDER BY started_at,id FOR UPDATE OF h',[breakdownId]);
        restoreStates=states.map(state=>state.audit_original||state);
        const oldEnd=new Date(existing.closed_at).getTime(),newEnd=resolvedClosedAt.getTime();
        if(states.some(state=>new Date(state.started_at).getTime()>newEnd||!state.ended_at||(new Date(state.ended_at).getTime()!==oldEnd&&new Date(state.ended_at).getTime()>newEnd))){
          await rejectRestore('Restored At conflicts with recorded Machine State transitions. Review the state history before correcting this time.');return;
        }
      }
    }

    /* =====================
       VALIDATE TITLE
    ===================== */

    if (
      title !== undefined &&
      !String(title).trim()
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error: "Breakdown title cannot be empty"
      });

    }


    /* =====================
       RESOLVE STARTED AT
    ===================== */

    const resolvedStartedAt =
      started_at !== undefined
        ? new Date(started_at)
        : new Date(existing.started_at);


    if (
      Number.isNaN(
        resolvedStartedAt.getTime()
      )
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error: "Invalid Started At"
      });

    }


    /* =====================
       CLOSED DATE VALIDATION

       A Breakdown cannot start after
       the time at which it was restored.
    ===================== */

    if (existing.closed_at) {

      const closedAt =
        resolvedClosedAt;


      if (
        resolvedStartedAt.getTime() >
        closedAt.getTime()
      ) {

        await client.query("ROLLBACK");

        return res.status(400).json({
          error:
            "Started At cannot be later than Restored At"
        });

      }

    }

    /* =====================
    VERIFIED DOWNTIME VALIDATION

    If a CLOSED Breakdown has an Admin
    verified downtime correction, editing
    Started At must not make:

    Verified DOWN Time
    >
    Incident Duration
  ===================== */

  if (
    existing.closed_at &&
    existing.verified_down_seconds !== null &&
    existing.verified_down_seconds !== undefined
  ) {

    const closedAt =
      resolvedClosedAt;

    const incidentSeconds =
      Math.floor(
        (
          closedAt.getTime() -
          resolvedStartedAt.getTime()
        ) / 1000
      );

    const verifiedDownSeconds =
      Number(
        existing.verified_down_seconds
      );


    if (
      Number.isFinite(verifiedDownSeconds) &&
      verifiedDownSeconds > incidentSeconds
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error:
          "The edited incident is shorter than the existing Verified DOWN Time. Clear the verification first, then edit and verify again."
      });

    }

  }

    /* =====================
       MACHINE STATE VALIDATION

       We do NOT automatically rewrite existing
       Machine State history when Started At changes.

       Therefore the Breakdown cannot be moved
       after its earliest recorded Machine State.
    ===================== */

    const stateResult =
      await client.query(
        `
        SELECT MIN(started_at) AS first_state_started_at
        FROM breakdown_state_history
        WHERE breakdown_id = $1
        `,
        [breakdownId]
      );


    const firstStateStartedAt =
      stateResult.rows[0]
        ?.first_state_started_at;


    if (firstStateStartedAt) {

      const firstStateDate =
        new Date(firstStateStartedAt);


      if (
        resolvedStartedAt.getTime() >
        firstStateDate.getTime()
      ) {

        await client.query("ROLLBACK");

        return res.status(400).json({
          error:
            "Started At cannot be later than the first recorded Machine State"
        });

      }

    }


    /* =====================
       UPDATE BREAKDOWN
    ===================== */

    if(restoreChanged){
      await client.query(`UPDATE breakdown_state_history SET ended_at=$2
        WHERE breakdown_id=$1 AND ended_at=(SELECT closed_at FROM breakdowns WHERE id=$1)`,[breakdownId,resolvedClosedAt]);
    }

    const result =
      await client.query(
        `
        UPDATE breakdowns

        SET
          title = $1,
          description = $2,
          started_at = CASE WHEN $12::boolean THEN $3::timestamptz ELSE started_at END,
          reported_by = $4,
          reported_by_id = $5,
          failure_cause = $6,
          root_cause = $7,
          corrective_action = $8,
          closed_at = CASE WHEN $10::boolean THEN $11::timestamptz ELSE closed_at END,
          updated_at = NOW()

        WHERE id = $9

        RETURNING *
        `,
        [

          title !== undefined
            ? String(title).trim()
            : existing.title,

          description !== undefined
            ? String(description || "").trim() || null
            : existing.description,

          resolvedStartedAt,

          reported_by !== undefined
            ? String(reported_by || "").trim() || null
            : existing.reported_by,

          reported_by_id !== undefined
            ? reported_by_id || null
            : existing.reported_by_id,

          failure_cause !== undefined
            ? String(failure_cause || "").trim() || null
            : existing.failure_cause,

          root_cause !== undefined
            ? String(root_cause || "").trim() || null
            : existing.root_cause,

          corrective_action !== undefined
            ? String(corrective_action || "").trim() || null
            : existing.corrective_action,

          breakdownId,restoreChanged,resolvedClosedAt,
          resolvedStartedAt.getTime()!==new Date(existing.started_at).getTime()
        ]
      );


    if(restoreChanged){
      await client.query(`INSERT INTO public.breakdown_restore_edit_audit
       (breakdown_id,edited_by_id,edited_by_name,correction_reason,before_row,after_row,before_states,after_states)
       SELECT b.id,$2,$3,$4,$5::jsonb,to_jsonb(b),$6::jsonb,
         COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.started_at,h.id) FROM breakdown_state_history h WHERE h.breakdown_id=b.id),'[]'::jsonb)
       FROM breakdowns b WHERE b.id=$1`,[breakdownId,restoreEditor.id,restoreEditor.name,
        req.body.restore_correction_reason.trim(),JSON.stringify(existing.restore_edit_original),JSON.stringify(restoreStates)]);
    }
    await client.query("COMMIT");


    /* =====================
       RESPONSE
    ===================== */

    return res.json({

      message:
        "Breakdown updated successfully",

      breakdown:
        result.rows[0]

    });


  } catch (err) {

    try {
      await client.query("ROLLBACK");
    } catch (_) {}


    console.error(
      "PATCH /breakdowns/:id error:",
      err
    );


    return res.status(500).json({
      error: "Failed to update breakdown"
    });


  } finally {

    client.release();

  }

});


/* =========================================================
   START BREAKDOWN
   PATCH /breakdowns/:id/start

   Moves a breakdown from:
       OPEN -> IN_PROGRESS

   IMPORTANT:
   - Does NOT change started_at
   - Does NOT create maintenance tasks
   - Does NOT create task executions
   - CLOSED breakdowns cannot be started again
========================================================= */

app.patch("/breakdowns/:id/start", async (req, res) => {

  try {

    const breakdownId = Number(req.params.id);


    /* =====================
       VALIDATE ID
    ===================== */

    if (!Number.isInteger(breakdownId) || breakdownId <= 0) {
      return res.status(400).json({
        error: "Invalid breakdown id"
      });
    }


    /* =====================
       LOAD BREAKDOWN
    ===================== */

    const existingResult = await pool.query(
      `
      SELECT
        id,
        status
      FROM breakdowns
      WHERE id = $1
      LIMIT 1
      `,
      [breakdownId]
    );


    if (existingResult.rows.length === 0) {
      return res.status(404).json({
        error: "Breakdown not found"
      });
    }


    const breakdown = existingResult.rows[0];


    /* =====================
       LIFECYCLE VALIDATION
    ===================== */

    if (breakdown.status === "CLOSED") {
      return res.status(400).json({
        error: "Closed breakdown cannot be started"
      });
    }


    if (breakdown.status === "IN_PROGRESS") {
      return res.status(400).json({
        error: "Breakdown is already in progress"
      });
    }


    if (breakdown.status !== "OPEN") {
      return res.status(400).json({
        error: "Breakdown cannot be started from its current status"
      });
    }


    /* =====================
       START BREAKDOWN
    ===================== */

    const result = await pool.query(
      `
      UPDATE breakdowns

      SET
        status = 'IN_PROGRESS',
        updated_at = NOW()

      WHERE id = $1

      RETURNING *
      `,
      [breakdownId]
    );


    /* =====================
       RESPONSE
    ===================== */

    return res.json({
      message: "Breakdown started successfully",
      breakdown: result.rows[0]
    });

  } catch (err) {

    console.error(
      "PATCH /breakdowns/:id/start error:",
      err
    );

    return res.status(500).json({
      error: "Failed to start breakdown"
    });

  }

});

/* =========================================================
   REOPEN BREAKDOWN

   CLOSED → IN_PROGRESS
   Admin only

   IMPORTANT:
   - closed_at becomes NULL
   - verified downtime correction is cleared
   - correction audit fields are cleared
   - no Machine State is created automatically
   - previous Machine State history remains unchanged
   - Restoration Tasks / Executions remain unchanged
   - diagnosis fields remain unchanged
   - technician must manually select the current Machine State
========================================================= */

app.patch("/breakdowns/:id/reopen", async (req, res) => {
   /* =====================
       ADMIN ONLY
    ===================== */

    const role =
      req.headers["x-cmms-role"];

    if (role !== "admin") {

      return res.status(403).json({
        error: "Admin only"
      });

    }

    const breakdownId =
      Number(req.params.id);


    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {

      return res.status(400).json({
        error: "Invalid Breakdown ID"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         LOCK BREAKDOWN
      ===================== */

      const breakdownResult =
        await client.query(
          `
          SELECT *
          FROM breakdowns
          WHERE id = $1 AND EXISTS (SELECT FROM assets WHERE id=breakdowns.asset_id AND active FOR SHARE)
          FOR UPDATE
          `,
          [breakdownId]
        );


      if (
        breakdownResult.rows.length === 0
      ) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Breakdown not found"
        });

      }


      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         ONLY CLOSED CAN REOPEN
      ===================== */

      if (
        String(
          breakdown.status
        ).toUpperCase() !== "CLOSED"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Only CLOSED Breakdowns can be reopened"
        });

      }


      /* =====================
         SAFETY CHECK

         There should be no active Machine State
         on a CLOSED Breakdown.

         We do not create a new state here.
      ===================== */

      const activeStateResult =
        await client.query(
          `
          SELECT id, state
          FROM breakdown_state_history
          WHERE breakdown_id = $1
            AND ended_at IS NULL
          LIMIT 1
          `,
          [breakdownId]
        );


      if (
        activeStateResult.rows.length > 0
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Cannot reopen Breakdown while an active Machine State exists"
        });

      }


      /* =====================
         REOPEN BREAKDOWN
      ===================== */

      const updateResult =
        await client.query(
          `
          UPDATE breakdowns
          SET
            status = 'IN_PROGRESS',
            closed_at = NULL,

            /* Previous verification belongs
              to the previous closed incident window */
            verified_down_seconds = NULL,
            downtime_correction_reason = NULL,
            downtime_corrected_by = NULL,
            downtime_corrected_by_id = NULL,
            downtime_corrected_at = NULL,

            updated_at = NOW()

          WHERE id = $1

          RETURNING *
          `,
          [breakdownId]
        );

      await client.query("COMMIT");


      return res.json({
        message:
          "Breakdown reopened successfully",
        breakdown:
          updateResult.rows[0],
        machine_state:
          null
      });


    } catch (err) {

      await client.query("ROLLBACK");


      console.error(
        "REOPEN BREAKDOWN ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to reopen Breakdown"
      });


    } finally {

      client.release();

    }

  
});

// ============================================================
// PATCH /breakdowns/:id/verified-downtime
// Admin-only correction / verification of effective DOWN time
// ============================================================
app.patch("/breakdowns/:id/verified-downtime", async (req, res) => {
  const client = await pool.connect();

  try {
    const breakdownId = Number(req.params.id);

    if (!Number.isInteger(breakdownId) || breakdownId <= 0) {
      return res.status(400).json({
        error: "Invalid breakdown id"
      });
    }

    // --------------------------------------------------------
    // ADMIN ONLY
    // --------------------------------------------------------
    const role = req.headers["x-cmms-role"];

    if (role !== "admin") {
      return res.status(403).json({
        error: "Admin only"
      });
    }

    const {
      verified_down_seconds,
      downtime_correction_reason,
      downtime_corrected_by,
      downtime_corrected_by_id
    } = req.body;

    // --------------------------------------------------------
    // Validation
    //
    // null means: remove correction and return to recorded DOWN
    // --------------------------------------------------------
    const isClearing =
      verified_down_seconds === null ||
      verified_down_seconds === undefined ||
      verified_down_seconds === "";

    let verifiedSeconds = null;

    if (!isClearing) {
      verifiedSeconds = Number(verified_down_seconds);

      if (
        !Number.isFinite(verifiedSeconds) ||
        verifiedSeconds < 0
      ) {
        return res.status(400).json({
          error: "Verified DOWN time must be zero or greater"
        });
      }

      verifiedSeconds = Math.round(verifiedSeconds);
    }

    await client.query("BEGIN");

    // --------------------------------------------------------
    // Lock Breakdown row
    // --------------------------------------------------------
    const breakdownResult = await client.query(
      `
      SELECT *
      FROM breakdowns
      WHERE id = $1
      FOR UPDATE
      `,
      [breakdownId]
    );

    if (breakdownResult.rowCount === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Breakdown not found"
      });
    }

    // --------------------------------------------------------
    // Optional safety rule:
    // verified downtime should not exceed incident duration
    // for CLOSED breakdowns.
    //
    // We do not apply this to OPEN / IN_PROGRESS because
    // incident duration is still increasing.
    // --------------------------------------------------------
    const breakdown = breakdownResult.rows[0];

    if (
      breakdown.status === "CLOSED" &&
      breakdown.closed_at &&
      verifiedSeconds !== null
    ) {
      const startedAt = new Date(breakdown.started_at);
      const closedAt = new Date(breakdown.closed_at);

      const incidentSeconds = Math.floor(
        (closedAt.getTime() - startedAt.getTime()) / 1000
      );

      if (verifiedSeconds > incidentSeconds) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          error:
            "Verified DOWN time cannot exceed incident duration"
        });
      }
    }

    // --------------------------------------------------------
    // CLEAR correction
    // --------------------------------------------------------
    if (verifiedSeconds === null) {
      const result = await client.query(
        `
        UPDATE breakdowns
        SET
          verified_down_seconds = NULL,
          downtime_correction_reason = NULL,
          downtime_corrected_by = NULL,
          downtime_corrected_by_id = NULL,
          downtime_corrected_at = NULL,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [breakdownId]
      );

      await client.query("COMMIT");

      return res.json({
        ...result.rows[0],
        downtime_mode: "RECORDED"
      });
    }

    // --------------------------------------------------------
    // SET / UPDATE verified downtime
    // --------------------------------------------------------
    const result = await client.query(
      `
      UPDATE breakdowns
      SET
        verified_down_seconds = $1,
        downtime_correction_reason = $2,
        downtime_corrected_by = $3,
        downtime_corrected_by_id = $4,
        downtime_corrected_at = NOW(),
        updated_at = NOW()
      WHERE id = $5
      RETURNING *
      `,
      [
        verifiedSeconds,
        downtime_correction_reason || null,
        downtime_corrected_by || null,
        downtime_corrected_by_id
          ? Number(downtime_corrected_by_id)
          : null,
        breakdownId
      ]
    );

    await client.query("COMMIT");

    return res.json({
      ...result.rows[0],
      downtime_mode: "VERIFIED"
    });
  } catch (err) {
    await client.query("ROLLBACK");

    console.error(
      "PATCH /breakdowns/:id/verified-downtime error:",
      err
    );

    return res.status(500).json({
      error: "Failed to update verified downtime"
    });
  } finally {
    client.release();
  }
});

// ============================================================
// PATCH /breakdowns/:breakdownId/tasks/:taskId
//
// Edit an OPEN Restoration Task.
//
// Allowed:
// - task
// - section
// - unit
// - due_date
// - duration_min (estimated duration)
// - notes
//
// Rules:
// - Task must belong to this Breakdown
// - Task must be a Restoration Task
// - Task must not be soft-deleted
// - Completed / Done tasks cannot be edited
// - Existing open follow-up tasks CAN be edited even when
//   the parent Breakdown is already CLOSED
// ============================================================

app.patch('/breakdowns/:breakdownId/tasks/:taskId', async (req, res) => {

    try {

      const breakdownId =
        Number(req.params.breakdownId);

      const taskId =
        Number(req.params.taskId);


      /* =====================
         VALIDATE IDs
      ===================== */

      if (
        !Number.isInteger(breakdownId) ||
        breakdownId <= 0 ||
        !Number.isInteger(taskId) ||
        taskId <= 0
      ) {

        return res.status(400).json({
          error: 'Invalid Breakdown or Task id'
        });

      }


      /* =====================
         INPUT
      ===================== */

      const {
        task,
        section,
        unit,
        due_date,
        duration_min,
        notes
      } = req.body;


      const resolvedTask =
        String(task || '').trim();

      const resolvedSection =
        String(section || '').trim();

      const resolvedUnit =
        String(unit || '').trim();


      /* =====================
         REQUIRED FIELDS
      ===================== */

      if (!resolvedTask) {

        return res.status(400).json({
          error: 'Task is required'
        });

      }


      if (!resolvedSection) {

        return res.status(400).json({
          error: 'Section is required'
        });

      }


      if (!resolvedUnit) {

        return res.status(400).json({
          error: 'Unit is required'
        });

      }


      /* =====================
         ESTIMATED DURATION
      ===================== */

      let resolvedDuration = null;


      if (
        duration_min !== undefined &&
        duration_min !== null &&
        duration_min !== ''
      ) {

        resolvedDuration =
          Number(duration_min);


        if (
          !Number.isFinite(resolvedDuration) ||
          resolvedDuration < 0
        ) {

          return res.status(400).json({
            error: 'Invalid estimated duration'
          });

        }

      }


      /* =====================
         FIND RESTORATION TASK
      ===================== */

      const taskResult =
        await pool.query(
          `
          SELECT
              id,
              breakdown_id,
              type,
              status,
              deleted_at
          FROM maintenance_tasks
          WHERE id = $1
            AND breakdown_id = $2
          LIMIT 1
          `,
          [
            taskId,
            breakdownId
          ]
        );


      if (taskResult.rows.length === 0) {

        return res.status(404).json({
          error: 'Restoration Task not found'
        });

      }


      const existingTask =
        taskResult.rows[0];


      /* =====================
         SOFT-DELETED GUARD
      ===================== */

      if (existingTask.deleted_at) {

        return res.status(409).json({
          error: 'Deleted Restoration Task cannot be edited'
        });

      }


      /* =====================
         RESTORATION TYPE GUARD
      ===================== */

      if (
        String(existingTask.type || '')
          .toLowerCase() !== 'restoration'
      ) {

        return res.status(409).json({
          error: 'Task is not a Restoration Task'
        });

      }


      /* =====================
         COMPLETED TASK GUARD
      ===================== */

      if (
        String(existingTask.status || '')
          .toUpperCase() === 'DONE'
      ) {

        return res.status(409).json({
          error: 'Completed Restoration Task cannot be edited'
        });

      }


      /* =====================
         EXECUTION GUARD

         Extra protection:
         even if status is inconsistent,
         a Task with an execution record
         must not be edited.
      ===================== */

      const executionResult =
        await pool.query(
          `
          SELECT id
          FROM task_executions
          WHERE task_id = $1
          LIMIT 1
          `,
          [taskId]
        );


      if (executionResult.rows.length > 0) {

        return res.status(409).json({
          error: 'Executed Restoration Task cannot be edited. Undo the execution first.'
        });

      }


      /* =====================
         UPDATE TASK
      ===================== */

      const updateResult =
        await pool.query(
          `
          UPDATE maintenance_tasks
          SET
              task = $1,
              section = $2,
              unit = $3,
              due_date = $4,
              duration_min = $5,
              notes = $6,
              updated_at = NOW()
          WHERE id = $7
            AND breakdown_id = $8
            AND deleted_at IS NULL
          RETURNING *
          `,
          [
            resolvedTask,
            resolvedSection,
            resolvedUnit,
            due_date || null,
            resolvedDuration,
            notes !== undefined
              ? String(notes || '').trim()
              : null,
            taskId,
            breakdownId
          ]
        );


      return res.json({
        message: 'Restoration Task updated successfully',
        task: updateResult.rows[0]
      });

    }

    catch (err) {

      console.error(
        'PATCH /breakdowns/:breakdownId/tasks/:taskId error:',
        err
      );


      return res.status(500).json({
        error: 'Failed to update Restoration Task'
      });

    }

  }
);

// ============================================================
// DELETE /breakdowns/:breakdownId/tasks/:taskId
//
// Soft-delete an OPEN Restoration Task.
//
// Rules:
// - Task must belong to this Breakdown
// - Task must be a Restoration Task
// - Task must not already be deleted
// - Completed / executed tasks cannot be deleted
// - Open follow-up tasks CAN be deleted even if
//   the parent Breakdown is already CLOSED
// ============================================================

app.delete('/breakdowns/:breakdownId/tasks/:taskId', async (req, res) => {

    try {

      const breakdownId =
        Number(req.params.breakdownId);

      const taskId =
        Number(req.params.taskId);


      /* =====================
         VALIDATE IDs
      ===================== */

      if (
        !Number.isInteger(breakdownId) ||
        breakdownId <= 0 ||
        !Number.isInteger(taskId) ||
        taskId <= 0
      ) {

        return res.status(400).json({
          error: 'Invalid Breakdown or Task id'
        });

      }


      /* =====================
         FIND TASK
      ===================== */

      const taskResult =
        await pool.query(
          `
          SELECT
              id,
              breakdown_id,
              type,
              status,
              deleted_at
          FROM maintenance_tasks
          WHERE id = $1
            AND breakdown_id = $2
          LIMIT 1
          `,
          [
            taskId,
            breakdownId
          ]
        );


      if (taskResult.rows.length === 0) {

        return res.status(404).json({
          error: 'Restoration Task not found'
        });

      }


      const existingTask =
        taskResult.rows[0];


      /* =====================
         ALREADY DELETED
      ===================== */

      if (existingTask.deleted_at) {

        return res.status(409).json({
          error: 'Restoration Task is already deleted'
        });

      }


      /* =====================
         RESTORATION TYPE GUARD
      ===================== */

      if (
        String(existingTask.type || '')
          .toLowerCase() !== 'restoration'
      ) {

        return res.status(409).json({
          error: 'Task is not a Restoration Task'
        });

      }


      /* =====================
         COMPLETED TASK GUARD
      ===================== */

      if (
        String(existingTask.status || '')
          .toUpperCase() === 'DONE'
      ) {

        return res.status(409).json({
          error: 'Completed Restoration Task cannot be deleted'
        });

      }


      /* =====================
         EXECUTION GUARD
      ===================== */

      const executionResult =
        await pool.query(
          `
          SELECT id
          FROM task_executions
          WHERE task_id = $1
          LIMIT 1
          `,
          [taskId]
        );


      if (executionResult.rows.length > 0) {

        return res.status(409).json({
          error: 'Executed Restoration Task cannot be deleted. Undo the execution first.'
        });

      }


      /* =====================
         SOFT DELETE
      ===================== */

      const deleteResult =
        await pool.query(
          `
          UPDATE maintenance_tasks
          SET
              deleted_at = NOW(),
              updated_at = NOW()
          WHERE id = $1
            AND breakdown_id = $2
            AND deleted_at IS NULL
          RETURNING *
          `,
          [
            taskId,
            breakdownId
          ]
        );


      if (deleteResult.rows.length === 0) {

        return res.status(409).json({
          error: 'Restoration Task could not be deleted'
        });

      }


      return res.json({
        message: 'Restoration Task deleted successfully',
        task: deleteResult.rows[0]
      });

    }

    catch (err) {

      console.error(
        'DELETE /breakdowns/:breakdownId/tasks/:taskId error:',
        err
      );


      return res.status(500).json({
        error: 'Failed to delete Restoration Task'
      });

    }

  }
);

/* =========================================================
   CHANGE MACHINE STATE
   PATCH /breakdowns/:id/machine-state

   Changes the operational state of the machine
   during an active Breakdown.

   Valid states:
   - DOWN
   - TRIAL
   - DEGRADED
   - RUNNING

   IMPORTANT:
   - Breakdown lifecycle remains independent.
   - Does NOT change OPEN / IN_PROGRESS / CLOSED.
   - Does NOT create maintenance tasks.
   - Does NOT create task executions.
   - CLOSED Breakdowns cannot change Machine State.
   - Only one Machine State may be active at a time.
========================================================= */

app.patch("/breakdowns/:id/machine-state", async (req, res) => {

    const client =
      await pool.connect();

    try {

      const breakdownId =
        Number(req.params.id);

      const {
        state,
        changed_by,
        changed_by_id
      } = req.body;


      /* =====================
         VALIDATE ID
      ===================== */

      if (
        !Number.isInteger(breakdownId) ||
        breakdownId <= 0
      ) {

        return res.status(400).json({
          error: "Invalid breakdown id"
        });

      }


      /* =====================
         VALIDATE STATE
      ===================== */

      const machineState =
        String(state || "")
          .trim()
          .toUpperCase();


      const validStates = [
        "DOWN",
        "TRIAL",
        "DEGRADED",
        "RUNNING"
      ];


      if (
        !validStates.includes(
          machineState
        )
      ) {

        return res.status(400).json({
          error: "Invalid Machine State"
        });

      }


      /* =====================
         TRANSACTION

         State transition must be atomic.

         Example:
         DOWN    10:00 -> 10:30
         TRIAL   10:30 -> NULL

         Both timestamps use the SAME
         database transaction timestamp.
      ===================== */

      await client.query("BEGIN");


      /* =====================
         LOCK BREAKDOWN

         Prevent simultaneous state
         changes for the same Breakdown.
      ===================== */

      const breakdownResult =
        await client.query(
          `
          SELECT
            id,
            status,
            started_at,
            closed_at

          FROM breakdowns

          WHERE id = $1

          FOR UPDATE
          `,
          [breakdownId]
        );


      if (
        breakdownResult.rows.length === 0
      ) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Breakdown not found"
        });

      }


      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         CLOSED GUARD
      ===================== */

      if (
        breakdown.status === "CLOSED"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Machine State cannot be changed on a closed Breakdown."
        });

      }


      /* =====================
         TRANSITION TIMESTAMP

         PostgreSQL transaction timestamp
         ensures old state ends exactly
         when new state starts.
      ===================== */

      const timestampResult =
        await client.query(
          `
          SELECT NOW() AS transition_at
          `
        );


      const transitionAt =
        timestampResult.rows[0]
          .transition_at;


      /* =====================
         LOAD CURRENT STATE
      ===================== */

      const currentResult =
        await client.query(
          `
          SELECT
            id,
            state,
            started_at

          FROM breakdown_state_history

          WHERE
            breakdown_id = $1
            AND ended_at IS NULL

          LIMIT 1

          FOR UPDATE
          `,
          [breakdownId]
        );


      const currentState =
        currentResult.rows[0] || null;


      /* =====================
         SAME STATE GUARD

         Avoid creating meaningless:

         DOWN -> DOWN
         RUNNING -> RUNNING
      ===================== */

      if (
        currentState &&
        currentState.state === machineState
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            `Machine is already in ${machineState} state.`
        });

      }


      /* =====================
         CLOSE CURRENT STATE
      ===================== */

      if (currentState) {

        await client.query(
          `
          UPDATE breakdown_state_history

          SET ended_at = $1

          WHERE id = $2
          `,
          [
            transitionAt,
            currentState.id
          ]
        );

      }


      /* =====================
         CREATE NEW STATE
      ===================== */

      const result =
        await client.query(
          `
          INSERT INTO breakdown_state_history (
            breakdown_id,
            state,
            started_at,
            ended_at,
            changed_by,
            changed_by_id,
            created_at
          )

          VALUES (
            $1,
            $2,
            $3,
            NULL,
            $4,
            $5,
            NOW()
          )

          RETURNING *
          `,
          [
            breakdownId,
            machineState,
            transitionAt,

            changed_by !== undefined
              ? String(
                  changed_by || ""
                ).trim() || null
              : null,

            changed_by_id || null
          ]
        );


      /* =====================
         COMMIT
      ===================== */

      await client.query("COMMIT");


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        message:
          `Machine State changed to ${machineState}`,

        machine_state:
          result.rows[0]

      });


    } catch (err) {

      try {
        await client.query(
          "ROLLBACK"
        );
      } catch (_) {
        // Ignore rollback errors
      }


      console.error(
        "PATCH /breakdowns/:id/machine-state error:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to change Machine State"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   GET MACHINE STATE HISTORY
   GET /breakdowns/:id/machine-state

   Returns:
   - Current Machine State
   - Complete Machine State history
   - Duration of every state interval
   - Total duration per Machine State

   IMPORTANT:
   - Read only
   - Does NOT change Breakdown status
   - Does NOT change Machine State
   - Active state duration is calculated up to NOW()
========================================================= */

app.get("/breakdowns/:id/machine-state", async (req, res) => {

    try {

      const breakdownId =
        Number(req.params.id);


      /* =====================
         VALIDATE ID
      ===================== */

      if (
        !Number.isInteger(breakdownId) ||
        breakdownId <= 0
      ) {

        return res.status(400).json({
          error: "Invalid breakdown id"
        });

      }


      /* =====================
         VERIFY BREAKDOWN
      ===================== */

      const breakdownResult =
        await pool.query(
          `
          SELECT
            id,
            status,
            started_at,
            closed_at

          FROM breakdowns

          WHERE id = $1

          LIMIT 1
          `,
          [breakdownId]
        );


      if (
        breakdownResult.rows.length === 0
      ) {

        return res.status(404).json({
          error: "Breakdown not found"
        });

      }


      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         LOAD STATE HISTORY

         Active interval:
         ended_at = NULL

         For duration calculation:
         - active Breakdown -> NOW()
         - closed Breakdown -> closed_at
      ===================== */

      const historyResult =
        await pool.query(
          `
          SELECT
            id,
            breakdown_id,
            state,
            started_at,
            ended_at,
            changed_by,
            changed_by_id,
            created_at,

            EXTRACT(
              EPOCH FROM (
                COALESCE(
                  ended_at,
                  $2::timestamptz,
                  NOW()
                )
                - started_at
              )
            )::bigint AS duration_seconds

          FROM breakdown_state_history

          WHERE breakdown_id = $1

          ORDER BY
            started_at ASC,
            id ASC
          `,
          [
            breakdownId,
            breakdown.closed_at || null
          ]
        );


      const history =
        historyResult.rows;


      /* =====================
         CURRENT STATE
      ===================== */

      const currentState =
        history.find(
          item =>
            item.ended_at === null
        ) || null;


      /* =====================
         TOTALS

         Keep all four states in the
         response even when duration = 0.
      ===================== */

      const totals = {

        DOWN: 0,
        TRIAL: 0,
        DEGRADED: 0,
        RUNNING: 0

      };


      for (const item of history) {

        const seconds =
          Number(
            item.duration_seconds
          ) || 0;


        if (
          Object.prototype.hasOwnProperty.call(
            totals,
            item.state
          )
        ) {

          totals[item.state] +=
            seconds;

        }

      }


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        breakdown_id:
          breakdownId,

        breakdown_status:
          breakdown.status,

        current_state:
          currentState
            ? currentState.state
            : null,

        current_state_started_at:
          currentState
            ? currentState.started_at
            : null,

        totals_seconds:
          totals,

        history

      });


    } catch (err) {

      console.error(
        "GET /breakdowns/:id/machine-state error:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to load Machine State history"
      });

    }

  }
);

/* =========================================================
   CLOSE BREAKDOWN
   PATCH /breakdowns/:id/close

   Closes the Breakdown incident.

   MACHINE STATE INTEGRATION:
   - If an active Machine State exists, it is closed
     at exactly the same timestamp as breakdown.closed_at.
   - Breakdown + Machine State are updated in the
     same database transaction.
========================================================= */

let cmmsCloseBreakdownHandler;
app.patch("/breakdowns/:id/close", cmmsCloseBreakdownHandler = async (req, res) => {

  const client = await pool.connect();

  try {

    const breakdownId = Number(req.params.id);

    const {
      closed_at,
      failure_cause,
      root_cause,
      corrective_action
    } = req.body;


    /* =====================
       VALIDATE ID
    ===================== */

    if (!Number.isInteger(breakdownId) || breakdownId <= 0) {

      return res.status(400).json({
        error: "Invalid breakdown id"
      });

    }


    /* =====================
       START TRANSACTION
    ===================== */

    await client.query("BEGIN");


    /* =====================
       LOAD + LOCK BREAKDOWN
    ===================== */

    const existingResult = await client.query(
      `
      SELECT
        id,
        status,
        started_at,
        closed_at,
        failure_cause,root_cause,corrective_action

      FROM breakdowns

      WHERE id = $1

      LIMIT 1

      FOR UPDATE
      `,
      [breakdownId]
    );


    if (existingResult.rows.length === 0) {

      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Breakdown not found"
      });

    }


    const breakdown = existingResult.rows[0];
    let pilotServiceSeconds=null;
    // Pilot-only authorization is rechecked under the canonical BD lock.
    if(req.mobilePilotCloseIncidentId){
      const {rows:pilot}=await client.query(`SELECT m.id,(SELECT e.duration_minutes FROM task_executions e WHERE e.task_id=w.task_id ORDER BY e.executed_at DESC,e.id DESC LIMIT 1) AS service_minutes FROM mobile_pilot_incidents m
        JOIN mobile_pilot_work w ON w.incident_id=m.id
        JOIN maintenance_tasks t ON t.id=w.task_id
        WHERE m.id=$1 AND m.owner_id=${mobilePilotActorId()} AND m.kind='BD' AND m.breakdown_id=$2
          AND w.technician_id=${mobilePilotActorId()} AND w.completed_at IS NOT NULL
          AND t.status='Done' AND t.deleted_at IS NULL AND t.breakdown_id=m.breakdown_id AND t.asset_id=m.asset_id`,[req.mobilePilotCloseIncidentId,breakdownId]);
      if(!pilot.length){await client.query('ROLLBACK');return res.status(409).json({error:'Complete this pilot work before restoring the BD. The linked task must remain valid.'});}
      if(breakdown.status==='CLOSED'){await client.query('COMMIT');return res.json({success:true,already_closed:true});}
      const minutes=pilot[0].service_minutes;
      if(minutes===null||minutes===undefined||!Number.isSafeInteger(Number(minutes)*60)||Number(minutes)<0){await client.query('ROLLBACK');return res.status(409).json({error:'This work has no valid service time. Review it in CMMS before closing.'});}
      pilotServiceSeconds=Number(minutes)*60;
    }


    /* =====================
       LIFECYCLE VALIDATION
    ===================== */

    if (breakdown.status === "CLOSED") {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error: "Breakdown is already closed"
      });

    }


    if (
      breakdown.status !== "OPEN" &&
      breakdown.status !== "IN_PROGRESS"
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error:
          "Breakdown cannot be closed from its current status"
      });

    }


    /* =====================
       RESOLVE CLOSED DATE
    ===================== */

    const resolvedClosedAt =
      closed_at || new Date().toISOString();


    const startedAtDate =
      new Date(breakdown.started_at);

    const closedAtDate =
      new Date(resolvedClosedAt);


    if (Number.isNaN(closedAtDate.getTime())) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error: "Invalid closed_at date"
      });

    }


    if(req.mobilePilotCloseIncidentId && closedAtDate.getTime()>Date.now()){
      await client.query('ROLLBACK');return res.status(400).json({error:'Restored At cannot be in the future.'});
    }
    if(pilotServiceSeconds!==null&&pilotServiceSeconds>Math.floor((closedAtDate-startedAtDate)/1000)){
      await client.query('ROLLBACK');return res.status(400).json({error:'Service time exceeds the BD incident duration. Check the work times and Restored At before closing.'});
    }
    if (closedAtDate < startedAtDate) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error:
          "Closed date cannot be earlier than breakdown start"
      });

    }


    /* =====================================================
       LOAD + LOCK ACTIVE MACHINE STATE

       There can be maximum one active Machine State
       because of uq_breakdown_active_machine_state.
    ===================================================== */

    const activeMachineStateResult =
      await client.query(
        `
        SELECT
          id,
          state,
          started_at

        FROM breakdown_state_history

        WHERE breakdown_id = $1
          AND ended_at IS NULL

        LIMIT 1

        FOR UPDATE
        `,
        [breakdownId]
      );


    const activeMachineState =
      activeMachineStateResult.rows[0] || null;


    /* =====================================================
       VALIDATE MACHINE STATE DATE

       Example we must reject:

       Machine State started : 20:10
       Breakdown Restored At : 20:05

       A Machine State cannot end before it started.
    ===================================================== */

    if (activeMachineState) {

      const machineStateStartedAt =
        new Date(activeMachineState.started_at);


      if (closedAtDate < machineStateStartedAt) {

        await client.query("ROLLBACK");

        return res.status(400).json({
          error:
            "Restored At cannot be earlier than the current Machine State start time."
        });

      }

    }


    /* =====================================================
       CLOSE ACTIVE MACHINE STATE

       IMPORTANT:
       Machine State ended_at receives EXACTLY the same
       timestamp as breakdown.closed_at.

       If no Machine State exists, nothing happens.
    ===================================================== */

    if (activeMachineState) {

      await client.query(
        `
        UPDATE breakdown_state_history

        SET ended_at = $1

        WHERE id = $2
        `,
        [
          resolvedClosedAt,
          activeMachineState.id
        ]
      );

    }


    /* =====================
       CLOSE BREAKDOWN
    ===================== */

    const result = await client.query(
      `
      UPDATE breakdowns

      SET
        status = 'CLOSED',
        closed_at = $1,
        failure_cause = $2,
        root_cause = $3,
        corrective_action = $4,
        updated_at = NOW()

      WHERE id = $5

      RETURNING *
      `,
      [
        resolvedClosedAt,

        failure_cause !== undefined
          ? String(failure_cause || "").trim() || null
          : req.mobilePilotCloseIncidentId ? breakdown.failure_cause : null,

        root_cause !== undefined
          ? String(root_cause || "").trim() || null
          : req.mobilePilotCloseIncidentId ? breakdown.root_cause : null,

        corrective_action !== undefined
          ? String(corrective_action || "").trim() || null
          : req.mobilePilotCloseIncidentId ? breakdown.corrective_action : null,

        breakdownId
      ]
    );


    /* =====================
       COMMIT TRANSACTION
    ===================== */

    if(pilotServiceSeconds!==null){
      const verified=await client.query(`UPDATE breakdowns SET verified_down_seconds=$1,
        downtime_correction_reason='Mobile pilot: downtime equals completed work service time',
        downtime_corrected_by=$2,downtime_corrected_by_id=${mobilePilotActorId()},downtime_corrected_at=NOW(),updated_at=NOW()
        WHERE id=$3 RETURNING *`,[pilotServiceSeconds,req.mobilePilotUser.name,breakdownId]);
      result.rows[0]=verified.rows[0];
    }
    await client.query("COMMIT");


    /* =====================
       RESPONSE
    ===================== */

    return res.json({

      message:
        "Breakdown closed successfully",

      breakdown:
        result.rows[0],

      machine_state_closed:
        activeMachineState
          ? activeMachineState.state
          : null

    });


  } catch (err) {

    /* =====================
       ROLLBACK ON ERROR
    ===================== */

    try {
      await client.query("ROLLBACK");
    } catch (_) {}


    console.error(
      "PATCH /breakdowns/:id/close error:",
      err
    );


    return res.status(500).json({
      error: "Failed to close breakdown"
    });


  } finally {

    /* =====================
       RELEASE DB CLIENT
    ===================== */

    client.release();

  }

});

/* =========================================================
   CREATE RESTORATION TASK
   POST /breakdowns/:id/tasks

   Creates a maintenance task linked to a Breakdown.

   RESTORATION TASK SEMANTICS:
   - breakdown_id      = Breakdown ID
   - type              = 'Restoration'
   - is_planned        = true
   - status            = 'Planned'
   - frequency_hours   = 0
   - NO task_execution is created here

   IMPORTANT:
   - Uses the existing maintenance_tasks table
   - Does NOT modify the Breakdown status
   - Does NOT close the Breakdown
   - Does NOT use the legacy unplanned/breakdown flow
========================================================= */

app.post("/breakdowns/:id/tasks", async (req, res) => {

  try {

    const breakdownId = Number(req.params.id);

    const {
      task,
      section,
      unit,
      due_date,
      duration_min,
      notes,
      impact
    } = req.body;


    /* =====================
       VALIDATE BREAKDOWN ID
    ===================== */

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid breakdown id"
      });
    }


    /* =====================
       VALIDATE TASK
    ===================== */

    if (!task || !String(task).trim()) {
      return res.status(400).json({
        error: "Restoration task is required"
      });
    }


    /* =====================
       LOAD BREAKDOWN

       Asset ID is taken directly from the Breakdown.

       The frontend is NOT allowed to choose another
       asset for a Restoration Task.
    ===================== */

    const breakdownResult = await pool.query(
      `
      SELECT
        id,
        asset_id,
        status
      FROM breakdowns
      WHERE id = $1
      LIMIT 1
      `,
      [breakdownId]
    );


    if (breakdownResult.rows.length === 0) {
      return res.status(404).json({
        error: "Breakdown not found"
      });
    }


    const breakdown =
      breakdownResult.rows[0];


    /* =====================
       VALIDATE DURATION
    ===================== */

    let estimatedDuration = null;

    if (
      duration_min !== undefined &&
      duration_min !== null &&
      duration_min !== ""
    ) {

      estimatedDuration =
        Number(duration_min);

      if (
        !Number.isFinite(estimatedDuration) ||
        estimatedDuration < 0
      ) {
        return res.status(400).json({
          error: "Invalid estimated duration"
        });
      }

    }


    /* =====================
       CREATE RESTORATION TASK

       IMPORTANT:

       is_planned = true
       -----------------
       This allows the task to use the normal existing
       task completion -> task_executions flow.

       frequency_hours = 0
       -------------------
       Restoration Tasks are NOT preventive tasks.

       breakdown_id
       ------------
       This is the relationship between the work item
       and the Breakdown incident.
    ===================== */

    const result = await pool.query(
      `
      INSERT INTO maintenance_tasks (
        asset_id,
        task,
        section,
        unit,
        type,
        impact,
        status,
        due_date,
        frequency_hours,
        duration_min,
        notes,
        is_planned,
        breakdown_id
      )

      VALUES (
        $1,
        $2,
        $3,
        $4,
        'Restoration',
        $5,
        'Planned',
        $6,
        0,
        $7,
        $8,
        true,
        $9
      )

      RETURNING *
      `,
      [
        breakdown.asset_id,
        String(task).trim(),

        section !== undefined
          ? String(section || "").trim() || null
          : null,

        unit !== undefined
          ? String(unit || "").trim() || null
          : null,

        impact !== undefined
          ? String(impact || "").trim() || "normal"
          : "normal",

        due_date || null,

        estimatedDuration,

        notes !== undefined
          ? String(notes || "").trim() || null
          : null,

        breakdownId
      ]
    );


    /* =====================
       RESPONSE
    ===================== */

    return res.status(201).json({
      message: "Restoration task created successfully",
      task: result.rows[0]
    });


  } catch (err) {

    console.error(
      "POST /breakdowns/:id/tasks error:",
      err
    );

    return res.status(500).json({
      error: "Failed to create restoration task"
    });

  }

});

/* =========================================================
   CREATE + COMPLETE CORRECTIVE TASK
   POST /breakdowns/:id/completed-task

   Creates a new completed corrective / Restoration task
   directly inside an IN_PROGRESS Breakdown.

   Available to ALL users.

   RULES:
   - Breakdown must be IN_PROGRESS.
   - Task belongs to Breakdown asset.
   - type = Restoration
   - status = Done
   - frequency_hours = 0
   - due_date = NULL
   - prev_due_date = NULL
   - Actual completion >= Breakdown started_at
   - Actual completion <= NOW
   - Creates task + execution in one transaction.

   IMPORTANT:
   - Does NOT close the Breakdown.
   - Does NOT modify machine state.
   - Does NOT modify diagnosis fields.
========================================================= */

app.post("/breakdowns/:id/completed-task", async (req, res) => {

    const breakdownId =
      Number(req.params.id);

    const {
      task,
      section,
      unit,
      technician_id,
      executed_at,
      actual_duration_min,
      notes,
      impact
    } = req.body || {};


    /* =====================
       VALIDATE BREAKDOWN ID
    ===================== */

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid Breakdown ID"
      });
    }


    /* =====================
       VALIDATE TASK
    ===================== */

    const taskName =
      String(task || "").trim();

    if (!taskName) {
      return res.status(400).json({
        error: "Corrective Task is required"
      });
    }


    /* =====================
       VALIDATE IMPACT
    ===================== */

    const resolvedImpact =
      String(impact || "normal")
        .trim()
        .toLowerCase();

    const validImpacts = [
      "normal",
      "safety",
      "quality",
      "safety_quality"
    ];

    if (
      !validImpacts.includes(
        resolvedImpact
      )
    ) {
      return res.status(400).json({
        error: "Invalid Task Impact"
      });
    }


    /* =====================
       VALIDATE TECHNICIAN
    ===================== */

    const technicianId =
      Number(technician_id);

    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {
      return res.status(400).json({
        error: "Technician is required"
      });
    }


    /* =====================
       VALIDATE EXECUTION TIME
    ===================== */

    if (!executed_at) {
      return res.status(400).json({
        error:
          "Actual completion time is required"
      });
    }

    const executedAt =
      new Date(executed_at);

    if (
      Number.isNaN(
        executedAt.getTime()
      )
    ) {
      return res.status(400).json({
        error:
          "Invalid actual completion time"
      });
    }

    if (
      executedAt.getTime() >
      Date.now()
    ) {
      return res.status(400).json({
        error:
          "Actual completion time cannot be in the future"
      });
    }


    /* =====================
       VALIDATE ACTUAL DURATION
    ===================== */

    if (
      actual_duration_min === null ||
      actual_duration_min === undefined ||
      actual_duration_min === ""
    ) {
      return res.status(400).json({
        error:
          "Actual Duration is required"
      });
    }

    const actualDuration =
      Number(actual_duration_min);

    if (
      !Number.isInteger(actualDuration) ||
      actualDuration < 0
    ) {
      return res.status(400).json({
        error:
          "Actual Duration must be a non-negative integer"
      });
    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         LOAD + LOCK BREAKDOWN
      ===================== */

      const breakdownResult =
        await client.query(
          `
            SELECT
              id,
              asset_id,
              status,
              started_at,
              closed_at
            FROM breakdowns
            WHERE id = $1
            FOR UPDATE
          `,
          [breakdownId]
        );


      if (
        !breakdownResult.rows.length
      ) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Breakdown not found"
        });
      }


      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         IN_PROGRESS BREAKDOWN GUARD
      ===================== */

      if (
        !["IN_PROGRESS", "CLOSED"].includes(
          String(breakdown.status || "").trim().toUpperCase()
        )
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Completed Corrective Task requires an IN_PROGRESS or CLOSED Breakdown"
        });
      }


      /* =====================
         BREAKDOWN START GUARD
      ===================== */

      if (!breakdown.started_at) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Breakdown has no start time"
        });
      }


      const startedAt =
        new Date(
          breakdown.started_at
        );


      if (
        executedAt < startedAt
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Actual completion time cannot be earlier than Breakdown start"
        });
      }


      /* =====================
         VERIFY TECHNICIAN
      ===================== */

      const technicianResult =
        await client.query(
          `
            SELECT
              id,
              name
            FROM technicians
            WHERE id = $1
              AND active = true
            LIMIT 1
          `,
          [technicianId]
        );


      if (
        !technicianResult.rows.length
      ) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Active Technician not found"
        });
      }


      const technician =
        technicianResult.rows[0];


      /* =====================
         CREATE COMPLETED TASK
      ===================== */

      const taskResult =
        await client.query(
          `
            INSERT INTO maintenance_tasks (
              asset_id,
              task,
              section,
              unit,
              type,
              impact,
              status,
              due_date,
              frequency_hours,
              duration_min,
              notes,
              is_planned,
              breakdown_id,
              scheduled_maintenance_id,
              completed_by,
              completed_at
            )

            VALUES (
              $1,
              $2,
              $3,
              $4,
              'Restoration',
              $5,
              'Done',
              NULL,
              0,
              NULL,
              $6,
              true,
              $7,
              NULL,
              $8,
              $9
            )

            RETURNING *
          `,
          [
            breakdown.asset_id,
            taskName,

            String(
              section || ""
            ).trim() || null,

            String(
              unit || ""
            ).trim() || null,

            resolvedImpact,

            String(
              notes || ""
            ).trim() || null,

            breakdownId,

            technician.name,

            executedAt
          ]
        );


      const completedTask =
        taskResult.rows[0];


      /* =====================
         CREATE EXECUTION
      ===================== */

      const executionResult =
        await client.query(
          `
            INSERT INTO task_executions (
              task_id,
              asset_id,
              executed_by,
              technician_id,
              prev_due_date,
              executed_at,
              duration_minutes,
              notes
            )

            VALUES (
              $1,
              $2,
              $3,
              $4,
              NULL,
              $5,
              $6,
              $7
            )

            RETURNING *
          `,
          [
            completedTask.id,
            breakdown.asset_id,
            technician.name,
            technician.id,
            executedAt,
            actualDuration,

            String(
              notes || ""
            ).trim() || null
          ]
        );


      /* =====================
         COMMIT
      ===================== */

      await client.query("COMMIT");


      return res.status(201).json({

        success: true,

        message:
          "Completed Corrective Task recorded successfully",

        breakdown_id:
          breakdownId,

        task:
          completedTask,

        execution:
          executionResult.rows[0]

      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}


      console.error(
        "COMPLETED BREAKDOWN TASK ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to record completed Corrective Task"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   GET RESTORATION TASKS
   GET /breakdowns/:id/tasks

   Returns all Restoration Tasks linked to one Breakdown.

   IMPORTANT:
   - Reads from maintenance_tasks
   - Uses breakdown_id as the relationship
   - Does NOT read legacy breakdown tasks
   - Does NOT create executions
   - Does NOT change Breakdown status
========================================================= */

app.get("/breakdowns/:id/tasks", async (req, res) => {

  try {

    const breakdownId = Number(req.params.id);


    /* =====================
       VALIDATE BREAKDOWN ID
    ===================== */

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid breakdown id"
      });
    }


    /* =====================
       VERIFY BREAKDOWN EXISTS
    ===================== */

    const breakdownResult = await pool.query(
      `
      SELECT
        id,
        asset_id,
        status
      FROM breakdowns
      WHERE id = $1
      LIMIT 1
      `,
      [breakdownId]
    );


    if (breakdownResult.rows.length === 0) {
      return res.status(404).json({
        error: "Breakdown not found"
      });
    }


    /* =====================
       LOAD RESTORATION TASKS
    ===================== */

    const result = await pool.query(
      `
    SELECT
      t.id,
      t.asset_id,
      t.task,
      t.section,
      t.unit,
      t.type,
      t.impact,
      t.status,
      t.due_date,
      t.frequency_hours,
      t.duration_min,
      t.notes,
      t.is_planned,
      t.breakdown_id,

      e.id AS execution_id,
      e.executed_at AS completed_at,
      e.executed_by AS completed_by,
      e.duration_minutes AS actual_duration_min,

      COALESCE(
        att.attachment_count,
        0
      ) AS attachment_count,

      a.model AS asset_model,
      a.serial_number AS asset_serial,
      a.line_id,

      l.name AS line_name

    FROM maintenance_tasks t

    JOIN assets a
      ON a.id = t.asset_id

    LEFT JOIN lines l
      ON l.id = a.line_id

    LEFT JOIN LATERAL (

      SELECT
        te.id,
        te.executed_at,
        te.executed_by,
        te.duration_minutes

      FROM task_executions te

      WHERE te.task_id = t.id

      ORDER BY
        te.executed_at DESC,
        te.id DESC

      LIMIT 1

    ) e ON TRUE

    LEFT JOIN LATERAL (

      SELECT
        COUNT(*)::int AS attachment_count

      FROM attachments

      WHERE
        entity_type = 'TASK'
        AND entity_id = t.id

    ) att ON TRUE

      WHERE t.breakdown_id = $1
      AND t.deleted_at IS NULL

      ORDER BY
        CASE
          WHEN UPPER(TRIM(COALESCE(t.status, ''))) = 'OVERDUE'
            THEN 1

          WHEN UPPER(TRIM(COALESCE(t.status, ''))) = 'PLANNED'
            THEN 2

          WHEN UPPER(TRIM(COALESCE(t.status, ''))) = 'DONE'
            THEN 3

          ELSE 4
        END,

        t.due_date ASC NULLS LAST,

        t.id ASC
      `,
      [breakdownId]
    );


    /* =====================
       RESPONSE
    ===================== */

    return res.json({
      breakdown_id: breakdownId,
      tasks: result.rows
    });

  } catch (err) {

    console.error(
      "GET /breakdowns/:id/tasks error:",
      err
    );

    return res.status(500).json({
      error: "Failed to load restoration tasks"
    });

  }

});

/* =========================================================
   LINK EXISTING COMPLETED TASK
   POST /breakdowns/:id/link-existing-task

   Admin-only retrospective assignment of an existing
   completed maintenance task to a CLOSED Breakdown.

   The selected task must:
   - Belong to the same asset as the Breakdown.
   - Not be linked to another Breakdown.
   - Not be soft-deleted.
   - Be completed and belong to the planned-task model.
   - Not be Preventive or recurring.
   - Have exactly ONE execution.
   - Have its actual execution completion time within
     the Breakdown started_at → closed_at window.

   IMPORTANT:
   - Validates eligibility again at the time of linking.
   - Updates only the task's breakdown_id and updated_at.
   - Does NOT create another task or execution.
   - Does NOT modify task completion details or duration.
   - Does NOT reopen the Breakdown.
   - Does NOT modify Breakdown status, diagnosis or downtime.
   - Does NOT modify Machine State history.
   - Existing task completion and Undo routes remain unchanged.
========================================================= */

app.post("/breakdowns/:id/link-existing-task", async (req, res) => {

    /* =====================
       ADMIN CHECK
    ===================== */

    const role =
      String(
        req.headers["x-cmms-role"] || ""
      ).trim().toLowerCase();

    if (role !== "admin") {
      return res.status(403).json({
        error: "Admin only"
      });
    }


    /* =====================
       VALIDATE IDs
    ===================== */

    const breakdownId =
      Number(req.params.id);

    const taskId =
      Number(req.body?.task_id);

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0 ||
      !Number.isInteger(taskId) ||
      taskId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid Breakdown or Task ID"
      });
    }


    const client =
      await pool.connect();

    try {

      await client.query("BEGIN");


      /* =====================
         LOAD + LOCK BREAKDOWN
      ===================== */

      const breakdownResult =
        await client.query(
          `
          SELECT
            id,
            asset_id,
            status,
            started_at,
            closed_at
          FROM breakdowns
          WHERE id = $1
          FOR UPDATE
          `,
          [breakdownId]
        );

      if (!breakdownResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Breakdown not found"
        });
      }

      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         CLOSED BREAKDOWN GUARD
      ===================== */

      if (
        String(
          breakdown.status || ""
        ).toUpperCase() !== "CLOSED" ||
        !breakdown.closed_at
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Task assignment requires a CLOSED Breakdown"
        });
      }


      /* =====================
         LOAD + LOCK TASK
      ===================== */

      const taskResult =
        await client.query(
          `
          SELECT *
          FROM maintenance_tasks
          WHERE id = $1
          FOR UPDATE
          `,
          [taskId]
        );

      if (!taskResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Task not found"
        });
      }

      const task =
        taskResult.rows[0];


      /* =====================
         TASK ELIGIBILITY

         Match the rules used by the
         assignable-tasks candidate endpoint.
      ===================== */

      const isEligibleTask =
        Number(task.asset_id) ===
          Number(breakdown.asset_id) &&

        task.breakdown_id == null &&

        task.deleted_at == null &&

        String(
          task.status || ""
        ).toLowerCase() === "done" &&

        task.is_planned === true &&

        Number(
          task.frequency_hours ?? 0
        ) === 0 &&

        !String(
          task.type || ""
        ).toLowerCase().startsWith(
          "preventive"
        );

      if (!isEligibleTask) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Task is not eligible for this Breakdown"
        });
      }


      /* =====================
         VERIFY EXECUTION

         Exactly ONE execution is required.

         Use the actual execution timestamp,
         not task.created_at or task.due_date.
      ===================== */

      const executionResult =
        await client.query(
          `
          SELECT
            id,
            executed_at
          FROM task_executions
          WHERE task_id = $1
          ORDER BY id
          `,
          [taskId]
        );

      if (executionResult.rows.length !== 1) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Task must have exactly one execution"
        });
      }

      const executedAt =
        new Date(
          executionResult.rows[0].executed_at
        ).getTime();

      const startedAt =
        new Date(
          breakdown.started_at
        ).getTime();

      const closedAt =
        new Date(
          breakdown.closed_at
        ).getTime();


      /* =====================
         INCIDENT WINDOW VALIDATION

         Actual execution completion must
         belong to the Breakdown period.

         Historical data entry may happen
         later; created_at is not restricted.
      ===================== */

      if (
        !Number.isFinite(executedAt) ||
        !Number.isFinite(startedAt) ||
        !Number.isFinite(closedAt) ||
        executedAt < startedAt ||
        executedAt > closedAt
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Task execution time is outside the Breakdown period"
        });
      }

      /* =====================
        LINK EXISTING TASK

        The selected completed task becomes
        Restoration work for this Breakdown.

        Update:
        - breakdown_id = selected Breakdown
        - type = Restoration

        Preserve:
        - Original task description
        - Completed status
        - Technician
        - Completion date/time
        - Actual execution duration
        - Existing execution history

        IMPORTANT:
        - Does NOT reopen the Breakdown.
        - Does NOT modify Breakdown downtime.
        - Does NOT create another execution.
      ===================== */

      const linkResult =
        await client.query(
          `
          UPDATE maintenance_tasks
          SET
            breakdown_id = $1,
            type = 'Restoration',
            updated_at = NOW()
          WHERE id = $2
            AND breakdown_id IS NULL
          RETURNING *
          `,
          [
            breakdownId,
            taskId
          ]
        );

      if (!linkResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Task is no longer available for assignment"
        });
      }


      /* =====================
         COMMIT
      ===================== */

      await client.query("COMMIT");


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        success: true,

        message:
          "Existing task linked to Breakdown successfully",

        breakdown_id:
          breakdownId,

        task:
          linkResult.rows[0]

      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}

      console.error(
        "LINK EXISTING TASK ERROR:",
        err
      );

      return res.status(500).json({
        error:
          "Failed to link existing task"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   GET ASSIGNABLE EXISTING TASKS
   GET /breakdowns/:id/assignable-tasks

   Admin-only candidate list for linking existing
   completed maintenance work to a CLOSED Breakdown.

   A candidate task must:
   - Belong to the same asset as the Breakdown.
   - Be completed and not soft-deleted.
   - Have no existing breakdown_id.
   - Not be Preventive or recurring.
   - Belong to the planned-task completion model.
   - Have exactly ONE execution.
   - Have its REAL execution completion time within
     the Breakdown started_at → closed_at window.

   IMPORTANT:
   - Task created_at is NOT used for time validation.
   - The task may have been entered into CMMS later.
   - The Breakdown is NOT reopened or modified.
   - This endpoint only RETURNS eligible candidates.
   - All conditions must be checked again by the
     future assignment endpoint before linking.
========================================================= */

app.get("/breakdowns/:id/assignable-tasks", async (req, res) => {

    /* =====================
       ADMIN CHECK
    ===================== */

    const role =
      String(
        req.headers["x-cmms-role"] || ""
      )
        .trim()
        .toLowerCase();

    if (role !== "admin") {

      return res.status(403).json({
        error: "Admin only"
      });

    }


    /* =====================
       VALIDATE BREAKDOWN ID
    ===================== */

    const breakdownId =
      Number(req.params.id);

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {

      return res.status(400).json({
        error: "Invalid Breakdown ID"
      });

    }


    try {

      /* =====================
         LOAD BREAKDOWN
      ===================== */

      const breakdownResult =
        await pool.query(
          `
          SELECT
            id,
            asset_id,
            status,
            started_at,
            closed_at
          FROM breakdowns
          WHERE id = $1
          LIMIT 1
          `,
          [breakdownId]
        );

      if (!breakdownResult.rows.length) {

        return res.status(404).json({
          error: "Breakdown not found"
        });

      }

      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         CLOSED BREAKDOWN GUARD
      ===================== */

      if (
        String(
          breakdown.status || ""
        ).toUpperCase() !== "CLOSED" ||
        !breakdown.closed_at
      ) {

        return res.status(409).json({
          error:
            "Task assignment requires a CLOSED Breakdown"
        });

      }


      /* =====================================================
         LOAD ELIGIBLE EXISTING TASKS

         The execution timestamp, NOT the task creation
         timestamp, determines whether the actual work
         belongs to the Breakdown incident window.

         Exactly one execution is required to avoid
         linking an entire recurring execution history
         to a single Breakdown.
      ===================================================== */

      const result =
        await pool.query(
          `
          SELECT
            t.id,
            t.asset_id,
            t.task,
            t.section,
            t.unit,
            t.type,
            t.status,
            t.completed_by,
            t.completed_at,

            e.id AS execution_id,
            e.executed_by,
            e.technician_id,
            e.executed_at,
            e.duration_minutes

          FROM maintenance_tasks t

          JOIN task_executions e
            ON e.task_id = t.id

          WHERE t.asset_id = $1

            AND t.breakdown_id IS NULL

            AND t.deleted_at IS NULL

            AND LOWER(t.status) = 'done'

            AND t.is_planned IS TRUE

            AND COALESCE(
              t.frequency_hours,
              0
            ) = 0

            AND COALESCE(
              LOWER(t.type),
              ''
            ) NOT LIKE 'preventive%'

            AND e.executed_at >= $2::timestamptz

            AND e.executed_at <= $3::timestamptz

            AND NOT EXISTS (
              SELECT 1
              FROM task_executions e2
              WHERE e2.task_id = t.id
                AND e2.id <> e.id
            )

          ORDER BY
            e.executed_at DESC,
            t.id DESC
          `,
          [
            breakdown.asset_id,
            breakdown.started_at,
            breakdown.closed_at
          ]
        );


      /* =====================
         RESPONSE

         No database changes.
      ===================== */

      return res.json({

        breakdown_id:
          breakdown.id,

        asset_id:
          breakdown.asset_id,

        started_at:
          breakdown.started_at,

        closed_at:
          breakdown.closed_at,

        tasks:
          result.rows

      });


    } catch (err) {

      console.error(
        "GET /breakdowns/:id/assignable-tasks ERROR:",
        err
      );

      return res.status(500).json({
        error:
          "Failed to load assignable tasks"
      });

    }

  }
);

/* =========================================================
   CREATE NEW & COMPLETE HISTORICAL RESTORATION
   POST /breakdowns/:id/historical-restoration

   Admin-only retrospective recording of maintenance
   work that was performed during a CLOSED Breakdown
   but was not previously entered into CMMS.

   Creates, in ONE database transaction:
   - A completed maintenance task linked to the Breakdown.
   - Its actual historical task execution.

   RULES:
   - Breakdown must be CLOSED.
   - Task belongs to the Breakdown asset.
   - Task type = Restoration.
   - Task status = Done.
   - Actual completion time must be within the
     Breakdown started_at → closed_at interval.
   - Actual duration is stored in task_executions.

   IMPORTANT:
   - Does NOT reopen or update the Breakdown.
   - Does NOT change Machine State or downtime.
   - Does NOT modify existing tasks or executions.
   - Does NOT change normal Restoration or Undo flows.
========================================================= */

app.post("/breakdowns/:id/historical-restoration", async (req, res) => {

    /* =====================
       ADMIN CHECK
    ===================== */

    const role =
      String(
        req.headers["x-cmms-role"] || ""
      ).trim().toLowerCase();

    if (role !== "admin") {
      return res.status(403).json({
        error: "Admin only"
      });
    }


    /* =====================
       READ INPUT
    ===================== */

    const breakdownId =
      Number(req.params.id);

    const {
      task,
      section,
      unit,
      technician_id,
      executed_at,
      actual_duration_min,
      notes
    } = req.body || {};


    /* =====================
       VALIDATE REQUIRED VALUES
    ===================== */

    if (
      !Number.isInteger(breakdownId) ||
      breakdownId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid Breakdown ID"
      });
    }

    const taskName =
      String(task || "").trim();

    if (!taskName) {
      return res.status(400).json({
        error: "Restoration Task is required"
      });
    }

    const technicianId =
      Number(technician_id);

    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {
      return res.status(400).json({
        error: "Technician is required"
      });
    }


    /* =====================
       VALIDATE ACTUAL COMPLETION TIME

       The frontend sends an ISO timestamp
       representing the real local completion time.
    ===================== */

    if (!executed_at) {
      return res.status(400).json({
        error: "Actual completion time is required"
      });
    }

    const executedAt =
      new Date(executed_at);

    if (
      Number.isNaN(executedAt.getTime()) ||
      executedAt.getTime() > Date.now()
    ) {
      return res.status(400).json({
        error: "Invalid actual completion time"
      });
    }


    /* =====================
       VALIDATE ACTUAL DURATION
    ===================== */

    if (
      actual_duration_min === null ||
      actual_duration_min === undefined ||
      actual_duration_min === ""
    ) {
      return res.status(400).json({
        error: "Actual Duration is required"
      });
    }

    const actualDuration =
      Number(actual_duration_min);

    if (
      !Number.isInteger(actualDuration) ||
      actualDuration < 0
    ) {
      return res.status(400).json({
        error: "Actual Duration must be a non-negative integer"
      });
    }


    const client =
      await pool.connect();

    try {

      await client.query("BEGIN");


      /* =====================
         LOAD + LOCK BREAKDOWN
      ===================== */

      const breakdownResult =
        await client.query(
          `
          SELECT
            id,
            asset_id,
            status,
            started_at,
            closed_at
          FROM breakdowns
          WHERE id = $1
          FOR UPDATE
          `,
          [breakdownId]
        );

      if (!breakdownResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Breakdown not found"
        });
      }

      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         CLOSED BREAKDOWN GUARD
      ===================== */

      if (
        String(breakdown.status).toUpperCase() !== "CLOSED" ||
        !breakdown.closed_at
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error: "Historical Restoration requires a CLOSED Breakdown"
        });
      }


      /* =====================
         INCIDENT TIME WINDOW

         The actual completion time must fall
         within the original Breakdown period.

         The date when the Admin enters the
         record is NOT restricted.
      ===================== */

      const startedAt =
        new Date(breakdown.started_at);

      const closedAt =
        new Date(breakdown.closed_at);

      if (
        executedAt < startedAt ||
        executedAt > closedAt
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Actual completion time is outside the Breakdown period"
        });
      }


      /* =====================
         VERIFY TECHNICIAN

         Historical work may belong to a
         technician who is no longer active.
      ===================== */

      const technicianResult =
        await client.query(
          `
          SELECT id, name
          FROM technicians
          WHERE id = $1
          LIMIT 1
          `,
          [technicianId]
        );

      if (!technicianResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Technician not found"
        });
      }

      const technician =
        technicianResult.rows[0];


      /* =====================
         CREATE COMPLETED RESTORATION TASK

         The work has already been performed.

         No Planned task is left behind.
         No estimated duration is invented.
      ===================== */

      const taskResult =
        await client.query(
          `
          INSERT INTO maintenance_tasks (
            asset_id,
            task,
            section,
            unit,
            type,
            impact,
            status,
            due_date,
            frequency_hours,
            duration_min,
            notes,
            is_planned,
            breakdown_id,
            completed_by,
            completed_at
          )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            'Restoration',
            'normal',
            'Done',
            NULL,
            0,
            NULL,
            $5,
            true,
            $6,
            $7,
            $8
          )
          RETURNING *
          `,
          [
            breakdown.asset_id,
            taskName,
            String(section || "").trim() || null,
            String(unit || "").trim() || null,
            String(notes || "").trim() || null,
            breakdownId,
            technician.name,
            executedAt
          ]
        );

      const restorationTask =
        taskResult.rows[0];


      /* =====================
         RECORD ACTUAL EXECUTION

         Preserve the real historical
         completion time and service duration.
      ===================== */

      const executionResult =
        await client.query(
          `
          INSERT INTO task_executions (
            task_id,
            asset_id,
            executed_by,
            technician_id,
            prev_due_date,
            executed_at,
            duration_minutes,
            notes
          )
          VALUES (
            $1, $2, $3, $4,
            NULL, $5, $6, $7
          )
          RETURNING *
          `,
          [
            restorationTask.id,
            breakdown.asset_id,
            technician.name,
            technician.id,
            executedAt,
            actualDuration,
            String(notes || "").trim() || null
          ]
        );


      /* =====================
         COMMIT BOTH RECORDS
      ===================== */

      await client.query("COMMIT");

      return res.status(201).json({

        success: true,

        message:
          "Historical Restoration recorded successfully",

        breakdown_id:
          breakdownId,

        task:
          restorationTask,

        execution:
          executionResult.rows[0]

      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}

      console.error(
        "HISTORICAL RESTORATION ERROR:",
        err
      );

      return res.status(500).json({
        error: "Failed to record Historical Restoration"
      });

    } finally {

      client.release();

    }

  }
);

/* =========================================================
   DELETE BREAKDOWN — ADMIN ONLY
   DELETE /breakdowns/:id

   HARD DELETE for WRONG / ACCIDENTAL BD ENTRY ONLY.

   Deletes:
   1. task_executions linked to Breakdown tasks
   2. ALL maintenance_tasks linked to Breakdown
   3. Breakdown itself

   breakdown_state_history is removed automatically
   by FK ON DELETE CASCADE.

   IMPORTANT:
   - Historical data is permanently changed
   - Open AND completed Restoration Tasks are deleted
   - This action cannot be undone
========================================================= */

app.delete("/breakdowns/:id", requireAdmin, async (req, res) => {

    const client =
      await pool.connect();


    try {

      const breakdownId =
        Number(req.params.id);


      /* =====================
         VALIDATE ID
      ===================== */

      if (
        !Number.isInteger(breakdownId) ||
        breakdownId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid breakdown id"
        });

      }


      await client.query("BEGIN");


      /* =====================
         LOCK + VERIFY BD
      ===================== */

      const breakdownResult =
        await client.query(
          `
          SELECT
            id,
            asset_id,
            status,
            started_at
          FROM breakdowns
          WHERE id = $1
          FOR UPDATE
          `,
          [breakdownId]
        );


      if (
        breakdownResult.rows.length === 0
      ) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Breakdown not found"
        });

      }


      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         DELETE EXECUTIONS

         Only executions belonging
         to tasks linked to this BD.
      ===================== */

      const executionsResult =
        await client.query(
          `
          DELETE FROM task_executions

          WHERE task_id IN (

            SELECT id

            FROM maintenance_tasks

            WHERE breakdown_id = $1

          )

          RETURNING id
          `,
          [breakdownId]
        );


      /* =====================
         DELETE ALL BD TASKS

         Includes:
         - Planned/open
         - Done
         - Deleted/soft-deleted

         Relationship is strictly:
         breakdown_id = requested BD
      ===================== */

      const tasksResult =
        await client.query(
          `
          DELETE FROM maintenance_tasks

          WHERE breakdown_id = $1

          RETURNING id
          `,
          [breakdownId]
        );


      /* =====================
         DELETE BREAKDOWN

         breakdown_state_history
         will CASCADE automatically.
      ===================== */

      const deleteBreakdownResult =
        await client.query(
          `
          DELETE FROM breakdowns

          WHERE id = $1

          RETURNING id
          `,
          [breakdownId]
        );


      if (
        deleteBreakdownResult.rowCount !== 1
      ) {

        throw new Error(
          "Breakdown could not be deleted"
        );

      }


      await client.query("COMMIT");


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        success: true,

        breakdown_id:
          breakdownId,

        deleted: {

          breakdowns: 1,

          tasks:
            tasksResult.rowCount,

          executions:
            executionsResult.rowCount

        },

        breakdown: {

          id:
            breakdown.id,

          asset_id:
            breakdown.asset_id,

          status:
            breakdown.status

        }

      });


    } catch (err) {

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {}


      console.error(
        "DELETE /breakdowns/:id error:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to permanently delete Breakdown"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   GET SCHEDULED MAINTENANCE

   Returns Scheduled Maintenance incidents.

   READ-ONLY:
   - Uses the independent scheduled_maintenance table.
   - Includes Asset and Line information.
   - Does NOT read or modify Breakdown records.
   - Does NOT calculate Breakdown downtime.
   - Does NOT create or modify Tasks.
========================================================= */

app.get("/scheduled-maintenance", async (req, res) => {

  try {

    const result = await pool.query(
      `
      SELECT
        sm.id,
        sm.asset_id,
        sm.title,
        sm.description,
        sm.status,

        sm.scheduled_start_at,
        sm.scheduled_end_at,

        sm.actual_started_at,
        sm.actual_closed_at,

        sm.created_at,
        sm.updated_at,

        a.model AS asset_model,
        a.serial_number AS asset_serial,
        a.line_id,

        l.name AS line_name

      FROM scheduled_maintenance sm

      JOIN assets a
        ON a.id = sm.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id

      ORDER BY
        CASE sm.status
          WHEN 'IN_PROGRESS' THEN 1
          WHEN 'PLANNED' THEN 2
          WHEN 'CLOSED' THEN 3
          ELSE 4
        END,

        sm.scheduled_start_at ASC NULLS LAST,

        sm.id DESC
      `
    );

    return res.json(
      result.rows
    );

  } catch (err) {

    console.error(
      "GET /scheduled-maintenance error:",
      err
    );

    return res.status(500).json({
      error:
        "Failed to load Scheduled Maintenance"
    });

  }

});

/* =========================================================
   GET SCHEDULED MAINTENANCE DETAIL
   GET /scheduled-maintenance/:id

   READ-ONLY:
   - Loads one Scheduled Maintenance incident.
   - Includes its Asset and Line information.
   - Does NOT load or modify Breakdown records.
   - Does NOT create or modify Tasks.
   - Does NOT calculate downtime.
========================================================= */

app.get("/scheduled-maintenance/:id", async (req, res) => {

  try {

    /* =====================
       VALIDATE SM ID
    ===================== */

    const smId = Number(req.params.id);

    if (
      !Number.isInteger(smId) ||
      smId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid Scheduled Maintenance ID"
      });
    }


    /* =====================
       LOAD SM DETAIL
    ===================== */

    const result = await pool.query(
      `
      SELECT
        sm.id,
        sm.asset_id,
        sm.title,
        sm.description,
        sm.status,

        sm.scheduled_start_at,
        sm.scheduled_end_at,

        sm.actual_started_at,
        sm.actual_closed_at,

        sm.created_at,
        sm.updated_at,

        a.model AS asset_model,
        a.serial_number AS asset_serial,
        a.line_id,

        l.name AS line_name

      FROM scheduled_maintenance sm

      JOIN assets a
        ON a.id = sm.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id

      WHERE sm.id = $1

      LIMIT 1
      `,
      [smId]
    );


    /* =====================
       NOT FOUND
    ===================== */

    if (!result.rows.length) {
      return res.status(404).json({
        error: "Scheduled Maintenance not found"
      });
    }


    /* =====================
       RESPONSE
    ===================== */

    return res.json({
      scheduled_maintenance: result.rows[0]
    });


  } catch (err) {

    console.error(
      "GET /scheduled-maintenance/:id error:",
      err
    );

    return res.status(500).json({
      error: "Failed to load Scheduled Maintenance detail"
    });

  }

});

/* =========================================================
   CREATE SCHEDULED MAINTENANCE
   POST /scheduled-maintenance

   Creates the central Scheduled Maintenance incident.

   IMPORTANT:
   - Independent from Breakdown incidents.
   - Asset is required.
   - Title is required.
   - Scheduled dates are optional because the maintenance
     window may not have been agreed with Production yet.
   - Status starts as PLANNED.

   This route does NOT:
   - Create maintenance tasks or task executions.
   - Create Machine State or downtime records.
   - Modify existing Breakdowns or Tasks.
   - Start or close the maintenance incident.
========================================================= */

app.post("/scheduled-maintenance", async (req, res) => {

  try {

    const {
      asset_id,
      title,
      description,
      scheduled_start_at,
      scheduled_end_at
    } = req.body || {};


    /* =====================
       VALIDATE ASSET ID
    ===================== */

    const assetId = Number(asset_id);

    if (
      !Number.isInteger(assetId) ||
      assetId <= 0
    ) {
      return res.status(400).json({
        error: "Asset is required"
      });
    }


    /* =====================
       VALIDATE TITLE
    ===================== */

    const resolvedTitle =
      String(title ?? "").trim();

    if (!resolvedTitle) {
      return res.status(400).json({
        error: "Scheduled Maintenance title is required"
      });
    }


    /* =====================
       VALIDATE SCHEDULED DATES

       Dates are optional.

       When provided, they must be valid ISO 8601
       date/time values with an explicit timezone.

       Scheduled dates do NOT represent actual
       machine shutdown or maintenance start.
    ===================== */

    const parseScheduledDate = value => {

      if (
        value === undefined ||
        value === null ||
        value === ""
      ) {
        return null;
      }

      if (
        typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
      ) {
        return "INVALID";
      }

      const date = new Date(value);

      return Number.isNaN(date.getTime())
        ? "INVALID"
        : date;
    };


    const scheduledStart =
      parseScheduledDate(scheduled_start_at);

    const scheduledEnd =
      parseScheduledDate(scheduled_end_at);


    if (
      scheduledStart === "INVALID" ||
      scheduledEnd === "INVALID"
    ) {
      return res.status(400).json({
        error: "Invalid scheduled date/time"
      });
    }


    if (
      scheduledStart &&
      scheduledEnd &&
      scheduledEnd < scheduledStart
    ) {
      return res.status(400).json({
        error:
          "Scheduled end cannot be earlier than scheduled start"
      });
    }


    /* =====================
       VERIFY ASSET
    ===================== */

    const assetResult = await pool.query(
      `
      SELECT id
      FROM assets
      WHERE id = $1 AND active
      LIMIT 1
      `,
      [assetId]
    );

    if (assetResult.rows.length === 0) {
      return res.status(404).json({
        error: "Asset not found"
      });
    }


    /* =====================
       CREATE SM INCIDENT

       Single INSERT:
       - status = PLANNED
       - actual start/end remain NULL
       - no Breakdown or Task is created
    ===================== */

    const result = await pool.query(
      `
      INSERT INTO scheduled_maintenance (
        asset_id,
        title,
        description,
        status,
        scheduled_start_at,
        scheduled_end_at
      )

      SELECT
        id,
        $2,
        $3,
        'PLANNED',
        $4,
        $5
      FROM assets WHERE id=$1 AND active FOR SHARE

      RETURNING *
      `,
      [
        assetId,
        resolvedTitle,
        String(description ?? "").trim() || null,
        scheduledStart,
        scheduledEnd
      ]
    );
    if (!result.rowCount) return res.status(409).json({ error: "Inactive asset" });


    /* =====================
       RESPONSE
    ===================== */

    return res.status(201).json({

      message:
        "Scheduled Maintenance created successfully",

      scheduled_maintenance:
        result.rows[0]

    });


  } catch (err) {

    console.error(
      "POST /scheduled-maintenance error:",
      err
    );

    return res.status(500).json({
      error: "Failed to create Scheduled Maintenance"
    });

  }

});

/* =========================================================
   CREATE SCHEDULED MAINTENANCE FROM SET

   POST /scheduled-maintenance/from-set

   Creates, in ONE database transaction:

   1. New Scheduled Maintenance incident
   2. All selected Planned Tasks
   3. Planned timeline for every Task

   TASK TIMELINE:
   - planned_start_at = planned Task start
   - due_date         = planned Task end
   - duration_min     = estimated duration

   SAFETY:
   - Target Asset must exist.
   - Source SM must exist.
   - Source SM Asset model must match Target Asset model.
   - At least one Task is required.
   - Duplicate Tasks inside the submitted Set are rejected.
   - Any error rolls back the ENTIRE creation.

   IMPORTANT:
   - Existing Empty SM flow is NOT modified.
   - Existing Breakdown flow is NOT modified.
   - No Task execution is created.
   - New SM starts as PLANNED.
========================================================= */

app.post( "/scheduled-maintenance/from-set", async (req, res) => {

    /* =====================
       READ INPUT
    ===================== */

    const {
      asset_id,
      source_sm_id,
      title,
      description,
      scheduled_start_at,
      scheduled_end_at,
      tasks
    } = req.body || {};


    /* =====================
       VALIDATE IDS
    ===================== */

    const assetId =
      Number(asset_id);


    const sourceSmId =
      Number(source_sm_id);


    if (
      !Number.isInteger(assetId) ||
      assetId <= 0
    ) {

      return res.status(400).json({
        error:
          "Target Asset is required."
      });

    }


    if (
      !Number.isInteger(sourceSmId) ||
      sourceSmId <= 0
    ) {

      return res.status(400).json({
        error:
          "Source Scheduled Maintenance is required."
      });

    }


    /* =====================
       VALIDATE TITLE
    ===================== */

    const resolvedTitle =
      String(
        title ?? ""
      ).trim();


    if (!resolvedTitle) {

      return res.status(400).json({
        error:
          "Scheduled Maintenance title is required."
      });

    }


    /* =====================
       DATE PARSER

       Require explicit timezone because
       PostgreSQL stores TIMESTAMPTZ values.
    ===================== */

    const parseDateWithTimezone =
      value => {

        if (
          typeof value !== "string" ||
          !value.trim()
        ) {
          return null;
        }


        const cleanValue =
          value.trim();


        if (
          !/(Z|[+-]\d{2}:\d{2})$/i.test(
            cleanValue
          )
        ) {
          return "INVALID";
        }


        const date =
          new Date(
            cleanValue
          );


        return Number.isNaN(
          date.getTime()
        )
          ? "INVALID"
          : date;

      };


    /* =====================
       VALIDATE SM DATES
    ===================== */

    const scheduledStart =
      parseDateWithTimezone(
        scheduled_start_at
      );


    const scheduledEnd =
      parseDateWithTimezone(
        scheduled_end_at
      );


    if (
      scheduledStart === "INVALID" ||
      scheduledEnd === "INVALID" ||
      !scheduledStart ||
      !scheduledEnd
    ) {

      return res.status(400).json({
        error:
          "Valid Scheduled Start and Scheduled End are required."
      });

    }


    if (
      scheduledEnd <=
      scheduledStart
    ) {

      return res.status(400).json({
        error:
          "Scheduled End must be later than Scheduled Start."
      });

    }


    /* =====================
       VALIDATE TASK ARRAY
    ===================== */

    if (
      !Array.isArray(tasks) ||
      tasks.length === 0
    ) {

      return res.status(400).json({
        error:
          "At least one Maintenance Task is required."
      });

    }


    /* =====================================================
       NORMALIZE + VALIDATE TASKS
    ===================================================== */

    const normalizedTasks =
      [];


    const duplicateKeys =
      new Set();


    for (
      let index = 0;
      index < tasks.length;
      index += 1
    ) {

      const task =
        tasks[index] || {};


      /* =====================
         TASK NAME
      ===================== */

      const taskName =
        String(
          task.task ?? ""
        ).trim();


      if (!taskName) {

        return res.status(400).json({
          error:
            `Task ${index + 1} has no Task description.`
        });

      }


      /* =====================
         ESTIMATED DURATION
      ===================== */

      const durationMin =
        Number(
          task.duration_min
        );


      if (
        !Number.isFinite(
          durationMin
        ) ||
        durationMin < 0
      ) {

        return res.status(400).json({
          error:
            `Invalid estimated duration for Task: ${taskName}`
        });

      }


      /* =====================
         PLANNED START / END
      ===================== */

      const plannedStart =
        parseDateWithTimezone(
          task.planned_start_at
        );


      const plannedEnd =
        parseDateWithTimezone(
          task.planned_end_at
        );


      if (
        plannedStart === "INVALID" ||
        plannedEnd === "INVALID" ||
        !plannedStart ||
        !plannedEnd
      ) {

        return res.status(400).json({
          error:
            `Invalid planned timeline for Task: ${taskName}`
        });

      }


      if (
        plannedEnd <
        plannedStart
      ) {

        return res.status(400).json({
          error:
            `Planned End cannot be earlier than Planned Start for Task: ${taskName}`
        });

      }


      /* =====================
         TASK MUST REMAIN
         INSIDE SM WINDOW
      ===================== */

      if (
        plannedStart <
          scheduledStart ||
        plannedEnd >
          scheduledEnd
      ) {

        return res.status(400).json({
          error:
            `Task "${taskName}" is outside the Scheduled Maintenance window.`
        });

      }


      /* =====================
         IMPACT
      ===================== */

      const resolvedImpact =
        String(
          task.impact ||
          "normal"
        )
          .trim()
          .toLowerCase();


      const validImpacts = [
        "normal",
        "safety",
        "quality",
        "safety_quality"
      ];


      if (
        !validImpacts.includes(
          resolvedImpact
        )
      ) {

        return res.status(400).json({
          error:
            `Invalid impact for Task: ${taskName}`
        });

      }


      /* =================================================
         DUPLICATE INSIDE SET

         Identity:
         section + unit + task + type

         Type is always Planned for SM Tasks.

         This does NOT prevent the same real Task
         from appearing in another SM incident.
      ================================================= */

      const section =
        String(
          task.section ?? ""
        ).trim();


      const unit =
        String(
          task.unit ?? ""
        ).trim();


      const duplicateKey =
        [
          section.toLowerCase(),
          unit.toLowerCase(),
          taskName.toLowerCase(),
          "planned"
        ].join("||");


      if (
        duplicateKeys.has(
          duplicateKey
        )
      ) {

        return res.status(409).json({
          error:
            `Duplicate Task inside Maintenance Set: ${taskName}`
        });

      }


      duplicateKeys.add(
        duplicateKey
      );


      /* =====================
         NORMALIZED TASK
      ===================== */

      normalizedTasks.push({

        task:
          taskName,

        section:
          section || null,

        unit:
          unit || null,

        impact:
          resolvedImpact,

        duration_min:
          Math.round(
            durationMin
          ),

        notes:
          String(
            task.notes ?? ""
          ).trim() || null,

        planned_start_at:
          plannedStart,

        planned_end_at:
          plannedEnd

      });

    }


    /* =====================================================
       VERIFY ORDER / OVERLAP

       Tasks must be submitted in timeline order.

       V1 is a single sequential work stream,
       therefore Tasks must NOT overlap.
    ===================================================== */

    for (
      let index = 1;
      index < normalizedTasks.length;
      index += 1
    ) {

      const previousTask =
        normalizedTasks[
          index - 1
        ];


      const currentTask =
        normalizedTasks[
          index
        ];


      if (
        currentTask.planned_start_at <
        previousTask.planned_start_at
      ) {

        return res.status(400).json({
          error:
            "Maintenance Set Tasks are not in chronological order."
        });

      }


      if (
        currentTask.planned_start_at <
        previousTask.planned_end_at
      ) {

        return res.status(409).json({
          error:
            `Task "${currentTask.task}" overlaps the previous Task.`
        });

      }

    }


    /* =====================
       DATABASE TRANSACTION
    ===================== */

    const client =
      await pool.connect();


    try {

      await client.query(
        "BEGIN"
      );


      /* =================================================
         1. LOAD TARGET ASSET

         Model is required for compatibility validation.
      ================================================= */

      const targetAssetResult =
        await client.query(
          `
          SELECT
            id,
            model,
            serial_number
          FROM assets
          WHERE id = $1 AND active
          LIMIT 1
          FOR SHARE
          `,
          [
            assetId
          ]
        );


      if (
        targetAssetResult.rows.length === 0
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(404).json({
          error:
            "Target Asset not found."
        });

      }


      const targetAsset =
        targetAssetResult.rows[0];


      const targetModel =
        String(
          targetAsset.model || ""
        ).trim();


      if (!targetModel) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(409).json({
          error:
            "Target Asset has no Model information."
        });

      }


      /* =================================================
         2. LOAD SOURCE SM + SOURCE ASSET MODEL
      ================================================= */

      const sourceSmResult =
        await client.query(
          `
          SELECT
            sm.id,
            sm.asset_id,
            sm.title,
            sm.status,

            a.model
              AS asset_model

          FROM scheduled_maintenance sm

          JOIN assets a
            ON a.id = sm.asset_id

          WHERE sm.id = $1

          LIMIT 1
          FOR SHARE OF sm, a
          `,
          [
            sourceSmId
          ]
        );


      if (
        sourceSmResult.rows.length === 0
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(404).json({
          error:
            "Source Scheduled Maintenance not found."
        });

      }


      const sourceSm =
        sourceSmResult.rows[0];


      const sourceModel =
        String(
          sourceSm.asset_model || ""
        ).trim();


      /* =================================================
         3. BACKEND MODEL COMPATIBILITY

         This is the authoritative safety check.

         Frontend filtering alone is NOT trusted.
      ================================================= */

      if (
        !sourceModel ||
        sourceModel !== targetModel
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(409).json({
          error:
            "Source Maintenance Set is not compatible with the selected Asset model."
        });

      }


      /* =================================================
         4. CREATE NEW SM INCIDENT

         Existing SM semantics are preserved:
         - status = PLANNED
         - actual dates = NULL
      ================================================= */

      const smInsertResult =
        await client.query(
          `
          INSERT INTO scheduled_maintenance (
            asset_id,
            title,
            description,
            status,
            scheduled_start_at,
            scheduled_end_at
          )

          VALUES (
            $1,
            $2,
            $3,
            'PLANNED',
            $4,
            $5
          )

          RETURNING *
          `,
          [
            assetId,
            resolvedTitle,
            String(
              description ?? ""
            ).trim() || null,
            scheduledStart,
            scheduledEnd
          ]
        );


      const createdSm =
        smInsertResult.rows[0];


      /* =================================================
         5. CREATE PLANNED TASKS

         Same semantics as normal SM Tasks:

         - asset_id = Target SM Asset
         - type = Planned
         - status = Planned
         - frequency_hours = 0
         - is_planned = true
         - breakdown_id = NULL
         - scheduled_maintenance_id = new SM ID

         Timeline:
         - planned_start_at = planned start
         - due_date         = planned end
      ================================================= */

      const createdTasks =
        [];


      for (
        const task
        of normalizedTasks
      ) {

        const taskResult =
          await client.query(
            `
            INSERT INTO maintenance_tasks (
              asset_id,
              task,
              section,
              unit,
              type,
              impact,
              status,
              planned_start_at,
              due_date,
              frequency_hours,
              duration_min,
              notes,
              is_planned,
              breakdown_id,
              scheduled_maintenance_id
            )

            VALUES (
              $1,
              $2,
              $3,
              $4,
              'Planned',
              $5,
              'Planned',
              $6,
              $7,
              0,
              $8,
              $9,
              true,
              NULL,
              $10
            )

            RETURNING *
            `,
            [
              assetId,
              task.task,
              task.section,
              task.unit,
              task.impact,
              task.planned_start_at,
              task.planned_end_at,
              task.duration_min,
              task.notes,
              createdSm.id
            ]
          );


        createdTasks.push(
          taskResult.rows[0]
        );

      }


      /* =====================
         6. COMMIT
      ===================== */

      await client.query(
        "COMMIT"
      );


      /* =====================
         SUCCESS RESPONSE
      ===================== */

      return res.status(201).json({

        success:
          true,

        message:
          "Scheduled Maintenance Set created successfully.",

        source_scheduled_maintenance_id:
          sourceSmId,

        scheduled_maintenance:
          createdSm,

        task_count:
          createdTasks.length,

        tasks:
          createdTasks

      });


    } catch (err) {

      /* =====================
         ROLLBACK EVERYTHING
      ===================== */

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {}


      console.error(
        "CREATE SM FROM SET ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to create Scheduled Maintenance from Set."
      });


    } finally {

      /* =====================
         RELEASE DB CLIENT
      ===================== */

      client.release();

    }

  }
);

/* =========================================================
   GET SCHEDULED MAINTENANCE TASKS

   GET /scheduled-maintenance/:id/tasks

   READ-ONLY:
   - Loads tasks linked to one Scheduled Maintenance.
   - Excludes soft-deleted tasks.
   - Includes latest execution information when available.
   - Does NOT modify task status or execution history.
========================================================= */

/* Existing one-off Task -> open SM. Recurrence, executions and attachments are never rewritten. */
const smExistingTaskEligibleSQL = `t.deleted_at IS NULL AND t.breakdown_id IS NULL
 AND t.scheduled_maintenance_id IS NULL AND t.is_planned=true
 AND COALESCE(t.frequency_hours,0)=0
 AND NOT EXISTS(SELECT 1 FROM preventive_package_visit_tasks p WHERE p.task_id=t.id)
 AND ((t.status='Done' AND (SELECT count(*) FROM task_executions e WHERE e.task_id=t.id)=1)
   OR (t.status IN ('Planned','Overdue') AND NOT EXISTS(SELECT 1 FROM task_executions e WHERE e.task_id=t.id)))
 AND NOT EXISTS(SELECT 1 FROM mobile_pilot_work w WHERE w.task_id=t.id AND w.completed_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM mobile_pilot_existing_work w WHERE w.task_id=t.id AND w.completed_at IS NULL AND w.invalidated_at IS NULL)`;

function smExistingTaskError(status,message){const error=new Error(message);error.status=status;throw error;}
async function smExistingTaskUser(db,value){
 const id=Number(value);if(!Number.isSafeInteger(id)||id<=0)smExistingTaskError(400,'Maintenance user is missing.');
 const user=await getReportTaskLinkUser(db,id);
 if(!['technician','planner','admin'].includes(String(user.role).trim().toLowerCase()))smExistingTaskError(403,'Technician, Planner or Admin access required.');
 return user;
}
async function smExistingTaskParent(db,id,lock=false){
 if(!Number.isSafeInteger(id)||id<=0)smExistingTaskError(400,'Invalid SM ID.');
 const {rows}=await db.query(`SELECT id,asset_id,status,title FROM scheduled_maintenance WHERE id=$1 ${lock?'FOR UPDATE':''}`,[id]);
 const sm=rows[0];if(!sm)smExistingTaskError(404,'Scheduled Maintenance not found.');
 if(!['PLANNED','IN_PROGRESS'].includes(String(sm.status).toUpperCase()))smExistingTaskError(409,'Only an open SM can receive an existing task.');
 return sm;
}
app.get('/scheduled-maintenance/:id/linkable-tasks',async(req,res)=>{
 try{
  await smExistingTaskUser(pool,req.query.technician_id);
  const sm=await smExistingTaskParent(pool,Number(req.params.id));
  const search=String(req.query.search||'').trim().slice(0,100);
  const {rows}=await pool.query(`SELECT t.id,t.task,t.section,t.unit,t.status,t.due_date,t.duration_min,
    last_execution.executed_at,last_execution.executed_by,last_execution.duration_minutes
   FROM maintenance_tasks t
   LEFT JOIN LATERAL(SELECT e.executed_at,e.executed_by,e.duration_minutes FROM task_executions e
    WHERE e.task_id=t.id ORDER BY e.executed_at DESC,e.id DESC LIMIT 1) last_execution ON TRUE
   WHERE t.asset_id=$1 AND ${smExistingTaskEligibleSQL}
    AND ($2='' OR t.id::text=$2 OR t.task ILIKE $3 OR t.section ILIKE $3 OR t.unit ILIKE $3)
   ORDER BY (t.status='Done'),t.due_date DESC NULLS LAST,t.id DESC LIMIT 51`,[sm.asset_id,search,'%'+search+'%']);
  res.json({tasks:rows.slice(0,50),has_more:rows.length>50});
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not load eligible tasks.'});}
});
app.post('/scheduled-maintenance/:id/link-existing-task',async(req,res)=>{
 let db;
 try{
  if(!req.body||Object.keys(req.body).some(key=>!['technician_id','task_id'].includes(key)))smExistingTaskError(400,'Only technician_id and task_id are accepted.');
  const taskId=Number(req.body.task_id);if(!Number.isSafeInteger(taskId)||taskId<=0)smExistingTaskError(400,'Invalid task ID.');
  db=await pool.connect();await db.query('BEGIN');
  await smExistingTaskUser(db,req.body.technician_id);
  const sm=await smExistingTaskParent(db,Number(req.params.id),true);
  const {rows:locked}=await db.query('SELECT id,asset_id,scheduled_maintenance_id FROM maintenance_tasks WHERE id=$1 FOR UPDATE',[taskId]);
  if(!locked.length)smExistingTaskError(404,'Task is unavailable.');
  if(String(locked[0].asset_id)!==String(sm.asset_id))smExistingTaskError(409,'Task must belong to this SM Asset.');
  if(locked[0].scheduled_maintenance_id!=null)smExistingTaskError(409,'Task is already linked to an SM. Refresh the list.');
  const {rows}=await db.query(`UPDATE maintenance_tasks t SET scheduled_maintenance_id=$2,updated_at=NOW()
   WHERE t.id=$1 AND t.asset_id=$3 AND ${smExistingTaskEligibleSQL} RETURNING t.id`,[taskId,sm.id,sm.asset_id]);
  if(rows.length!==1)smExistingTaskError(409,'Task is no longer eligible. BD, PP, SM, recurring, deleted or active mobile work cannot be linked. Refresh the list.');
  await db.query('COMMIT');res.json({task_id:taskId,scheduled_maintenance_id:sm.id});
 }catch(error){if(db)await db.query('ROLLBACK').catch(()=>{});res.status(error.status||500).json({error:error.status?error.message:'Could not link the existing task.'});}
 finally{db?.release();}
});

/* Edit SM metadata only; never reschedule tasks, rewrite executions or change SM status. */
const smEditDateFields=['scheduled_start_at','scheduled_end_at','actual_started_at','actual_closed_at'];
const smEditVersionSQL=`md5(jsonb_build_object('id',sm.id,'asset_id',sm.asset_id,'status',sm.status,
 'title',sm.title,'description',sm.description,
 'scheduled_start_at',extract(epoch FROM sm.scheduled_start_at),
 'scheduled_end_at',extract(epoch FROM sm.scheduled_end_at),
 'actual_started_at',extract(epoch FROM sm.actual_started_at),
 'actual_closed_at',extract(epoch FROM sm.actual_closed_at),
 'updated_at',extract(epoch FROM sm.updated_at))::text)`;
function smEditError(status,message,field){const error=new Error(message);error.status=status;error.field=field;throw error;}
async function smEditUser(db,value){
 const id=Number(value);if(!Number.isSafeInteger(id)||id<=0)smEditError(400,'Maintenance user is missing.');
 const {rows}=await db.query('SELECT id,name,role,active,is_user FROM technicians WHERE id=$1 FOR SHARE',[id]);
 const user=rows[0];
 if(!user?.active||!user.is_user||!['planner','admin'].includes(String(user.role).trim().toLowerCase()))smEditError(403,'Only Planner or Admin may edit SM details.');
 return user;
}
async function smEditParent(db,value,lock=false){
 const id=Number(value);if(!Number.isSafeInteger(id)||id<=0)smEditError(400,'Invalid SM ID.');
 const {rows}=await db.query(`SELECT sm.*,to_jsonb(sm) AS original_row,${smEditVersionSQL} AS edit_version
  FROM scheduled_maintenance sm WHERE sm.id=$1 ${lock?'FOR UPDATE OF sm':''}`,[id]);
 if(!rows[0])smEditError(404,'Scheduled Maintenance not found.');
 if(!['PLANNED','IN_PROGRESS','CLOSED'].includes(String(rows[0].status).toUpperCase()))smEditError(409,'This SM status cannot be edited.');
 return rows[0];
}
async function smEditTasks(db,id){
 await db.query('SELECT id FROM maintenance_tasks WHERE scheduled_maintenance_id=$1 AND deleted_at IS NULL ORDER BY id FOR SHARE',[id]);
 await db.query(`SELECT e.id FROM task_executions e JOIN maintenance_tasks t ON t.id=e.task_id
  WHERE t.scheduled_maintenance_id=$1 AND t.deleted_at IS NULL ORDER BY e.id FOR SHARE OF e`,[id]);
 const {rows}=await db.query(`SELECT t.id,t.task,t.status,t.planned_start_at,t.due_date,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id,'executed_at',e.executed_at) ORDER BY e.executed_at,e.id)
   FROM task_executions e WHERE e.task_id=t.id),'[]'::jsonb) AS executions
  FROM maintenance_tasks t WHERE t.scheduled_maintenance_id=$1 AND t.deleted_at IS NULL
  ORDER BY t.id FOR SHARE OF t`,[id]);
 return rows;
}
function smEditParseDate(value,field){
 if(value==null||value==='')return null;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))smEditError(400,'Enter a valid date/time with timezone.',field);
 const match=value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
 const [year,month,day,hour,minute,second]=match.slice(1).map(Number),date=new Date(value);
 if(month<1||month>12||day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate()||hour>23||minute>59||second>59||!Number.isFinite(date.getTime()))smEditError(400,'Check the date/time.',field);
 return date.toISOString();
}
function smEditEqualDate(a,b){return a==null&&b==null||a!=null&&b!=null&&new Date(a).getTime()===new Date(b).getTime();}
function smEditValidate(body,sm){
 const allowed=['technician_id','expected_version','title','description',...smEditDateFields,'correction_reason','acknowledged_warning_signature'];
 if(!body||Object.keys(body).some(key=>!allowed.includes(key)))smEditError(400,'Only SM title, description and dates may be edited.');
 if(body.expected_version!==sm.edit_version)smEditError(409,'SM changed since you opened it. Close Edit and reload SM Details.');
 if(typeof body.title!=='string'||!body.title.trim()||body.title.trim().length>200)smEditError(400,'Enter a title of 1–200 characters.','title');
 if(body.description!=null&&(typeof body.description!=='string'||body.description.length>8000))smEditError(400,'Description must be at most 8000 characters.','description');
 if(body.correction_reason!=null&&(typeof body.correction_reason!=='string'||body.correction_reason.length>2000))smEditError(400,'Correction reason must be at most 2000 characters.','correction_reason');
 const values={title:body.title.trim(),description:body.description?.trim()||null};
 for(const field of smEditDateFields){if(!Object.hasOwn(body,field))smEditError(400,'A date field is missing.',field);values[field]=smEditParseDate(body[field],field);}
 if(!values.scheduled_start_at)smEditError(400,'Scheduled Start is required.','scheduled_start_at');
 if(!values.scheduled_end_at)smEditError(400,'Scheduled End is required.','scheduled_end_at');
 if(new Date(values.scheduled_end_at)<new Date(values.scheduled_start_at))smEditError(400,'Scheduled End must be at or after Scheduled Start.','scheduled_end_at');
 const status=String(sm.status).toUpperCase();
 if(status==='PLANNED'&&!smEditEqualDate(values.actual_started_at,sm.actual_started_at))smEditError(400,'Use Start Maintenance to start a planned SM.','actual_started_at');
 if(status!=='PLANNED'&&!values.actual_started_at)smEditError(400,'Actual Start is required for an In Progress or Closed SM.','actual_started_at');
 if(status==='CLOSED'&&!values.actual_closed_at)smEditError(400,'Actual Completion is required for a Closed SM.','actual_closed_at');
 if(status!=='CLOSED'&&!smEditEqualDate(values.actual_closed_at,sm.actual_closed_at))smEditError(400,'Use Close Maintenance to complete this SM.','actual_closed_at');
 for(const field of ['actual_started_at','actual_closed_at'])if(values[field]&&new Date(values[field]).getTime()>Date.now())smEditError(400,'Actual dates cannot be in the future.',field);
 if(values.actual_closed_at&&(!values.actual_started_at||new Date(values.actual_closed_at)<new Date(values.actual_started_at)))smEditError(400,'Actual Completion must be at or after Actual Start.','actual_closed_at');
 const changed=['title','description',...smEditDateFields].filter(field=>smEditDateFields.includes(field)?!smEditEqualDate(sm[field],values[field]):(sm[field]??null)!==values[field]);
 const reason=body.correction_reason?.trim()||'';
 if(changed.some(field=>['actual_started_at','actual_closed_at'].includes(field))&&!reason)smEditError(400,'Explain the correction to actual times.','correction_reason');
 return{values,changed,reason};
}
function smEditWarnings(values,tasks){
 const warnings=[];
 const check=(task,kind,field,date,from,to,executionId)=>{
  if(!date)return;const instant=new Date(date).getTime();
  if(from&&instant<new Date(from).getTime()||to&&instant>new Date(to).getTime())warnings.push({task_id:task.id,task:task.task,kind,field,at:new Date(date).toISOString(),execution_id:executionId??null});
 };
 for(const task of tasks){
  if(String(task.status).toLowerCase()!=='done'){
   check(task,'TASK_SCHEDULE','Planned Start',task.planned_start_at,values.scheduled_start_at,values.scheduled_end_at);
   check(task,'TASK_SCHEDULE','Due',task.due_date,values.scheduled_start_at,values.scheduled_end_at);
  }
  for(const execution of task.executions||[]){
   check(task,'EXECUTION_SCHEDULE','Completed',execution.executed_at,values.scheduled_start_at,values.scheduled_end_at,execution.id);
   check(task,'EXECUTION_ACTUAL','Completed',execution.executed_at,values.actual_started_at,values.actual_closed_at,execution.id);
  }
 }
 return warnings;
}
function smEditWarningSignature(values,warnings){return createHash('sha256').update(JSON.stringify({values,warnings})).digest('hex');}
app.get('/scheduled-maintenance/:id/edit-context',async(req,res)=>{
 let db;
 try{
  db=await pool.connect();await db.query('BEGIN');await db.query("SET LOCAL TIME ZONE 'UTC'");
  await smEditUser(db,req.query.technician_id);const sm=await smEditParent(db,req.params.id);
  const {rows:history}=await db.query(`SELECT id,edited_at,edited_by_name,correction_reason,changed_fields,before_row,after_row
   FROM public.scheduled_maintenance_edit_audit WHERE scheduled_maintenance_id=$1 ORDER BY id DESC LIMIT 10`,[sm.id]);
  await db.query('COMMIT');
  const {original_row,...details}=sm;res.json({scheduled_maintenance:details,history});
 }catch(error){if(db)await db.query('ROLLBACK').catch(()=>{});res.status(error.status||500).json({error:error.status?error.message:'Could not load SM Edit. Check that the SM audit SQL migration has been applied.'});}
 finally{db?.release();}
});
async function smEditRequest(req,res,save){
 let db;
 try{
  db=await pool.connect();await db.query('BEGIN');await db.query("SET LOCAL TIME ZONE 'UTC'");
  const user=await smEditUser(db,req.body?.technician_id),sm=await smEditParent(db,req.params.id,true);
  const {values,changed,reason}=smEditValidate(req.body,sm);
  const tasks=await smEditTasks(db,sm.id),warnings=smEditWarnings(values,tasks),signature=smEditWarningSignature(values,warnings);
  if(!save){await db.query('ROLLBACK');return res.json({warnings,warning_signature:signature,changed_fields:changed});}
  if(!changed.length){await db.query('ROLLBACK');return res.json({unchanged:true});}
  if(warnings.length&&req.body.acknowledged_warning_signature!==signature){
   await db.query('ROLLBACK');return res.status(409).json({error:'Review and confirm the current out-of-period tasks before saving.',warnings,warning_signature:signature});
  }
  const {rows}=await db.query(`UPDATE scheduled_maintenance sm SET title=$2,description=$3,
   scheduled_start_at=CASE WHEN $8::boolean THEN $4::timestamptz ELSE sm.scheduled_start_at END,
   scheduled_end_at=CASE WHEN $9::boolean THEN $5::timestamptz ELSE sm.scheduled_end_at END,
   actual_started_at=CASE WHEN $10::boolean THEN $6::timestamptz ELSE sm.actual_started_at END,
   actual_closed_at=CASE WHEN $11::boolean THEN $7::timestamptz ELSE sm.actual_closed_at END,
   updated_at=NOW() WHERE sm.id=$1 RETURNING to_jsonb(sm) AS after_row`,
   [sm.id,values.title,values.description,...smEditDateFields.map(field=>values[field]),...smEditDateFields.map(field=>changed.includes(field))]);
  await db.query(`INSERT INTO public.scheduled_maintenance_edit_audit
   (scheduled_maintenance_id,edited_by_id,edited_by_name,correction_reason,changed_fields,before_row,after_row,warnings)
   VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb)`,
   [sm.id,user.id,user.name,reason,JSON.stringify(changed),JSON.stringify(sm.original_row),JSON.stringify(rows[0].after_row),JSON.stringify(warnings)]);
  await db.query('COMMIT');res.json({saved:true,warnings});
 }catch(error){if(db)await db.query('ROLLBACK').catch(()=>{});res.status(error.status||500).json({error:error.status?error.message:'Could not save SM Edit. No edit was committed.',field:error.field});}
 finally{db?.release();}
}
app.post('/scheduled-maintenance/:id/edit-preview',(req,res)=>smEditRequest(req,res,false));
app.patch('/scheduled-maintenance/:id/details',(req,res)=>smEditRequest(req,res,true));

app.get("/scheduled-maintenance/:id/tasks", async (req, res) => {

  try {

    /* =====================
       VALIDATE SM ID
    ===================== */

    const smId =
      Number(req.params.id);


    if (
      !Number.isInteger(smId) ||
      smId <= 0
    ) {
      return res.status(400).json({
        error:
          "Invalid Scheduled Maintenance ID"
      });
    }


    /* =====================
       LOAD TASKS

       OPEN TASK:
       - duration_min = estimated duration
       - actual_duration_min = NULL

       DONE TASK:
       - duration_min = estimated duration
       - actual_duration_min =
         latest task execution duration
    ===================== */

    const result =
      await pool.query(
        `
          SELECT

            t.*,

            te.id AS execution_id,

            te.duration_minutes
              AS actual_duration_min,

            te.executed_at
              AS execution_executed_at,

            te.executed_by
              AS execution_executed_by,

            te.technician_id
              AS execution_technician_id,

            COALESCE(
              att.attachment_count,
              0
            )
              AS attachment_count

          FROM maintenance_tasks t


          LEFT JOIN LATERAL (

            SELECT

              id,
              duration_minutes,
              executed_at,
              executed_by,
              technician_id

            FROM task_executions

            WHERE task_id = t.id

            ORDER BY
              executed_at DESC,
              id DESC

            LIMIT 1

          ) te ON true


          LEFT JOIN LATERAL (

            SELECT
              COUNT(*)::int
                AS attachment_count

            FROM attachments

            WHERE
              entity_type = 'TASK'
              AND entity_id = t.id

          ) att ON true


          WHERE
            t.scheduled_maintenance_id = $1

            AND t.deleted_at IS NULL

        ORDER BY

          /* =====================
            1. OPEN TASKS FIRST
          ===================== */

          CASE
            WHEN UPPER(TRIM(COALESCE(t.status, ''))) = 'DONE'
              THEN 1
            ELSE 0
          END ASC,


          /* =====================
            2. OPEN TASKS

            Earliest due first
          ===================== */

          CASE
            WHEN UPPER(TRIM(COALESCE(t.status, ''))) <> 'DONE'
              THEN t.due_date
            ELSE NULL
          END ASC NULLS LAST,


          /* =====================
            3. DONE TASKS

            Latest executed first
          ===================== */

          CASE
            WHEN UPPER(TRIM(COALESCE(t.status, ''))) = 'DONE'
              THEN COALESCE(
                te.executed_at,
                t.completed_at
              )
            ELSE NULL
          END DESC NULLS LAST,


          /* =====================
            4. STABLE FALLBACK
          ===================== */

          t.id ASC
        `,
        [smId]
      );


    /* =====================
      RESPONSE
    ===================== */

    return res.json({

      scheduled_maintenance_id:
        smId,

      tasks:
        result.rows

    });


  } catch (err) {

    console.error(
      "GET SCHEDULED MAINTENANCE TASKS ERROR:",
      err
    );


    return res.status(500).json({
      error:
        "Failed to load Scheduled Maintenance Tasks"
    });

  }

});

/* =========================================================
   CREATE SCHEDULED MAINTENANCE TASK
   POST /scheduled-maintenance/:id/tasks

   Creates one Planned Task linked to an SM incident.

   TASK SEMANTICS:
   - scheduled_maintenance_id = selected SM ID
   - breakdown_id             = NULL
   - type                     = 'Planned'
   - is_planned               = true
   - status                   = 'Planned'
   - frequency_hours          = 0

   IMPORTANT:
   - Asset is taken from the SM incident.
   - Tasks can be added only while SM is not CLOSED.
   - Does NOT create a task execution.
   - Does NOT modify SM status or dates.
   - Does NOT modify Breakdowns or Machine States.
========================================================= */

app.post("/scheduled-maintenance/:id/tasks", async (req, res) => {

  const smId = Number(req.params.id);

  const {
    task,
    section,
    unit,
    due_date,
    duration_min,
    notes,
    impact
  } = req.body || {};


  /* =====================
     VALIDATE INPUT
  ===================== */

  if (
    !Number.isInteger(smId) ||
    smId <= 0
  ) {
    return res.status(400).json({
      error: "Invalid Scheduled Maintenance ID"
    });
  }

  const taskTitle = String(task ?? "").trim();

  if (!taskTitle) {
    return res.status(400).json({
      error: "Maintenance task is required"
    });
  }


  /* =====================
     VALIDATE DURATION
  ===================== */

  let estimatedDuration = null;

  if (
    duration_min !== undefined &&
    duration_min !== null &&
    duration_min !== ""
  ) {

    estimatedDuration = Number(duration_min);

    if (
      !Number.isFinite(estimatedDuration) ||
      estimatedDuration < 0
    ) {
      return res.status(400).json({
        error: "Invalid estimated duration"
      });
    }
  }


  /* =====================
     VALIDATE DUE DATE
  ===================== */

  let resolvedDueDate = null;

  if (
    due_date !== undefined &&
    due_date !== null &&
    due_date !== ""
  ) {

    resolvedDueDate = new Date(due_date);

    if (
      Number.isNaN(resolvedDueDate.getTime())
    ) {
      return res.status(400).json({
        error: "Invalid Due Date"
      });
    }
  }


  const client = await pool.connect();

  try {

    await client.query("BEGIN");


    /* =====================
       LOAD + LOCK SM

       The Asset is determined by the SM incident.
       No other Asset can be selected for this Task.
    ===================== */

    const smResult = await client.query(
      `
      SELECT
        id,
        asset_id,
        status
      FROM scheduled_maintenance
      WHERE id = $1
      FOR UPDATE
      `,
      [smId]
    );

    if (!smResult.rows.length) {

      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Scheduled Maintenance not found"
      });
    }

    const sm = smResult.rows[0];


    /* =====================
       CLOSED SM GUARD
    ===================== */

    if (sm.status === "CLOSED") {

      await client.query("ROLLBACK");

      return res.status(409).json({
        error:
          "Cannot add Tasks to a CLOSED Scheduled Maintenance"
      });
    }


    /* =====================
       CREATE PLANNED TASK

       Uses the existing maintenance_tasks table
       and normal CMMS completion flow.

       No task execution is created here.
    ===================== */

    const result = await client.query(
      `
      INSERT INTO maintenance_tasks (
        asset_id,
        task,
        section,
        unit,
        type,
        impact,
        status,
        due_date,
        frequency_hours,
        duration_min,
        notes,
        is_planned,
        breakdown_id,
        scheduled_maintenance_id
      )

      VALUES (
        $1,
        $2,
        $3,
        $4,
        'Planned',
        $5,
        'Planned',
        $6,
        0,
        $7,
        $8,
        true,
        NULL,
        $9
      )

      RETURNING *
      `,
      [
        sm.asset_id,
        taskTitle,

        String(section ?? "").trim() || null,
        String(unit ?? "").trim() || null,

        String(impact ?? "").trim() || "normal",

        resolvedDueDate,

        estimatedDuration,

        String(notes ?? "").trim() || null,

        smId
      ]
    );


    /* =====================
       COMMIT
    ===================== */

    await client.query("COMMIT");


    /* =====================
       RESPONSE
    ===================== */

    return res.status(201).json({
      message:
        "Scheduled Maintenance Task created successfully",

      task: result.rows[0]
    });


  } catch (err) {

    try {
      await client.query("ROLLBACK");
    } catch (_) {}

    console.error(
      "POST /scheduled-maintenance/:id/tasks error:",
      err
    );

    return res.status(500).json({
      error: "Failed to create Scheduled Maintenance Task"
    });


  } finally {

    client.release();

  }

});

/* =========================================================
   PATCH /scheduled-maintenance/:id/start

   START SCHEDULED MAINTENANCE
   ---------------------------------------------------------
   - Only a PLANNED SM can be started.
   - Records the user-selected actual start time.
   - Changes status to IN_PROGRESS.
   - Does not modify Tasks, Breakdowns or downtime.
   - Does not close the maintenance.
========================================================= */

app.patch("/scheduled-maintenance/:id/start", async (req, res) => {

  try {

    const smId =
      Number(req.params.id);

    if (
      !Number.isInteger(smId) ||
      smId <= 0
    ) {
      return res.status(400).json({
        error: "Invalid Scheduled Maintenance ID."
      });
    }


    /* =====================
       VALIDATE ACTUAL START
    ===================== */

    const actualStartValue =
      req.body?.actual_start_at;

    if (
      typeof actualStartValue !== "string" ||
      !/(Z|[+-]\d{2}:\d{2})$/i.test(actualStartValue)
    ) {
      return res.status(400).json({
        error: "Actual Start must include timezone information."
      });
    }

    const actualStart =
      new Date(actualStartValue);

    if (
      Number.isNaN(actualStart.getTime())
    ) {
      return res.status(400).json({
        error: "Invalid Actual Start date."
      });
    }

    if (
      actualStart.getTime() > Date.now() + 60000
    ) {
      return res.status(400).json({
        error: "Actual Start cannot be in the future."
      });
    }


    /* =====================
       START — ATOMIC UPDATE

       PLANNED → IN_PROGRESS

       The status condition prevents
       accidentally starting an SM twice.
    ===================== */

    const result = await pool.query(
      `
        UPDATE public.scheduled_maintenance
        SET
          status = 'IN_PROGRESS',
          actual_started_at = $2,
          updated_at = NOW()
        WHERE id = $1
          AND status = 'PLANNED'
          AND actual_started_at IS NULL
        RETURNING *
      `,
      [
        smId,
        actualStart.toISOString()
      ]
    );


    if (result.rowCount === 0) {

      const existing = await pool.query(
        `
          SELECT id, status
          FROM public.scheduled_maintenance
          WHERE id = $1
        `,
        [smId]
      );

      if (existing.rowCount === 0) {
        return res.status(404).json({
          error: "Scheduled Maintenance not found."
        });
      }

      return res.status(409).json({
        error: "This Scheduled Maintenance is not in PLANNED status."
      });

    }


    res.json(result.rows[0]);

  } catch (err) {

    console.error(
      "START SCHEDULED MAINTENANCE ERROR:",
      err
    );

    res.status(500).json({
      error: "Could not start Scheduled Maintenance."
    });

  }

});

/* =========================================================
   PATCH /scheduled-maintenance/:id/close

   CLOSE SCHEDULED MAINTENANCE
   ---------------------------------------------------------
   - Only an IN_PROGRESS SM can be closed.
   - Open one-off planned tasks may be released with explicit confirmation.
   - Records the user-selected actual close time.
   - Retains completed tasks, dates and execution history.
========================================================= */

app.patch("/scheduled-maintenance/:id/close", async (req, res) => {

  const client = await pool.connect();

  try {

    const smId =
      Number(req.params.id);


    if (
      !Number.isInteger(smId) ||
      smId <= 0
    ) {

      return res.status(400).json({
        error: "Invalid Scheduled Maintenance ID."
      });

    }


    /* =====================
       VALIDATE ACTUAL CLOSE
    ===================== */

    const actualCloseValue =
      req.body?.actual_close_at;


    if (
      typeof actualCloseValue !== "string" ||
      !/(Z|[+-]\d{2}:\d{2})$/i.test(actualCloseValue)
    ) {

      return res.status(400).json({
        error:
          "Actual Close must include timezone information."
      });

    }


    const actualClose =
      new Date(actualCloseValue);


    if (
      Number.isNaN(
        actualClose.getTime()
      )
    ) {

      return res.status(400).json({
        error: "Invalid Actual Close date."
      });

    }


    if (
      actualClose.getTime() >
      Date.now() + 60000
    ) {

      return res.status(400).json({
        error:
          "Actual Close cannot be in the future."
      });

    }


    await client.query("BEGIN");


    /* =====================
       1. LOAD + LOCK SM
    ===================== */

    const smResult =
      await client.query(
        `
          SELECT *
          FROM scheduled_maintenance
          WHERE id = $1
          FOR UPDATE
        `,
        [smId]
      );


    if (!smResult.rows.length) {

      await client.query("ROLLBACK");

      return res.status(404).json({
        error:
          "Scheduled Maintenance not found."
      });

    }


    const sm =
      smResult.rows[0];


    /* =====================
       2. STATUS GUARD
    ===================== */

    if (
      String(sm.status || "").toUpperCase() !==
      "IN_PROGRESS"
    ) {

      await client.query("ROLLBACK");

      return res.status(409).json({
        error:
          "Only IN_PROGRESS Scheduled Maintenance can be closed."
      });

    }


    /* =====================
       3. CLOSE DATE GUARD
    ===================== */

    if (
      sm.actual_started_at &&
      actualClose <
        new Date(sm.actual_started_at)
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error:
          "Actual Close cannot be earlier than Actual Start."
      });

    }


    // Lock linked tasks; consent must match the exact unfinished task IDs.
    const { rows: linkedTasks } = await client.query(
      `SELECT id, status FROM maintenance_tasks
       WHERE scheduled_maintenance_id = $1 AND deleted_at IS NULL
       ORDER BY id FOR UPDATE`, [smId]
    );
    const openIds = linkedTasks.filter(
      task => String(task.status || "").trim().toUpperCase() !== "DONE"
    ).map(task => Number(task.id));
    const requestedIds = req.body?.release_task_ids ?? [];

    if (!Array.isArray(requestedIds) ||
        requestedIds.some(id => !Number.isSafeInteger(id) || id <= 0)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Invalid release task IDs." });
    }

    if (JSON.stringify([...requestedIds].sort((a,b) => a-b)) !==
        JSON.stringify([...openIds].sort((a,b) => a-b))) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Open tasks changed or release was not confirmed. Refresh SM Details and try again.",
        open_tasks: openIds.length
      });
    }

    let releaseUser = null;
    if (openIds.length) {
      releaseUser = await smExistingTaskUser(client, req.body?.technician_id);
      // Do not detach tasks with execution history or other active workflows.
      const { rows: blocked } = await client.query(
        `SELECT t.id FROM maintenance_tasks t WHERE t.id = ANY($1::int[]) AND (
          t.is_planned IS DISTINCT FROM true OR t.breakdown_id IS NOT NULL
          OR COALESCE(t.frequency_hours, 0) <> 0
          OR t.status IS NULL OR t.status NOT IN ('Planned', 'Overdue')
          OR EXISTS (SELECT 1 FROM task_executions e WHERE e.task_id = t.id)
          OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks p WHERE p.task_id = t.id)
          OR EXISTS (SELECT 1 FROM mobile_pilot_work w WHERE w.task_id = t.id AND w.completed_at IS NULL)
          OR EXISTS (SELECT 1 FROM mobile_pilot_existing_work w WHERE w.task_id = t.id AND w.completed_at IS NULL AND w.invalidated_at IS NULL)
        )`, [openIds]
      );
      if (blocked.length) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "Cannot release tasks with active mobile work, execution history, or incompatible links: " +
            blocked.map(task => "#" + task.id).join(", ") + ". Resolve these tasks first."
        });
      }

      // Keep task ID, status, due date, impact, notes and all other task data.
      const released = await client.query(
        `UPDATE maintenance_tasks
         SET scheduled_maintenance_id = NULL, updated_at = NOW()
         WHERE scheduled_maintenance_id = $1 AND id = ANY($2::int[])
           AND deleted_at IS NULL AND status IN ('Planned', 'Overdue')
         RETURNING id`, [smId, openIds]
      );
      if (released.rowCount !== openIds.length) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Tasks changed during release. Refresh and retry." });
      }
    }


    /* =====================
       5. CLOSE SM
    ===================== */

    const closeResult =
      await client.query(
        `
          UPDATE scheduled_maintenance
          SET
            status = 'CLOSED',
            actual_closed_at = $2,
            updated_at = NOW()
          WHERE id = $1
          RETURNING *
        `,
        [
          smId,
          actualClose.toISOString()
        ]
      );


    // Record the release in the existing SM audit history before commit.
    if (openIds.length) {
      await client.query(
        `INSERT INTO public.scheduled_maintenance_edit_audit
         (scheduled_maintenance_id, edited_by_id, edited_by_name, correction_reason,
          changed_fields, before_row, after_row, warnings)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb)`,
        [
          smId, releaseUser.id, releaseUser.name,
          "SM closed with " + openIds.length + " incomplete task(s) released to maintenance backlog. Task IDs: " + openIds.join(", "),
          JSON.stringify(["status", "actual_closed_at"]),
          JSON.stringify(sm),
          JSON.stringify(closeResult.rows[0]),
          JSON.stringify([])
        ]
      );
    }

    await client.query("COMMIT");


    return res.json({
      success: true,
      released_task_ids: openIds,
      scheduled_maintenance:
        closeResult.rows[0]
    });


  } catch (err) {

    try {
      await client.query("ROLLBACK");
    } catch (_) {}


    console.error(
      "CLOSE SCHEDULED MAINTENANCE ERROR:",
      err
    );


    return res.status(err.status || 500).json({
      error: err.status ? err.message : "Could not close Scheduled Maintenance."
    });


  } finally {

    client.release();

  }

});

/* =========================================================
   DELETE SCHEDULED MAINTENANCE — ADMIN ONLY
   DELETE /scheduled-maintenance/:id

   HARD DELETE for WRONG / ACCIDENTAL SM ENTRY ONLY.

   Deletes:
   1. task_executions linked to SM tasks
   2. ALL maintenance_tasks linked to SM
   3. Scheduled Maintenance itself

   IMPORTANT:
   - Historical data is permanently changed
   - Open AND completed SM Tasks are deleted
   - Soft-deleted linked Tasks are also removed
   - This action cannot be undone
========================================================= */

app.delete("/scheduled-maintenance/:id", requireAdmin,async (req, res) => {

    const client =
      await pool.connect();


    try {

      const smId =
        Number(req.params.id);


      /* =====================
         VALIDATE ID
      ===================== */

      if (
        !Number.isInteger(smId) ||
        smId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid Scheduled Maintenance ID"
        });

      }


      await client.query("BEGIN");


      /* =====================
         LOCK + VERIFY SM
      ===================== */

      const smResult =
        await client.query(
          `
          SELECT
            id,
            asset_id,
            title,
            status,
            scheduled_start_at,
            actual_started_at,
            actual_closed_at
          FROM scheduled_maintenance
          WHERE id = $1
          FOR UPDATE
          `,
          [smId]
        );


      if (
        smResult.rows.length === 0
      ) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Scheduled Maintenance not found"
        });

      }


      const sm =
        smResult.rows[0];


      /* =====================
         DELETE EXECUTIONS

         Only executions belonging
         to tasks linked to this SM.
      ===================== */

      const executionsResult =
        await client.query(
          `
          DELETE FROM task_executions

          WHERE task_id IN (

            SELECT id

            FROM maintenance_tasks

            WHERE scheduled_maintenance_id = $1

          )

          RETURNING id
          `,
          [smId]
        );


      /* =====================
         DELETE ALL SM TASKS

         Includes:
         - Planned/open
         - Done
         - Soft-deleted

         Relationship is strictly:
         scheduled_maintenance_id = requested SM
      ===================== */

      const tasksResult =
        await client.query(
          `
          DELETE FROM maintenance_tasks

          WHERE scheduled_maintenance_id = $1

          RETURNING id
          `,
          [smId]
        );


      /* =====================
         DELETE SM
      ===================== */

      const deleteSmResult =
        await client.query(
          `
          DELETE FROM scheduled_maintenance

          WHERE id = $1

          RETURNING id
          `,
          [smId]
        );


      if (
        deleteSmResult.rowCount !== 1
      ) {

        throw new Error(
          "Scheduled Maintenance could not be deleted"
        );

      }


      await client.query("COMMIT");


      /* =====================
         RESPONSE
      ===================== */

      return res.json({

        success: true,

        scheduled_maintenance_id:
          smId,

        deleted: {

          scheduled_maintenance: 1,

          tasks:
            tasksResult.rowCount,

          executions:
            executionsResult.rowCount

        },

        scheduled_maintenance: {

          id:
            sm.id,

          asset_id:
            sm.asset_id,

          title:
            sm.title,

          status:
            sm.status

        }

      });


    } catch (err) {

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {}


      console.error(
        "DELETE /scheduled-maintenance/:id error:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to permanently delete Scheduled Maintenance"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   CREATE NEW & COMPLETE SCHEDULED MAINTENANCE TASK
   POST /scheduled-maintenance/:id/completed-task

   Retrospective / immediate recording of maintenance
   work already performed during an IN_PROGRESS
   Scheduled Maintenance.

   Creates, in ONE database transaction:
   - A completed Planned maintenance task linked to the SM.
   - Its actual task execution.

   RULES:
   - Scheduled Maintenance must be IN_PROGRESS.
   - Task belongs to the SM asset.
   - Task type = Planned.
   - Task status = Done.
   - Due Date is required for Schedule Delivery history.
   - Actual completion time must be after Actual Start.
   - Actual completion time cannot be in the future.
   - Actual duration is stored in task_executions.
   - Impact uses the standard CMMS classification.

   IMPORTANT:
   - Does NOT close the Scheduled Maintenance.
   - Does NOT modify existing tasks or executions.
   - Does NOT affect Breakdown flows.
========================================================= */

app.post("/scheduled-maintenance/:id/completed-task", async (req, res) => {

    /* =====================
       READ INPUT
    ===================== */

    const smId =
      Number(
        req.params.id
      );


    const {
      task,
      section,
      unit,
      technician_id,
      executed_at,
      due_at,
      actual_duration_min,
      notes,
      impact
    } = req.body || {};


    /* =====================
       VALIDATE SM ID
    ===================== */

    if (
      !Number.isInteger(smId) ||
      smId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Scheduled Maintenance ID"
      });

    }


    /* =====================
       VALIDATE TASK
    ===================== */

    const taskName =
      String(
        task || ""
      ).trim();


    if (!taskName) {

      return res.status(400).json({
        error:
          "Maintenance Task is required"
      });

    }


    /* =====================
       VALIDATE IMPACT
    ===================== */

    const resolvedImpact =
      String(
        impact || "normal"
      )
        .trim()
        .toLowerCase();


    const validImpacts = [
      "normal",
      "safety",
      "quality",
      "safety_quality"
    ];


    if (
      !validImpacts.includes(
        resolvedImpact
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid Task Impact"
      });

    }


    /* =====================
       VALIDATE TECHNICIAN
    ===================== */

    const technicianId =
      Number(
        technician_id
      );


    if (
      !Number.isInteger(
        technicianId
      ) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Technician is required"
      });

    }


    /* =====================
       VALIDATE ACTUAL COMPLETION TIME
    ===================== */

    if (!executed_at) {

      return res.status(400).json({
        error:
          "Actual completion time is required"
      });

    }


    const executedAt =
      new Date(
        executed_at
      );


    if (
      Number.isNaN(
        executedAt.getTime()
      ) ||
      executedAt.getTime() >
        Date.now()
    ) {

      return res.status(400).json({
        error:
          "Invalid actual completion time"
      });

    }


    /* =====================
       VALIDATE DUE DATE
    ===================== */

    if (!due_at) {

      return res.status(400).json({
        error:
          "Due Date is required"
      });

    }


    const dueAt =
      new Date(
        due_at
      );


    if (
      Number.isNaN(
        dueAt.getTime()
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid Due Date"
      });

    }


    /* =====================
       VALIDATE ACTUAL DURATION
    ===================== */

    if (
      actual_duration_min === null ||
      actual_duration_min === undefined ||
      actual_duration_min === ""
    ) {

      return res.status(400).json({
        error:
          "Actual Duration is required"
      });

    }


    const actualDuration =
      Number(
        actual_duration_min
      );


    if (
      !Number.isInteger(
        actualDuration
      ) ||
      actualDuration < 0
    ) {

      return res.status(400).json({
        error:
          "Actual Duration must be a non-negative integer"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query(
        "BEGIN"
      );


      /* =====================
         LOAD + LOCK SM
      ===================== */

      const smResult =
        await client.query(
          `
            SELECT
              id,
              asset_id,
              status,
              actual_started_at,
              actual_closed_at
            FROM scheduled_maintenance
            WHERE id = $1
            FOR UPDATE
          `,
          [
            smId
          ]
        );


      if (
        !smResult.rows.length
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res
          .status(404)
          .json({
            error:
              "Scheduled Maintenance not found"
          });

      }


      const sm =
        smResult.rows[0];


      /* =====================
         IN_PROGRESS GUARD
      ===================== */

      if (
        String(
          sm.status || ""
        ).toUpperCase() !==
        "IN_PROGRESS"
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res
          .status(409)
          .json({
            error:
              "Completed Task can only be added to an IN_PROGRESS Scheduled Maintenance"
          });

      }


      /* =====================
         ACTUAL START GUARD
      ===================== */

      if (
        !sm.actual_started_at
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res
          .status(409)
          .json({
            error:
              "Scheduled Maintenance has no Actual Start"
          });

      }


      const actualStartedAt =
        new Date(
          sm.actual_started_at
        );


      if (
        executedAt <
        actualStartedAt
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res
          .status(409)
          .json({
            error:
              "Actual completion time cannot be earlier than Scheduled Maintenance Actual Start"
          });

      }


      /* =====================
         VERIFY TECHNICIAN
      ===================== */

      const technicianResult =
        await client.query(
          `
            SELECT
              id,
              name
            FROM technicians
            WHERE id = $1
            LIMIT 1
          `,
          [
            technicianId
          ]
        );


      if (
        !technicianResult.rows.length
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res
          .status(404)
          .json({
            error:
              "Technician not found"
          });

      }


      const technician =
        technicianResult.rows[0];


      /* =====================
         CREATE COMPLETED TASK
      ===================== */

      const taskResult =
        await client.query(
          `
            INSERT INTO maintenance_tasks (
              asset_id,
              task,
              section,
              unit,
              type,
              impact,
              status,
              due_date,
              frequency_hours,
              duration_min,
              notes,
              is_planned,
              breakdown_id,
              scheduled_maintenance_id,
              completed_by,
              completed_at
            )
            VALUES (
              $1,
              $2,
              $3,
              $4,
              'Planned',
              $5,
              'Done',
              $6,
              0,
              NULL,
              $7,
              true,
              NULL,
              $8,
              $9,
              $10
            )
            RETURNING *
          `,
          [
            sm.asset_id,

            taskName,

            String(
              section || ""
            ).trim() || null,

            String(
              unit || ""
            ).trim() || null,

            resolvedImpact,

            dueAt,

            String(
              notes || ""
            ).trim() || null,

            smId,

            technician.name,

            executedAt
          ]
        );


      const completedTask =
        taskResult.rows[0];


      /* =====================
         RECORD EXECUTION
      ===================== */

      const executionResult =
        await client.query(
          `
            INSERT INTO task_executions (
              task_id,
              asset_id,
              executed_by,
              technician_id,
              prev_due_date,
              executed_at,
              duration_minutes,
              notes
            )
            VALUES (
              $1,
              $2,
              $3,
              $4,
              $5,
              $6,
              $7,
              $8
            )
            RETURNING *
          `,
          [
            completedTask.id,

            sm.asset_id,

            technician.name,

            technician.id,

            dueAt,

            executedAt,

            actualDuration,

            String(
              notes || ""
            ).trim() || null
          ]
        );


      /* =====================
         COMMIT
      ===================== */

      await client.query(
        "COMMIT"
      );


      return res
        .status(201)
        .json({

          success: true,

          message:
            "Completed Scheduled Maintenance Task recorded successfully",

          scheduled_maintenance_id:
            smId,

          task:
            completedTask,

          execution:
            executionResult.rows[0]

        });


    } catch (err) {

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {}


      console.error(
        "COMPLETED SM TASK ERROR:",
        err
      );


      return res
        .status(500)
        .json({
          error:
            "Failed to record completed Scheduled Maintenance Task"
        });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   DELETE SCHEDULED MAINTENANCE TASK
   DELETE /scheduled-maintenance/:smId/tasks/:taskId

   Permanently removes a Task from an IN_PROGRESS
   Scheduled Maintenance.

   RULES:
   - SM must exist.
   - SM must be IN_PROGRESS.
   - Task must belong to this SM.
   - If Task has executions, they are deleted first.
   - Task is then permanently deleted from maintenance_tasks.

   IMPORTANT:
   - Hard delete by design.
   - Intended for correction of wrong entries
     while Scheduled Maintenance is still open.
   - CLOSED Scheduled Maintenance cannot be modified.
   - Does NOT affect Breakdown tasks.
========================================================= */

app.delete("/scheduled-maintenance/:smId/tasks/:taskId", async (req, res) => {

    /* =====================
       READ IDS
    ===================== */

    const smId =
      Number(req.params.smId);

    const taskId =
      Number(req.params.taskId);


    /* =====================
       VALIDATE IDS
    ===================== */

    if (
      !Number.isInteger(smId) ||
      smId <= 0
    ) {
      return res.status(400).json({
        error:
          "Invalid Scheduled Maintenance ID"
      });
    }


    if (
      !Number.isInteger(taskId) ||
      taskId <= 0
    ) {
      return res.status(400).json({
        error:
          "Invalid Task ID"
      });
    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         LOAD + LOCK SM
      ===================== */

      const smResult =
        await client.query(
          `
            SELECT
              id,
              status
            FROM scheduled_maintenance
            WHERE id = $1
            FOR UPDATE
          `,
          [smId]
        );


      if (!smResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Scheduled Maintenance not found"
        });
      }


      const sm =
        smResult.rows[0];


      /* =====================
         SM STATUS GUARD
      ===================== */

      if (
        String(
          sm.status || ""
        ).toUpperCase() !==
        "IN_PROGRESS"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Tasks can only be deleted while Scheduled Maintenance is IN_PROGRESS"
        });
      }


      /* =====================
         LOAD + LOCK TASK

         Important:
         Task MUST belong to this SM.
      ===================== */

      const taskResult =
        await client.query(
          `
            SELECT
              id,
              status,
              task,
              scheduled_maintenance_id,
              breakdown_id
            FROM maintenance_tasks
            WHERE id = $1
              AND scheduled_maintenance_id = $2
            FOR UPDATE
          `,
          [
            taskId,
            smId
          ]
        );


      if (!taskResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Scheduled Maintenance Task not found"
        });
      }


      const task =
        taskResult.rows[0];


      /* =====================
         SAFETY GUARD

         SM tasks must never be
         Breakdown tasks.
      ===================== */

      if (
        task.breakdown_id !== null &&
        task.breakdown_id !== undefined
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Breakdown Task cannot be deleted through Scheduled Maintenance"
        });
      }


      /* =====================
         DELETE EXECUTIONS

         For open tasks:
         → usually deletes 0 rows

         For Done tasks:
         → removes execution/history
      ===================== */

      const executionDeleteResult =
        await client.query(
          `
            DELETE FROM task_executions
            WHERE task_id = $1
          `,
          [taskId]
        );


      /* =====================
         DELETE TASK
      ===================== */

      const taskDeleteResult =
        await client.query(
          `
            DELETE FROM maintenance_tasks
            WHERE id = $1
              AND scheduled_maintenance_id = $2
            RETURNING
              id,
              task,
              status
          `,
          [
            taskId,
            smId
          ]
        );


      if (!taskDeleteResult.rows.length) {

        throw new Error(
          "Task deletion failed"
        );
      }


      /* =====================
         COMMIT
      ===================== */

      await client.query("COMMIT");


      return res.json({

        success: true,

        message:
          "Scheduled Maintenance Task deleted successfully",

        deleted_task:
          taskDeleteResult.rows[0],

        deleted_executions:
          executionDeleteResult.rowCount

      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}


      console.error(
        "DELETE SM TASK ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to delete Scheduled Maintenance Task"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   MANAGEMENT DASHBOARD

   Filters:
   - from
   - to
   - area = all | litho | crown

   Widgets currently supported:
   - Maintenance Mix
   - Schedule Delivery

   Classification:
   - Preventive  = frequency_hours > 0
   - Planned     = non-BD, non-preventive, planned
   - Corrective  = breakdown_id IS NOT NULL

   UI terminology:
   Database Restoration → Management "Corrective"
========================================================= */

app.get("/management-dashboard", async (req, res) => {

  try {

  const {
    from,
    to,
    area = "all",
    lines
  } = req.query;


    /* =====================
       VALIDATE PERIOD
    ===================== */

    if (!from || !to) {

      return res.status(400).json({
        error: "from and to are required"
      });

    }


    const fromDate =
      new Date(from);

    const toDate =
      new Date(to);


    if (
      Number.isNaN(fromDate.getTime()) ||
      Number.isNaN(toDate.getTime())
    ) {

      return res.status(400).json({
        error: "Invalid from/to date"
      });

    }


    if (fromDate > toDate) {

      return res.status(400).json({
        error: "from cannot be after to"
      });

    }


    const selectedForecast = req.query.forecast_range === 'selected';
    if (selectedForecast && toDate - fromDate > 367 * 86400000) {
      return res.status(400).json({error:'Forecast range must not exceed 366 calendar days.'});
    }

    /* =====================
       VALIDATE AREA
    ===================== */

    const normalizedArea =
      String(area)
        .trim()
        .toLowerCase();


    if (
      ![
        "all",
        "litho",
        "crown"
      ].includes(normalizedArea)
    ) {

      return res.status(400).json({
        error: "Invalid area"
      });

    }

    /* =====================================================
      OPTIONAL EXPLICIT LINE FILTER

      Used by Reports.

      If explicit lines are supplied, they override
      the Management area filter.
    ===================================================== */

    const explicitLines =
      String(lines || "")
        .split(",")
        .map(line =>
          String(line)
            .trim()
            .toUpperCase()
        )
        .filter(Boolean);


    /* =====================================================
       AREA HELPER
    ===================================================== */

    function getAreaLines() {

      if (normalizedArea === "litho") {

        return [
          "F1",
          "F2",
          "F3",
          "F4"
        ];

      }


      if (normalizedArea === "crown") {

        return [
          "L1",
          "L2",
          "L3",
          "L4",
          "L5",
          "L6",
          "L7"
        ];

      }


      return null;

    }

  const areaLines =
    explicitLines.length > 0
      ? explicitLines
      : getAreaLines();

    /* =====================================================
       1. MAINTENANCE MIX
    ===================================================== */

    const mixParams = [
      fromDate.toISOString(),
      toDate.toISOString()
    ];


    const mixConditions = [

      `te.executed_at >= $1::timestamptz`,

      `te.executed_at <= $2::timestamptz`

    ];


    if (areaLines) {

      mixParams.push(
        areaLines
      );

      mixConditions.push(
        `UPPER(TRIM(l.name)) = ANY($${mixParams.length}::text[])`
      );

    }


    const mixWhereSql =
      `WHERE ${mixConditions.join(" AND ")}`;


    const mixSql = `

      SELECT

        COUNT(te.id) FILTER (

          WHERE
            mt.breakdown_id IS NULL
            AND (
              pack_task.task_id IS NOT NULL
              OR COALESCE(mt.frequency_hours, 0) > 0
            )

        )::int
          AS preventive,


        COUNT(te.id) FILTER (

          WHERE
            mt.breakdown_id IS NULL

            AND COALESCE(
              mt.frequency_hours,
              0
            ) <= 0

            AND pack_task.task_id IS NULL
            AND mt.is_planned
                IS DISTINCT FROM false

        )::int
          AS planned,

        COUNT(te.id) FILTER (

          WHERE

            mt.breakdown_id IS NOT NULL

            OR (

              mt.breakdown_id IS NULL

              AND pack_task.task_id IS NULL
              AND mt.is_planned = false

              AND te.executed_at
                <= '2026-09-03T00:00:00+00'::timestamptz

            )

        )::int AS corrective


      FROM task_executions te

      JOIN maintenance_tasks mt
        ON mt.id = te.task_id

      LEFT JOIN preventive_package_visit_tasks pack_task
        ON pack_task.task_id = mt.id

      JOIN assets a
        ON a.id = mt.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id

      ${mixWhereSql}

    `;


    const mixResult =
      await pool.query(
        mixSql,
        mixParams
      );


    const mix =
      mixResult.rows[0] || {};


    const preventive =
      Number(mix.preventive) || 0;

    const planned =
      Number(mix.planned) || 0;

    const corrective =
      Number(mix.corrective) || 0;

    const maintenanceMix = {

        total:
          preventive +
          planned +
          corrective,

          preventive,
          planned,
          corrective

        };


    /* =====================================================
       2. SCHEDULE DELIVERY

       Same semantics as Daily Report.

       Historical occurrences:
       task_executions.prev_due_date

       Current open occurrence:
       maintenance_tasks.due_date
    ===================================================== */


    /* =====================
       LOAD RELEVANT EXECUTIONS
    ===================== */

    const executionParams = [
      fromDate.toISOString(),
      toDate.toISOString()
    ];


    const executionConditions = [

      `
        (
          te.prev_due_date BETWEEN
            $1::timestamptz
            AND
            $2::timestamptz

          OR

          te.executed_at BETWEEN
            $1::timestamptz
            AND
            $2::timestamptz
        )
      `

    ];


    if (areaLines) {

      executionParams.push(
        areaLines
      );

      executionConditions.push(
        `UPPER(TRIM(l.name)) = ANY($${executionParams.length}::text[])`
      );

    }


    const executionSql = `

      SELECT

        te.id AS execution_id,

        te.task_id,

        te.executed_at,

        te.prev_due_date,

        mt.frequency_hours,
        EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id) AS is_preventive_package,

        mt.is_planned,

        mt.breakdown_id

      FROM task_executions te

      JOIN maintenance_tasks mt
        ON mt.id = te.task_id

      JOIN assets a
        ON a.id = mt.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id

      WHERE
        ${executionConditions.join(" AND ")}

    `;


    const executionResult =
      await pool.query(
        executionSql,
        executionParams
      );


    /* =====================
       LOAD OPEN TASKS DUE
       INSIDE SELECTED PERIOD
    ===================== */

    const taskParams = [
      fromDate.toISOString(),
      toDate.toISOString()
    ];


    const taskConditions = [

      `mt.deleted_at IS NULL`,

      `mt.status != 'Done'`,

      `mt.due_date >= $1::timestamptz`,

      `mt.due_date <= $2::timestamptz`

    ];


    if (areaLines) {

      taskParams.push(
        areaLines
      );

      taskConditions.push(
        `UPPER(TRIM(l.name)) = ANY($${taskParams.length}::text[])`
      );

    }


    const taskSql = `

      SELECT

        mt.id,

        mt.due_date,

        mt.frequency_hours,
        EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id) AS is_preventive_package,

        mt.is_planned,

        mt.breakdown_id

      FROM maintenance_tasks mt

      JOIN assets a
        ON a.id = mt.asset_id

      LEFT JOIN lines l
        ON l.id = a.line_id

      WHERE
        ${taskConditions.join(" AND ")}

    `;


    const taskResult =
      await pool.query(
        taskSql,
        taskParams
      );


    /* =====================================================
       SCHEDULE DELIVERY HELPERS
    ===================================================== */

    function getCategory(row) {

      /*
        Corrective does not belong
        to Schedule Delivery.
      */

      if (
        row?.breakdown_id !== null &&
        row?.breakdown_id !== undefined
      ) {

        return null;

      }


      if (
        (row?.is_preventive_package === true || Number(row?.frequency_hours) > 0)
      ) {

        return "preventive";

      }


      if (
        row?.is_planned === false ||
        String(
          row?.is_planned
        ).toLowerCase() === "false"
      ) {

        return null;

      }


      return "planned";

    }


    function parseDate(value) {

      if (!value) {
        return null;
      }


      const date =
        new Date(value);


      return Number.isNaN(
        date.getTime()
      )
        ? null
        : date;

    }


    function inPeriod(date) {

      return (
        date &&
        date >= fromDate &&
        date <= toDate
      );

    }


    function createBucket() {

      return {

        scheduledDue: 0,

        fulfilled: 0,

        outstanding: 0,

        scheduleGap: 0,

        completedScheduled: 0,

        completedBeforePeriod: 0,

        backlogRecovered: 0,

        earlyCompleted: 0,

        deliveryRate: 0,

        fulfillmentRate: 0,

        totalDelivered: 0

      };

    }


    const delivery = {

      total:
        createBucket(),

      preventive:
        createBucket(),

      planned:
        createBucket()

    };


    function createSets() {

      return {

        scheduledDue:
          new Set(),

        completedScheduled:
          new Set(),

        completedBeforePeriod:
          new Set(),

        outstanding:
          new Set(),

        backlogRecovered:
          new Set(),

        earlyCompleted:
          new Set()

      };

    }


    const sets = {

      total:
        createSets(),

      preventive:
        createSets(),

      planned:
        createSets()

    };


    function getOccurrenceKey(
      row,
      dueDate
    ) {

      const taskId =
        row?.task_id ??
        row?.id ??
        "unknown";


      return (
        String(taskId) +
        "|" +
        dueDate.toISOString()
      );

    }


    function addToSet(
      category,
      metric,
      key
    ) {

      sets.total[metric].add(
        key
      );

      sets[category][metric].add(
        key
      );

    }


    /* =====================================================
       COMPLETED EXECUTIONS
    ===================================================== */

    executionResult.rows.forEach(row => {

      const category =
        getCategory(row);


      if (!category) {
        return;
      }


      const executedAt =
        parseDate(
          row.executed_at
        );


      const dueAt =
        parseDate(
          row.prev_due_date
        );


      /*
        Scheduled Delivery requires
        a historical due occurrence.
      */

      if (
        !executedAt ||
        !dueAt
      ) {

        return;

      }


      const key =
        getOccurrenceKey(
          row,
          dueAt
        );


      const dueInPeriod =
        inPeriod(
          dueAt
        );


      const executionInPeriod =
        inPeriod(
          executedAt
        );


      /* =====================
         SCHEDULED DUE
      ===================== */

      if (dueInPeriod) {

        addToSet(
          category,
          "scheduledDue",
          key
        );

      }


      /* =====================
         COMPLETED EARLIER

         Due in selected period,
         execution before period.
      ===================== */

      if (
        dueInPeriod &&
        executedAt < fromDate
      ) {

        addToSet(
          category,
          "completedBeforePeriod",
          key
        );

        return;

      }


      /*
        From here onward:
        execution must belong
        to selected period.
      */

      if (!executionInPeriod) {
        return;
      }


      /* =====================
         COMPLETED IN PERIOD
         FROM CURRENT SCHEDULE
      ===================== */

      if (dueInPeriod) {

        addToSet(
          category,
          "completedScheduled",
          key
        );

        return;

      }


      /* =====================
         BACKLOG RECOVERED
      ===================== */

      if (
        dueAt < fromDate
      ) {

        addToSet(
          category,
          "backlogRecovered",
          key
        );

        return;

      }


      /* =====================
         FUTURE DUE
         COMPLETED EARLY
      ===================== */

      if (
        dueAt > toDate
      ) {

        addToSet(
          category,
          "earlyCompleted",
          key
        );

      }

    });


    /* =====================================================
       CURRENT OPEN TASKS
       DUE INSIDE PERIOD
    ===================================================== */

    taskResult.rows.forEach(row => {

      const category =
        getCategory(row);


      if (!category) {
        return;
      }


      const dueAt =
        parseDate(
          row.due_date
        );


      if (
        !dueAt ||
        !inPeriod(dueAt)
      ) {

        return;
      }


      const key =
        getOccurrenceKey(
          {
            ...row,
            task_id: row.id
          },
          dueAt
        );


      addToSet(
        category,
        "scheduledDue",
        key
      );


      addToSet(
        category,
        "outstanding",
        key
      );

    });


    /* =====================================================
       FINALIZE DELIVERY
    ===================================================== */

    [
      "total",
      "preventive",
      "planned"
    ].forEach(category => {

      const bucket =
        delivery[category];


      const categorySets =
        sets[category];


      bucket.scheduledDue =
        categorySets
          .scheduledDue
          .size;


      bucket.completedScheduled =
        categorySets
          .completedScheduled
          .size;


      bucket.completedBeforePeriod =
        categorySets
          .completedBeforePeriod
          .size;


      bucket.outstanding =
        categorySets
          .outstanding
          .size;


      bucket.backlogRecovered =
        categorySets
          .backlogRecovered
          .size;


      bucket.earlyCompleted =
        categorySets
          .earlyCompleted
          .size;


      bucket.fulfilled =
        bucket.completedScheduled +
        bucket.completedBeforePeriod;


      bucket.scheduleGap =
        Math.max(
          0,
          bucket.scheduledDue -
          bucket.fulfilled
        );


      bucket.deliveryRate =
        bucket.scheduledDue > 0

          ? Math.round(
              bucket.completedScheduled *
              100 /
              bucket.scheduledDue
            )

          : 0;


      bucket.fulfillmentRate =
        bucket.scheduledDue > 0

          ? Math.round(
              bucket.fulfilled *
              100 /
              bucket.scheduledDue
            )

          : 0;


      bucket.totalDelivered =
        bucket.completedScheduled +
        bucket.backlogRecovered +
        bucket.earlyCompleted;

    });

  /* =========================================================
   3. RELIABILITY
========================================================= */


/* =====================
   RELIABILITY FILTERS
===================== */

const reliabilityParams = [
  fromDate.toISOString(),
  toDate.toISOString()
];


const reliabilityConditions = [

  `b.started_at >= $1::timestamptz`,

  `b.started_at <= $2::timestamptz`

];


if (areaLines) {

  reliabilityParams.push(
    areaLines
  );

  reliabilityConditions.push(
    `UPPER(TRIM(l.name)) = ANY($${reliabilityParams.length}::text[])`
  );

}


const reliabilityWhereSql =
  `WHERE ${reliabilityConditions.join(" AND ")}`;


/* =====================
   RELIABILITY SUMMARY
===================== */

const reliabilitySummarySql = `

  WITH breakdown_dt AS (

    SELECT

      b.id,
      b.status,
      b.started_at,
      b.closed_at,
      b.verified_down_seconds,

      l.name AS line_name,


      /* =====================
         RECORDED DOWN
      ===================== */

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
        AS recorded_down_seconds


    FROM breakdowns b


    JOIN assets a
      ON a.id = b.asset_id


    LEFT JOIN lines l
      ON l.id = a.line_id


    LEFT JOIN breakdown_state_history bsh
      ON bsh.breakdown_id = b.id


    ${reliabilityWhereSql}


    GROUP BY

      b.id,
      b.status,
      b.started_at,
      b.closed_at,
      b.verified_down_seconds,
      l.name

  ),


  effective_dt AS (

    SELECT

      id,
      status,
      line_name,

      COALESCE(

        verified_down_seconds,

        recorded_down_seconds

      )::bigint
        AS effective_down_seconds

    FROM breakdown_dt

  )


  SELECT

    COUNT(*)::int
      AS total_incidents,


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
      AS total_effective_down_seconds


  FROM effective_dt

`;


const reliabilitySummaryResult =
  await pool.query(
    reliabilitySummarySql,
    reliabilityParams
  );


const reliabilitySummary =
  reliabilitySummaryResult.rows[0] || {};


/* =====================
   DOWNTIME BY LINE
===================== */

const reliabilityByLineSql = `

  WITH breakdown_dt AS (

    SELECT

      b.id,
      b.status,
      b.started_at,
      b.closed_at,
      b.verified_down_seconds,

      l.name AS line_name,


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
        AS recorded_down_seconds


    FROM breakdowns b


    JOIN assets a
      ON a.id = b.asset_id


    LEFT JOIN lines l
      ON l.id = a.line_id


    LEFT JOIN breakdown_state_history bsh
      ON bsh.breakdown_id = b.id


    ${reliabilityWhereSql}


    GROUP BY

      b.id,
      b.status,
      b.started_at,
      b.closed_at,
      b.verified_down_seconds,
      l.name

  ),


  effective_dt AS (

    SELECT

      id,

      COALESCE(
        line_name,
        '—'
      ) AS line,

      COALESCE(

        verified_down_seconds,

        recorded_down_seconds

      )::bigint
        AS effective_down_seconds

    FROM breakdown_dt

  )


  SELECT

    line,

    COUNT(*)::int
      AS incidents,

    COALESCE(

      SUM(
        effective_down_seconds
      ),

      0

    )::bigint
      AS effective_down_seconds


  FROM effective_dt


  GROUP BY
    line


  ORDER BY
    effective_down_seconds DESC,
    line ASC

`;


const reliabilityByLineResult =
  await pool.query(
    reliabilityByLineSql,
    reliabilityParams
  );


/* =====================
   NORMALIZE RELIABILITY
===================== */

const reliability = {

  total_incidents:
    Number(
      reliabilitySummary.total_incidents
    ) || 0,


  active_incidents:
    Number(
      reliabilitySummary.active_incidents
    ) || 0,


  effective_down_seconds:
    Number(
      reliabilitySummary.total_effective_down_seconds
    ) || 0,


  downtime_by_line:
    reliabilityByLineResult.rows.map(
      row => ({

        line:
          row.line,

        incidents:
          Number(
            row.incidents
          ) || 0,

        effective_down_seconds:
          Number(
            row.effective_down_seconds
          ) || 0

      })
    )

};

/* =========================================================
   4. BACKLOG HEALTH
========================================================= */

const backlogParams = [];

const backlogConditions = [

  `mt.deleted_at IS NULL`,

  `mt.status <> 'Done'`,

  `mt.due_date IS NOT NULL`,

  `mt.due_date < NOW()`,

  /*
    Corrective / Restoration tasks are not
    part of scheduled maintenance backlog.
  */
  `mt.breakdown_id IS NULL`,

  /*
    Same classification protection used
    by Schedule Delivery.

    Preventive:
      frequency_hours > 0

    Planned:
      frequency_hours <= 0
      and not legacy is_planned=false
  */
  `(
      (COALESCE(mt.frequency_hours, 0) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

      OR

      mt.is_planned IS DISTINCT FROM false
   )`

];


if (areaLines) {

  backlogParams.push(
    areaLines
  );

  backlogConditions.push(
    `UPPER(TRIM(l.name)) =
      ANY($${backlogParams.length}::text[])`
  );

}


const backlogWhereSql =
  `WHERE ${backlogConditions.join(" AND ")}`;


/* =====================
   BACKLOG SUMMARY
===================== */

const backlogSql = `

  SELECT

    COUNT(*)::int
      AS overdue_tasks,


    COALESCE(
      SUM(
        COALESCE(
          mt.duration_min,
          0
        )
      ),
      0
    )::int
      AS workload_minutes,


    COUNT(*) FILTER (

      WHERE
        NOW() - mt.due_date
        <= INTERVAL '7 days'

    )::int
      AS age_1_7,


    COUNT(*) FILTER (

      WHERE
        NOW() - mt.due_date
          > INTERVAL '7 days'

        AND

        NOW() - mt.due_date
          <= INTERVAL '30 days'

    )::int
      AS age_8_30,


    COUNT(*) FILTER (

      WHERE
        NOW() - mt.due_date
          > INTERVAL '30 days'

    )::int
      AS age_over_30,


    COUNT(*) FILTER (

      WHERE
        LOWER(
          COALESCE(
            mt.impact,
            ''
          )
        )
        IN (
          'safety',
          'safety_quality'
        )

    )::int
      AS safety_overdue,


    COUNT(*) FILTER (

      WHERE
        LOWER(
          COALESCE(
            mt.impact,
            ''
          )
        )
        IN (
          'quality',
          'safety_quality'
        )

    )::int
      AS quality_overdue


  FROM maintenance_tasks mt


  JOIN assets a
    ON a.id = mt.asset_id


  LEFT JOIN lines l
    ON l.id = a.line_id


  ${backlogWhereSql}

`;


const backlogResult =
  await pool.query(
    backlogSql,
    backlogParams
  );


const backlogRow =
  backlogResult.rows[0] || {};


/* =====================
   NORMALIZE
===================== */

const backlogHealth = {

  overdue_tasks:
    Number(
      backlogRow.overdue_tasks
    ) || 0,


  workload_minutes:
    Number(
      backlogRow.workload_minutes
    ) || 0,


  age: {

    days_1_7:
      Number(
        backlogRow.age_1_7
      ) || 0,

    days_8_30:
      Number(
        backlogRow.age_8_30
      ) || 0,

    over_30:
      Number(
        backlogRow.age_over_30
      ) || 0

  },


  safety_overdue:
    Number(
      backlogRow.safety_overdue
    ) || 0,


  quality_overdue:
    Number(
      backlogRow.quality_overdue
    ) || 0

};

/* =========================================================
   5. MAINTENANCE EFFORT BY TYPE
========================================================= */

const effortParams = [
  fromDate.toISOString(),
  toDate.toISOString()
];


const effortConditions = [

  `te.executed_at >= $1::timestamptz`,

  `te.executed_at <= $2::timestamptz`

];


if (areaLines) {

  effortParams.push(
    areaLines
  );

  effortConditions.push(
    `UPPER(TRIM(l.name)) =
      ANY($${effortParams.length}::text[])`
  );

}


const effortWhereSql =
  `WHERE ${effortConditions.join(" AND ")}`;


/* =====================
   QUERY
===================== */

const effortSql = `

  SELECT


    /* =====================
       TOTAL
    ===================== */

    COUNT(te.id)::int
      AS total_executions,


    COUNT(te.duration_minutes)::int
      AS duration_recorded_executions,


    COALESCE(

      SUM(
        te.duration_minutes
      ),

      0

    )::int
      AS total_minutes,


    COALESCE(

      ROUND(
        AVG(
          te.duration_minutes
        )::numeric,
        1
      ),

      0

    )
      AS avg_duration_minutes,



    /* =====================
       PREVENTIVE
    ===================== */

    COUNT(te.id) FILTER (

      WHERE
        mt.breakdown_id IS NULL

        AND (COALESCE(
          mt.frequency_hours,
          0
        ) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

    )::int
      AS preventive_executions,


    COALESCE(

      SUM(
        te.duration_minutes
      ) FILTER (

        WHERE
          mt.breakdown_id IS NULL

          AND (COALESCE(
            mt.frequency_hours,
            0
          ) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

      ),

      0

    )::int
      AS preventive_minutes,



    /* =====================
       PLANNED
    ===================== */

    COUNT(te.id) FILTER (

      WHERE
        mt.breakdown_id IS NULL

        AND (COALESCE(
          mt.frequency_hours,
          0
        ) <= 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

        AND mt.is_planned
          IS DISTINCT FROM false

    )::int
      AS planned_executions,


    COALESCE(

      SUM(
        te.duration_minutes
      ) FILTER (

        WHERE
          mt.breakdown_id IS NULL

          AND (COALESCE(
            mt.frequency_hours,
            0
          ) <= 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

          AND mt.is_planned
            IS DISTINCT FROM false

      ),

      0

    )::int
      AS planned_minutes,

    /* =====================
      CORRECTIVE
      - New model: linked to Breakdown
      - Legacy model: is_planned = false
    ===================== */

    COUNT(te.id) FILTER (

      WHERE

        mt.breakdown_id IS NOT NULL

        OR (

          mt.breakdown_id IS NULL

          AND mt.is_planned = false
              AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id)

        )

    )::int
      AS corrective_executions,


    COALESCE(

      SUM(
        te.duration_minutes
      ) FILTER (

        WHERE

          mt.breakdown_id IS NOT NULL

          OR (

            mt.breakdown_id IS NULL

            AND mt.is_planned = false
              AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id)

          )

      ),

      0

    )::int
      AS corrective_minutes


  FROM task_executions te


  JOIN maintenance_tasks mt
    ON mt.id = te.task_id


  JOIN assets a
    ON a.id = mt.asset_id


  LEFT JOIN lines l
    ON l.id = a.line_id


  ${effortWhereSql}

`;


const effortResult =
  await pool.query(
    effortSql,
    effortParams
  );


const effortRow =
  effortResult.rows[0] || {};


/* =====================
   NORMALIZE
===================== */

const maintenanceEffort = {

  total_minutes:
    Number(
      effortRow.total_minutes
    ) || 0,


  total_executions:
    Number(
      effortRow.total_executions
    ) || 0,


  duration_recorded_executions:
    Number(
      effortRow.duration_recorded_executions
    ) || 0,


  avg_duration_minutes:
    Number(
      effortRow.avg_duration_minutes
    ) || 0,


  preventive: {

    minutes:
      Number(
        effortRow.preventive_minutes
      ) || 0,

    executions:
      Number(
        effortRow.preventive_executions
      ) || 0

  },


  planned: {

    minutes:
      Number(
        effortRow.planned_minutes
      ) || 0,

    executions:
      Number(
        effortRow.planned_executions
      ) || 0

  },


  corrective: {

    minutes:
      Number(
        effortRow.corrective_minutes
      ) || 0,

    executions:
      Number(
        effortRow.corrective_executions
      ) || 0

  }

};

/* =========================================================
   6. MAINTENANCE WORKLOAD FORECAST

   Next 7 calendar days
   - Preventive + Planned only
   - Corrective excluded
   - Overdue backlog shown separately
   - Overdue backlog NOT included in forecast
========================================================= */


/* =====================
   FORECAST FILTERS
===================== */

const forecastParams = selectedForecast ? [fromDate.toISOString(),toDate.toISOString()] : [];


const forecastConditions = [

  `mt.deleted_at IS NULL`,

  `mt.status <> 'Done'`,

  `mt.due_date IS NOT NULL`,

  /*
    Only work still due from now onward.
    Overdue work is shown separately.
  */
  `mt.due_date >= NOW()`,

  selectedForecast ? `mt.due_date >= $1::timestamptz AND mt.due_date <= $2::timestamptz` : `
    mt.due_date < ((DATE_TRUNC('day', NOW() AT TIME ZONE 'Europe/Athens') + INTERVAL '7 days') AT TIME ZONE 'Europe/Athens')
  `,

  /*
    Corrective / Restoration excluded
  */
  `mt.breakdown_id IS NULL`,

  /*
    Preventive + Planned only.
    Legacy is_planned=false excluded.
  */
  `
    (
      (COALESCE(
        mt.frequency_hours,
        0
      ) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

      OR

      (
        (COALESCE(
          mt.frequency_hours,
          0
        ) <= 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

        AND mt.is_planned
          IS DISTINCT FROM false
      )
    )
  `

];


if (areaLines) {

  forecastParams.push(
    areaLines
  );


  forecastConditions.push(

    `UPPER(TRIM(l.name)) =
      ANY($${forecastParams.length}::text[])`

  );

}


const forecastWhereSql =
  `WHERE ${forecastConditions.join(" AND ")}`;

/* =====================
   FORECAST QUERY
===================== */

const forecastSql = `

  SELECT

    TO_CHAR(
      mt.due_date
      AT TIME ZONE 'Europe/Athens',
      'YYYY-MM-DD'
    ) AS due_day,


    COUNT(*)::int
      AS total_tasks,


    COALESCE(
      SUM(
        COALESCE(
          mt.duration_min,
          0
        )
      ),
      0
    )::int
      AS total_minutes,


    COUNT(*) FILTER (

      WHERE

        (COALESCE(
          mt.frequency_hours,
          0
        ) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

    )::int
      AS preventive_tasks,


    COALESCE(

      SUM(
        COALESCE(
          mt.duration_min,
          0
        )
      ) FILTER (

        WHERE

          (COALESCE(
            mt.frequency_hours,
            0
          ) > 0 OR EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

      ),

      0

    )::int
      AS preventive_minutes,


    COUNT(*) FILTER (

      WHERE

        (COALESCE(
          mt.frequency_hours,
          0
        ) <= 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

        AND mt.is_planned
          IS DISTINCT FROM false

    )::int
      AS planned_tasks,


    COALESCE(

      SUM(
        COALESCE(
          mt.duration_min,
          0
        )
      ) FILTER (

        WHERE

          (COALESCE(
            mt.frequency_hours,
            0
          ) <= 0 AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks pp_member WHERE pp_member.task_id = mt.id))

          AND mt.is_planned
            IS DISTINCT FROM false

      ),

      0

    )::int
      AS planned_minutes


  FROM maintenance_tasks mt


  JOIN assets a
    ON a.id = mt.asset_id


  LEFT JOIN lines l
    ON l.id = a.line_id


  ${forecastWhereSql}


  GROUP BY

    TO_CHAR(
      mt.due_date
      AT TIME ZONE 'Europe/Athens',
      'YYYY-MM-DD'
    )


  ORDER BY

    due_day ASC

`;


const forecastResult =
  await pool.query(
    forecastSql,
    forecastParams
  );


/* =====================
   BUILD 7 CALENDAR DAYS
===================== */

const athensDateFormatter =
  new Intl.DateTimeFormat(
    "en-CA",
    {
      timeZone: "Europe/Athens",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }
  );


const todayAthens =
  athensDateFormatter.format(
    new Date()
  );


const [
  forecastYear,
  forecastMonth,
  forecastDay
] =
  (selectedForecast && athensDateFormatter.format(fromDate) > todayAthens ? athensDateFormatter.format(fromDate) : todayAthens)
    .split("-")
    .map(Number);


/*
  UTC is used only for safe
  date arithmetic here.
*/
const forecastCalendarStart =
  new Date(
    Date.UTC(
      forecastYear,
      forecastMonth - 1,
      forecastDay
    )
  );


const forecastRowsByDate =
  new Map(
    forecastResult.rows.map(
      row => [

        String(
          row.due_day
        ),

        row

      ]
    )
  );


const forecastCalendarEnd = selectedForecast
  ? new Date(athensDateFormatter.format(toDate)+'T00:00:00Z')
  : new Date(forecastCalendarStart.getTime()+6*86400000);
const forecastCalendarDays = Math.max(0,Math.round((forecastCalendarEnd-forecastCalendarStart)/86400000)+1);
const forecastDays = [];


for (
  let i = 0;
  i < forecastCalendarDays;
  i++
) {

  const calendarDate =
    new Date(
      forecastCalendarStart.getTime()
      +
      i * 86400000
    );


  const date =
    calendarDate
      .toISOString()
      .slice(0, 10);


  const row =
    forecastRowsByDate.get(
      date
    ) || {};


  forecastDays.push({

    date,

    tasks:
      Number(
        row.total_tasks
      ) || 0,

    minutes:
      Number(
        row.total_minutes
      ) || 0,


    preventive: {

      tasks:
        Number(
          row.preventive_tasks
        ) || 0,

      minutes:
        Number(
          row.preventive_minutes
        ) || 0

    },


    planned: {

      tasks:
        Number(
          row.planned_tasks
        ) || 0,

      minutes:
        Number(
          row.planned_minutes
        ) || 0

    }

  });

}


/* =====================
   FORECAST TOTALS
===================== */

const forecastTotalTasks =
  forecastResult.rows.reduce(
    (sum, row) =>
      sum +
      (
        Number(
          row.total_tasks
        ) || 0
      ),
    0
  );


const forecastTotalMinutes =
  forecastResult.rows.reduce(
    (sum, row) =>
      sum +
      (
        Number(
          row.total_minutes
        ) || 0
      ),
    0
  );


const forecastPreventiveTasks =
  forecastResult.rows.reduce(
    (sum, row) =>
      sum +
      (
        Number(
          row.preventive_tasks
        ) || 0
      ),
    0
  );


const forecastPreventiveMinutes =
  forecastResult.rows.reduce(
    (sum, row) =>
      sum +
      (
        Number(
          row.preventive_minutes
        ) || 0
      ),
    0
  );


const forecastPlannedTasks =
  forecastResult.rows.reduce(
    (sum, row) =>
      sum +
      (
        Number(
          row.planned_tasks
        ) || 0
      ),
    0
  );


const forecastPlannedMinutes =
  forecastResult.rows.reduce(
    (sum, row) =>
      sum +
      (
        Number(
          row.planned_minutes
        ) || 0
      ),
    0
  );


/* =====================
   PEAK DAY
===================== */

const forecastPeakDay =
  forecastDays.reduce(
    (peak, day) => {

      if (
        !peak ||
        day.minutes > peak.minutes
      ) {

        return day;

      }


      return peak;

    },
    null
  );


/* =====================
   NORMALIZE
===================== */

const maintenanceWorkloadForecast = {

  total_tasks:
    forecastTotalTasks,

  total_minutes:
    forecastTotalMinutes,


  preventive: {

    tasks:
      forecastPreventiveTasks,

    minutes:
      forecastPreventiveMinutes

  },


  planned: {

    tasks:
      forecastPlannedTasks,

    minutes:
      forecastPlannedMinutes

  },


  days:
    forecastDays,


  peak_day:
    forecastPeakDay,


  avg_minutes_per_day:
    Math.round(
      forecastTotalMinutes / Math.max(1,forecastCalendarDays)
    ),


  /*
    Current overdue scheduled workload.

    This comes directly from Backlog Health
    and is NOT included in forecast totals.
  */
  overdue_backlog: {

    tasks:
      backlogHealth.overdue_tasks,

    minutes:
      backlogHealth.workload_minutes

  }

};


    /* =====================================================
       RESPONSE
    ===================================================== */

    // One source row per ticket; conversion counts follow recorded resolution_type.
    // Failure is isolated so the existing Management widgets remain available.
    let foremanTickets = null;
    try {
      const ticketResult = await pool.query(`
        SELECT
          COUNT(*)::int AS submitted,
          COUNT(*) FILTER (WHERE mr.status = 'NEW')::int AS new_count,
          COUNT(*) FILTER (WHERE mr.status = 'UNDER_REVIEW')::int AS under_review,
          COUNT(*) FILTER (WHERE mr.status = 'CONVERTED')::int AS converted,
          COUNT(*) FILTER (WHERE mr.status = 'CLOSED')::int AS closed,
          COUNT(*) FILTER (WHERE mr.status NOT IN ('NEW','UNDER_REVIEW','CONVERTED','CLOSED') OR mr.status IS NULL)::int AS other_status,
          COUNT(*) FILTER (WHERE mr.status = 'CONVERTED' AND mr.resolution_type IN ('BREAKDOWN','EXISTING_BREAKDOWN'))::int AS breakdown,
          COUNT(*) FILTER (WHERE mr.status = 'CONVERTED' AND mr.resolution_type IN ('PLANNED_TASK','EXISTING_TASK'))::int AS planned_task,
          COUNT(*) FILTER (WHERE mr.status = 'CONVERTED' AND (mr.resolution_type NOT IN ('BREAKDOWN','EXISTING_BREAKDOWN','PLANNED_TASK','EXISTING_TASK') OR mr.resolution_type IS NULL))::int AS other_conversion,
          COUNT(*) FILTER (WHERE mr.priority = 'URGENT')::int AS urgent,
          COUNT(*) FILTER (WHERE mr.production_stopped IS TRUE)::int AS stopped
        FROM maintenance_reports mr
        JOIN assets a ON a.id = mr.asset_id
        LEFT JOIN lines l ON l.id = a.line_id
        WHERE mr.reported_at >= $1::timestamptz
          AND mr.reported_at <= $2::timestamptz
          AND ($3::text[] IS NULL OR UPPER(TRIM(l.name)) = ANY($3::text[]))
      `, [fromDate.toISOString(), toDate.toISOString(), areaLines]);
      foremanTickets = ticketResult.rows[0];
    } catch (ticketError) {
      console.error("Management Foreman ticket summary failed:", ticketError);
    }


    res.json({
      foreman_tickets: foremanTickets,

      period: {
        from:
          fromDate.toISOString(),

        to:
          toDate.toISOString()
      },


      area:
        normalizedArea,


      maintenance_mix: {

        total:
          preventive +
          planned +
          corrective,

        preventive,

        planned,

        corrective

      },


      schedule_delivery:
        delivery,

      reliability:
        reliability,

      backlog_health:
        backlogHealth,

      maintenance_effort:
        maintenanceEffort,

      maintenance_workload_forecast:
        maintenanceWorkloadForecast

    });


  } catch (err) {

    console.error(
      "GET /management-dashboard ERROR:",
      err
    );


    res.status(500).json({
      error:
        "Failed to load Management Dashboard"
    });

  }

});

/* =========================================================
   GET /tasks — ACTIVE MAINTENANCE TASKS

   Returns active Planned / Overdue Tasks for active Assets.

   INCIDENT REFERENCES
   ---------------------------------------------------------
   breakdown_id:
     Links a Restoration Task to its parent Breakdown.

   scheduled_maintenance_id:
     Links a Planned Task to its parent Scheduled Maintenance.

   maintenance_report_id / maintenance_report_code:
     Identifies a Planned Task that was created from a
     Maintenance Report (MR-xxxxx).

   IMPORTANT
   ---------------------------------------------------------
   - SM Tasks remain normal Planned Tasks.
   - MR-created Tasks remain normal Planned Tasks.
   - This route does not create or complete Tasks.
   - No Breakdown downtime is calculated or modified.
   - Completed Tasks are handled by the History endpoint.
========================================================= */

app.get("/tasks", async (req, res) => {
  try {

    const result = await pool.query(`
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
    `);


    res.json(result.rows);

  } catch (err) {

    console.error(
      "GET /tasks ERROR:",
      err.message
    );

    res.status(500).json({
      error: err.message
    });

  }
});


/*================================
   CREATE TASK

   Modes:
   1. Planned Open
   2. Planned Completed
   3. Legacy Unplanned Completed
=================================*/

app.post("/tasks", async (req, res) => {

  const {
    asset_id,
    section,
    unit,
    task,
    type,
    impact,
    due_date,
    notes,
    is_planned,

    technician_id,

    // Estimated duration — normal Planned only
    duration_min,

    // Actual duration — completed task only
    execution_duration_min,

    // Actual execution time
    execution_date,

    // NEW:
    // Planned task recorded directly as completed
    record_completed

  } = req.body;


  if (!asset_id || !task) {

    return res.status(400).json({
      error: "Missing required fields"
    });

  }


  const isPlanned =
    is_planned === true;


  const isCompletedPlanned =
    isPlanned &&
    record_completed === true;


  const isLegacyUnplanned =
    is_planned === false;


  /* =====================
     NORMAL PLANNED VALIDATION
  ===================== */

  if (
    isPlanned &&
    !isCompletedPlanned &&
    !due_date
  ) {

    return res.status(400).json({
      error:
        "Due date is required for a planned task"
    });

  }


  /* =====================
     COMPLETED TASK VALIDATION
  ===================== */

  if (
    isCompletedPlanned ||
    isLegacyUnplanned
  ) {

    if (!technician_id) {

      return res.status(400).json({
        error:
          "Technician is required for completed tasks"
      });

    }


    if (!execution_date) {

      return res.status(400).json({
        error:
          "Execution date is required for completed tasks"
      });

    }


    if (
      !Number.isFinite(
        Number(execution_duration_min)
      ) ||
      Number(execution_duration_min) < 0
    ) {

      return res.status(400).json({
        error:
          "Valid actual duration is required"
      });

    }

  }


  const client =
    await pool.connect();


  try {

    await client.query("BEGIN");
    if (!(await client.query("SELECT id FROM assets WHERE id=$1 AND active FOR SHARE", [asset_id])).rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Asset unavailable in Production" });
    }


    /* =====================
      RESOLVE EXECUTION DATA
    ===================== */

    let executionAt = null;

    let technicianName = null;


    if (
      isCompletedPlanned ||
      isLegacyUnplanned
    ) {

      executionAt =
        new Date(
          execution_date
        );

      /* =====================
        VALIDATE EXECUTION DATE
      ===================== */

      if (
        Number.isNaN(
          executionAt.getTime()
        )
      ) {

        throw new Error(
          "Invalid execution date"
        );

      }

      if (
        executionAt.getTime() >
        Date.now()
      ) {

        throw new Error(
          "Execution date cannot be in the future"
        );

      }

      /* =====================
        LOAD TECHNICIAN
      ===================== */

      const techRes =
        await client.query(
          `
          SELECT
            id,
            name

          FROM technicians

          WHERE id = $1
            AND active = true

          LIMIT 1
          `,
          [technician_id]
        );


      if (
        techRes.rows.length === 0
      ) {

        throw new Error(
          "Technician not found or inactive"
        );

      }


      technicianName =
        techRes.rows[0].name;

    }

    /* =====================
       RESOLVE TASK VALUES
    ===================== */

    let resolvedDueDate = null;

    let resolvedStatus = "Planned";

    let resolvedDurationMin = null;

    let completedAt = null;

    let completedBy = null;


    /* NORMAL PLANNED */

    if (
      isPlanned &&
      !isCompletedPlanned
    ) {

      resolvedDueDate =
        new Date(due_date);

      resolvedStatus =
        "Planned";

      resolvedDurationMin =
        Number.isFinite(
          Number(duration_min)
        )
          ? Number(duration_min)
          : null;

    }


    /* COMPLETED PLANNED */

    if (isCompletedPlanned) {

      /*
        Reporting rule:

        Due = Actual Completion
      */

      resolvedDueDate =
        executionAt;

      resolvedStatus =
        "Done";

      resolvedDurationMin =
        null;

      completedAt =
        executionAt;

      completedBy =
        technicianName;

    }

    /* LEGACY UNPLANNED */

    if (isLegacyUnplanned) {

      resolvedDueDate =
        null;

      resolvedStatus =
        "Done";

      resolvedDurationMin =
        null;

      completedAt =
        executionAt;

      completedBy =
        technicianName;

    }

    /* =====================
       INSERT TASK
    ===================== */

    const taskRes =
      await client.query(
        `
        INSERT INTO maintenance_tasks
          (
            asset_id,
            section,
            unit,
            task,
            type,
            impact,
            due_date,
            status,
            is_planned,
            duration_min,
            notes,
            completed_at,
            completed_by
          )

        VALUES
          (
            $1,$2,$3,$4,$5,$6,$7,
            $8,$9,$10,$11,$12,$13
          )

        RETURNING *
        `,
        [
          asset_id,                // $1
          section || null,         // $2
          unit || null,            // $3
          task,                    // $4
          type || null,            // $5
          impact || "normal",      // $6
          resolvedDueDate,         // $7
          resolvedStatus,          // $8
          isPlanned,               // $9
          resolvedDurationMin,     // $10
          notes || null,           // $11
          completedAt,             // $12
          completedBy              // $13
        ]
      );


    const newTask =
      taskRes.rows[0];


    /* =====================
       CREATE EXECUTION

       Only:
       - Completed Planned
       - Legacy Unplanned
    ===================== */

    if (
      isCompletedPlanned ||
      isLegacyUnplanned
    ) {

      await client.query(
        `
        INSERT INTO task_executions
          (
            task_id,
            asset_id,
            technician_id,
            executed_by,
            prev_due_date,
            executed_at,
            duration_minutes,
            notes
          )

        VALUES
          (
            $1,$2,$3,$4,
            $5,$6,$7,$8
          )
        `,
        [
          newTask.id,                         // $1
          asset_id,                           // $2
          technician_id,                      // $3
          technicianName,                     // $4

          /*
            Completed Planned:
            prev_due_date = execution time

            Legacy Unplanned:
            no artificial due
          */
          isCompletedPlanned
            ? executionAt
            : null,                           // $5

          executionAt,                        // $6

          Number(
            execution_duration_min
          ),                                  // $7

          notes || null                       // $8
        ]
      );

    }


    await client.query("COMMIT");


    return res.json({
      ...newTask,

      record_completed:
        isCompletedPlanned
    });


  } catch (err) {

    await client.query(
      "ROLLBACK"
    );


    console.error(
      "POST /tasks ERROR:",
      err
    );


    return res.status(500).json({
      error: err.message
    });


  } finally {

    client.release();

  }

});

/* BEGIN: Read preventive packages */
app.get("/preventive-packages", async (req, res) => {
  // Read the selected asset model from the Library filter.
  const model = typeof req.query.model === "string"
    ? req.query.model.trim()
    : "";

  if (!model) {
    return res.status(400).json({ error: "Asset model is required." });
  }

  try {
    // Load saved package definitions for this model, including task order.
    const { rows } = await pool.query(
      `
      SELECT id, asset_model, title, interval_months, tasks, archived_at, updated_at, xmin::text AS version
      FROM preventive_packages
      WHERE asset_model = $1 AND (archived_at IS NULL OR $2::boolean)
      ORDER BY title, id
      `,
      [model, req.query.include_archived === "true"]
    );

    return res.json({ packages: rows });
  } catch (error) {
    console.error("GET /preventive-packages failed:", error);
    return res.status(500).json({ error: "Could not load preventive packages." });
  }
});
/* END: Read preventive packages */


app.post("/preventive-packages/:id/archive", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const { admin_password, version } = req.body || {};
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n ||
      typeof admin_password !== "string" || !admin_password || !/^\d+$/.test(String(version || ""))) {
    return res.status(400).json({ error: "Invalid package ID, version or password." });
  }
  try {
    const { rows: [credentials] } = await pool.query("SELECT admin_password FROM roles_config ORDER BY id DESC LIMIT 1");
    if (!credentials?.admin_password || credentials.admin_password !== admin_password) {
      return res.status(401).json({ error: "Invalid Admin password." });
    }
    const { rows: [saved] } = await pool.query(
      `UPDATE preventive_packages SET archived_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND archived_at IS NULL AND xmin::text = $2
       RETURNING id::text, asset_model, title, interval_months, tasks, archived_at, updated_at, xmin::text AS version`,
      [id, String(version)]
    );
    if (!saved) return res.status(409).json({ error: "Το πακέτο έχει ήδη αρχειοθετηθεί ή άλλαξε. Ανοίξτε ξανά την τελευταία έκδοση." });
    return res.json({ package: saved });
  } catch (error) {
    console.error("Archive preventive package failed:", error);
    return res.status(500).json({ error: "Δεν αρχειοθετήθηκε το πακέτο." });
  }
});


app.patch("/preventive-packages/:id", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const body = req.body || {};
  const { title, interval_months, tasks, admin_password, version } = body;
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n ||
      typeof title !== "string" || !title.trim() ||
      !Number.isInteger(interval_months) || interval_months < 1 || interval_months > 2147483647 ||
      !Array.isArray(tasks) || !tasks.length || !/^\d+$/.test(String(version || "")) ||
      typeof admin_password !== "string" || !admin_password ||
      Object.keys(body).some(key => !["title", "interval_months", "tasks", "admin_password", "version"].includes(key))) {
    return res.status(400).json({ error: "Invalid package definition." });
  }
  const normalized = [];
  for (const item of tasks) {
    if (!item || typeof item.task !== "string" || !item.task.trim()) {
      return res.status(400).json({ error: "Every task requires a title." });
    }
    const task = { task: item.task.trim() };
    for (const field of ["section", "unit", "notes"]) {
      if (item[field] != null && typeof item[field] !== "string") {
        return res.status(400).json({ error: "Invalid task field: " + field });
      }
      task[field] = item[field]?.trim() || null;
    }
    task.duration_min = item.duration_min == null || item.duration_min === "" ? 0 : item.duration_min;
    task.impact = item.impact || "normal";
    if (!Number.isInteger(task.duration_min) || task.duration_min < 0 || task.duration_min > 2147483647 ||
        !["normal", "safety", "quality", "safety_quality"].includes(task.impact)) {
      return res.status(400).json({ error: "Invalid task duration or impact." });
    }
    normalized.push(task);
  }
  try {
    const { rows: [credentials] } = await pool.query(
      "SELECT admin_password FROM roles_config ORDER BY id DESC LIMIT 1"
    );
    if (!credentials?.admin_password || credentials.admin_password !== admin_password) {
      return res.status(401).json({ error: "Invalid Admin password." });
    }
    const { rows: [saved] } = await pool.query(
      `UPDATE preventive_packages SET title = $2, interval_months = $3, tasks = $4::jsonb, updated_at = NOW()
       WHERE id = $1 AND archived_at IS NULL AND xmin::text = $5
       RETURNING id::text, asset_model, title, interval_months, tasks, archived_at, updated_at, xmin::text AS version`,
      [id, title.trim(), interval_months, JSON.stringify(normalized), String(version)]
    );
    if (!saved) return res.status(409).json({ error: "Το πακέτο άλλαξε από άλλον χρήστη. Κλείστε και ανοίξτε ξανά για την τελευταία έκδοση. Το πρόχειρο διατηρήθηκε." });
    return res.json({ package: saved });
  } catch (error) {
    console.error("Update preventive package failed:", error);
    return res.status(500).json({ error: "Δεν αποθηκεύτηκε το πακέτο." });
  }
});



/* BEGIN: Create preventive package */
async function createPreventivePackage(req, res, withAssignment) {
  const { admin_password, asset_model, title, interval_months, tasks, asset_id, next_due_date } = req.body || {};
  const model = typeof asset_model === "string" ? asset_model.trim() : "";
  const packageTitle = typeof title === "string" ? title.trim() : "";

  // Require the Admin password for server-side confirmation.
  if (typeof admin_password !== "string" || !admin_password) {
    return res.status(400).json({ error: "Admin password is required." });
  }

  // Validate the package definition and the PostgreSQL integer range.
  if (
    (!withAssignment && !model) ||
    !packageTitle ||
    !Number.isInteger(interval_months) ||
    interval_months < 1 ||
    interval_months > 2147483647 ||
    !Array.isArray(tasks) ||
    tasks.length === 0
  ) {
    return res.status(400).json({
      error: withAssignment ? "Title, a positive interval in months and tasks are required." : "Asset model, title, a positive interval in months and tasks are required."
    });
  }

  if (withAssignment) {
    if (!Number.isInteger(asset_id) || asset_id < 1 || asset_id > 2147483647) {
      return res.status(400).json({ error: "A valid asset ID is required." });
    }

    if (
      typeof next_due_date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(next_due_date) ||
      next_due_date.startsWith("0000")
    ) {
      return res.status(400).json({ error: "A valid date in YYYY-MM-DD format is required." });
    }

    const date = new Date(next_due_date + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== next_due_date) {
      return res.status(400).json({ error: "A valid date in YYYY-MM-DD format is required." });
    }
  }

  // Copy the fields needed for future SM tasks and preserve the submitted order.
  const packageTasks = [];
  for (const item of tasks) {
    const taskTitle = typeof item?.task === "string" ? item.task.trim() : "";

    if (!taskTitle) {
      return res.status(400).json({ error: "Every task needs a title." });
    }

    const packageTask = { task: taskTitle };

    // Validate and copy optional text fields.
    for (const field of ["section", "unit", "notes", "impact"]) {
      const value = item[field];
      if (value == null) continue;

      if (typeof value !== "string") {
        return res.status(400).json({ error: `Invalid task field: ${field}.` });
      }

      packageTask[field] = value.trim();
    }

    // Accept an optional estimated duration in minutes.
    if (item.duration_min != null && item.duration_min !== "") {
      const duration = typeof item.duration_min === "string"
        ? Number(item.duration_min.trim())
        : item.duration_min;

      if (!Number.isFinite(duration) || duration < 0) {
        return res.status(400).json({ error: "Invalid task duration." });
      }

      packageTask.duration_min = duration;
    }

    packageTasks.push(packageTask);
  }

  try {
    // Check the submitted password against the current Admin configuration.
    const { rows: credentials } = await pool.query(`
      SELECT admin_password
      FROM roles_config
      ORDER BY id DESC
      LIMIT 1
    `);

    const expectedPassword = credentials[0]?.admin_password;
    if (!expectedPassword || admin_password !== expectedPassword) {
      return res.status(401).json({ error: "Invalid Admin password." });
    }

    if (withAssignment) {
      // Derive the model from the selected asset and save both records atomically.
      const { rows } = await pool.query(
        `
        WITH selected_asset AS (
          SELECT id, model
          FROM assets
          WHERE id = $1 AND active AND btrim(model) <> ''
          FOR SHARE
        ),
        created_package AS (
          INSERT INTO preventive_packages (asset_model, title, interval_months, tasks)
          SELECT model, $2, $3, $4::jsonb
          FROM selected_asset
          RETURNING id, asset_model, title, interval_months, tasks, updated_at
        ),
        created_assignment AS (
          INSERT INTO preventive_package_assignments (package_id, asset_id, next_due_date)
          SELECT p.id, a.id, $5::date
          FROM created_package p
          CROSS JOIN selected_asset a
          RETURNING id::text, package_id::text, asset_id, next_due_date::text
        )
        SELECT
          json_build_object(
            'id', p.id::text,
            'asset_model', p.asset_model,
            'title', p.title,
            'interval_months', p.interval_months,
            'tasks', p.tasks,
            'updated_at', p.updated_at
          ) AS package,
          row_to_json(a) AS assignment
        FROM created_package p
        CROSS JOIN created_assignment a
        `,
        [asset_id, packageTitle, interval_months, JSON.stringify(packageTasks), next_due_date]
      );

      if (!rows.length) {
        return res.status(400).json({ error: "The selected asset does not exist or has no model." });
      }

      return res.status(201).json(rows[0]);
    }

    // Save the package definition and return the new record to the caller.
    const { rows } = await pool.query(
      `
      INSERT INTO preventive_packages (asset_model, title, interval_months, tasks)
      VALUES ($1, $2, $3, $4::jsonb)
      RETURNING id, asset_model, title, interval_months, tasks, updated_at
      `,
      [model, packageTitle, interval_months, JSON.stringify(packageTasks)]
    );

    return res.status(201).json({ package: rows[0] });
  } catch (error) {
    console.error("POST " + req.path + " failed:", error);
    return res.status(500).json({ error: "Could not create preventive package." });
  }
}

app.post("/preventive-packages", requireAdmin, (req, res) =>
  createPreventivePackage(req, res, false)
);

app.post("/preventive-packages/with-assignment", requireAdmin, (req, res) =>
  createPreventivePackage(req, res, true)
);
/* END: Create preventive package */


/* BEGIN: Create preventive package assignment */
app.post("/preventive-package-assignments", requireAdmin, async (req, res) => {
  const { admin_password, package_id, asset_id, next_due_date } = req.body || {};
  const packageId = typeof package_id === "string" ? package_id
    : Number.isSafeInteger(package_id) ? String(package_id) : "";

  if (typeof admin_password !== "string" || !admin_password) {
    return res.status(400).json({ error: "Admin password is required." });
  }

  if (
    !/^[1-9]\d{0,18}$/.test(packageId) ||
    BigInt(packageId) > 9223372036854775807n ||
    !Number.isInteger(asset_id) ||
    asset_id < 1 ||
    asset_id > 2147483647
  ) {
    return res.status(400).json({ error: "Valid package and asset IDs are required." });
  }

  if (
    typeof next_due_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(next_due_date) ||
    next_due_date.startsWith("0000")
  ) {
    return res.status(400).json({ error: "A valid date in YYYY-MM-DD format is required." });
  }

  // Reject dates that JavaScript would normalize, such as February 30.
  const date = new Date(next_due_date + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== next_due_date) {
    return res.status(400).json({ error: "A valid date in YYYY-MM-DD format is required." });
  }

  try {
    const { rows: credentials } = await pool.query(`
      SELECT admin_password
      FROM roles_config
      ORDER BY id DESC
      LIMIT 1
    `);

    const expectedPassword = credentials[0]?.admin_password;
    if (!expectedPassword || admin_password !== expectedPassword) {
      return res.status(401).json({ error: "Invalid Admin password." });
    }

    // Check model compatibility and create the assignment in one statement.
    const { rows: [result] } = await pool.query(
      `
      WITH compatible AS (
        SELECT p.id AS package_id, a.id AS asset_id
        FROM preventive_packages p
        JOIN assets a ON a.model = p.asset_model
        WHERE p.id = $1 AND a.active AND a.id = $2 AND p.archived_at IS NULL
        FOR SHARE OF p, a
      ),
      inserted AS (
        INSERT INTO preventive_package_assignments (package_id, asset_id, next_due_date)
        SELECT package_id, asset_id, $3::date
        FROM compatible
        ON CONFLICT (package_id, asset_id) DO NOTHING
        RETURNING id::text, package_id::text, asset_id, next_due_date::text
      )
      SELECT
        EXISTS (SELECT 1 FROM compatible) AS compatible,
        (SELECT row_to_json(inserted) FROM inserted) AS assignment
      `,
      [packageId, asset_id, next_due_date]
    );

    if (!result.compatible) {
      return res.status(400).json({ error: "Package and asset must exist and have the same model." });
    }

    if (!result.assignment) {
      return res.status(409).json({ error: "This package is already assigned to this asset." });
    }

    return res.status(201).json({ assignment: result.assignment });
  } catch (error) {
    console.error("POST /preventive-package-assignments failed:", error);
    return res.status(500).json({ error: "Could not create preventive package assignment." });
  }
});
/* END: Create preventive package assignment */

/* BEGIN: Read preventive package assignments */
app.get("/preventive-package-assignments", async (req, res) => {
  const model = typeof req.query.model === "string"
    ? req.query.model.trim()
    : "";

  if (!model) {
    return res.status(400).json({ error: "Asset model is required." });
  }

  try {
    const { rows } = await pool.query(
      `
      SELECT
        a.id::text AS assignment_id,
        p.id::text AS package_id,
        p.title,
        p.asset_model,
        p.interval_months,
        asset.id AS asset_id,
        asset.serial_number,
        a.next_due_date::text AS next_due_date
      FROM preventive_package_assignments a
      JOIN preventive_packages p ON p.id = a.package_id
      JOIN assets asset ON asset.id = a.asset_id
      WHERE p.asset_model = $1 AND asset.active AND p.archived_at IS NULL
      ORDER BY a.next_due_date, p.title, a.id
      `,
      [model]
    );

    return res.json({ assignments: rows });
  } catch (error) {
    console.error("GET /preventive-package-assignments failed:", error);
    return res.status(500).json({ error: "Could not load package assignments." });
  }
});
/* END: Read preventive package assignments */

/* BEGIN: Schedule first preventive package visit */
app.post("/preventive-packages/schedule", requireAdmin, async (req, res) => {
  const {
    request_id, admin_password, asset_id, title, interval_months, next_due_date, tasks
  } = req.body || {};
  const packageTitle = typeof title === "string" ? title.trim() : "";

  // The planner sends absolute UTC timestamps produced by Date.toISOString().
  function parsePlannerTime(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
      return null;
    }

    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value ? date : null;
  }

  if (typeof admin_password !== "string" || !admin_password) {
    return res.status(400).json({ error: "Admin password is required." });
  }

  if (
    typeof request_id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request_id) ||
    !Number.isInteger(asset_id) || asset_id < 1 || asset_id > 2147483647 ||
    !packageTitle ||
    !Number.isInteger(interval_months) || interval_months < 1 || interval_months > 2147483647 ||
    typeof next_due_date !== "string" || next_due_date.startsWith("0000") ||
    !parsePlannerTime(next_due_date + "T00:00:00.000Z") ||
    !Array.isArray(tasks) || !tasks.length
  ) {
    return res.status(400).json({ error: "Valid request ID, asset, title, interval, cycle date and tasks are required." });
  }

  const scheduledTasks = [];
  const validImpacts = ["normal", "safety", "quality", "safety_quality"];
  let previousEnd = null;

  for (const item of tasks) {
    const task = typeof item?.task === "string" ? item.task.trim() : "";
    if (!task) {
      return res.status(400).json({ error: "Every task needs a title." });
    }

    const start = parsePlannerTime(item.planned_start_at);
    const end = parsePlannerTime(item.planned_end_at);
    const duration = item.duration_min;

    if (
      !start || !end ||
      !Number.isInteger(duration) || duration < 0 || duration > 2147483647 ||
      end - start !== duration * 60000 ||
      (previousEnd && start < previousEnd)
    ) {
      return res.status(400).json({ error: "Invalid or overlapping schedule for task: " + task });
    }

    const fields = {};
    for (const field of ["section", "unit", "notes", "impact"]) {
      const value = item[field];
      if (value != null && typeof value !== "string") {
        return res.status(400).json({ error: "Invalid task field: " + field });
      }
      fields[field] = value?.trim() || null;
    }

    const impact = fields.impact?.toLowerCase() || "normal";
    if (!validImpacts.includes(impact)) {
      return res.status(400).json({ error: "Invalid impact for task: " + task });
    }

    scheduledTasks.push({
      task, section: fields.section, unit: fields.unit, notes: fields.notes,
      impact, duration_min: duration,
      planned_start_at: start.toISOString(), planned_end_at: end.toISOString()
    });
    previousEnd = end;
  }

  const requestId = request_id.toLowerCase();
  const firstStart = scheduledTasks[0].planned_start_at;
  const lastEnd = scheduledTasks[scheduledTasks.length - 1].planned_end_at;
  const templateTasks = scheduledTasks.map(({ planned_start_at, planned_end_at, ...task }) => task);
  const requestPayload = JSON.stringify([asset_id, packageTitle, interval_months, next_due_date, scheduledTasks]);

  let client;
  let transactionOpen = false;

  try {
    const { rows: credentials } = await pool.query(`
      SELECT admin_password
      FROM roles_config
      ORDER BY id DESC
      LIMIT 1
    `);
    if (!credentials[0]?.admin_password || admin_password !== credentials[0].admin_password) {
      return res.status(401).json({ error: "Invalid Admin password." });
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionOpen = true;

    // Serialize retries for this key before checking whether it has already committed.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [requestId]);
    const { rows: [existing] } = await client.query(
      `
      SELECT
        v.id::text AS visit_id,
        a.id::text AS assignment_id,
        a.package_id::text,
        v.cycle_due_date::text,
        v.request_fingerprint = md5($2::text) AS same_request,
        ARRAY(
          SELECT link.task_id
          FROM preventive_package_visit_tasks link
          WHERE link.visit_id = v.id
          ORDER BY link.task_order
        ) AS task_ids
      FROM preventive_package_visits v
      JOIN preventive_package_assignments a ON a.id = v.assignment_id
      WHERE v.request_id = $1::uuid
      `,
      [requestId, requestPayload]
    );

    if (existing) {
      await client.query("COMMIT");
      transactionOpen = false;
      const { same_request, ...result } = existing;
      if (!same_request) {
        return res.status(409).json({ error: "Request ID already used with a different schedule." });
      }
      return res.status(200).json(result);
    }

    const { rows: [asset] } = await client.query(
      "SELECT id, model FROM assets WHERE id = $1 AND active AND btrim(model) <> '' FOR SHARE",
      [asset_id]
    );

    if (!asset) {
      await client.query("ROLLBACK");
      transactionOpen = false;
      return res.status(400).json({ error: "The selected asset does not exist or has no model." });
    }

    const { rows: [savedPackage] } = await client.query(
      `
      INSERT INTO preventive_packages (asset_model, title, interval_months, tasks)
      VALUES ($1, $2, $3, $4::jsonb)
      RETURNING id::text
      `,
      [asset.model, packageTitle, interval_months, JSON.stringify(templateTasks)]
    );

    const { rows: [assignment] } = await client.query(
      `
      INSERT INTO preventive_package_assignments (package_id, asset_id, next_due_date)
      VALUES ($1, $2, $3::date)
      RETURNING id::text
      `,
      [savedPackage.id, asset.id, next_due_date]
    );

    const { rows: [visit] } = await client.query(
      `
      INSERT INTO preventive_package_visits (
        assignment_id, cycle_due_date, scheduled_start_at, scheduled_end_at, request_id, request_fingerprint
      )
      VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz, $5::uuid, md5($6::text))
      RETURNING id::text
      `,
      [assignment.id, next_due_date, firstStart, lastEnd, requestId, requestPayload]
    );

    const taskIds = [];
    for (const [index, task] of scheduledTasks.entries()) {
      const { rows: [savedTask] } = await client.query(
        `
        INSERT INTO maintenance_tasks (
          asset_id, task, section, unit, type, impact, status,
          planned_start_at, due_date, frequency_hours, duration_min, notes, is_planned
        )
        VALUES ($1, $2, $3, $4, 'Planned', $5, 'Planned', $6, $7, NULL, $8, $9, true)
        RETURNING id
        `,
        [
          asset.id, task.task, task.section, task.unit, task.impact,
          task.planned_start_at, task.planned_end_at, task.duration_min, task.notes
        ]
      );

      await client.query(
        "INSERT INTO preventive_package_visit_tasks (visit_id, task_id, task_order) VALUES ($1, $2, $3)",
        [visit.id, savedTask.id, index + 1]
      );
      taskIds.push(savedTask.id);
    }

    await client.query("COMMIT");
    transactionOpen = false;
    return res.status(201).json({
      package_id: savedPackage.id,
      assignment_id: assignment.id,
      visit_id: visit.id,
      cycle_due_date: next_due_date,
      task_ids: taskIds
    });
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK").catch(rollbackError => {
        console.error("Preventive package visit rollback failed:", rollbackError.code);
      });
    }

    console.error("POST /preventive-packages/schedule failed:", error.code || error.name);
    return res.status(500).json({ error: "Could not schedule preventive package." });
  } finally {
    client?.release();
  }
});
/* END: Schedule first preventive package visit */

/* BEGIN: Read preventive package visits ready to close */
app.get("/preventive-package-visits/ready-to-close", async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        v.id::text AS preventive_package_visit_id,
        p.id::text AS preventive_package_id,
        COALESCE(v.definition_snapshot->>'title', p.title) AS preventive_package_title,
        COALESCE((v.definition_snapshot->>'interval_months')::int, p.interval_months) AS preventive_package_interval_months,
        v.cycle_due_date::text AS preventive_package_cycle_due_date,
        v.scheduled_end_at AS due_date,
        task_summary.task_count AS preventive_package_task_count,
        task_summary.task_count AS preventive_package_done_count,
        asset.id AS asset_id,
        asset.model AS machine_name,
        asset.serial_number,
        l.code AS line_code
      FROM preventive_package_visits v
      JOIN preventive_package_assignments a ON a.id = v.assignment_id
      JOIN preventive_packages p ON p.id = a.package_id
      JOIN assets asset ON asset.id = a.asset_id
      LEFT JOIN lines l ON l.id = asset.line_id
      JOIN LATERAL (
        SELECT
          count(*)::int AS task_count,
          bool_and(t.status IS NOT DISTINCT FROM 'Done' AND t.deleted_at IS NULL) AS all_done
        FROM preventive_package_visit_tasks link
        JOIN maintenance_tasks t ON t.id = link.task_id
        WHERE link.visit_id = v.id
      ) task_summary ON task_summary.task_count > 0 AND task_summary.all_done
      WHERE v.closed_at IS NULL
      ORDER BY v.scheduled_end_at, v.id
    `);

    return res.json({ visits: rows });
  } catch (error) {
    console.error("GET preventive package visits ready to close failed:", error);
    return res.status(500).json({ error: "Could not load preventive packs ready to close." });
  }
});
/* END: Read preventive package visits ready to close */

/* Safe closed-visit Undo. Administrative mutation requires the existing Admin password. */
const ppUndoUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function ppUndoError(message,status=409){const error=new Error(message);error.status=status;throw error;}
async function ppUndoViewer(db,value,password){
 const id=Number(value);if(!Number.isSafeInteger(id)||id<=0)ppUndoError('Invalid user.',400);
 const {rows:[viewer]}=await db.query('SELECT id,name,role,active,is_user FROM technicians WHERE id=$1',[id]);
 if(!viewer?.active||!viewer.is_user||!['admin','planner'].includes(String(viewer.role).trim().toLowerCase()))ppUndoError('Admin or Planner access required.',403);
 if(password!==undefined){const {rows:[cfg]}=await db.query('SELECT admin_password FROM roles_config ORDER BY id DESC LIMIT 1');const a=Buffer.from(typeof password==='string'?password:''),b=Buffer.from(cfg?.admin_password||'');if(!b.length||a.length!==b.length||!timingSafeEqual(a,b))ppUndoError('Invalid Admin password.',403);}
 return viewer;
}
async function ppUndoReferences(db,taskIds,executionIds,nextId){
 const {rows}=await db.query(`SELECT c.conrelid::regclass::text AS child_table,c.confrelid::regclass::text AS parent_table,
  c.confrelid='maintenance_tasks'::regclass AS is_task,c.confrelid='task_executions'::regclass AS is_execution,c.confrelid='preventive_package_visit_tasks'::regclass AS is_link,
  c.conrelid='preventive_package_visit_tasks'::regclass AND c.confrelid IN ('maintenance_tasks'::regclass,'preventive_package_visits'::regclass) AS allowed_link,
  string_agg(format('r.%I=t.%I',ca.attname,pa.attname),' AND ' ORDER BY k.ord) AS joins
 FROM pg_constraint c CROSS JOIN LATERAL unnest(c.conkey,c.confkey) WITH ORDINALITY k(child_att,parent_att,ord)
 JOIN pg_attribute ca ON ca.attrelid=c.conrelid AND ca.attnum=k.child_att
 JOIN pg_attribute pa ON pa.attrelid=c.confrelid AND pa.attnum=k.parent_att
 WHERE c.contype='f' AND c.confrelid IN ('maintenance_tasks'::regclass,'task_executions'::regclass,'preventive_package_visits'::regclass,'preventive_package_visit_tasks'::regclass)
 GROUP BY c.oid,c.conrelid,c.confrelid`);
 for(const ref of rows){const ids=ref.is_task?taskIds:ref.is_execution?executionIds:[nextId];if(!ids.length)continue;
  const {rows:[result]}=await db.query(`SELECT EXISTS(SELECT 1 FROM ${ref.child_table} r JOIN ${ref.parent_table} t ON ${ref.joins}
   WHERE t.${ref.is_link?'visit_id':'id'}=ANY($1::bigint[]) AND ${ref.allowed_link?'r.visit_id IS DISTINCT FROM $2::bigint':'$2::bigint IS NOT NULL'}) AS linked`,[ids,nextId]);
  if(result.linked)ppUndoError('Other records refer to this operation ('+ref.child_table+'). Manual review required.');
 }
}
async function ppUndoPlan(db,id,lock=false){
 const {rows:[head]}=await db.query('SELECT assignment_id FROM preventive_package_visits WHERE id=$1',[id]);if(!head)ppUndoError('Visit not found.',404);
 if(lock){
  await db.query('SELECT id FROM preventive_package_visits WHERE assignment_id=$1 ORDER BY id FOR UPDATE',[head.assignment_id]);
  await db.query('SELECT id FROM preventive_package_assignments WHERE id=$1 FOR UPDATE',[head.assignment_id]);
  await db.query('SELECT p.id FROM preventive_packages p JOIN preventive_package_assignments a ON a.package_id=p.id WHERE a.id=$1 FOR SHARE OF p',[head.assignment_id]);
 }
 const {rows:[v]}=await db.query(`SELECT v.*,a.asset_id AS assigned_asset_id,a.next_due_date::text AS assignment_due,p.archived_at FROM preventive_package_visits v
  JOIN preventive_package_assignments a ON a.id=v.assignment_id JOIN preventive_packages p ON p.id=a.package_id JOIN assets asset ON asset.id=a.asset_id AND asset.active WHERE v.id=$1`,[id]);
 if(!v?.closed_at)ppUndoError('Undo Visit requires a closed visit.');
 if(!v.rollover_closed_state)ppUndoError('This older closed visit has no rollover backup. Manual review is required.');
 if(v.archived_at)ppUndoError('This package is archived. Manual review is required.');
 const {rows:children}=await db.query('SELECT * FROM preventive_package_visits WHERE rollover_parent_visit_id=$1 ORDER BY id',[id]);
 if(children.length!==1||children[0].closed_at)ppUndoError('The automatically created next visit is missing or already closed.');
 const child=children[0],childId=String(child.id);
 if(!child.rollover_initial_state)ppUndoError('The next visit has no creation snapshot.');
 const {rows:[latest]}=await db.query(`SELECT EXISTS(SELECT 1 FROM preventive_package_visits WHERE assignment_id=$1 AND id<>$2 AND closed_at IS NOT NULL
  AND (closed_at>$3 OR (closed_at=$3 AND id>$2))) AS newer`,[v.assignment_id,id,v.closed_at]);
 if(latest.newer)ppUndoError('Only the latest closed visit can be undone.');
 const {rows:open}=await db.query('SELECT id FROM preventive_package_visits WHERE assignment_id=$1 AND closed_at IS NULL ORDER BY id',[v.assignment_id]);
 if(open.length!==1||String(open[0].id)!==childId)ppUndoError('The assignment has unexpected active visits.');
 if(lock){
  await db.query('SELECT t.id FROM maintenance_tasks t JOIN preventive_package_visit_tasks l ON l.task_id=t.id WHERE l.visit_id=ANY($1::bigint[]) ORDER BY t.id FOR UPDATE OF t',[[id,childId]]);
  await db.query('SELECT e.id FROM task_executions e WHERE e.task_id IN(SELECT task_id FROM preventive_package_visit_tasks WHERE visit_id=ANY($1::bigint[])) ORDER BY e.id FOR UPDATE',[[id,childId]]);
 }
 const {rows:[states]}=await db.query(`SELECT public.cmms_pp_visit_state($1) AS source,public.cmms_pp_visit_state($2) AS next,
  public.cmms_pp_visit_state($1)=(SELECT rollover_closed_state FROM preventive_package_visits WHERE id=$1) AS source_matches,public.cmms_pp_visit_state($2)=(SELECT rollover_initial_state FROM preventive_package_visits WHERE id=$2) AS next_matches`,[id,childId]);
 if(!states.source_matches)ppUndoError('The closed visit changed after completion. Manual review required.');
 if(!states.next_matches)ppUndoError('The next visit or its tasks changed. Nothing can be removed automatically.');
 const source=states.source,next=states.next;
 if(next.visit.cycle_due_date!==v.assignment_due)ppUndoError('Assignment next date differs from the next visit.');
 if(!source.tasks.length||!next.tasks.length||source.tasks.some(t=>t.status!=='Done'||t.deleted_at)||next.tasks.some(t=>t.status!=='Planned'||t.deleted_at)||next.executions.length)ppUndoError('Unexpected task state in the closed or next visit.');
 for(const task of source.tasks){const executions=source.executions.filter(e=>String(e.task_id)===String(task.id));if(executions.length!==1||!executions[0].prev_due_date)ppUndoError('An original due date is missing or a task has multiple executions.');}
 if([...source.tasks,...next.tasks].some(t=>String(t.asset_id)!==String(v.assigned_asset_id)))ppUndoError('A work task belongs to another Asset.');
 const {rows:[shared]}=await db.query('SELECT EXISTS(SELECT 1 FROM preventive_package_visit_tasks WHERE task_id=ANY($1::integer[]) AND visit_id<>$2) AS shared',[source.tasks.map(t=>String(t.id)),id]);if(shared.shared)ppUndoError('A source task is linked to another visit.');
 const taskIds=next.tasks.map(t=>String(t.id)),executionIds=source.executions.map(e=>String(e.id));
 const {rows:[files]}=await db.query(`SELECT EXISTS(SELECT 1 FROM attachments WHERE (entity_type='PREVENTIVE_VISIT' AND entity_id=$1)
  OR (entity_type='TASK' AND entity_id=ANY($2::bigint[]))) AS attached`,[childId,taskIds]);
 if(files.attached)ppUndoError('The next visit or its tasks have attachments. Manual review required.');
 await ppUndoReferences(db,taskIds,executionIds,childId);
 const {rows:[backup]}=await db.query('SELECT public.cmms_pp_undo_state($1,$2,$3) AS state,public.cmms_pp_undo_state($1,$2,$3)::text AS state_text',[id,childId,v.assignment_id]);
 const beforeText=backup.state_text||JSON.stringify(backup.state);
 const token=createHash('sha256').update(beforeText).digest('hex');
 return{visit_id:String(id),next_visit_id:childId,assignment_id:String(v.assignment_id),cycle_due_date:source.visit.cycle_due_date,
  task_ids:source.tasks.map(t=>String(t.id)),execution_ids:executionIds,next_task_ids:taskIds,source,next,before:backup.state,before_text:beforeText,token};
}
app.get('/preventive-package-visits/:id/undo-preview',async(req,res)=>{
 let client;try{if(!/^[1-9]\d{0,17}$/.test(req.params.id))ppUndoError('Invalid visit.',400);client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await ppUndoViewer(client,req.query.technician_id);
  const plan=await ppUndoPlan(client,req.params.id);await client.query('COMMIT');res.json({allowed:true,visit_id:plan.visit_id,next_visit_id:plan.next_visit_id,next_cycle_due_date:plan.next.visit.cycle_due_date,cycle_due_date:plan.cycle_due_date,task_ids:plan.task_ids,execution_ids:plan.execution_ids,next_task_ids:plan.next_task_ids,token:plan.token});
 }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});if(error.status===409)return res.json({allowed:false,reason:error.message});res.status(error.status||500).json({error:error.status?error.message:'Could not preview closed-visit Undo.'});}finally{client?.release();}
});
app.post('/preventive-package-visits/:id/undo-visit',async(req,res)=>{
 let client;try{
  const b=req.body||{},reason=typeof b.reason==='string'?b.reason.trim():'';
  if(!/^[1-9]\d{0,17}$/.test(req.params.id)||!ppUndoUUID.test(b.request_id||'')||typeof b.token!=='string'||!/^[a-f0-9]{64}$/.test(b.token)||reason.length<3||reason.length>1000||typeof b.admin_password!=='string'||Object.keys(b).some(k=>!['request_id','token','reason','admin_password'].includes(k)))ppUndoError('Enter a reason, preview token and Admin password.',400);
  client=await pool.connect();await client.query('BEGIN');await client.query("SET LOCAL lock_timeout='5s'");const viewer=await ppUndoViewer(client,req.query.technician_id,b.admin_password);
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[b.request_id]);
  const {rows:[replayed]}=await client.query('SELECT * FROM preventive_visit_undo_audit WHERE id=$1',[b.request_id]);
  if(replayed){if(replayed.restored_at)ppUndoError('This Undo was rolled back. Run a new preview.');if(String(replayed.visit_id)!==req.params.id||Number(replayed.actor_id)!==Number(viewer.id)||replayed.request_token!==b.token||replayed.reason!==reason)ppUndoError('This request ID belongs to another operation.');await client.query('COMMIT');return res.json({success:true,already_applied:true,audit_id:b.request_id,visit_id:req.params.id});}
  const plan=await ppUndoPlan(client,req.params.id,true);if(plan.token!==b.token)ppUndoError('Data changed after preview. Run a new preview.');
  const {rowCount:restored}=await client.query(`UPDATE maintenance_tasks t SET status='Planned',due_date=e.prev_due_date,completed_at=NULL,completed_by=NULL,updated_at=NOW()
   FROM task_executions e WHERE t.id=e.task_id AND t.id=ANY($1::integer[]) AND e.id=ANY($2::bigint[])`,[plan.task_ids,plan.execution_ids]);
  if(restored!==plan.task_ids.length)throw Error('Unexpected restore count');
  const {rowCount:deletedExecutions}=await client.query('DELETE FROM task_executions WHERE id=ANY($1::bigint[]) AND task_id=ANY($2::integer[])',[plan.execution_ids,plan.task_ids]);
  if(deletedExecutions!==plan.execution_ids.length)throw Error('Unexpected execution delete count');
  const {rowCount:links}=await client.query('DELETE FROM preventive_package_visit_tasks WHERE visit_id=$1 AND task_id=ANY($2::integer[])',[plan.next_visit_id,plan.next_task_ids]);
  if(links!==plan.next_task_ids.length)throw Error('Unexpected link delete count');
  const {rowCount:tasks}=await client.query('DELETE FROM maintenance_tasks WHERE id=ANY($1::integer[])',[plan.next_task_ids]);if(tasks!==plan.next_task_ids.length)throw Error('Unexpected task delete count');
  const {rowCount:visits}=await client.query('DELETE FROM preventive_package_visits WHERE id=$1 AND rollover_parent_visit_id=$2 AND closed_at IS NULL',[plan.next_visit_id,plan.visit_id]);if(visits!==1)throw Error('Unexpected next-visit delete count');
  await client.query('UPDATE preventive_package_visits SET closed_at=NULL,rollover_closed_state=NULL WHERE id=$1',[plan.visit_id]);
  const {rowCount:assignments}=await client.query('UPDATE preventive_package_assignments SET next_due_date=$2::date,updated_at=NOW() WHERE id=$1 AND next_due_date=$3::date',[plan.assignment_id,plan.cycle_due_date,plan.next.visit.cycle_due_date]);if(assignments!==1)throw Error('Assignment changed');
  const {rows:[after]}=await client.query('SELECT public.cmms_pp_undo_state($1,$2,$3) AS state',[plan.visit_id,plan.next_visit_id,plan.assignment_id]);
  await client.query('INSERT INTO preventive_visit_undo_audit(id,visit_id,next_visit_id,actor_id,reason,request_token,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',[b.request_id,plan.visit_id,plan.next_visit_id,viewer.id,reason,b.token,plan.before_text,after.state_text||JSON.stringify(after.state)]);
  await client.query('COMMIT');res.json({success:true,audit_id:b.request_id,visit_id:plan.visit_id,next_visit_removed:plan.next_visit_id,restored_due:plan.cycle_due_date});
 }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});console.error('Closed PP Undo:',error.message);res.status(error.status||500).json({error:error.status?error.message:'Undo failed. No changes committed.'});}finally{client?.release();}
});

/* BEGIN: Read preventive package visit detail */
app.get("/preventive-package-visits/:id", async (req, res) => {
  const visitId = req.params.id;
  if (!/^[1-9]\d{0,18}$/.test(visitId) || BigInt(visitId) > 9223372036854775807n) {
    return res.status(400).json({ error: "Invalid preventive package visit ID." });
  }

  try {
    const { rows: [visit] } = await pool.query(
      `
      SELECT
        v.id::text AS id,
        p.id::text AS package_id,
        COALESCE(v.definition_snapshot->>'title', p.title) AS title,
        COALESCE((v.definition_snapshot->>'interval_months')::int, p.interval_months) AS interval_months,
        asset.model AS asset_model,
        asset.serial_number,
        COALESCE(visit_line.code, visit_line.name) AS asset_line,
        v.cycle_due_date::text,
        v.scheduled_start_at,
        v.scheduled_end_at,
        v.closed_at,
        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', t.id,
              'preventive_package_visit_id', v.id::text,
              'preventive_package_id', p.id::text,
              'preventive_package_interval_months', COALESCE((v.definition_snapshot->>'interval_months')::int, p.interval_months),
              'task', t.task,
              'section', t.section,
              'unit', t.unit,
              'status', t.status,
              'planned_start_at', t.planned_start_at,
              'due_date', t.due_date,
              'execution_id', last_execution.id,
              'prev_due_date', last_execution.prev_due_date,
              'executed_at', last_execution.executed_at,
              'executed_by', last_execution.executed_by,
              'actual_duration_min', last_execution.duration_minutes,
              'duration_min', t.duration_min,
              'impact', t.impact,
              'notes', COALESCE(last_execution.notes, t.notes)
            )
            ORDER BY link.task_order
          )
          FROM preventive_package_visit_tasks link
          JOIN maintenance_tasks t ON t.id = link.task_id
          LEFT JOIN LATERAL (
            SELECT e.id, e.prev_due_date, e.executed_at, e.executed_by, e.duration_minutes, e.notes
            FROM task_executions e WHERE e.task_id = t.id
            ORDER BY e.id DESC LIMIT 1
          ) last_execution ON TRUE
          WHERE link.visit_id = v.id
        ), '[]'::jsonb) AS tasks
      FROM preventive_package_visits v
      JOIN preventive_package_assignments a ON a.id = v.assignment_id
      JOIN preventive_packages p ON p.id = a.package_id
      JOIN assets asset ON asset.id = a.asset_id
      LEFT JOIN lines visit_line ON visit_line.id = asset.line_id
      WHERE v.id = $1::bigint
      `,
      [visitId]
    );

    if (!visit) return res.status(404).json({ error: "Preventive package visit not found." });
    return res.json({ visit });
  } catch (error) {
    console.error("GET preventive package visit failed:", error);
    return res.status(500).json({ error: "Could not load preventive package visit." });
  }
});
/* END: Read preventive package visit detail */


/* =====================
   CREATE PREVENTIVE (MANUAL)
===================== */

app.post("/preventives", async (req, res) => {

  const client = await pool.connect();

  try {

    const {
      asset_id,
      section,
      unit,
      task,
      type,
      duration_min,
      frequency_hours,
      due_date,
      impact,
      notes
    } = req.body;


    /* =====================
       VALIDATION
    ===================== */

    if (!asset_id) {

      return res.status(400).json({
        error: "asset_id is required"
      });

    }


    if (
      !task ||
      !task.trim()
    ) {

      return res.status(400).json({
        error: "task is required"
      });

    }


    if (
      !frequency_hours ||
      Number(frequency_hours) <= 0
    ) {

      return res.status(400).json({
        error: "frequency_hours must be > 0"
      });

    }


    if (!due_date) {

      return res.status(400).json({
        error: "due_date is required"
      });

    }


    /* =====================
       IMPACT
    ===================== */

    const cleanImpact =
      String(
        impact || "normal"
      )
        .toLowerCase();


    const validImpacts = [
      "normal",
      "safety",
      "quality",
      "safety_quality"
    ];


    if (
      !validImpacts.includes(
        cleanImpact
      )
    ) {

      return res.status(400).json({
        error: "Invalid preventive impact"
      });

    }


    /* =====================
       START TRANSACTION
    ===================== */

    await client.query(
      "BEGIN"
    );
    if (!(await client.query("SELECT id FROM assets WHERE id=$1 AND active FOR SHARE", [asset_id])).rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Asset unavailable in Production" });
    }


/* =====================
   CREATE PREVENTIVE TASK

   IMPORTANT:
   unique_preventive_task is a PARTIAL UNIQUE INDEX,
   not a PostgreSQL CONSTRAINT.

   Therefore conflict detection must use:
   - the indexed columns
   - the exact same partial-index predicate

   The unique rule applies only to Tasks that are:
   - NOT Breakdown Tasks
   - NOT Scheduled Maintenance Tasks
===================== */

const result =
  await client.query(
    `
    INSERT INTO maintenance_tasks (
      asset_id,
      section,
      unit,
      task,
      type,
      duration_min,
      frequency_hours,
      due_date,
      status,
      is_planned,
      impact,
      notes
    )

    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      'Planned',
      true,
      $9,
      $10
    )

    /* =====================
       DUPLICATE PROTECTION

       Matches the partial unique index:

       unique_preventive_task
       (
         asset_id,
         section,
         unit,
         task,
         type,
         frequency_hours
       )

       WHERE
         breakdown_id IS NULL
         AND scheduled_maintenance_id IS NULL

       Result:
       - Preventive duplicates are blocked.
       - Standalone Planned duplicates are blocked.
       - Breakdown Tasks are excluded.
       - Scheduled Maintenance Tasks are excluded,
         because the same real maintenance work
         may legitimately repeat in another SM.
    ===================== */

    ON CONFLICT (
      asset_id,
      section,
      unit,
      task,
      type,
      frequency_hours
    )
    WHERE
      breakdown_id IS NULL
      AND scheduled_maintenance_id IS NULL

    DO NOTHING

    RETURNING *
    `,
    [
      asset_id,
      section || null,
      unit || null,
      task.trim(),
      type || null,
      duration_min || null,
      frequency_hours,
      due_date,
      cleanImpact,
      notes || null
    ]
  );


    /* =====================
       COMMIT
    ===================== */

    await client.query(
      "COMMIT"
    );


    /* =====================
       DUPLICATE PREVENTIVE
    ===================== */

    if (
      result.rowCount === 0
    ) {

      return res.status(409).json({
        error:
          "Preventive already exists for this asset"
      });

    }


    /* =====================
       SUCCESS
    ===================== */

    res.json({
      message:
        "Preventive created successfully",

      preventive:
        result.rows[0]
    });


  } catch (err) {

    /* =====================
       ROLLBACK
    ===================== */

    await client.query(
      "ROLLBACK"
    );


    console.error(
      "CREATE PREVENTIVE ERROR:",
      err
    );


    res.status(500).json({
      error:
        err.message
    });


  } finally {

    /* =====================
       RELEASE CONNECTION
    ===================== */

    client.release();

  }

});

/* =====================
   APPLY PREVENTIVE RULE

   - Creates or updates planned Preventive Tasks
   - Applies the Preventive rule to all assets
     of the selected model

   RULE IDENTITY:
   A Preventive rule is identified by:

   - model
   - section
   - unit
   - task description
   - frequency_hours

   IMPORTANT:
   Existing Apply-to-All behavior remains unchanged.

   ATTACHMENT BEHAVIOR:
   - One physical attachment is uploaded once
   - The same file may be linked to the matching
     Preventive Task of multiple assets
   - Assets must belong to the SAME model
   - Only Tasks belonging to the SAME Preventive
     rule are returned for attachment linking

   SAME PREVENTIVE RULE means:

   model
   + section
   + unit
   + task description
   + frequency_hours

   Tasks with a different unit or different
   frequency are separate Preventive rules
   and must NOT receive the attachment.

   Additional behavior:
   - Returns affected Preventive Task IDs
     so shared attachments can later be linked
     to all corresponding Tasks.

   IMPORTANT:
   This endpoint does NOT upload files.
   It only returns the matching Task IDs.
===================== */

app.patch("/preventives/apply-rule", async (req, res) => {

  const {
    model,
    section,
    unit,
    task,
    frequency_hours,
    first_due,
    duration_min,
    type,
    impact,
    notes,

    original_section,
    original_unit,
    original_task,
    original_frequency_hours
  } = req.body;


  if (
    !model ||
    !section ||
    !task ||
    !frequency_hours
  ) {

    return res.status(400).json({
      error: "Missing required fields"
    });

  }


  /* =====================
     NORMALIZE UNIT
  ===================== */

  const cleanUnit =
    unit && unit !== "-"
      ? String(unit).trim()
      : null;


  const cleanOriginalUnit =
    original_unit &&
    original_unit !== "-"
      ? String(original_unit).trim()
      : cleanUnit;


  /* =====================
     ORIGINAL RULE IDENTITY

     If original values are not supplied,
     current values are used.

     This preserves Add / existing behavior.
  ===================== */

  const sourceSection =
    original_section || section;

  const sourceTask =
    original_task || task;

  const sourceFrequency =
    Number(
      original_frequency_hours ||
      frequency_hours
    );


  /* =====================
     IMPACT
  ===================== */

  const cleanImpact =
    String(
      impact || "normal"
    )
      .toLowerCase();


  const validImpacts = [
    "normal",
    "safety",
    "quality",
    "safety_quality"
  ];


  if (
    !validImpacts.includes(
      cleanImpact
    )
  ) {

    return res.status(400).json({
      error: "Invalid preventive impact"
    });

  }


  const client =
    await pool.connect();


  try {

    /* =====================
       START TRANSACTION
    ===================== */

    await client.query("BEGIN");


    /* =====================================================
       UPDATE EXISTING RULE

       Finds ONLY the original Preventive rule:

       same model
       same section
       same unit
       same task description
       same frequency

       Then applies the edited values.

       IMPORTANT:
       Existing due_date is preserved.

       This means:
       - Planned Tasks keep their current Due Date
       - Overdue Tasks keep their original Due Date
       - Overdue status is not altered
       - Updated frequency will be used when the
         Preventive Task is completed and rotates
         to its next Due Date
    ===================================================== */

    await client.query(
      `
      UPDATE maintenance_tasks t

      SET
        section = $1,
        unit = $2,
        task = $3,
        frequency_hours = $4::integer,
        duration_min = $5,
        type = $6,
        notes = $7,
        impact = $8

      FROM assets a

      WHERE
        t.asset_id = a.id

        AND a.active AND a.model = $9
        AND t.deleted_at IS NULL

        AND t.breakdown_id IS NULL

        AND t.scheduled_maintenance_id IS NULL

        AND t.is_planned = true

        AND t.status IN (
          'Planned',
          'Overdue'
        )

        AND t.section = $10

        AND t.task = $11

        AND t.frequency_hours =
          $12::integer

        AND NULLIF(
          BTRIM(t.unit),
          ''
        ) IS NOT DISTINCT FROM $13
      `,
      [
        section,           // $1 new
        cleanUnit,         // $2 new
        task,              // $3 new
        frequency_hours,   // $4 new
        duration_min,      // $5
        type,              // $6
        notes || null,     // $7
        cleanImpact,       // $8

        model,             // $9

        sourceSection,     // $10 original
        sourceTask,        // $11 original
        sourceFrequency,   // $12 original
        cleanOriginalUnit  // $13 original
      ]
    );


    /* =====================================================
       INSERT MISSING ASSETS

       Ensures the edited Preventive rule exists
       once for every asset of the selected model.

       Rule identity:

       model
       + section
       + unit
       + task
       + frequency
    ===================================================== */

    await client.query(
      `
      INSERT INTO maintenance_tasks (
        asset_id,
        section,
        unit,
        task,
        type,
        frequency_hours,
        duration_min,
        due_date,
        status,
        is_planned,
        impact,
        notes
      )

      SELECT
        a.id,
        $1,
        $2,
        $3,
        $4,
        $5::integer,
        $6,

        COALESCE(
          $10::timestamptz,
          NOW() + ($5::integer * INTERVAL '1 hour')
        ),

        'Planned',
        true,
        $7,
        $8

      FROM assets a

      WHERE
        a.active AND a.model = $9

        AND NOT EXISTS (

          SELECT 1

          FROM maintenance_tasks t

          WHERE
            t.asset_id = a.id

            AND t.breakdown_id IS NULL

            AND t.scheduled_maintenance_id IS NULL

            AND t.is_planned = true

            AND t.status IN (
              'Planned',
              'Overdue'
            )

            AND t.section = $1

            AND t.task = $3

            AND t.frequency_hours =
              $5::integer

            AND NULLIF(
              BTRIM(t.unit),
              ''
            ) IS NOT DISTINCT FROM $2
        )
      `,
      [
        section,          // $1
        cleanUnit,        // $2
        task,             // $3
        type,             // $4
        frequency_hours,  // $5
        duration_min,     // $6
        cleanImpact,      // $7
        notes || null,    // $8
        model,            // $9
        first_due || null // $10
      ]
    );

    /* =====================================================
       GET AFFECTED PREVENTIVE TASK IDS

       IMPORTANT:

       One physical attachment may be linked
       to the same Preventive rule across
       different assets of the SAME model.

       Matching rule:

       model
       + section
       + unit
       + task description
       + frequency

       No unrelated Preventive rule is included.
    ===================================================== */

    const affectedTasksResult =
      await client.query(
        `
        SELECT
          t.id

        FROM maintenance_tasks t

        JOIN assets a
          ON a.id = t.asset_id

        WHERE
          a.active AND a.model = $1
          AND t.deleted_at IS NULL

          AND t.breakdown_id IS NULL

          AND t.scheduled_maintenance_id IS NULL

          AND t.is_planned = true

          AND t.status IN (
            'Planned',
            'Overdue'
          )

          AND t.section = $2

          AND t.task = $3

          AND t.frequency_hours =
            $4::integer

          AND NULLIF(
            BTRIM(t.unit),
            ''
          ) IS NOT DISTINCT FROM $5

        ORDER BY
          t.id
        `,
        [
          model,           // $1
          section,         // $2
          task,            // $3
          frequency_hours, // $4
          cleanUnit        // $5
        ]
      );


    const affectedTaskIds =
      affectedTasksResult.rows.map(
        row =>
          Number(row.id)
      );


    /* =====================
       COMMIT
    ===================== */

    await client.query(
      "COMMIT"
    );


    /* =====================
       SUCCESS
    ===================== */

    res.json({

      message:
        "Preventive rule applied successfully",

      task_ids:
        affectedTaskIds

    });


  } catch (err) {

    /* =====================
       ROLLBACK
    ===================== */

    await client.query(
      "ROLLBACK"
    );


    console.error(
      "APPLY PREVENTIVE ERROR:",
      err
    );


    res.status(500).json({
      error:
        err.message
    });


  } finally {

    client.release();

  }

});

/* =====================
   PREVIEW DELETE PREVENTIVE RULE

   - Counts affected assets
   - READ ONLY
   - Admin only

   PREVENTIVE RULE IDENTITY:

   model
   + section
   + unit
   + task description
   + frequency_hours

   IMPORTANT:
   Only assets containing the exact selected
   Preventive rule are counted.
===================== */

app.post("/preventives/delete-rule/preview", async (req, res) => {

  const role =
    req.headers["x-cmms-role"];


  if (role !== "admin") {

    return res.status(403).json({
      error: "Admin only"
    });

  }


  const {
    model,
    section,
    task,
    unit,
    frequency_hours
  } = req.body || {};


  if (
    !model ||
    !section ||
    !task ||
    !frequency_hours
  ) {

    return res.status(400).json({
      error:
        "model, section, task and frequency_hours are required"
    });

  }


  /* =====================
     NORMALIZE UNIT
  ===================== */

  const cleanUnit =
    unit && unit !== "-"
      ? String(unit).trim()
      : null;


  try {

    const result =
      await pool.query(
        `
        SELECT
          COUNT(
            DISTINCT t.asset_id
          )::int AS affected_assets

        FROM maintenance_tasks t

        JOIN assets a
          ON a.id = t.asset_id

        WHERE
          a.active AND a.model = $1

          AND t.is_planned = true

          AND t.frequency_hours =
            $2::integer

          AND t.status IN (
            'Planned',
            'Overdue'
          )

          AND t.deleted_at IS NULL

          AND t.section = $3

          AND t.task = $4

          AND NULLIF(
            BTRIM(t.unit),
            ''
          ) IS NOT DISTINCT FROM $5
        `,
        [
          model,           // $1
          frequency_hours, // $2
          section,         // $3
          task,            // $4
          cleanUnit        // $5
        ]
      );


    res.json(
      result.rows[0]
    );


  } catch (err) {

    console.error(
      "PREVIEW DELETE RULE ERROR:",
      err.message
    );


    res.status(500).json({
      error: err.message
    });

  }

});

/* =====================
   SOFT DELETE PREVENTIVE RULE
   - Disables preventive rule
   - Soft delete only
   - Admin only
===================== */

app.patch("/preventives/delete-rule", requireAdmin, async (req, res) => {

    const role =
      req.headers["x-cmms-role"];

    if (role !== "admin") {

      return res.status(403).json({
        error: "Admin only"
      });

    }


    const {
      model,
      section,
      task,
      unit,
      frequency_hours
    } = req.body || {};


    if (
      !model ||
      !section ||
      !task ||
      !frequency_hours
    ) {

      return res.status(400).json({
        error:
          "model, section, task and frequency_hours are required"
      });

    }


    /* =====================
       NORMALIZE UNIT
    ===================== */

    const cleanUnit =
      unit && unit !== "-"
        ? String(unit).trim()
        : null;


    const client =
      await pool.connect();


    try {

      await client.query(
        "BEGIN"
      );


      const result =
        await client.query(
          `
          UPDATE maintenance_tasks t

          SET
            deleted_at = NOW()

          FROM assets a

          WHERE
            t.asset_id = a.id

            AND a.active AND a.model = $1

            AND t.is_planned = true

            AND t.frequency_hours =
              $2::integer

            AND t.status IN (
              'Planned',
              'Overdue'
            )

            AND t.deleted_at IS NULL

            AND t.section = $3

            AND t.task = $4

            AND NULLIF(
              BTRIM(t.unit),
              ''
            ) IS NOT DISTINCT FROM $5
          `,
          [
            model,           // $1
            frequency_hours, // $2
            section,         // $3
            task,            // $4
            cleanUnit        // $5
          ]
        );


      await client.query(
        "COMMIT"
      );


      res.json({
        success: true,
        affected_tasks:
          result.rowCount
      });


    } catch (err) {

      await client.query(
        "ROLLBACK"
      );


      console.error(
        "DELETE RULE ERROR:",
        err.message
      );


      res.status(500).json({
        error: err.message
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   DELETE SHARED PREVENTIVE ATTACHMENT

   DELETE:
   /preventive-attachments/:attachmentId

   Behavior:
   - Deletes the attachment metadata.
   - CASCADE removes all Task links.
   - Deletes the single physical R2 object.
   - Does NOT affect generic Planned / BD attachments.
========================================================= */

app.delete( "/preventive-attachments/:attachmentId", async (req, res) => {

    const attachmentId =
      Number(
        req.params.attachmentId
      );


    /* =====================
       VALIDATION
    ===================== */

    if (
      !Number.isInteger(
        attachmentId
      ) ||
      attachmentId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Preventive attachment ID"
      });

    }


    const client =
      await pool.connect();


    let attachment =
      null;


    try {

      /* =====================
         START TRANSACTION
      ===================== */

      await client.query(
        "BEGIN"
      );


      /* =====================
         LOAD + LOCK ATTACHMENT
      ===================== */

      const result =
        await client.query(
          `
          SELECT
            id,
            file_key,
            file_name

          FROM preventive_rule_attachments

          WHERE id = $1

          FOR UPDATE
          `,
          [
            attachmentId
          ]
        );


      if (
        result.rows.length === 0
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(404).json({
          error:
            "Preventive attachment not found"
        });

      }


      attachment =
        result.rows[0];


      /* =====================================================
         DELETE DATABASE ATTACHMENT

         preventive_rule_attachment_links has
         ON DELETE CASCADE, therefore all Task links
         are removed automatically.
      ===================================================== */

      await client.query(
        `
        DELETE FROM preventive_rule_attachments
        WHERE id = $1
        `,
        [
          attachmentId
        ]
      );


      await client.query(
        "COMMIT"
      );


      /* =====================================================
         DELETE PHYSICAL R2 OBJECT

         Database is already clean.

         If R2 cleanup fails, no broken DB reference remains;
         only an orphan object may remain in storage.
      ===================================================== */

      try {

        const command =
          new DeleteObjectCommand({

            Bucket:
              process.env.R2_BUCKET,

            Key:
              attachment.file_key

          });


        await r2Client.send(
          command
        );


      } catch (r2Err) {

        console.error(
          "PREVENTIVE ATTACHMENT R2 DELETE ERROR:",
          r2Err
        );

      }


      /* =====================
         SUCCESS
      ===================== */

      return res.json({

        message:
          "Preventive attachment deleted successfully",

        attachment_id:
          attachmentId,

        file_name:
          attachment.file_name

      });


    } catch (err) {

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {

        /* Ignore secondary rollback errors */

      }


      console.error(
        "DELETE PREVENTIVE ATTACHMENT ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   PREVENTIVE SHARED ATTACHMENTS

   POST:
   /preventive-attachments

   Multipart fields:

   files
     - Maximum existing ATTACHMENT_MAX_FILES
     - Existing MIME validation is reused

   task_ids
     JSON array as string, for example:

     [101]

     or:

     [101,102,103,104]

   uploaded_by_id
     Optional

   RESULT:

   Each physical file:
   - uploaded ONCE to Cloudflare R2
   - inserted ONCE in preventive_rule_attachments
   - linked to ONE or MANY Preventive Tasks

   IMPORTANT:
   Existing generic /attachments endpoint
   remains completely unchanged.
========================================================= */

app.post("/preventive-attachments", attachmentUpload.array(
    "files",
    ATTACHMENT_MAX_FILES
  ),
  async (req, res) => {

    const client =
      await pool.connect();


    /* =====================================================
       R2 OBJECTS CREATED DURING THIS REQUEST

       If anything fails before COMMIT,
       these objects are removed from R2.
    ===================================================== */

    const uploadedR2Keys =
      [];


    try {

      /* =====================
         FILES
      ===================== */

      const files =
        Array.isArray(req.files)
          ? req.files
          : [];


      if (
        files.length === 0
      ) {

        return res.status(400).json({
          error:
            "No attachment files provided"
        });

      }


      /* =====================
         TOTAL FILE SIZE

         Shared Preventive upload follows
         the same total upload ceiling.
      ===================== */

      const totalBytes =
        files.reduce(
          (
            total,
            file
          ) =>
            total +
            Number(
              file.size || 0
            ),
          0
        );


      if (
        totalBytes >
        ATTACHMENT_MAX_TOTAL_BYTES
      ) {

        return res.status(400).json({
          error:
            "Maximum total attachment size exceeded"
        });

      }


      /* =====================================================
         TASK IDS

         task_ids arrives through multipart/form-data,
         therefore it is expected as a JSON string.
      ===================================================== */

      let taskIds =
        [];


      try {

        const parsedTaskIds =
          JSON.parse(
            String(
              req.body?.task_ids ||
              "[]"
            )
          );


        if (
          Array.isArray(
            parsedTaskIds
          )
        ) {

          taskIds =
            parsedTaskIds
              .map(
                value =>
                  Number(value)
              )
              .filter(
                value =>
                  Number.isInteger(value) &&
                  value > 0
              );

        }

      } catch (_) {

        return res.status(400).json({
          error:
            "Invalid task_ids"
        });

      }


      /* =====================
         REMOVE DUPLICATE IDS
      ===================== */

      taskIds =
        [
          ...new Set(
            taskIds
          )
        ];


      if (
        taskIds.length === 0
      ) {

        return res.status(400).json({
          error:
            "At least one Preventive Task is required"
        });

      }


      /* =====================
         START TRANSACTION
      ===================== */

      await client.query(
        "BEGIN"
      );


      /* =====================================================
         VERIFY PREVENTIVE TASKS

         Preventive semantics:
         - breakdown_id IS NULL
         - frequency_hours > 0

         We do NOT modify any Task here.
         This endpoint only verifies and links attachments.
      ===================================================== */

      const preventiveTasksResult =
        await client.query(
          `
          SELECT
            id

          FROM maintenance_tasks

          WHERE
            id = ANY($1::bigint[])

            AND breakdown_id IS NULL

            AND COALESCE(
              frequency_hours,
              0
            ) > 0

          ORDER BY
            id
          `,
          [
            taskIds
          ]
        );


      const validTaskIds =
        preventiveTasksResult.rows.map(
          row =>
            Number(row.id)
        );


      /* =====================================================
         ALL REQUESTED TASKS MUST BE VALID PREVENTIVES
      ===================================================== */

      if (
        validTaskIds.length !==
        taskIds.length
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(400).json({
          error:
            "One or more Task IDs are not valid Preventive Tasks"
        });

      }


      /* =====================
         RESOLVE UPLOADER
      ===================== */

      let uploadedById =
        null;


      let uploadedBy =
        null;


      const requestedUploaderId =
        Number(
          req.body
            ?.uploaded_by_id
        );


      if (
        Number.isInteger(
          requestedUploaderId
        ) &&
        requestedUploaderId > 0
      ) {

        const technicianResult =
          await client.query(
            `
            SELECT
              id,
              name

            FROM technicians

            WHERE
              id = $1
              AND active = true

            LIMIT 1
            `,
            [
              requestedUploaderId
            ]
          );


        if (
          technicianResult.rows.length === 0
        ) {

          throw new Error(
            "Uploader not found or inactive"
          );

        }


        uploadedById =
          technicianResult.rows[0].id;


        uploadedBy =
          technicianResult.rows[0].name;

      }


      /* =====================================================
         CREATE SHARED ATTACHMENTS

         Each file is uploaded ONCE.

         Then the same attachment_id is linked
         to every validated Preventive Task.
      ===================================================== */

      const createdAttachments =
        [];


      for (
        const file
        of files
      ) {

        /* =====================
           SAFE FILE INFORMATION
        ===================== */

        const fileKey =
          buildPreventiveRuleAttachmentFileKey(
            file.originalname
          );


        const cleanFileName =
          cleanAttachmentFileName(
            file.originalname
          );


        /* =====================
           UPLOAD ONCE TO R2
        ===================== */

        await r2Client.send(
          new PutObjectCommand({
            Bucket:
              process.env.R2_BUCKET,

            Key:
              fileKey,

            Body:
              file.buffer,

            ContentType:
              file.mimetype
          })
        );


        uploadedR2Keys.push(
          fileKey
        );


        /* =====================
           SAVE FILE METADATA
        ===================== */

        const attachmentResult =
          await client.query(
            `
            INSERT INTO
              preventive_rule_attachments
              (
                file_key,
                file_name,
                mime_type,
                file_size,
                uploaded_by_id,
                uploaded_by
              )

            VALUES
              (
                $1,
                $2,
                $3,
                $4,
                $5,
                $6
              )

            RETURNING
              id,
              file_key,
              file_name,
              mime_type,
              file_size,
              uploaded_by_id,
              uploaded_by,
              uploaded_at
            `,
            [
              fileKey,
              cleanFileName,
              file.mimetype,
              Number(file.size),
              uploadedById,
              uploadedBy
            ]
          );


        const attachment =
          attachmentResult.rows[0];


        /* =================================================
           LINK SAME FILE TO ALL PREVENTIVE TASKS

           No additional R2 upload happens here.
        ================================================= */

        for (
          const taskId
          of validTaskIds
        ) {

          await client.query(
            `
            INSERT INTO
              preventive_rule_attachment_links
              (
                attachment_id,
                task_id
              )

            VALUES
              (
                $1,
                $2
              )

            ON CONFLICT (
              attachment_id,
              task_id
            )

            DO NOTHING
            `,
            [
              attachment.id,
              taskId
            ]
          );

        }


        createdAttachments.push({
          ...attachment,

          task_ids:
            [
              ...validTaskIds
            ]
        });

      }


      /* =====================
         COMMIT
      ===================== */

      await client.query(
        "COMMIT"
      );


      /* =====================
         SUCCESS
      ===================== */

      return res
        .status(201)
        .json({

          message:
            "Preventive attachments uploaded successfully",

          task_ids:
            validTaskIds,

          uploaded:
            createdAttachments,

          usage: {
            fileCount:
              files.length,

            totalBytes,

            maxFiles:
              ATTACHMENT_MAX_FILES,

            maxTotalBytes:
              ATTACHMENT_MAX_TOTAL_BYTES
          }

        });


    } catch (err) {

      /* =====================
         ROLLBACK DB
      ===================== */

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (
        rollbackErr
      ) {

        console.error(
          "PREVENTIVE ATTACHMENT DB ROLLBACK ERROR:",
          rollbackErr
        );

      }


      /* =====================================================
         CLEAN R2 ORPHANS

         Any file uploaded during this failed request
         is removed because DB linking did not complete.
      ===================================================== */

      for (
        const fileKey
        of uploadedR2Keys
      ) {

        try {

          await r2Client.send(
            new DeleteObjectCommand({
              Bucket:
                process.env.R2_BUCKET,

              Key:
                fileKey
            })
          );

        } catch (
          deleteErr
        ) {

          console.error(
            "PREVENTIVE ATTACHMENT R2 CLEANUP ERROR:",
            fileKey,
            deleteErr
          );

        }

      }


      console.error(
        "POST /preventive-attachments ERROR:",
        err
      );


      /* =====================
         FRIENDLY ERRORS
      ===================== */

      if (
        err instanceof
        multer.MulterError
      ) {

        return res
          .status(400)
          .json({
            error:
              err.message
          });

      }


      const message =
        err.message ||
        "Preventive attachment upload failed";


      const isValidationError =
        message.includes("Maximum") ||
        message.includes("not found") ||
        message.includes("Invalid") ||
        message.includes("Unsupported") ||
        message.includes("Only JPG") ||
        message.includes("No attachment");


      return res
        .status(
          isValidationError
            ? 400
            : 500
        )
        .json({
          error:
            message
        });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   GET PREVENTIVE ATTACHMENTS FOR TASK

   Returns all shared Preventive attachments
   linked to one Preventive Task.

   IMPORTANT:
   - Read only
   - Does not modify links
   - Does not modify R2 objects
========================================================= */

app.get( "/preventive-attachments/task/:taskId", async (req, res) => {

    const taskId =
      Number(
        req.params.taskId
      );


    /* =====================
       VALIDATE TASK ID
    ===================== */

    if (
      !Number.isInteger(taskId) ||
      taskId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Preventive Task ID"
      });

    }


    try {

      /* =====================
         LOAD ATTACHMENTS
      ===================== */

      const result =
        await pool.query(
          `
          SELECT
            a.id,
            a.file_key,
            a.file_name,
            a.mime_type,
            a.file_size,
            a.uploaded_by_id,
            a.uploaded_by,
            a.uploaded_at

          FROM preventive_rule_attachment_links l

          JOIN preventive_rule_attachments a
            ON a.id = l.attachment_id

          WHERE
            l.task_id = $1

          ORDER BY
            a.uploaded_at ASC,
            a.id ASC
          `,
          [
            taskId
          ]
        );


      /* =====================
         SUCCESS
      ===================== */

      res.json({
        task_id:
          taskId,

        attachments:
          result.rows
      });


    } catch (err) {

      console.error(
        "GET PREVENTIVE ATTACHMENTS ERROR:",
        err
      );


      res.status(500).json({
        error:
          err.message
      });

    }

  }
);

/* =====================
   COMPLETE TASK

   - Preventive (frequency_hours > 0): ROTATE
   - Planned / Restoration without frequency: FINISH

   HISTORICAL COMPLETION:
   - completed_at may represent the REAL time at which
     the maintenance work was previously performed.
   - Therefore completed_at may be earlier than the
     task created_at timestamp.
   - This supports Restoration work recorded later
     for an already restored / historical Breakdown.
   - task_executions.executed_at keeps the REAL
     maintenance execution time.

   SAFETY:
   - One-off tasks cannot be completed twice
   - Row is locked during completion
===================== */

/* BEGIN: Automatic Preventive Pack rollover */
async function lockPreventivePackVisitsForTasks(client, taskIds) {
  const { rows } = await client.query(
    `
    SELECT v.id::text AS id
    FROM preventive_package_visits v
    WHERE v.closed_at IS NULL AND EXISTS (
      SELECT 1
      FROM preventive_package_visit_tasks link
      WHERE link.visit_id = v.id AND link.task_id = ANY($1::integer[])
    )
    ORDER BY v.id
    FOR UPDATE OF v
    `,
    [taskIds]
  );
  return rows.map(row => row.id);
}

async function rollOverCompletedPreventivePacks(client, visitIds) {
  const rollovers = [];

  for (const visitId of visitIds) {
    const { rows: [visit] } = await client.query(
      `
      SELECT
        v.assignment_id,
        a.next_due_date::text AS assignment_due_before,
        a.asset_id,
        p.id::text AS package_id,
        p.tasks AS template_tasks,
        p.archived_at,
        p.tasks IS DISTINCT FROM (v.definition_snapshot->'tasks') AS template_changed,
        v.cycle_due_date::text,
        done.actual_completed_at,
        done.missing_execution_count,
        ((done.actual_completed_at AT TIME ZONE 'Europe/Athens')::date + make_interval(months => p.interval_months))::date::text AS next_cycle_date
      FROM preventive_package_visits v
      JOIN preventive_package_assignments a ON a.id = v.assignment_id
      JOIN preventive_packages p ON p.id = a.package_id
      LEFT JOIN LATERAL (
        SELECT MAX(last_execution.executed_at) AS actual_completed_at,
          count(*) FILTER(WHERE last_execution.executed_at IS NULL)::int AS missing_execution_count
        FROM preventive_package_visit_tasks source_link
        LEFT JOIN LATERAL (SELECT e.executed_at FROM task_executions e WHERE e.task_id=source_link.task_id ORDER BY e.id DESC LIMIT 1) last_execution ON TRUE
        WHERE source_link.visit_id=v.id
      ) done ON TRUE
      WHERE v.id = $1 AND v.closed_at IS NULL
      FOR UPDATE OF a
      FOR SHARE OF p
      `,
      [visitId]
    );
    if (!visit) continue;

    const { rows: tasks } = await client.query(
      `
      SELECT
        link.task_order,
        t.task, t.section, t.unit, t.impact, t.duration_min,
        t.status, t.deleted_at,
        ((t.planned_start_at AT TIME ZONE 'Europe/Athens'
          + ($2::date - $3::date) * INTERVAL '1 day')
          AT TIME ZONE 'Europe/Athens') AS next_start_at
      FROM preventive_package_visit_tasks link
      JOIN maintenance_tasks t ON t.id = link.task_id
      WHERE link.visit_id = $1
      ORDER BY link.task_order
      `,
      [visitId, visit.next_cycle_date, visit.cycle_due_date]
    );

    if (!tasks.length || tasks.some(task => task.status !== "Done" || task.deleted_at)) {
      continue;
    }

    if (visit.archived_at) {
      await client.query("UPDATE preventive_package_visits SET closed_at = NOW() WHERE id = $1", [visitId]);
      continue;
    }

    if(!visit.actual_completed_at||visit.missing_execution_count||!visit.next_cycle_date||new Date(visit.actual_completed_at)>new Date())throw Error('PP completion needs a valid actual execution date for every task.');
    if(visit.assignment_due_before!==visit.cycle_due_date)throw Error('The PP assignment due date differs from this cycle. Review the schedule before completing.');
    const {rows:conflicts}=await client.query('SELECT id FROM preventive_package_visits WHERE assignment_id=$1 AND cycle_due_date=$2::date',[visit.assignment_id,visit.next_cycle_date]);
    if(conflicts.length)throw Error('The next PP date calculated from actual completion already exists. Check execution dates; no duplicate visit was created.');
    // Move the local start dates by the cycle offset and preserve elapsed work minutes.
    let previousEnd;
    let sourceTasks = tasks;
    if (visit.template_changed) {
      if (!Array.isArray(visit.template_tasks) || !visit.template_tasks.length) {
        throw new Error("The updated package definition has no tasks.");
      }
      let nextStart = tasks[0].next_start_at;
      sourceTasks = visit.template_tasks.map((task, index) => {
        const duration = task.duration_min == null ? 0 : Number(task.duration_min);
        if (!Number.isInteger(duration) || duration < 0) throw new Error("Invalid package task duration.");
        const planned = {
          ...task, duration_min: duration, task_order: index + 1,
          next_start_at: new Date(nextStart), impact: task.impact || "normal"
        };
        nextStart = new Date(nextStart.getTime() + duration * 60000);
        return planned;
      });
    }
    const scheduledTasks = sourceTasks.map(task => {
      const start = task.next_start_at;
      const duration = task.duration_min;
      if (!(start instanceof Date) || !Number.isFinite(start.getTime()) ||
          !Number.isInteger(duration) || duration < 0) {
        throw new Error("Preventive Pack has an invalid task schedule.");
      }

      const end = new Date(start.getTime() + duration * 60000);
      if (previousEnd && start < previousEnd) {
        throw new Error("The next Preventive Pack schedule overlaps after a time change.");
      }
      previousEnd = end;
      return { ...task, start, end };
    });

    const { rows: [nextVisit] } = await client.query(
      `
      INSERT INTO preventive_package_visits (
        assignment_id, cycle_due_date, scheduled_start_at, scheduled_end_at,rollover_parent_visit_id
      )
      VALUES ($1, $2::date, $3::timestamptz, $4::timestamptz,$5::bigint)
      ON CONFLICT (assignment_id, cycle_due_date) DO NOTHING
      RETURNING id::text
      `,
      [visit.assignment_id, visit.next_cycle_date, scheduledTasks[0].start, previousEnd,visitId]
    );

    if(!nextVisit)throw Error('Another PP visit already occupies the calculated next date. No rollover committed.');
    if (nextVisit) {
      for (const task of scheduledTasks) {
        const { rows: [nextTask] } = await client.query(
          `
          INSERT INTO maintenance_tasks (
            asset_id, task, section, unit, type, impact, status,
            planned_start_at, due_date, frequency_hours, duration_min, notes, is_planned
          )
          VALUES ($1, $2, $3, $4, 'Planned', $5, 'Planned', $6, $7, NULL, $8, $9, true)
          RETURNING id
          `,
          [
            visit.asset_id, task.task, task.section, task.unit, task.impact,
            task.start, task.end, task.duration_min,
            visit.template_tasks?.[task.task_order - 1]?.notes || null
          ]
        );

        await client.query(
          "INSERT INTO preventive_package_visit_tasks (visit_id, task_id, task_order) VALUES ($1, $2, $3)",
          [nextVisit.id, nextTask.id, task.task_order]
        );
      }
    }

    await client.query('UPDATE preventive_package_visits SET rollover_initial_state=public.cmms_pp_visit_state(id) WHERE id=$1',[nextVisit.id]);
    await client.query(
      "UPDATE preventive_package_visits SET closed_at = NOW() WHERE id = $1",
      [visitId]
    );
    await client.query(
      `
      UPDATE preventive_package_assignments
      SET next_due_date = $2::date, updated_at = NOW()
      WHERE id = $1 AND next_due_date = $3::date
      `,
      [visit.assignment_id, visit.next_cycle_date, visit.cycle_due_date]
    );

    await client.query('UPDATE preventive_package_visits SET rollover_closed_state=public.cmms_pp_visit_state(id) WHERE id=$1',[visitId]);
    rollovers.push({
      package_id: visit.package_id,
      closed_visit_id: visitId,
      next_cycle_due_date: visit.next_cycle_date,
      next_scheduled_start_at: scheduledTasks[0].start.toISOString()
    });
  }

  return rollovers;
}
/* END: Automatic Preventive Pack rollover */

let cmmsCompleteTaskHandler;
app.patch("/tasks/:id", cmmsCompleteTaskHandler = async (req, res) => {

  let {
    completed_by,
    completed_at,
    notes,
    technician_id,
    actual_duration_min
  } = req.body;

  const { id } = req.params;

  const client =
    await pool.connect();


  try {

    await client.query("BEGIN");


    /* =====================
       NORMALIZE DATE
    ====================== */

    let completedAt =
      completed_at
        ? new Date(completed_at)
        : new Date();


    if (
      Number.isNaN(
        completedAt.getTime()
      )
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error: "Invalid completion date / time"
      });

    }


    /* =====================
       1. FETCH + LOCK TASK

       FOR UPDATE prevents two simultaneous
       completion requests from processing
       the same task at the same time.
    ====================== */

    const preventivePackVisitIds = await lockPreventivePackVisitsForTasks(client, [id]);

    const taskRes =
      await client.query(
        `
          SELECT *
          FROM maintenance_tasks
          WHERE id = $1
          FOR UPDATE
        `,
        [id]
      );


    if (!taskRes.rows.length) {

      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Task not found"
      });

    }


    const task =
      taskRes.rows[0];


    if(task.deleted_at){await client.query('ROLLBACK');return res.status(409).json({error:'This task has been cancelled and cannot be completed.'});}

    // Direct Today/Overdue completion: create the audit session and execution atomically.
    if(req.mobileExistingDirect){
      const direct=req.mobileExistingDirect;
      const {rows:previous}=await client.query('SELECT * FROM mobile_pilot_existing_work WHERE id=$1 FOR UPDATE',[direct.request_id]);
      if(previous.length){
        const saved=previous[0];if(saved.technician_id!=mobilePilotActorId()||Number(saved.task_id)!==Number(task.id)){await client.query('ROLLBACK');return res.status(409).json({error:'Completion request belongs to another task.'});}
        if(saved.completed_at){await client.query('COMMIT');return res.json({success:true,already_completed:true});}
        if(saved.invalidated_at){await client.query('ROLLBACK');return res.status(409).json({error:'This request was dismissed. Refresh the task.'});}
      }
      const {rows:current}=await client.query(`SELECT t.id FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id
        WHERE t.id=$1 AND ${mobileExistingEligible} AND (${mobileExistingToday} OR ${mobileExistingOverdue})
        AND ${mobileExistingSignature}=$2::jsonb AND ${mobileExistingLastExecution}=$3::bigint`,[task.id,JSON.stringify(direct.task_snapshot),direct.last_execution_id]);
      if(!current.length){await client.query('ROLLBACK');return res.status(409).json({error:'The task changed or was completed. Refresh before closing it. No new execution was recorded.'});}
      let minutes=direct.service_minutes;
      if(minutes===null){
        if((task.duration_min??null)!==direct.estimated_duration_min){await client.query('ROLLBACK');return res.status(409).json({error:'Estimated duration changed in CMMS. Refresh before closing.'});}
        minutes=task.duration_min;
      }
      if(minutes===null||minutes===undefined||!Number.isInteger(Number(minutes))||Number(minutes)<0||Number(minutes)>2147483647){await client.query('ROLLBACK');return res.status(400).json({error:'This task has no valid estimated service time. Enter Service time in minutes.'});}
      minutes=Number(minutes);const startedAt=direct.startedAt;completedAt=new Date(startedAt.getTime()+minutes*60000);
      if(!Number.isFinite(completedAt.getTime())||completedAt.getTime()>Date.now()){await client.query('ROLLBACK');return res.status(400).json({error:'Start plus Service time cannot finish in the future. Check the Start time.'});}
      const {rows:active}=await client.query('SELECT * FROM mobile_pilot_existing_work WHERE task_id=$1 AND completed_at IS NULL AND invalidated_at IS NULL FOR UPDATE',[task.id]);
      if(active.some(work=>work.technician_id!=mobilePilotActorId())){await client.query('ROLLBACK');return res.status(409).json({error:'Another technician is working on this task.'});}
      // Retain an old Start session as audit metadata; the new close request owns its execution.
      for(const work of active)if(work.id!==direct.request_id)await client.query('UPDATE mobile_pilot_existing_work SET invalidated_at=NOW() WHERE id=$1',[work.id]);
      if(!previous.length)await client.query(`INSERT INTO mobile_pilot_existing_work(id,task_id,technician_id,task_snapshot,last_execution_id,started_at) VALUES($1,$2,${mobilePilotActorId()},$3::jsonb,$4,$5)`,[direct.request_id,task.id,JSON.stringify(direct.task_snapshot),direct.last_execution_id,startedAt]);
      req.mobileExistingWorkId=direct.request_id;req.mobileExistingTiming={startedAt,endedAt:completedAt};
    }

    // Existing-task mobile work uses the canonical task lock and execution transaction.
    if(req.mobileExistingWorkId){
      const {rows:workRows}=await client.query(`SELECT * FROM mobile_pilot_existing_work WHERE id=$1 AND task_id=$2 AND technician_id=${mobilePilotActorId()} FOR UPDATE`,[req.mobileExistingWorkId,task.id]);
      const work=workRows[0];
      if(!work||work.invalidated_at){await client.query('ROLLBACK');return res.status(409).json({error:'Existing work session is unavailable.'});}
      if(work.completed_at){await client.query('COMMIT');return res.json({success:true,already_completed:true});}
      const {rows:current}=await client.query(`SELECT t.id FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id
        WHERE t.id=$1 AND ${mobileExistingEligible} AND ${mobileExistingSignature}=$2::jsonb AND ${mobileExistingLastExecution}=$3`,[task.id,JSON.stringify(work.task_snapshot),work.last_execution_id]);
      if(!current.length){await client.query('UPDATE mobile_pilot_existing_work SET invalidated_at=NOW() WHERE id=$1',[work.id]);await client.query('COMMIT');return res.status(409).json({error:'The task changed or was executed in CMMS. No new execution was recorded. Refresh the work list.'});}
      const start=req.mobileExistingTiming?.startedAt;
      if(!start||!Number.isFinite(start.getTime())||completedAt<start){await client.query('ROLLBACK');return res.status(400).json({error:'Check Work Start / End.'});}
      actual_duration_min=Math.round((completedAt-start)/60000);
    }

    // Pilot-only work timing. Normal desktop requests never enter this branch.
    if (req.mobilePilotWorkId) {
      const { rows: pilotRows } = await client.query(`
        SELECT w.*, m.asset_id, m.breakdown_id, m.scheduled_maintenance_id
        FROM mobile_pilot_work w JOIN mobile_pilot_incidents m ON m.id=w.incident_id
        WHERE w.id=$1 AND w.task_id=$2 AND w.technician_id=${mobilePilotActorId()} AND m.owner_id=${mobilePilotActorId()} FOR UPDATE OF w
      `, [req.mobilePilotWorkId, task.id]);
      const pilotWork = pilotRows[0];
      if (!pilotWork || Number(task.asset_id)!==Number(pilotWork.asset_id) || Number(task.breakdown_id||0)!==Number(pilotWork.breakdown_id||0) || Number(task.scheduled_maintenance_id||0)!==Number(pilotWork.scheduled_maintenance_id||0)) {
        await client.query('ROLLBACK');
        return res.status(409).json({error:'Pilot task is unavailable or its incident link changed.'});
      }
      if (pilotWork.completed_at) { await client.query('COMMIT'); return res.json({success:true,already_completed:true}); }
      if(req.mobilePilotWorkStructure){
        const {section,unit,newUnit}=req.mobilePilotWorkStructure;
        const {rows:locations}=newUnit
          ?await client.query("SELECT id FROM maintenance_tasks WHERE asset_id=$1 AND BTRIM(section)=$2 AND deleted_at IS NULL LIMIT 1 FOR SHARE",[task.asset_id,section])
          :await client.query("SELECT id FROM maintenance_tasks WHERE asset_id=$1 AND BTRIM(section)=$2 AND BTRIM(unit)=$3 AND deleted_at IS NULL LIMIT 1 FOR SHARE",[task.asset_id,section,unit]);
        if(!locations.length){await client.query('ROLLBACK');return res.status(409).json({error:'Select an existing Section for this Asset and a valid Unit. New Section is not allowed.'});}
        await client.query('UPDATE maintenance_tasks SET section=$2,unit=$3 WHERE id=$1',[task.id,section,unit]);
      }
      const workStart=req.mobilePilotTiming?.startedAt || new Date(pilotWork.started_at);
      if (!Number.isFinite(workStart.getTime()) || completedAt < workStart) {
        await client.query('ROLLBACK'); return res.status(409).json({error:'Completion cannot precede work start.'});
      }
      // Only the private mobile wrapper supplies corrected Start/End.
      actual_duration_min = Math.max(0,Math.round((completedAt-workStart)/60000));
    }

    const hasFrequency =
      task.frequency_hours &&
      Number(task.frequency_hours) > 0;

    /* =====================================================
      COMPLETION TIME VALIDATION

      GENERAL RULE:
      - A completed task represents work that has
        already happened.
      - Therefore completed_at cannot be in the future.

      HISTORICAL SUPPORT:
      - completed_at MAY be earlier than task.created_at.
      - This is intentionally allowed.

      RESTORATION / BREAKDOWN RULE:
      - If the task belongs to a Breakdown,
        completed_at cannot be earlier than
        breakdown.started_at.
    ===================================================== */


    /* =====================
      FUTURE COMPLETION GUARD
    ===================== */

    if (
      completedAt.getTime() >
      Date.now()
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error:
          "Completion date / time cannot be in the future"
      });

    }


    /* =====================
      BREAKDOWN TIME WINDOW
    ===================== */

    if (task.breakdown_id) {

      const breakdownRes =
        await client.query(
          `
            SELECT
              id,
              started_at
            FROM breakdowns
            WHERE id = $1
            LIMIT 1
          `,
          [task.breakdown_id]
        );


      if (!breakdownRes.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Breakdown not found for this Restoration Task"
        });

      }


      const breakdownStartedAt =
        new Date(
          breakdownRes.rows[0].started_at
        );


      if (
        Number.isNaN(
          breakdownStartedAt.getTime()
        )
      ) {

        await client.query("ROLLBACK");

        return res.status(500).json({
          error:
            "Invalid Breakdown start date / time"
        });

      }


      if (
        completedAt.getTime() <
        breakdownStartedAt.getTime()
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Task completion cannot be earlier than Breakdown start time"
        });

      }

    }


    /* =====================
       2. DUPLICATE COMPLETION GUARD

       Preventive tasks are intentionally
       excluded because they rotate and can
       have multiple executions over time.

       One-off tasks (including Restoration)
       may only be completed once.
    ====================== */

    if (
      !hasFrequency &&
      String(task.status).toLowerCase() === "done"
    ) {

      await client.query("ROLLBACK");

      return res.status(409).json({
        error: "Task is already completed"
      });

    }


    /* =====================
       3. LOG EXECUTION
    ====================== */

    await client.query(
      `
        INSERT INTO task_executions (
          task_id,
          asset_id,
          executed_by,
          technician_id,
          prev_due_date,
          executed_at,
          duration_minutes,
          notes
        )
        VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8
        )
      `,
      [
        task.id,
        task.asset_id,
        completed_by || null,
        technician_id || null,
        task.due_date,
        completedAt,

        Number.isFinite(
          Number(actual_duration_min)
        )
          ? Math.round(
              Number(actual_duration_min)
            )
          : (
              Number.isFinite(
                Number(task.duration_min)
              )
                ? Math.round(
                    Number(task.duration_min)
                  )
                : null
            ),

        notes || task.notes || null
      ]
    );


    /* =====================
       4. PREVENTIVE → ROTATE
    ====================== */

    if (hasFrequency) {

      const freqHours =
        Number(task.frequency_hours);


      const calendarDays =
        Math.round(
          freqHours *
          7 /
          WORKING_HOURS_PER_WEEK
        );


      const nextDue =
        new Date(completedAt);


      nextDue.setDate(
        nextDue.getDate() +
        calendarDays
      );


      await client.query(
        `
          UPDATE maintenance_tasks
          SET
            status = 'Planned',
            due_date = $2,
            completed_by = $3,
            completed_at = $4,
            notes = NULL,
            updated_at = NOW()
          WHERE id = $1
        `,
        [
          id,
          nextDue,
          completed_by || null,
          completedAt
        ]
      );

    }


    /* =====================
       5. ONE-OFF / RESTORATION
          → FINISH
    ====================== */

    else {

      await client.query(
        `
          UPDATE maintenance_tasks
          SET
            status = 'Done',
            completed_by = $2,
            completed_at = $3,
            notes = COALESCE($4, notes),
            updated_at = NOW()
          WHERE id = $1
        `,
        [
          id,
          completed_by || null,
          completedAt,
          notes || null
        ]
      );

    }


    /* =====================
       COMMIT
    ====================== */

    const rollovers = await rollOverCompletedPreventivePacks(client, preventivePackVisitIds);
    if(req.mobileExistingWorkId)await client.query('UPDATE mobile_pilot_existing_work SET started_at=$2,completed_at=$3,notes=$4 WHERE id=$1',[req.mobileExistingWorkId,req.mobileExistingTiming.startedAt,completedAt,notes||null]);
    if (req.mobilePilotWorkId) {
      await client.query('UPDATE mobile_pilot_work SET started_at=COALESCE($4,started_at),completed_at=$2,notes=$3 WHERE id=$1', [req.mobilePilotWorkId,completedAt,notes||null,req.mobilePilotTiming?.startedAt||null]);
    }
    await client.query("COMMIT");


    return res.json({
      success: true,
      rotated: hasFrequency,
      ...(rollovers.length ? { preventive_pack_rollovers: rollovers } : {})
    });


  } catch (err) {

    try {
      await client.query("ROLLBACK");
    } catch (_) {}


    console.error(
      "PATCH /tasks/:id ERROR:",
      err.message
    );


    return res.status(500).json({
      error: err.message
    });


  } finally {

    client.release();

  }

});

/* =====================
   BULK COMPLETE TASKS (ASSET-SCOPED)
   - Planned & Preventive only
   - Single execution context
   - Preventive rotates
===================== */
app.post("/tasks/bulk-done", async (req, res) => {
  const client = await pool.connect();

  try {
    const { taskIds, completed_by, completed_at, notes, technician_id } = req.body || {};
    const {ppVisit, durations} = req.body || {};
    if (ppVisit !== undefined && (!Array.isArray(taskIds) ||
        taskIds.some(id=>!Number.isSafeInteger(id)||id<1) || !Number.isSafeInteger(technician_id))) {
      return res.status(400).json({error:"Invalid package selection"});
    }

    if (!Array.isArray(taskIds) || taskIds.length === 0) {
      return res.status(400).json({ error: "No tasks selected" });
    }

    if (!completed_by) {
      return res.status(400).json({ error: "completed_by is required" });
    }

    const completedAt =
      completed_at
        ? new Date(completed_at)
        : new Date();


    if (
      Number.isNaN(
        completedAt.getTime()
      )
    ) {

      return res.status(400).json({
        error: "Invalid completion date / time"
      });

    }


    await client.query("BEGIN");
    const preventivePackVisitIds = await lockPreventivePackVisitsForTasks(client, taskIds);
    if (ppVisit !== undefined) {
      // The PP dialog can only complete steps from one still-open visit.
      if (preventivePackVisitIds.length !== 1 || preventivePackVisitIds[0] !== String(ppVisit) ||
          completedAt > new Date() || !Array.isArray(durations) || durations.length !== taskIds.length ||
          durations.some(n => !Number.isInteger(n) || n < 1 || n > 9999)) {
        await client.query("ROLLBACK");
        return res.status(409).json({error:"Check visit, time and durations"});
      }
      const links = await client.query(
        `SELECT DISTINCT task_id FROM preventive_package_visit_tasks
         WHERE visit_id=$1 AND task_id=ANY($2::integer[])`, [ppVisit,taskIds]);
      const person = await client.query("SELECT name FROM technicians WHERE id=$1 AND active IS TRUE",[technician_id]);
      if (links.rows.length !== taskIds.length || person.rows[0]?.name !== completed_by) {
        await client.query("ROLLBACK");
        return res.status(409).json({error:"Visit or technician changed"});
      }
    }

    /* =====================
       1️⃣ FETCH TASKS (LOCK)
    ===================== */
    const { rows: tasks } = await client.query(
      `
      SELECT *
      FROM maintenance_tasks
      WHERE id = ANY($1)
        AND deleted_at IS NULL
      FOR UPDATE
      `,
      [taskIds]
    );

    if (tasks.length !== taskIds.length) {
      throw new Error("Some tasks not found or deleted");
    }

    /* =====================
       2️⃣ VALIDATION
    ===================== */
    const assetId = tasks[0].asset_id;

    for (const t of tasks) {
      if (t.asset_id !== assetId) {
        throw new Error("Tasks must belong to the same asset");
      }

      if (ppVisit !== undefined && t.frequency_hours) throw new Error("Unexpected PP frequency");
      if (!["Planned"].includes(t.status)) {
        throw new Error(`Task ${t.id} is not in Planned state`);
      }

      if (t.is_planned !== true) {
        throw new Error(`Task ${t.id} is not planned`);
      }
    }

    /* =====================
       3️⃣ EXECUTE EACH TASK
    ===================== */
    for (const task of tasks) {
      const hasFrequency =
        task.frequency_hours &&
        Number(task.frequency_hours) > 0;

      // 3️⃣a HISTORY (always)
      await client.query(
        `
        INSERT INTO task_executions (
          task_id,
          asset_id,
          executed_by,
          technician_id,
          prev_due_date,
          executed_at,
          duration_minutes,
          notes
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        `,
        [
          task.id,
          task.asset_id,
          completed_by,
          technician_id || null,
          task.due_date,
          completedAt,
          ppVisit !== undefined ? durations[taskIds.indexOf(Number(task.id))] : Number.isFinite(Number(task.duration_min))
            ? Math.round(Number(task.duration_min))
            : null,
          notes || task.notes || null
        ]
      );
      // 3️⃣b PREVENTIVE → ROTATE
      if (hasFrequency) {
        const freqHours = Number(task.frequency_hours);
        const calendarDays =
          Math.round(freqHours * 7 / WORKING_HOURS_PER_WEEK);

        const nextDue = new Date(completedAt);
        nextDue.setDate(nextDue.getDate() + calendarDays);

        await client.query(
          `
          UPDATE maintenance_tasks
          SET
            due_date = $2,
            completed_by = $3,
            completed_at = $4,
            notes = null,
            updated_at = NOW()
          WHERE id = $1
          `,
          [
            task.id,
            nextDue,
            completed_by,
            completedAt,
          ]
        );
    }
      else {
        // 3️⃣c PLANNED → DONE
        await client.query(
          `
          UPDATE maintenance_tasks
          SET
            status = 'Done',
            completed_by = $2,
            completed_at = $3,
            notes = COALESCE($4, notes),
            updated_at = NOW()
          WHERE id = $1
          `,
          [
            task.id,
            completed_by,
            completedAt,
            notes || null
          ]
        );
      }
    }

    const rollovers = await rollOverCompletedPreventivePacks(client, preventivePackVisitIds);
    await client.query("COMMIT");
    res.json({
      success: true,
      count: tasks.length,
      ...(rollovers.length ? { preventive_pack_rollovers: rollovers } : {})
    });

  } catch (err) {
    await client.query("ROLLBACK");
    console.error("POST /tasks/bulk-done ERROR:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

/* =====================
   SOFT DELETE PLANNED MANUAL TASK
===================== */
app.delete("/tasks/:id", async (req,res) => {
  const {id}=req.params;
  let client;
  try{
    client=await pool.connect();await client.query('BEGIN');
    // Serialize with Start/Complete. No pilot records, executions or files are deleted.
    const {rows:tasks}=await client.query('SELECT * FROM maintenance_tasks WHERE id=$1 FOR UPDATE',[id]);
    if(!tasks.length){await client.query('ROLLBACK');return res.status(404).json({error:'Task not found'});}
    if(tasks[0].deleted_at){await client.query('COMMIT');return res.json({success:true,already_cancelled:true});}
    const result=await client.query(
      `UPDATE maintenance_tasks SET deleted_at=NOW() WHERE id=$1 AND status='Planned'
       AND (frequency_hours IS NULL OR (
         frequency_hours=0 AND is_planned=true AND type='Planned'
         AND breakdown_id IS NULL AND scheduled_maintenance_id IS NULL
         AND EXISTS (SELECT 1 FROM mobile_pilot_incidents m WHERE m.kind='TASK' AND m.maintenance_task_id=maintenance_tasks.id)
       ))
       AND NOT EXISTS (SELECT 1 FROM task_executions e WHERE e.task_id=maintenance_tasks.id)
       AND NOT EXISTS (SELECT 1 FROM preventive_package_visit_tasks link WHERE link.task_id=maintenance_tasks.id)
       RETURNING id`,[id]);
    if(!result.rows.length){await client.query('ROLLBACK');return res.status(400).json({error:'Only an unexecuted manual Planned Task can be cancelled. Completed, recurring and package tasks are protected.'});}
    await client.query('COMMIT');res.json({success:true});
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});console.error('DELETE TASK ERROR:',error.message);res.status(500).json({error:'Task cancellation failed. Please retry.'});}
  finally{client?.release();}
});
/* =========================================================
   GET /executions — TASK EXECUTION HISTORY

   Returns completed Task executions for the central History.

   - Preserves the existing execution details and filters.
   - Returns Breakdown and Scheduled Maintenance references.
   - Returns Maintenance Report source reference when applicable.
   - SM executions remain normal Planned executions.
   - MR-created Tasks remain normal Planned executions.
   - Existing legacy Breakdown cutover remains unchanged.
   - Does not create, update or delete executions.
========================================================= */

app.get("/executions", async (req, res) => {
  try {

    const bounds = historyBounds(req.query);
    if (!bounds) return res.status(400).json({error:"Invalid execution period"});
    // Keep the full history projection (including PP and attachments) for Asset View.
    const { assetId } = req.query;
    const params = [...bounds];
    let assetFilter = "";
    if (assetId !== undefined) {
      if (typeof assetId !== "string" || !/^[1-9]\d*$/.test(assetId) || !Number.isSafeInteger(Number(assetId))) {
        return res.status(400).json({error:"Invalid asset ID"});
      }
      params.push(assetId);
      assetFilter = `AND e.asset_id = $${params.length}::bigint`;
    }
    const result = await pool.query(`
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
    `, params);


    res.json(
      result.rows
    );

  } catch (err) {

    console.error(
      "GET /executions ERROR:",
      err.message
    );


    res.status(500).json({
      error:
        err.message
    });

  }
});

/* =====================
   UNDO TASK EXECUTION

   LEGACY BEHAVIOR:
   - Unplanned: delete execution + task
   - Planned: restore previous due date

   RESTORATION TASK:
   - Restore task to Planned
   - Delete execution
   - due_date may legitimately be NULL
   - Breakdown itself is NOT modified
===================== */


/* Undo one completed task in an active preventive visit. */
app.post("/preventive-package-visits/:visitId/tasks/:taskId/undo", async (req, res) => {
  const visitId = String(req.params.visitId);
  const taskId = Number(req.params.taskId);
  const executionId = Number(req.body?.execution_id);
  const viewerId = Number(req.query.technician_id);
  if (!/^[1-9]\d{0,18}$/.test(visitId) || BigInt(visitId) > 9223372036854775807n ||
      !Number.isSafeInteger(taskId) || taskId <= 0 ||
      !Number.isSafeInteger(executionId) || executionId <= 0 ||
      !Number.isSafeInteger(viewerId) || viewerId <= 0) {
    return res.status(400).json({ error: "Invalid visit, task, execution or user ID." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [viewer] } = await client.query(
      "SELECT role, active, is_user FROM technicians WHERE id = $1", [viewerId]
    );
    const role = String(viewer?.role || "").trim().toLowerCase();
    if (!viewer?.active || !viewer?.is_user || !["admin", "planner", "supervisor"].includes(role)) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Admin or Planner access required." });
    }

    // Completion and Undo take the visit lock before the task lock.
    const { rows: [visit] } = await client.query(
      "SELECT id, closed_at FROM preventive_package_visits WHERE id = $1 FOR UPDATE", [visitId]
    );
    if (!visit || visit.closed_at) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Undo is available only for an active package visit." });
    }

    const { rows: [task] } = await client.query(
      `SELECT t.id, t.status, t.deleted_at
       FROM maintenance_tasks t
       JOIN preventive_package_visit_tasks link ON link.task_id = t.id
       WHERE t.id = $1 AND link.visit_id = $2
       FOR UPDATE OF t`, [taskId, visitId]
    );
    if (!task || task.deleted_at || task.status !== "Done") {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "The task is no longer a completed task of this visit. Refresh the package." });
    }

    const { rows: executions } = await client.query(
      "SELECT id, prev_due_date FROM task_executions WHERE task_id = $1 ORDER BY id DESC FOR UPDATE", [taskId]
    );
    if (executions.length !== 1 || Number(executions[0].id) !== executionId || !executions[0].prev_due_date) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Execution changed or its previous due date is unavailable. Refresh the package." });
    }
    const dueDate = executions[0].prev_due_date;
    await client.query(
      `UPDATE maintenance_tasks SET status = 'Planned', due_date = $2,
       completed_at = NULL, completed_by = NULL, updated_at = NOW()
       WHERE id = $1`, [taskId, dueDate]
    );
    await client.query("DELETE FROM task_executions WHERE id = $1 AND task_id = $2", [executionId, taskId]);
    await client.query("COMMIT");
    return res.json({ success: true, visit_id: visitId, task_id: taskId, due_date: dueDate });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Preventive visit task Undo failed:", error);
    return res.status(500).json({ error: "Could not undo package task." });
  } finally {
    client.release();
  }
});


app.post("/executions/:id/undo", async (req, res) => {

  const { id } = req.params;
  const client = await pool.connect();

  try {

    await client.query("BEGIN");
    const { rows: packageLinks } = await client.query(
      "SELECT link.visit_id FROM preventive_package_visit_tasks link JOIN task_executions e ON e.task_id = link.task_id WHERE e.id = $1",
      [id]
    );
    if (packageLinks.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Use Undo from the active PP Details for this task." });
    }


    /* =====================
       1. FETCH EXECUTION
          + TASK INFORMATION
    ===================== */

    const execRes = await client.query(
      `
      SELECT
        e.id,
        e.task_id,
        e.prev_due_date,

        t.is_planned,
        t.type,
        t.breakdown_id

      FROM task_executions e

      JOIN maintenance_tasks t
        ON t.id = e.task_id

      WHERE e.id = $1 AND t.deleted_at IS NULL AND EXISTS (SELECT FROM assets WHERE id=t.asset_id AND active FOR SHARE)
      `,
      [id]
    );


    if (!execRes.rows.length) {

      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Execution not found"
      });

    }


    const exec = execRes.rows[0];


    /* =====================
       DETECT RESTORATION TASK
    ===================== */

    const isRestorationTask =
      exec.type === "Restoration" &&
      exec.breakdown_id !== null;


    /* =====================
       CASE 1
       LEGACY UNPLANNED TASK

       Keep existing behavior
       completely unchanged.
    ===================== */

    if (exec.is_planned === false) {

      await client.query(
        `
        DELETE FROM task_executions
        WHERE id = $1
        `,
        [exec.id]
      );


      await client.query(
        `
        DELETE FROM maintenance_tasks
        WHERE id = $1
        `,
        [exec.task_id]
      );


      await client.query("COMMIT");

      return res.json({
        success: true,
        mode: "unplanned_deleted"
      });

    }


    /* =====================
       CASE 2
       NORMAL PLANNED TASK

       Existing planned tasks still
       require prev_due_date.

       Restoration Tasks are allowed
       to have NULL due_date.
    ===================== */

    if (
      !exec.prev_due_date &&
      !isRestorationTask
    ) {

      await client.query("ROLLBACK");

      return res.status(400).json({
        error: "Cannot undo planned task: missing prev_due_date"
      });

    }


    /* =====================
       3. RESTORE TASK

       For Restoration Tasks:
       prev_due_date may be NULL.

       Therefore due_date simply
       becomes NULL again.
    ===================== */

    await client.query(
      `
      UPDATE maintenance_tasks

      SET
        due_date = $2,
        status = 'Planned',
        completed_at = NULL,
        completed_by = NULL,
        updated_at = NOW()

      WHERE id = $1
      `,
      [
        exec.task_id,
        exec.prev_due_date || null
      ]
    );


    /* =====================
       4. DELETE EXECUTION
          FROM HISTORY
    ===================== */

    await client.query(
      `
      DELETE FROM task_executions
      WHERE id = $1
      `,
      [exec.id]
    );


    await client.query("COMMIT");


    return res.json({

      success: true,

      mode: isRestorationTask
        ? "restoration_restored"
        : "planned_restored"

    });


  } catch (err) {

    await client.query("ROLLBACK");

    console.error(
      "UNDO execution ERROR:",
      err.message
    );

    return res.status(500).json({
      error: err.message
    });

  } finally {

    client.release();

  }

});


// Undo to planned
app.patch("/tasks/:id/undo", async (req, res) => {
  try {
    const { rows: packageLinks } = await pool.query(
      "SELECT visit_id FROM preventive_package_visit_tasks WHERE task_id = $1", [req.params.id]
    );
    if (packageLinks.length) return res.status(409).json({ error: "Use Undo from the active PP Details for this task." });
    const result = await pool.query(
      `
      UPDATE maintenance_tasks
      SET status='Planned',
          completed_by=NULL,
          completed_at=NULL,
          updated_at=NOW()
      WHERE id=$1 AND deleted_at IS NULL AND EXISTS (SELECT FROM assets WHERE id=maintenance_tasks.asset_id AND active FOR SHARE)
      RETURNING *
      `,
      [req.params.id]
    );

    if (!result.rows.length) return res.status(404).json({ error: "Task not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("PATCH /tasks/:id/undo ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/* =====================
   UPDATE BREAKDOWN
   - Update task description & notes
   - Update execution technician (FK safe)
===================== */
app.patch("/executions/:id", async (req, res) => {
  const { id } = req.params;
  const { task, technician_id, notes } = req.body;

  if (!task || !technician_id) {
    return res.status(400).json({
      error: "task and technician_id are required"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1️⃣ Find related task_id
    const execRes = await client.query(
      `SELECT task_id FROM task_executions WHERE id = $1`,
      [id]
    );

    if (execRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Execution not found" });
    }

    const taskId = execRes.rows[0].task_id;

    // 2️⃣ Get technician name safely from FK
    const techRes = await client.query(
      `SELECT name FROM technicians WHERE id = $1 AND active = true`,
      [technician_id]
    );

    if (techRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Invalid technician" });
    }

    const technicianName = techRes.rows[0].name;

    // 3️⃣ Update task description only
      await client.query(
        `
        UPDATE maintenance_tasks
        SET
          task = $1,
          updated_at = NOW()
        WHERE id = $2
        `,
        [
          task,
          taskId
        ]
      );

    // 4️⃣ Update execution (FK + synced name + notes)
      await client.query(
        `
        UPDATE task_executions
        SET
          technician_id = $1,
          executed_by = $2,
          notes = $3,
          updated_at = NOW()
        WHERE id = $4
        `,
        [
          technician_id,
          technicianName,
          notes || null,
          id
        ]
      );
    await client.query("COMMIT");
    res.json({ success: true });

  } catch (err) {
    await client.query("ROLLBACK");
    console.error("PATCH /executions/:id ERROR:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

/*================================================
 COMPLETED KPI
 ================================================*/

app.get("/executions/count", async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT COUNT(*)::int AS completed
      FROM task_executions
    `);

    res.json(rows[0]);
  } catch (err) {
    console.error("GET /executions/count ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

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

/* =====================
   EDIT TASK (PLANNED / UNPLANNED – METADATA ONLY)
===================== */
app.put("/tasks/:id", async (req, res) => {
  const { id } = req.params;

  const {
    task,
    type,
    impact,
    section,
    unit,
    due_date,
    notes
  } = req.body;

  try {
    const result = await pool.query(
      `
      UPDATE maintenance_tasks
      SET
        task = COALESCE($2, task),
        type = COALESCE($3, type),
        impact = COALESCE($4, impact),
        section = COALESCE($5, section),
        unit = COALESCE($6, unit),
        due_date = COALESCE($7, due_date),
        notes = COALESCE($8, notes),
        updated_at = NOW()
      WHERE id = $1
        AND status = 'Planned'
      RETURNING *
      `,
      [
        id,                                      // $1
        task || null,                            // $2
        type || null,                            // $3
        impact || "normal",                      // $4
        section || null,                         // $5
        unit || null,                            // $6
        due_date ? new Date(due_date) : null,    // $7
        notes || null                            // $8
      ]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: "Task not found or not editable"
      });
    }

    res.json(result.rows[0]);

  } catch (err) {
    console.error("PUT /tasks/:id ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/* =====================================================
   ASSETS
   Your schema:
   assets(id, line_id FK -> lines(id), model, serial_number UNIQUE, description, active)
===================================================== */

app.get("/assets", async (req, res) => {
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
});

/* =====================
   ADD ASSET
   - Supports existing line
   - Supports NEW line (auto-create)
   - Reactivates inactive assets
===================== */
app.post("/assets", async (req, res) => {
  const { line, model, serial_number, description, active } = req.body;

  if (!line || !model || !serial_number) {
    return res.status(400).json({ error: "Missing fields" });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const cleanLine = cleanUpper(line);
    const cleanModel = cleanStr(model);
    const cleanSerial = cleanStr(serial_number);

    // AIR-095/100. Only the group used a shared placeholder serial.
    const retired = await client.query(`
      SELECT id, active FROM assets
      WHERE upper(btrim(serial_number::text))=upper(btrim($1))
        AND ((id,upper(btrim(serial_number::text))) IN
          ((1,'2029'),(2,'3015'),(3,'1697'),(27,'1019/9.5363.40010'),(33,'ITJ669439'))
          OR (id=28 AND btrim(serial_number::text)='0000' AND btrim(model)='ΑΕΡΟΦΥΛΑΚΙΑ'))
      FOR SHARE
    `, [cleanSerial]);
    if (retired.rows.some(row => !row.active &&
        (Number(row.id) !== 28 || cleanModel.toUpperCase() === "ΑΕΡΟΦΥΛΑΚΙΑ"))) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Equipment managed in Utilities" });
    }

    // =====================
    // 1️⃣ FIND OR CREATE LINE
    // =====================
    let lineId = await findLineIdByCode(client, cleanLine);

    if (!lineId) {
      const createdLine = await client.query(
        `
        INSERT INTO lines (code, name)
        VALUES ($1, $2)
        RETURNING id
        `,
        [cleanLine, cleanLine]
      );

      lineId = createdLine.rows[0].id;
    }

    // =====================
    // 2️⃣ CHECK EXISTING ASSET
    // =====================
    const existing = await client.query(
      `
      SELECT id, active
      FROM assets
      WHERE model = $1 AND serial_number = $2
      `,
      [cleanModel, cleanSerial]
    );

    // ♻ Reactivate inactive asset
    if (existing.rows.length > 0 && existing.rows[0].active === false) {
      const reactivated = await client.query(
        `
        UPDATE assets
        SET
          active = true,
          line_id = $1,
          description = $2
        WHERE id = $3
        RETURNING *
        `,
        [
          lineId,
          description || null,
          existing.rows[0].id
        ]
      );

      await client.query("COMMIT");
      return res.json({
        reactivated: true,
        asset: reactivated.rows[0]
      });
    }

    // ❌ Already active → conflict
    if (existing.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Asset already exists and is active"
      });
    }

    // =====================
    // 3️⃣ CREATE NEW ASSET
    // =====================
    const result = await client.query(
      `
      INSERT INTO assets (
        line_id,
        model,
        serial_number,
        description,
        active
      )
      VALUES ($1, $2, $3, $4, true)
      RETURNING *
      `,
      [
        lineId,
        cleanModel,
        cleanSerial,
        description || null
      ]
    );

    await client.query("COMMIT");
    res.json(result.rows[0]);

  } catch (err) {
    await client.query("ROLLBACK");
    console.error("POST /assets ERROR:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

/* ============================================================
   GET EFFECTIVE ASSET PHOTO

   GET:
   /assets/:id/photo

   Priority:
   1. ASSET-specific PRIMARY_PHOTO
   2. MODEL PRIMARY_PHOTO
   3. No photo

   IMPORTANT:
   This endpoint returns attachment metadata only.

   The frontend will use the existing:
   GET /attachments/:attachmentId/open

   to obtain the temporary signed R2 URL.
============================================================ */

app.get("/assets/:id/photo", async (req, res) => {

    try {

      /* =====================
         VALIDATE ASSET ID
      ===================== */

      const assetId =
        Number(
          req.params.id
        );


      if (
        !Number.isInteger(assetId) ||
        assetId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid Asset ID"
        });

      }


      /* =====================
         LOAD ASSET
      ===================== */

      const assetResult =
        await pool.query(
          `
          SELECT
            id,
            model,
            serial_number

          FROM assets

          WHERE id = $1

          LIMIT 1
          `,
          [
            assetId
          ]
        );


      if (
        assetResult.rows.length === 0
      ) {

        return res.status(404).json({
          error:
            "Asset not found"
        });

      }


      const asset =
        assetResult.rows[0];


      /* ======================================================
         1. TRY ASSET-SPECIFIC PHOTO FIRST
      ====================================================== */

      const assetPhotoResult =
        await pool.query(
          `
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
          `,
          [
            assetId
          ]
        );


      if (
        assetPhotoResult.rows.length > 0
      ) {

        return res.json({

          source:
            "ASSET",

          asset: {
            id:
              asset.id,

            model:
              asset.model,

            serial_number:
              asset.serial_number
          },

          photo:
            assetPhotoResult.rows[0]

        });

      }


      /* ======================================================
         2. FALLBACK TO MODEL PHOTO
      ====================================================== */

      const modelPhotoResult =
        await pool.query(
          `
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
          `,
          [
            asset.model
          ]
        );


      if (
        modelPhotoResult.rows.length > 0
      ) {

        return res.json({

          source:
            "MODEL",

          asset: {
            id:
              asset.id,

            model:
              asset.model,

            serial_number:
              asset.serial_number
          },

          photo:
            modelPhotoResult.rows[0]

        });

      }


      /* ======================================================
         3. NO PHOTO
      ====================================================== */

      return res.json({

        source:
          null,

        asset: {
          id:
            asset.id,

          model:
            asset.model,

          serial_number:
            asset.serial_number
        },

        photo:
          null

      });


    } catch (err) {

      console.error(
        "GET /assets/:id/photo ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message ||
          "Failed to load Asset photo"
      });

    }

  }
);

/* =====================
   DELETE ASSET
   - Hard delete (admin only)
   - Only if no tasks exist for this asset
===================== */

app.delete("/assets/:id", async (req, res) => {
  try {
    const deleted = await pool.query(`DELETE FROM assets WHERE id=$1 AND active`, [req.params.id]);
    if (!deleted.rowCount) return res.status(409).json({ error: "Asset unavailable in Production" });
    res.json({ message: "Asset deleted" });
  } catch (err) {
    console.error("DELETE /assets/:id ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/* =====================
   DEACTIVATE ASSET
===================== */
app.patch("/assets/:id/deactivate",requireAdmin, async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query(
      `
      UPDATE assets
      SET active = false
      WHERE id = $1
      RETURNING *
      `,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Asset not found" });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error("DEACTIVATE ASSET ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});
/* =====================
   EDIT ASSET
===================== */
app.patch("/assets/:id", requireAdmin, async (req, res) => {

  const {
    line_id,
    model,
    serial_number,
    description
  } = req.body;

  try {
    const result = await pool.query(
      `
      UPDATE assets
      SET
        line_id = $1,
        model = $2,
        serial_number = $3,
        description = $4
      WHERE id = $5 AND active
      RETURNING *
      `,
      [
        Number.isFinite(Number(line_id)) ? Number(line_id) : null,
        model || null,
        serial_number || null,
        description || null,
        req.params.id
      ]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Asset not found" });
    }

    res.json(result.rows[0]);

  } catch (err) {
    console.error("PATCH /assets ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/* =====================
   GET ASSET MODELS
   - Used in Add Asset modal
===================== */
app.get("/asset-models", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT model
      FROM assets
      WHERE active = true
        AND model IS NOT NULL
        AND model <> ''
      ORDER BY model ASC
    `);

    // επιστρέφουμε απλό array strings
    const models = result.rows.map(r => r.model);

    res.json(models);

  } catch (err) {
    console.error("GET /asset-models ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/* IDLE ASSET */
app.post("/assets/:id/idle", async (req, res) => {
  try {
    const { id } = req.params;

    await pool.query(`
      UPDATE assets
      SET idle_since = NOW()
      WHERE id = $1 AND active
    `, [id]);

    res.json({ success: true });

  } catch (err) {
    console.error("SET IDLE ERROR:", err.message);
    res.status(500).json({ error: "Idle failed" });
  }
});

/* RESUME ASSET FROM IDLE */

app.post("/assets/:id/resume", async (req, res) => {

  const client =
    await pool.connect();


  try {

    const { id } =
      req.params;


    await client.query(
      "BEGIN"
    );


    /* =====================
       LOAD ASSET IDLE DATE
    ===================== */

    const assetRes =
      await client.query(
        `
        SELECT
          idle_since
        FROM assets
        WHERE id = $1
        `,
        [id]
      );


    const idleSince =
      assetRes.rows[0]?.idle_since;


    if (!idleSince) {

      await client.query(
        "ROLLBACK"
      );


      return res
        .status(400)
        .json({
          error:
            "Asset not idle"
        });

    }


    /* =====================
       CALCULATE IDLE TIME

       SAME EXISTING LOGIC
    ===================== */

    const idleMs =
      Date.now() -
      new Date(
        idleSince
      ).getTime();


    /* =====================
       SHIFT ONLY OPEN TASKS

       SAME EXISTING SHIFT.

       NEW RULE ONLY:
       If calculated Due falls
       on Sunday in Athens time,
       move it to Monday
       at the same local time.
    ===================== */

    await client.query(
      `
      UPDATE maintenance_tasks

      SET due_date =

        CASE

          WHEN EXTRACT(
            DOW FROM (
              (
                due_date +
                ($1 || ' milliseconds')::interval
              )
              AT TIME ZONE 'Europe/Athens'
            )
          ) = 0

          THEN

            (
              (
                (
                  due_date +
                  ($1 || ' milliseconds')::interval
                )
                AT TIME ZONE 'Europe/Athens'
              )
              +
              INTERVAL '1 day'
            )
            AT TIME ZONE 'Europe/Athens'

          ELSE

            due_date +
            ($1 || ' milliseconds')::interval

        END

      WHERE asset_id = $2

        AND status != 'Done'

        AND due_date IS NOT NULL
      `,
      [
        idleMs,
        id
      ]
    );


    /* =====================
       REACTIVATE ASSET

       UNCHANGED
    ===================== */

    await client.query(
      `
      UPDATE assets

      SET idle_since = NULL

      WHERE id = $1
      `,
      [id]
    );


    await client.query(
      "COMMIT"
    );


    res.json({
      success: true
    });


  } catch (err) {

    await client.query(
      "ROLLBACK"
    );


    console.error(
      "RESUME ERROR:",
      err.message
    );


    res.status(500).json({
      error:
        "Resume failed"
    });


  } finally {

    client.release();

  }

});

/* =====================
   SET FILTERED ASSETS IDLE
===================== */
app.post("/assets/idle-all", async (req, res) => {
  try {

    const { asset_ids } = req.body;

    if (
      !Array.isArray(asset_ids) ||
      asset_ids.length === 0
    ) {
      return res.status(400).json({
        error: "No assets selected"
      });
    }

    const result = await pool.query(
      `
      UPDATE assets
      SET idle_since = NOW()
      WHERE id = ANY($1::int[])
        AND active AND idle_since IS NULL
      RETURNING
        id,
        model,
        serial_number,
        idle_since
      `,
      [asset_ids]
    );

    res.json({
      success: true,
      updated: result.rowCount,
      assets: result.rows
    });

  } catch (err) {

    console.error(
      "SET FILTERED ASSETS IDLE ERROR:",
      err
    );

    res.status(500).json({
      error: err.message
    });

  }
});

/* =========================================================
   RESUME FILTERED ASSETS

   POST /assets/resume-all

   For each selected Asset:
   - Calculates its own actual idle duration.
   - Shifts ONLY current/future Preventive Tasks.
   - Does NOT shift overdue Preventive Tasks.
   - Does NOT shift Planned Tasks.
   - Does NOT shift Scheduled Maintenance Tasks.
   - Does NOT shift Breakdown / Restoration Tasks.
   - If the new Due Date falls on Sunday in Athens time,
     moves it one additional day to Monday.
   - Reactivates the Asset by clearing idle_since.

   All changes run inside ONE database transaction.
========================================================= */

app.post("/assets/resume-all", async (req, res) => {

    const client =
      await pool.connect();


    try {

      const {
        asset_ids
      } = req.body;


      /* =====================
         VALIDATE ASSET LIST
      ===================== */

      if (
        !Array.isArray(asset_ids) ||
        asset_ids.length === 0
      ) {

        return res.status(400).json({
          error:
            "No assets selected"
        });

      }


      /* =====================
         BEGIN TRANSACTION
      ===================== */

      await client.query(
        "BEGIN"
      );


      /* =================================================
         LOAD SELECTED IDLE ASSETS

         Only Assets that are actually IDLE
         are included in the Resume operation.
      ================================================= */

      const assetsRes =
        await client.query(
          `
          SELECT
            id,
            idle_since
          FROM assets
          WHERE id = ANY($1::int[])
            AND idle_since IS NOT NULL
          `,
          [
            asset_ids
          ]
        );


      const idleAssets =
        assetsRes.rows;


      /* =================================================
         RESUME EACH ASSET

         Every Asset uses its OWN idle duration.
      ================================================= */

      for (
        const asset
        of idleAssets
      ) {

        /* =====================
           ACTUAL IDLE DURATION
        ===================== */

        const idleMs =
          Date.now() -
          new Date(
            asset.idle_since
          ).getTime();


        /* =================================================
           SHIFT PREVENTIVE TASKS ONLY

           PREVENTIVE DEFINITION:
           - breakdown_id IS NULL
           - scheduled_maintenance_id IS NULL
           - frequency_hours > 0

           ADDITIONAL RULES:
           - Task must still be open.
           - Task must have a Due Date.
           - Overdue Preventive Tasks are NOT shifted.
           - Due today or in the future ARE shifted.

           SUNDAY RULE:
           If the calculated new Due Date falls on Sunday
           in Europe/Athens, add one additional day.
        ================================================= */

        await client.query(
          `
          UPDATE maintenance_tasks

          SET due_date =

            CASE

              /* =====================
                 NEW DUE FALLS SUNDAY
              ===================== */

              WHEN EXTRACT(
                DOW FROM (
                  (
                    due_date +
                    ($1 || ' milliseconds')::interval
                  )
                  AT TIME ZONE 'Europe/Athens'
                )
              ) = 0

              THEN

                /* =====================
                   MOVE SUNDAY → MONDAY

                   Preserve the same local clock time.
                ===================== */

                (
                  (
                    (
                      due_date +
                      ($1 || ' milliseconds')::interval
                    )
                    AT TIME ZONE 'Europe/Athens'
                  )
                  +
                  INTERVAL '1 day'
                )
                AT TIME ZONE 'Europe/Athens'


              /* =====================
                 NORMAL SHIFT
              ===================== */

              ELSE

                due_date +
                ($1 || ' milliseconds')::interval

            END


          WHERE
            asset_id = $2


            /* =====================
               OPEN TASK ONLY
            ===================== */

            AND status != 'Done'


            /* =====================
               DUE DATE REQUIRED
            ===================== */

            AND due_date IS NOT NULL


            /* =====================
               PREVENTIVE ONLY
            ===================== */

            AND breakdown_id IS NULL

            AND scheduled_maintenance_id IS NULL

            AND COALESCE(
              frequency_hours,
              0
            ) > 0


            /* =====================
               NOT OVERDUE

               Compare calendar dates in Athens time.

               Preventive Tasks due today or later
               are shifted.

               Preventive Tasks due before today
               remain unchanged.
            ===================== */

            AND (
              due_date
              AT TIME ZONE 'Europe/Athens'
            )::date
            >=
            (
              NOW()
              AT TIME ZONE 'Europe/Athens'
            )::date
          `,
          [
            idleMs,
            asset.id
          ]
        );


        /* =====================
           REACTIVATE ASSET
        ===================== */

        await client.query(
          `
          UPDATE assets

          SET idle_since = NULL

          WHERE id = $1
          `,
          [
            asset.id
          ]
        );

      }


      /* =====================
         COMMIT
      ===================== */

      await client.query(
        "COMMIT"
      );


      /* =====================
         SUCCESS RESPONSE
      ===================== */

      return res.json({
        success:
          true,

        updated:
          idleAssets.length
      });


    } catch (err) {

      /* =====================
         ROLLBACK
      ===================== */

      await client.query(
        "ROLLBACK"
      );


      console.error(
        "RESUME FILTERED ASSETS ERROR:",
        err
      );


      return res.status(500).json({
        error:
          err.message
      });


    } finally {

      /* =====================
         RELEASE DB CLIENT
      ===================== */

      client.release();

    }

  }
);

// ============================================================
// GET /assets/:id/locations
// Returns historical Section / Unit catalogue for one Asset
// Source: maintenance_tasks (all statuses)
// Excludes soft-deleted tasks and placeholder values like "__new__"
// ============================================================

app.get('/assets/:id/locations', async (req, res) => {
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
});

/* =========================================================
   CREATE MAINTENANCE REPORT
   POST /maintenance-reports

   Production → Maintenance reporting layer.

   IMPORTANT:
   - Creates ONLY a Maintenance Report.
   - Does NOT create Breakdown.
   - Does NOT create Maintenance Task.
   - Does NOT calculate downtime.
   - Initial status is always NEW.
========================================================= */

app.post("/maintenance-reports", async (req, res) => {

  try {

    const {
      asset_id,
      category,
      priority,
      production_stopped,
      description,
      reported_by,
      reported_by_id
    } = req.body;


    /* =====================
       VALIDATE ASSET
    ===================== */

    const assetId =
      Number(asset_id);


    if (
      !Number.isInteger(assetId) ||
      assetId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Asset ID"
      });

    }


    /* =====================
       VALIDATE DESCRIPTION
    ===================== */

    const reportDescription =
      String(
        description || ""
      ).trim();


    if (!reportDescription) {

      return res.status(400).json({
        error:
          "Description is required"
      });

    }


    /* =====================
       VALIDATE REPORTER NAME
    ===================== */

    const reporter =
      String(
        reported_by || ""
      ).trim();


    if (!reporter) {

      return res.status(400).json({
        error:
          "Reporter is required"
      });

    }


    /* =====================
       VALIDATE REPORTER ID
    ===================== */

    const reporterId =
      Number(
        reported_by_id
      );


    if (
      !Number.isInteger(reporterId) ||
      reporterId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Reporter ID"
      });

    }


    /* =====================
       NORMALIZE CATEGORY
    ===================== */

    const reportCategory =
      String(
        category || ""
      ).trim() || null;


    /* =====================
       NORMALIZE PRIORITY
    ===================== */

    const reportPriority =
      String(
        priority || "NORMAL"
      )
        .trim()
        .toUpperCase();


    if (
      ![
        "NORMAL",
        "URGENT"
      ].includes(
        reportPriority
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid priority"
      });

    }


    /* =====================
       NORMALIZE PRODUCTION STOP
    ===================== */

    const productionStopped =
      production_stopped === true;


    /* =====================
       VERIFY ASSET EXISTS
       AND IS ACTIVE
    ===================== */

    const assetResult =
      await pool.query(
        `
        SELECT
          id,
          model,
          serial_number,
          name,
          active
        FROM assets
        WHERE id = $1
        LIMIT 1
        `,
        [assetId]
      );


    if (
      assetResult.rows.length === 0
    ) {

      return res.status(404).json({
        error:
          "Asset not found"
      });

    }


    const asset =
      assetResult.rows[0];


    if (asset.active !== true) {

      return res.status(409).json({
        error:
          "Report cannot be created for an inactive Asset"
      });

    }


    /* =====================
       VERIFY REPORTER EXISTS
       AND IS ACTIVE SHIFT FOREMAN
    ===================== */

    const reporterResult =
      await pool.query(
        `
        SELECT
          id,
          name,
          role,
          active,
          is_user
        FROM technicians
        WHERE id = $1
        LIMIT 1
        `,
        [reporterId]
      );


    if (
      reporterResult.rows.length === 0
    ) {

      return res.status(404).json({
        error:
          "Reporter user not found"
      });

    }


    const reporterUser =
      reporterResult.rows[0];


    const reporterRole =
      String(
        reporterUser.role || ""
      )
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "_");


    if (
      reporterUser.active !== true ||
      reporterUser.is_user !== true ||
      reporterRole !== "shift_foreman"
    ) {

      return res.status(403).json({
        error:
          "Reporter must be an active Shift Foreman user"
      });

    }


    /* =====================
       CREATE REPORT
    ===================== */

    const result =
      await pool.query(
        `
        INSERT INTO maintenance_reports (
          asset_id,
          category,
          priority,
          production_stopped,
          description,
          reported_by,
          reported_by_id,
          status
        )

        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          $6,
          $7,
          'NEW'
        )

        RETURNING
          id,
          asset_id,
          category,
          priority,
          production_stopped,
          description,
          reported_by,
          reported_by_id,
          reported_at,
          status,
          created_at
        `,
        [
          assetId,
          reportCategory,
          reportPriority,
          productionStopped,
          reportDescription,
          reporter,
          reporterId
        ]
      );


    const report =
      result.rows[0];


    /* =====================
       RESPONSE
    ===================== */

    return res.status(201).json({

      success: true,

      message:
        "Maintenance Report created successfully",

      report: {

        ...report,

        report_code:
          `MR-${String(
            report.id
          ).padStart(5, "0")}`,

        asset: {
          id:
            asset.id,

          name:
            asset.name,

          model:
            asset.model,

          serial_number:
            asset.serial_number
        }

      }

    });


  } catch (err) {

    console.error(
      "POST /maintenance-reports ERROR:",
      err
    );


    return res.status(500).json({
      error:
        "Failed to create Maintenance Report"
    });

  }

});

/* =========================================================
   GET MAINTENANCE REPORTS
   GET /maintenance-reports

   Returns Production → Maintenance Reports.

   IMPORTANT:
   - READ ONLY.
   - Does NOT create Breakdown.
   - Does NOT create Tasks.
   - Does NOT modify Report status.
   - Returns Asset + Line information ready for frontend.
========================================================= */

app.get("/maintenance-reports", async (req, res) => {

  try {

    const result =
      await pool.query(
        `
        SELECT
          mr.id,
          mr.asset_id,

          mr.category,
          mr.priority,
          mr.production_stopped,
          mr.description,

          mr.reported_by,
          mr.reported_at,

          mr.status,

          mr.reviewed_by,
          mr.reviewed_at,
          mr.maintenance_comment,

          mr.resolution_type,

          mr.breakdown_id,
            mr.scheduled_maintenance_id,
          mr.maintenance_task_id,

          mr.created_at,
          mr.updated_at,

          a.name AS asset_name,
          a.model AS asset_model,
          a.serial_number AS asset_serial,

          l.id AS line_id,
          l.code AS line_code,
          l.name AS line_name

        FROM maintenance_reports mr

        JOIN assets a
          ON a.id = mr.asset_id

        LEFT JOIN lines l
          ON l.id = a.line_id

        ORDER BY
          CASE mr.status

            WHEN 'NEW'
              THEN 1

            WHEN 'UNDER_REVIEW'
              THEN 2

            WHEN 'CONVERTED'
              THEN 3

            WHEN 'CLOSED'
              THEN 4

            ELSE 9

          END,

          CASE mr.priority

            WHEN 'URGENT'
              THEN 1

            ELSE 2

          END,

          mr.reported_at DESC
        `
      );


    const reports =
      result.rows.map(row => ({

        ...row,

        report_code:
          `MR-${String(
            row.id
          ).padStart(5, "0")}`

      }));


    return res.json({
      reports
    });


  } catch (err) {

    console.error(
      "GET /maintenance-reports ERROR:",
      err
    );


    return res.status(500).json({
      error:
        "Failed to load Maintenance Reports"
    });

  }

});

/* =========================================================
   GET REPORTING ASSETS
   GET /maintenance-reports/assets

   Minimal Asset list for Production Reporting.

   IMPORTANT:
   - READ ONLY.
   - Returns only active Assets.
   - Does NOT expose maintenance data.
   - Does NOT expose Tasks / Breakdowns / KPIs.
========================================================= */

app.get("/maintenance-reports/assets", async (req, res) => {

    try {

      const result =
        await pool.query(
          `
          SELECT
            a.id,
            a.name,
            a.model,
            a.serial_number,

            l.id AS line_id,
            l.code AS line_code,
            l.name AS line_name

          FROM assets a

          LEFT JOIN lines l
            ON l.id = a.line_id

          WHERE a.active = true

          ORDER BY
            COALESCE(l.code, ''),
            COALESCE(a.name, ''),
            a.model,
            a.serial_number
          `
        );


      return res.json({
        assets: result.rows
      });


    } catch (err) {

      console.error(
        "GET /maintenance-reports/assets ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to load Reporting Assets"
      });

    }

  }
);

async function getShiftForemanViewer(req, res) {
  const technicianId = Number(req.query.technician_id);
  if (!Number.isInteger(technicianId) || technicianId <= 0) {
    res.status(400).json({ error: "Invalid Technician ID" });
    return null;
  }

  const { rows: [user] } = await pool.query(
    "SELECT id, name, role, active, is_user FROM technicians WHERE id = $1",
    [technicianId]
  );

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return null;
  }
  if (user.active !== true || user.is_user !== true) {
    res.status(403).json({ error: "User is not active" });
    return null;
  }

  const role = String(user.role || "").trim().toLowerCase().replace(/\s+/g, "_");
  if (role !== "shift_foreman") {
    res.status(403).json({ error: "Shift Foreman access required" });
    return null;
  }

  return user;
}

/* =========================================================
   GET SHIFT FOREMAN MAINTENANCE REPORTS
   GET /maintenance-reports/my?technician_id=123

   Shared Production Reporting queue.

   All active Shift Foremen can see ALL Production Reports,
   regardless of which Shift Foreman created them.

   PURPOSE:
   - Avoid duplicate reporting between shifts.
   - Give incoming Shift Foremen visibility of existing issues.

   IMPORTANT:
   - READ ONLY.
   - Shift Foreman access only.
   - Does NOT expose normal CMMS data.
   - Does NOT create / modify Breakdown or Tasks.
========================================================= */

app.get( "/maintenance-reports/my", async (req, res) => {

    try {

      const user = await getShiftForemanViewer(req, res);
      if (!user) return;

      /* =====================
         LOAD ALL PRODUCTION
         REPORTS

         Shared between all
         Shift Foremen.
      ===================== */

      const result =
        await pool.query(
          `
          SELECT
            mr.id,
            mr.asset_id,

            mr.category,
            mr.priority,
            mr.production_stopped,
            mr.description,

            mr.reported_by,
            mr.reported_at,

            mr.status,

            mr.reviewed_by,
            mr.reviewed_at,
            mr.maintenance_comment,

            mr.resolution_type,

            mr.breakdown_id,
            mr.scheduled_maintenance_id,
            mr.maintenance_task_id,

            a.name AS asset_name,
            a.model AS asset_model,
            a.serial_number AS asset_serial,

            l.code AS line_code,
            l.name AS line_name

          FROM maintenance_reports mr

          JOIN assets a
            ON a.id = mr.asset_id

          LEFT JOIN lines l
            ON l.id = a.line_id

          ORDER BY

            CASE mr.status

              WHEN 'NEW'
                THEN 1

              WHEN 'UNDER_REVIEW'
                THEN 2

              WHEN 'CONVERTED'
                THEN 3

              WHEN 'CLOSED'
                THEN 4

              ELSE 9

            END,

            CASE mr.priority

              WHEN 'URGENT'
                THEN 1

              ELSE 2

            END,

            mr.reported_at DESC
          `
        );


      /* =====================
         FORMAT RESPONSE
      ===================== */

      const reports =
        result.rows.map(row => ({

          ...row,

          report_code:
            `MR-${String(
              row.id
            ).padStart(5, "0")}`

        }));


      return res.json({

        viewer: {

          id:
            user.id,

          name:
            user.name,

          role:
            "shift_foreman"

        },

        reports

      });


    } catch (err) {

      console.error(
        "GET /maintenance-reports/my ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to load Production Reports"
      });

    }

  }
);

app.patch("/maintenance-reports/:id/foreman-fields", async (req, res) => {
  try {
    if (!await getShiftForemanViewer(req, res)) return;

    const reportId = Number(req.params.id);
    if (!Number.isSafeInteger(reportId) || reportId <= 0) {
      return res.status(400).json({ error: "Invalid Report ID" });
    }

    const body = req.body;
    const fields = body && typeof body === "object" && !Array.isArray(body)
      ? Object.keys(body)
      : [];
    if (!fields.length || fields.some(field => field !== "asset_id" && field !== "title")) {
      return res.status(400).json({ error: "Only Asset and Title can be edited" });
    }

    const { asset_id, title } = body;
    const hasAsset = fields.includes("asset_id");
    const hasTitle = fields.includes("title");
    if (hasAsset && (!Number.isSafeInteger(asset_id) || asset_id <= 0 || asset_id > 2147483647)) {
      return res.status(400).json({ error: "Invalid Asset ID" });
    }

    const description = typeof title === "string" ? title.trim() : "";
    if (hasTitle && (!description || description.length > 1000 || description.includes("\0"))) {
      return res.status(400).json({ error: "Title must contain 1 to 1000 characters" });
    }

    // The Foreman table's Issue text comes from maintenance_reports.description.
    // Converted reports still own their issue text and asset reference.
    const result = await pool.query(
      `
      UPDATE maintenance_reports AS mr
      SET asset_id = COALESCE($2::int, mr.asset_id),
          description = COALESCE($3, mr.description)
      WHERE mr.id = $1
        AND (
          $2::int IS NULL
          OR mr.asset_id = $2
          OR EXISTS (SELECT 1 FROM assets WHERE id = $2 AND active = true)
        )
      RETURNING mr.id
      `,
      [reportId, hasAsset ? asset_id : null, hasTitle ? description : null]
    );

    if (result.rows.length) return res.json({ id: result.rows[0].id });

    const report = await pool.query("SELECT id FROM maintenance_reports WHERE id = $1", [reportId]);
    if (!report.rows.length) {
      return res.status(404).json({ error: "Maintenance Report not found" });
    }
    return res.status(400).json({ error: "Select an active Asset" });
  } catch (err) {
    console.error("PATCH /maintenance-reports/:id/foreman-fields ERROR:", err);
    return res.status(500).json({ error: "Failed to update Production Report" });
  }
});

/* =========================================================
   GET NEW MAINTENANCE REPORT COUNT
   GET /maintenance-reports/new-count

   Returns only the number of NEW Production Reports.

   IMPORTANT:
   - READ ONLY.
   - Used for Maintenance Team tab badge.
========================================================= */

app.get("/maintenance-reports/new-count", async (req, res) => {

    try {

      const result =
        await pool.query(
          `
          SELECT
            COUNT(*)::int AS new_count

          FROM maintenance_reports

          WHERE status = 'NEW'
          `
        );


      return res.json({
        new_count:
          result.rows[0]?.new_count || 0
      });


    } catch (err) {

      console.error(
        "GET /maintenance-reports/new-count ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to load new Maintenance Report count"
      });

    }

  }
);

/* =========================================================
   GET MAINTENANCE REPORT DETAIL
   GET /maintenance-reports/:id?technician_id=123

   Shared read-only Maintenance Report Detail endpoint.

   ACCESS
   ---------------------------------------------------------
   Allowed roles:
   - Shift Foreman
   - Technician
   - Planner
   - Admin

   PURPOSE
   ---------------------------------------------------------
   Provides one common Maintenance Report Detail source for:
   - Shift Foreman Production Reporting
   - Maintenance / Technical Team
   - MR references shown in Tasks
   - MR references shown in History

   IMPORTANT
   ---------------------------------------------------------
   - READ ONLY.
   - Does NOT start review.
   - Does NOT update comments.
   - Does NOT create Breakdown.
   - Does NOT create Maintenance Task.
========================================================= */

app.get("/maintenance-reports/:id", async (req, res) => {

    try {

      /* =====================
         REPORT ID
      ===================== */

      const reportId =
        Number(
          req.params.id
        );


      /* =====================
         VIEWER ID

         Uses the same technician/user identity
         already used by Production Reporting.
      ===================== */

      const technicianId =
        Number(
          req.query.technician_id
        );


      /* =====================
         VALIDATE REPORT ID
      ===================== */

      if (
        !Number.isInteger(
          reportId
        ) ||
        reportId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid Maintenance Report ID"
        });

      }


      /* =====================
         VALIDATE VIEWER ID
      ===================== */

      if (
        !Number.isInteger(
          technicianId
        ) ||
        technicianId <= 0
      ) {

        return res.status(400).json({
          error:
            "Invalid User ID"
        });

      }


      /* =====================
         LOAD VIEWER
      ===================== */

      const userResult =
        await pool.query(
          `
          SELECT
            id,
            name,
            role,
            active,
            is_user

          FROM technicians

          WHERE id = $1

          LIMIT 1
          `,
          [
            technicianId
          ]
        );


      if (
        !userResult.rows.length
      ) {

        return res.status(404).json({
          error:
            "User not found"
        });

      }


      const user =
        userResult.rows[0];


      /* =====================
         NORMALIZE ROLE
      ===================== */

      const rawRole =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase()
          .replace(
            /\s+/g,
            "_"
          );


      const roleMap = {

        shift_foreman:
          "shift_foreman",

        technician:
          "technician",

        supervisor:
          "planner",

        planner:
          "planner",

        admin:
          "admin"

      };


      const normalizedRole =
        roleMap[
          rawRole
        ];


      /* =====================
         ACCESS CONTROL
      ===================== */

      if (
        user.active !== true ||
        user.is_user !== true ||
        ![
          "shift_foreman",
          "technician",
          "planner",
          "admin"
        ].includes(
          normalizedRole
        )
      ) {

        return res.status(403).json({
          error:
            "Maintenance Report access denied"
        });

      }


      /* =====================
         LOAD REPORT DETAIL
      ===================== */

      const result =
        await pool.query(
          `
          SELECT
            mr.id,
            mr.asset_id,

            mr.category,
            mr.priority,
            mr.production_stopped,
            mr.description,

            mr.reported_by,
            mr.reported_at,

            mr.status,

            mr.reviewed_by,
            mr.reviewed_at,
            mr.maintenance_comment,

            mr.resolution_type,

            mr.breakdown_id,
            mr.scheduled_maintenance_id,
            mr.maintenance_task_id,

            mr.created_at,
            mr.updated_at,

            a.name AS asset_name,
            a.model AS asset_model,
            a.serial_number AS asset_serial,

            l.id AS line_id,
            l.code AS line_code,
            l.name AS line_name

          FROM maintenance_reports mr

          JOIN assets a
            ON a.id = mr.asset_id

          LEFT JOIN lines l
            ON l.id = a.line_id

          WHERE mr.id = $1

          LIMIT 1
          `,
          [
            reportId
          ]
        );


      /* =====================
         NOT FOUND
      ===================== */

      if (
        !result.rows.length
      ) {

        return res.status(404).json({
          error:
            "Maintenance Report not found"
        });

      }


      const report =
        result.rows[0];


      /* =====================
         RESPONSE

         report_code is generated consistently
         with the existing Maintenance Report APIs.
      ===================== */

      return res.json({

        report: {

          ...report,

          report_code:
            `MR-${String(
              report.id
            ).padStart(
              5,
              "0"
            )}`

        }

      });


    } catch (err) {

      /* =====================
         ERROR
      ===================== */

      console.error(
        "GET MAINTENANCE REPORT DETAIL ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to load Maintenance Report"
      });

    }

  }
);

/* =========================================================
   START MAINTENANCE REPORT REVIEW
   PATCH /maintenance-reports/:id/start-review

   Maintenance Team:
   - Admin
   - Planner
   - Technician

   RULES:
   - Report must exist.
   - Only NEW reports can start review.
   - Shift Foreman cannot review.
   - Does NOT create Breakdown.
   - Does NOT create Maintenance Task.
========================================================= */

app.patch("/maintenance-reports/:id/start-review", async (req, res) => {

    const reportId =
      Number(
        req.params.id
      );


    const technicianId =
      Number(
        req.body?.technician_id
      );


    /* =====================
       VALIDATE REPORT ID
    ===================== */

    if (
      !Number.isInteger(reportId) ||
      reportId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance Report ID"
      });

    }


    /* =====================
       VALIDATE USER ID
    ===================== */

    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance User ID"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query(
        "BEGIN"
      );


      /* =====================
         LOAD MAINTENANCE USER
      ===================== */

      const userResult =
        await client.query(
          `
          SELECT
            id,
            name,
            role,
            active,
            is_user

          FROM technicians

          WHERE id = $1

          LIMIT 1
          `,
          [technicianId]
        );


      if (
        userResult.rows.length === 0
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(404).json({
          error:
            "Maintenance user not found"
        });

      }


      const user =
        userResult.rows[0];


      if (
        user.active !== true ||
        user.is_user !== true
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(403).json({
          error:
            "Maintenance user is not active"
        });

      }


      /* =====================
         VALIDATE MAINTENANCE ROLE
      ===================== */

      const role =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase();


      const roleMap = {

        technician:
          "technician",

        supervisor:
          "planner",

        planner:
          "planner",

        admin:
          "admin"

      };


      const normalizedRole =
        roleMap[role];


      if (
        ![
          "technician",
          "planner",
          "admin"
        ].includes(
          normalizedRole
        )
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(403).json({
          error:
            "Maintenance Team access required"
        });

      }


      /* =====================
         LOAD + LOCK REPORT
      ===================== */

      const reportResult =
        await client.query(
          `
          SELECT
            id,
            status,
            asset_id,
            description,
            reported_by,
            reported_at

          FROM maintenance_reports

          WHERE id = $1

          FOR UPDATE
          `,
          [reportId]
        );


      if (
        reportResult.rows.length === 0
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(404).json({
          error:
            "Maintenance Report not found"
        });

      }


      const report =
        reportResult.rows[0];


      /* =====================
         STATUS GUARD
      ===================== */

      if (
        String(
          report.status || ""
        )
          .trim()
          .toUpperCase() !==
        "NEW"
      ) {

        await client.query(
          "ROLLBACK"
        );


        return res.status(409).json({
          error:
            "Only NEW Maintenance Reports can start review"
        });

      }


      /* =====================
         START REVIEW
      ===================== */

      const updateResult =
        await client.query(
          `
          UPDATE maintenance_reports

          SET
            status = 'UNDER_REVIEW',
            reviewed_by = $2,
            reviewed_at = NOW(),
            updated_at = NOW()

          WHERE id = $1

          RETURNING
            id,
            asset_id,
            category,
            priority,
            production_stopped,
            description,
            reported_by,
            reported_at,
            status,
            reviewed_by,
            reviewed_at,
            maintenance_comment,
            resolution_type,
            breakdown_id,
            maintenance_task_id,
            updated_at
          `,
          [
            reportId,
            user.name
          ]
        );


      await client.query(
        "COMMIT"
      );


      const updatedReport =
        updateResult.rows[0];


      return res.json({

        success: true,

        message:
          "Maintenance Report review started",

        report: {

          ...updatedReport,

          report_code:
            `MR-${String(
              updatedReport.id
            ).padStart(5, "0")}`

        }

      });


    } catch (err) {

      try {

        await client.query(
          "ROLLBACK"
        );

      } catch (_) {}


      console.error(
        "START MAINTENANCE REPORT REVIEW ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to start Maintenance Report review"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   UPDATE MAINTENANCE REPORT COMMENT
   PATCH /maintenance-reports/:id/comment

   Maintenance Team:
   - Admin
   - Planner
   - Technician

   RULES:
   - Report must exist.
   - Report must be UNDER_REVIEW.
   - Comment cannot be empty.
   - Does NOT close the Report.
   - Does NOT create Breakdown or Task.
========================================================= */

app.patch("/maintenance-reports/:id/comment", async (req, res) => {

    const reportId =
      Number(
        req.params.id
      );


    const technicianId =
      Number(
        req.body?.technician_id
      );


    const maintenanceComment =
      String(
        req.body?.maintenance_comment || ""
      ).trim();


    /* =====================
       VALIDATE INPUT
    ===================== */

    if (
      !Number.isInteger(reportId) ||
      reportId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance Report ID"
      });

    }


    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance User ID"
      });

    }


    if (!maintenanceComment) {

      return res.status(400).json({
        error:
          "Maintenance Comment is required"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         LOAD MAINTENANCE USER
      ===================== */

      const userResult =
        await client.query(
          `
          SELECT
            id,
            name,
            role,
            active,
            is_user

          FROM technicians

          WHERE id = $1

          LIMIT 1
          `,
          [technicianId]
        );


      if (!userResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance user not found"
        });

      }


      const user =
        userResult.rows[0];


      const role =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase();


      const roleMap = {
        technician: "technician",
        supervisor: "planner",
        planner: "planner",
        admin: "admin"
      };


      const normalizedRole =
        roleMap[role];


      if (
        user.active !== true ||
        user.is_user !== true ||
        ![
          "technician",
          "planner",
          "admin"
        ].includes(normalizedRole)
      ) {

        await client.query("ROLLBACK");

        return res.status(403).json({
          error:
            "Maintenance Team access required"
        });

      }


      /* =====================
         LOCK REPORT
      ===================== */

      const reportResult =
        await client.query(
          `
          SELECT
            id,
            status

          FROM maintenance_reports

          WHERE id = $1

          FOR UPDATE
          `,
          [reportId]
        );


      if (!reportResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance Report not found"
        });

      }


      if (
        String(
          reportResult.rows[0].status || ""
        )
          .trim()
          .toUpperCase() !==
        "UNDER_REVIEW"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Maintenance Comment can only be added while Report is UNDER_REVIEW"
        });

      }


      /* =====================
         SAVE COMMENT
      ===================== */

      const updateResult =
        await client.query(
          `
          UPDATE maintenance_reports

          SET
            maintenance_comment = $2,
            reviewed_by = $3,
            reviewed_at = NOW(),
            updated_at = NOW()

          WHERE id = $1

          RETURNING *
          `,
          [
            reportId,
            maintenanceComment,
            user.name
          ]
        );


      await client.query("COMMIT");


      return res.json({
        success: true,
        message:
          "Maintenance Comment saved",
        report:
          updateResult.rows[0]
      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}


      console.error(
        "UPDATE MAINTENANCE REPORT COMMENT ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to update Maintenance Report Comment"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   CLOSE MAINTENANCE REPORT — NO ACTION
   PATCH /maintenance-reports/:id/close-no-action

   Maintenance Team:
   - Admin
   - Planner
   - Technician

   RESULT:
   status = CLOSED
   resolution_type = NO_ACTION

   IMPORTANT:
   - Requires Maintenance Comment.
   - Does NOT create Breakdown.
   - Does NOT create Maintenance Task.
========================================================= */

app.patch("/maintenance-reports/:id/close-no-action", async (req, res) => {

    const reportId =
      Number(
        req.params.id
      );


    const technicianId =
      Number(
        req.body?.technician_id
      );


    const maintenanceComment =
      String(
        req.body?.maintenance_comment || ""
      ).trim();


    /* =====================
       VALIDATE INPUT
    ===================== */

    if (
      !Number.isInteger(reportId) ||
      reportId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance Report ID"
      });

    }


    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance User ID"
      });

    }


    if (!maintenanceComment) {

      return res.status(400).json({
        error:
          "Maintenance Comment is required before closing the Report"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         LOAD MAINTENANCE USER
      ===================== */

      const userResult =
        await client.query(
          `
          SELECT
            id,
            name,
            role,
            active,
            is_user

          FROM technicians

          WHERE id = $1

          LIMIT 1
          `,
          [technicianId]
        );


      if (!userResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance user not found"
        });

      }


      const user =
        userResult.rows[0];


      const role =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase();


      const roleMap = {
        technician: "technician",
        supervisor: "planner",
        planner: "planner",
        admin: "admin"
      };


      const normalizedRole =
        roleMap[role];


      if (
        user.active !== true ||
        user.is_user !== true ||
        ![
          "technician",
          "planner",
          "admin"
        ].includes(normalizedRole)
      ) {

        await client.query("ROLLBACK");

        return res.status(403).json({
          error:
            "Maintenance Team access required"
        });

      }


      /* =====================
         LOCK REPORT
      ===================== */

      const reportResult =
        await client.query(
          `
          SELECT
            id,
            status

          FROM maintenance_reports

          WHERE id = $1

          FOR UPDATE
          `,
          [reportId]
        );


      if (!reportResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance Report not found"
        });

      }


      if (
        String(
          reportResult.rows[0].status || ""
        )
          .trim()
          .toUpperCase() !==
        "UNDER_REVIEW"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Only Reports UNDER_REVIEW can be closed"
        });

      }


      /* =====================
         CLOSE REPORT
      ===================== */

      const updateResult =
        await client.query(
          `
          UPDATE maintenance_reports

          SET
            status = 'CLOSED',
            resolution_type = 'NO_ACTION',
            maintenance_comment = $2,
            reviewed_by = $3,
            reviewed_at = NOW(),
            updated_at = NOW()

          WHERE id = $1

          RETURNING *
          `,
          [
            reportId,
            maintenanceComment,
            user.name
          ]
        );


      await client.query("COMMIT");


      return res.json({
        success: true,
        message:
          "Maintenance Report closed",
        report:
          updateResult.rows[0]
      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}


      console.error(
        "CLOSE MAINTENANCE REPORT ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to close Maintenance Report"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   CONVERT MAINTENANCE REPORT TO BREAKDOWN
   PATCH /maintenance-reports/:id/convert-to-breakdown

   IMPORTANT:
   - Report must be UNDER_REVIEW.
   - Creates ONE Breakdown.
   - Does NOT create Maintenance Task.
   - Does NOT create Task Execution.
   - Does NOT create Machine State.
   - Breakdown reported_by / reported_by_id come from Foreman.
   - Breakdown started_at = Report reported_at.
   - Report remains as audit trail and becomes CONVERTED.

   Entire operation runs in ONE transaction.
========================================================= */

app.patch("/maintenance-reports/:id/convert-to-breakdown",
  async (req, res) => {

    const reportId =
      Number(
        req.params.id
      );


    const technicianId =
      Number(
        req.body?.technician_id
      );


    const breakdownTitle =
      String(
        req.body?.title || ""
      ).trim();


    const maintenanceComment =
      String(
        req.body?.maintenance_comment || ""
      ).trim();


    /* =====================
       VALIDATE INPUT
    ===================== */

    if (
      !Number.isInteger(reportId) ||
      reportId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance Report ID"
      });

    }


    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance User ID"
      });

    }


    if (!breakdownTitle) {

      return res.status(400).json({
        error:
          "Breakdown title is required"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         VERIFY MAINTENANCE USER
      ===================== */

      const userResult =
        await client.query(
          `
          SELECT
            id,
            name,
            role,
            active,
            is_user

          FROM technicians

          WHERE id = $1

          LIMIT 1
          `,
          [technicianId]
        );


      if (!userResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance user not found"
        });

      }


      const user =
        userResult.rows[0];


      const rawRole =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "_");


      const roleMap = {
        technician:
          "technician",

        supervisor:
          "planner",

        planner:
          "planner",

        admin:
          "admin"
      };


      const normalizedRole =
        roleMap[rawRole];


      if (
        user.active !== true ||
        user.is_user !== true ||
        ![
          "technician",
          "planner",
          "admin"
        ].includes(
          normalizedRole
        )
      ) {

        await client.query("ROLLBACK");

        return res.status(403).json({
          error:
            "Maintenance Team access required"
        });

      }


      /* =====================
         LOCK MAINTENANCE REPORT
      ===================== */

      const reportResult =
        await client.query(
          `
          SELECT
            id,
            asset_id,
            description,
            reported_by,
            reported_by_id,
            reported_at,
            status,
            maintenance_comment,
            resolution_type,
            breakdown_id,
            maintenance_task_id

          FROM maintenance_reports

          WHERE id = $1

          FOR UPDATE
          `,
          [reportId]
        );


      if (!reportResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance Report not found"
        });

      }


      const report =
        reportResult.rows[0];


      /* =====================
         REPORT MUST BE
         UNDER REVIEW
      ===================== */

      if (
        String(
          report.status || ""
        )
          .trim()
          .toUpperCase() !==
        "UNDER_REVIEW"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Only Reports UNDER_REVIEW can be converted to Breakdown"
        });

      }


      /* =====================
         SAFETY:
         REPORT MUST NOT ALREADY
         BE CONNECTED
      ===================== */

      if (
        report.breakdown_id ||
        report.maintenance_task_id
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Maintenance Report is already connected to Maintenance activity"
        });

      }


      /* =====================
         FOREMAN INFORMATION
         MUST EXIST
      ===================== */

      if (
        !report.reported_by ||
        !report.reported_at
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Maintenance Report has incomplete reporter information"
        });

      }


      /* =====================
         CREATE BREAKDOWN

         IMPORTANT:
         started_at = Foreman Report time

         reported_by =
           Foreman name

         reported_by_id =
           Foreman technician ID
      ===================== */

      const breakdownResult =
        await client.query(
          `
          INSERT INTO breakdowns (
            asset_id,
            title,
            description,
            status,
            started_at,
            reported_by,
            reported_by_id,
            created_at,
            updated_at
          )

          VALUES (
            $1,
            $2,
            $3,
            'OPEN',
            $4,
            $5,
            $6,
            NOW(),
            NOW()
          )

          RETURNING *
          `,
          [
            report.asset_id,
            breakdownTitle,
            report.description,
            report.reported_at,
            report.reported_by,
            report.reported_by_id
          ]
        );


      const breakdown =
        breakdownResult.rows[0];


      /* =====================
         UPDATE REPORT
      ===================== */

      const convertedReportResult =
        await client.query(
          `
          UPDATE maintenance_reports

          SET
            status = 'CONVERTED',
            resolution_type = 'BREAKDOWN',
            breakdown_id = $2,
            maintenance_task_id = NULL,

            maintenance_comment =
              CASE
                WHEN $3::text <> ''
                  THEN $3::text
                ELSE maintenance_comment
              END,

            reviewed_by = $4,
            reviewed_at = NOW(),
            updated_at = NOW()

          WHERE id = $1

          RETURNING *
          `,
          [
            reportId,
            breakdown.id,
            maintenanceComment,
            user.name
          ]
        );


      const convertedReport =
        convertedReportResult.rows[0];


      /* =====================
         COMMIT
      ===================== */

      await client.query("COMMIT");


      /* =====================
         RESPONSE
      ===================== */

      return res.status(201).json({

        success: true,

        message:
          "Maintenance Report converted to Breakdown successfully",

        report: {

          ...convertedReport,

          report_code:
            `MR-${String(
              convertedReport.id
            ).padStart(5, "0")}`

        },

        breakdown

      });


    } catch (err) {

      try {
        await client.query("ROLLBACK");
      } catch (_) {}


      console.error(
        "CONVERT MAINTENANCE REPORT TO BREAKDOWN ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to convert Maintenance Report to Breakdown"
      });


    } finally {

      client.release();

    }

  }
);

/* =========================================================
   CONVERT MAINTENANCE REPORT TO PLANNED TASK
   PATCH /maintenance-reports/:id/convert-to-planned-task

   IMPORTANT:
   - Report must be UNDER_REVIEW.
   - Creates ONE normal Planned/Open Maintenance Task.
   - Does NOT create Task Execution.
   - Does NOT create Breakdown.
   - Keeps Maintenance Report as audit trail.
   - Entire operation runs in ONE transaction.
========================================================= */

// Reuse the existing Maintenance Team identity/role model used by conversions.
async function getReportTaskLinkUser(client, technicianId) {
  const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
  const { rows: users } = await client.query(
    'SELECT id, name, role, active, is_user FROM technicians WHERE id = $1', [technicianId]
  );
  const user = users[0];
  if (!user) fail(404, "Maintenance user not found");
  const role = String(user.role || "").trim().toLowerCase().replace(/\s+/g, "_");
  if (!user.active || !user.is_user || !["technician", "planner", "supervisor", "admin"].includes(role)) {
    fail(403, "Maintenance Team access required");
  }
  return user;
}

async function getReportTaskLinkContext(client, reportId, technicianId, lockReport = false) {
  const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
  const user = await getReportTaskLinkUser(client, technicianId);
  const { rows: reports } = await client.query(
    `SELECT id, asset_id, status, breakdown_id, maintenance_task_id, maintenance_comment, reported_at, scheduled_maintenance_id
     FROM maintenance_reports WHERE id = $1 ${lockReport ? "FOR UPDATE" : ""}`, [reportId]
  );
  const report = reports[0];
  if (!report) fail(404, "Maintenance Report not found");
  if (report.status !== "UNDER_REVIEW") fail(409, "Only reports UNDER_REVIEW can be linked");
  if (report.breakdown_id || report.maintenance_task_id || report.scheduled_maintenance_id) fail(409, "Report is already linked");
  if (!report.reported_at) fail(409, "Report time is missing; review the report before linking a task");
  return { user, report };
}

// Same timestamp rule for the picker and the locked confirmation.
const reportTaskLinkTimeSQL = `(CASE WHEN t.status = $$Done$$ THEN latest.executed_at
  ELSE COALESCE(t.planned_start_at, t.due_date) END)`;

app.get("/maintenance-reports/:id/linkable-tasks", async (req, res) => {
  const reportId = Number(req.params.id), technicianId = Number(req.query.technician_id);
  if (![reportId, technicianId].every(n => Number.isSafeInteger(n) && n > 0)) {
    return res.status(400).json({ error: "Invalid report or maintenance user ID" });
  }
  const search = String(req.query.search || "").trim().slice(0, 100);
  try {
    const { report } = await getReportTaskLinkContext(pool, reportId, technicianId);
    const { rows } = await pool.query(`
      SELECT t.id, t.task, t.section, t.unit, t.status, t.due_date, t.planned_start_at,
             t.breakdown_id, t.scheduled_maintenance_id,
             latest.executed_at, latest.executed_by
      FROM maintenance_tasks t
      LEFT JOIN LATERAL (
        SELECT e.executed_at, e.executed_by FROM task_executions e
        WHERE e.task_id = t.id AND e.asset_id = t.asset_id
        ORDER BY e.executed_at DESC NULLS LAST, e.id DESC LIMIT 1
      ) latest ON TRUE
      WHERE t.asset_id = $1 AND t.deleted_at IS NULL
        AND ${reportTaskLinkTimeSQL} >= $4::timestamptz
        AND NOT EXISTS (SELECT 1 FROM maintenance_reports linked WHERE linked.maintenance_task_id = t.id)
        AND ($2 = '' OR t.id::text = $2 OR t.task ILIKE $3 OR COALESCE(t.section,'') ILIKE $3 OR COALESCE(t.unit,'') ILIKE $3)
      ORDER BY latest.executed_at DESC NULLS LAST, t.id DESC LIMIT 51
    `, [report.asset_id, search, '%' + search + '%', report.reported_at]);
    return res.json({ tasks: rows.slice(0, 50), has_more: rows.length > 50, reported_at: report.reported_at });
  } catch (error) {
    console.error("Report linkable tasks:", error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Could not load tasks" });
  }
});

// Read and link existing incidents without changing their lifecycle or tasks.
const reportParentLinkKinds = Object.freeze({
  BD: { table: 'breakdowns', column: 'breakdown_id', time: 'p.started_at', resolution: 'EXISTING_BREAKDOWN' },
  SM: { table: 'scheduled_maintenance', column: 'scheduled_maintenance_id', time: 'COALESCE(p.actual_started_at, p.scheduled_start_at)', resolution: 'EXISTING_SM' }
});

app.get('/maintenance-reports/:id/linkable-incidents', async (req, res) => {
  const reportId = Number(req.params.id), technicianId = Number(req.query.technician_id);
  const kind = String(req.query.kind || ''), config = reportParentLinkKinds[kind];
  if (!['BD', 'SM'].includes(kind) || !config || ![reportId, technicianId].every(id => Number.isSafeInteger(id) && id > 0)) {
    return res.status(400).json({ error: 'Invalid report, user or incident type' });
  }
  try {
    const { report } = await getReportTaskLinkContext(pool, reportId, technicianId);
    const search = String(req.query.search || '').trim().slice(0, 100);
    const { rows } = await pool.query(`
      SELECT p.id, p.title, p.status, ${config.time} AS link_time
      FROM ${config.table} p
      WHERE p.asset_id = $1 AND ${config.time} >= $2::timestamptz
        AND NOT EXISTS (SELECT 1 FROM maintenance_reports linked WHERE linked.${config.column} = p.id)
        AND ($3 = '' OR p.id::text = $3 OR p.title ILIKE $4)
      ORDER BY ${config.time} DESC, p.id DESC LIMIT 51
    `, [report.asset_id, report.reported_at, search, '%' + search + '%']);
    return res.json({ incidents: rows.slice(0, 50), has_more: rows.length > 50, reported_at: report.reported_at });
  } catch (error) {
    console.error('Report incident candidates:', error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not load incidents' });
  }
});

app.patch('/maintenance-reports/:id/link-existing-incident', async (req, res) => {
  const allowed = ['technician_id', 'kind', 'incident_id', 'maintenance_comment'];
  if (!req.body || Object.keys(req.body).some(key => !allowed.includes(key))) {
    return res.status(400).json({ error: 'Only technician_id, kind, incident_id and maintenance_comment are accepted' });
  }
  const reportId = Number(req.params.id), technicianId = Number(req.body.technician_id), incidentId = Number(req.body.incident_id);
  const kind = String(req.body.kind || ''), config = reportParentLinkKinds[kind];
  if (!['BD', 'SM'].includes(kind) || !config || ![reportId, technicianId, incidentId].every(id => Number.isSafeInteger(id) && id > 0) ||
      (req.body.maintenance_comment != null && typeof req.body.maintenance_comment !== 'string')) {
    return res.status(400).json({ error: 'Invalid incident link request' });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const { report, user } = await getReportTaskLinkContext(client, reportId, technicianId, true);
    // Lock the incident so two reports cannot claim it concurrently.
    const { rows: targets } = await client.query(`
      SELECT p.id, p.title, p.asset_id, (${config.time} >= $2::timestamptz) AS eligible_time
      FROM ${config.table} p WHERE p.id = $1 FOR UPDATE OF p
    `, [incidentId, report.reported_at]);
    const target = targets[0];
    const reject = (status, message) => { const error = new Error(message); error.status = status; throw error; };
    if (!target) reject(404, 'Incident is unavailable');
    if (String(target.asset_id) !== String(report.asset_id)) reject(409, 'Incident must belong to the report Asset');
    if (!target.eligible_time) reject(409, 'Incident must start at or after the report time. Refresh the list.');
    const { rows: linked } = await client.query(`SELECT id FROM maintenance_reports WHERE ${config.column} = $1 LIMIT 1`, [incidentId]);
    if (linked.length) reject(409, 'Incident is already linked to another report');
    const comment = (req.body.maintenance_comment ?? report.maintenance_comment ?? '').trim();
    const audit = `Linked existing ${kind}-${String(incidentId).padStart(5, '0')} by ${user.name} (${new Date().toISOString()}).`;
    const { rows: saved } = await client.query(`
      UPDATE maintenance_reports SET status = 'CONVERTED', resolution_type = $2,
        breakdown_id = $3, scheduled_maintenance_id = $4, maintenance_task_id = NULL,
        maintenance_comment = $5, reviewed_by = $6, reviewed_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING *
    `, [reportId, config.resolution, kind === 'BD' ? incidentId : null, kind === 'SM' ? incidentId : null,
      [comment, audit].filter(Boolean).join('\n'), technicianId]);
    await client.query('COMMIT');
    return res.json({ report: saved[0] });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Report link existing incident:', error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not link incident' });
  } finally { client?.release(); }
});

app.get("/maintenance-reports/:id/linked-task", async (req, res) => {
  const reportId = Number(req.params.id), technicianId = Number(req.query.technician_id);
  if (![reportId, technicianId].every(n => Number.isSafeInteger(n) && n > 0)) {
    return res.status(400).json({ error: "Invalid report or maintenance user ID" });
  }
  try {
    await getReportTaskLinkUser(pool, technicianId);
    const { rows } = await pool.query(`
      SELECT t.*, pp_display.*, a.model AS machine_name, a.serial_number, l.code AS line_code,
             latest.executed_at, latest.executed_by, latest.duration_minutes AS actual_duration_min,
             latest.notes AS execution_notes
      FROM maintenance_reports mr
      JOIN maintenance_tasks t ON t.id = mr.maintenance_task_id
      ${preventivePackageDisplayJoinSQL("t")}
      JOIN assets a ON a.id = t.asset_id
      LEFT JOIN lines l ON l.id = a.line_id
      LEFT JOIN LATERAL (
        SELECT e.executed_at, e.executed_by, e.duration_minutes, e.notes
        FROM task_executions e WHERE e.task_id = t.id ORDER BY e.id DESC LIMIT 1
      ) latest ON TRUE
      WHERE mr.id = $1 AND t.deleted_at IS NULL
    `, [reportId]);
    if (!rows.length) return res.status(404).json({ error: "Linked task is unavailable" });
    return res.json({ task: rows[0] });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Could not load linked task" });
  }
});

app.patch("/maintenance-reports/:id/link-existing-task", async (req, res) => {
  const allowed = ["technician_id", "task_id", "maintenance_comment"];
  if (!req.body || Object.keys(req.body).some(key => !allowed.includes(key))) {
    return res.status(400).json({ error: "Only task_id, technician_id and maintenance_comment are accepted" });
  }
  const reportId = Number(req.params.id), taskId = Number(req.body.task_id), technicianId = Number(req.body.technician_id);
  if (![reportId, taskId, technicianId].every(n => Number.isSafeInteger(n) && n > 0) ||
      (req.body.maintenance_comment != null && typeof req.body.maintenance_comment !== "string")) {
    return res.status(400).json({ error: "Invalid link request" });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    const { user, report } = await getReportTaskLinkContext(client, reportId, technicianId, true);
    // Lock the canonical task to serialize competing links and soft deletion.
    const { rows: tasks } = await client.query(
      'SELECT id, asset_id, task, deleted_at FROM maintenance_tasks WHERE id = $1 FOR UPDATE', [taskId]
    );
    const task = tasks[0];
    const reject = (status, message) => { const error = new Error(message); error.status = status; throw error; };
    if (!task || task.deleted_at) reject(404, "Task is unavailable");
    if (String(task.asset_id) !== String(report.asset_id)) reject(409, "Task must belong to the report Asset");
    const { rows: eligible } = await client.query(
      `SELECT t.id FROM maintenance_tasks t
       LEFT JOIN LATERAL (
         SELECT e.executed_at FROM task_executions e
         WHERE e.task_id = t.id AND e.asset_id = t.asset_id
         ORDER BY e.executed_at DESC NULLS LAST, e.id DESC LIMIT 1
       ) latest ON TRUE
       WHERE t.id = $1 AND t.asset_id = $2 AND t.deleted_at IS NULL
         AND ${reportTaskLinkTimeSQL} >= $3::timestamptz`,
      [taskId, report.asset_id, report.reported_at]
    );
    if (!eligible.length) reject(409, "Task must be scheduled or completed at or after the report time. Refresh the task list.");
    const { rows: linked } = await client.query(
      'SELECT id FROM maintenance_reports WHERE maintenance_task_id = $1 LIMIT 1', [taskId]
    );
    if (linked.length) reject(409, "Task is already linked to another report");
    const comment = (req.body.maintenance_comment ?? report.maintenance_comment ?? "").trim();
    const audit = `Linked existing Task #${taskId} by ${user.name} (${new Date().toISOString()}).`;
    const { rows: saved } = await client.query(`
      UPDATE maintenance_reports
      SET status = 'CONVERTED', resolution_type = 'EXISTING_TASK',
          maintenance_task_id = $2, breakdown_id = NULL, scheduled_maintenance_id = NULL,
          maintenance_comment = $3, reviewed_by = $4,
          reviewed_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING *
    `, [reportId, taskId, [comment, audit].filter(Boolean).join('\n'), technicianId]);
    await client.query("COMMIT");
    return res.json({ report: saved[0], task: { id: task.id, task: task.task } });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("Link report to existing task:", error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Could not link the existing task" });
  } finally {
    client?.release();
  }
});


app.patch("/maintenance-reports/:id/convert-to-planned-task",
  async (req, res) => {

    const reportId =
      Number(req.params.id);


    const technicianId =
      Number(
        req.body?.technician_id
      );


    const taskText =
      String(
        req.body?.task || ""
      ).trim();


    const section =
      String(
        req.body?.section || ""
      ).trim() || null;


    const unit =
      String(
        req.body?.unit || ""
      ).trim() || null;


    const type =
      String(
        req.body?.type || ""
      ).trim() || null;


    const impact =
      String(
        req.body?.impact || "normal"
      ).trim() || "normal";


    const notes =
      String(
        req.body?.notes || ""
      ).trim() || null;


    const maintenanceComment =
      String(
        req.body?.maintenance_comment || ""
      ).trim();


    const dueDateRaw =
      req.body?.due_date;


    const estimatedDuration =
      req.body?.duration_min !== undefined &&
      req.body?.duration_min !== null &&
      req.body?.duration_min !== ""
        ? Number(req.body.duration_min)
        : null;


    /* =====================
       VALIDATION
    ===================== */

    if (
      !Number.isInteger(reportId) ||
      reportId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance Report ID"
      });

    }


    if (
      !Number.isInteger(technicianId) ||
      technicianId <= 0
    ) {

      return res.status(400).json({
        error:
          "Invalid Maintenance User ID"
      });

    }


    if (!taskText) {

      return res.status(400).json({
        error:
          "Task description is required"
      });

    }


    if (!dueDateRaw) {

      return res.status(400).json({
        error:
          "Due date is required"
      });

    }


    const dueDate =
      new Date(
        dueDateRaw
      );


    if (
      Number.isNaN(
        dueDate.getTime()
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid Due Date"
      });

    }


    if (
      estimatedDuration !== null &&
      (
        !Number.isFinite(
          estimatedDuration
        ) ||
        estimatedDuration < 0
      )
    ) {

      return res.status(400).json({
        error:
          "Invalid estimated duration"
      });

    }


    const client =
      await pool.connect();


    try {

      await client.query("BEGIN");


      /* =====================
         VERIFY MAINTENANCE USER
      ===================== */

      const userResult =
        await client.query(
          `
          SELECT
            id,
            name,
            role,
            active,
            is_user

          FROM technicians

          WHERE id = $1

          LIMIT 1
          `,
          [technicianId]
        );


      if (!userResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance user not found"
        });

      }


      const user =
        userResult.rows[0];


      const rawRole =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "_");


      const roleMap = {
        technician:
          "technician",

        supervisor:
          "planner",

        planner:
          "planner",

        admin:
          "admin"
      };


      const normalizedRole =
        roleMap[rawRole];


      if (
        user.active !== true ||
        user.is_user !== true ||
        ![
          "technician",
          "planner",
          "admin"
        ].includes(
          normalizedRole
        )
      ) {

        await client.query("ROLLBACK");

        return res.status(403).json({
          error:
            "Maintenance Team access required"
        });

      }


      /* =====================
         LOCK REPORT
      ===================== */

      const reportResult =
        await client.query(
          `
          SELECT
            id,
            asset_id,
            description,
            status,
            breakdown_id,
            maintenance_task_id

          FROM maintenance_reports

          WHERE id = $1

          FOR UPDATE
          `,
          [reportId]
        );


      if (!reportResult.rows.length) {

        await client.query("ROLLBACK");

        return res.status(404).json({
          error:
            "Maintenance Report not found"
        });

      }


      const report =
        reportResult.rows[0];


      /* =====================
         MUST BE UNDER REVIEW
      ===================== */

      if (
        String(
          report.status || ""
        )
          .trim()
          .toUpperCase() !==
        "UNDER_REVIEW"
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Only Reports UNDER_REVIEW can be converted to Planned Task"
        });

      }


      /* =====================
         SAFETY:
         MUST NOT ALREADY BE LINKED
      ===================== */

      if (
        report.breakdown_id ||
        report.maintenance_task_id
      ) {

        await client.query("ROLLBACK");

        return res.status(409).json({
          error:
            "Maintenance Report is already connected to Maintenance activity"
        });

      }


      /* =====================
         CREATE PLANNED TASK
      ===================== */

      const taskResult =
        await client.query(
          `
          INSERT INTO maintenance_tasks (
            asset_id,
            section,
            unit,
            task,
            type,
            impact,
            due_date,
            status,
            is_planned,
            duration_min,
            notes
          )

          VALUES (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            'Planned',
            true,
            $8,
            $9
          )

          RETURNING *
          `,
          [
            report.asset_id,
            section,
            unit,
            taskText,
            type,
            impact,
            dueDate,
            estimatedDuration,
            notes
          ]
        );


      const newTask =
        taskResult.rows[0];


      /* =====================
         UPDATE REPORT
      ===================== */

      const convertedReportResult =
        await client.query(
          `
          UPDATE maintenance_reports

          SET
            status = 'CONVERTED',
            resolution_type = 'PLANNED_TASK',
            breakdown_id = NULL,
            maintenance_task_id = $2,

            maintenance_comment =
              CASE
                WHEN $3::text <> ''
                  THEN $3::text
                ELSE maintenance_comment
              END,

            reviewed_by = $4,
            reviewed_at = NOW(),
            updated_at = NOW()

          WHERE id = $1

          RETURNING *
          `,
          [
            reportId,
            newTask.id,
            maintenanceComment,
            user.name
          ]
        );


      const convertedReport =
        convertedReportResult.rows[0];


      await client.query("COMMIT");


      return res.status(201).json({

        success: true,

        message:
          "Maintenance Report converted to Planned Task successfully",

        report: {

          ...convertedReport,

          report_code:
            `MR-${String(
              convertedReport.id
            ).padStart(5, "0")}`

        },

        task:
          newTask

      });


    } catch (err) {

      try {
        await client.query(
          "ROLLBACK"
        );
      } catch (_) {}


      console.error(
        "CONVERT MAINTENANCE REPORT TO PLANNED TASK ERROR:",
        err
      );


      return res.status(500).json({
        error:
          "Failed to convert Maintenance Report to Planned Task"
      });


    } finally {

      client.release();

    }

  }
);

/* =====================================================
   IMPORT HELPERS
===================================================== */

function cleanStr(v) {
  if (v === undefined || v === null) return null;
  const s = v.toString().trim();
  return s === "" ? null : s;
}

function cleanUpper(v) {
  if (!v) return null;
  return v.toString().trim().toUpperCase();
}

function cleanNumber(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

function cleanDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

async function findLineIdByCode(client, code) {
  const r = await client.query(
    "SELECT id FROM lines WHERE code=$1",
    [code]
  );
  return r.rows[0]?.id || null;
}

async function findAssetId(client, lineCode, model, serial) {
  const r = await client.query(
    `
    SELECT a.id
    FROM assets a
    JOIN lines l ON l.id = a.line_id
    WHERE l.code = $1
      AND a.model = $2
      AND a.serial_number = $3
      AND a.active = true
    `,
    [lineCode, model, serial]
  );
  return r.rows[0]?.id || null;
}


/* =====================================================
   DOCUMENTATION (MasterPlan PDF)
===================================================== */

app.post("/documentation/upload", uploadDisk.single("pdf"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No PDF uploaded" });
    res.json({ message: "PDF uploaded", file: "masterplan.pdf" });
  } catch (err) {
    console.error("PDF UPLOAD ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get("/documentation/masterplan", async (req, res) => {
  try {
    const pdfPath = path.join(pdfDir, "masterplan.pdf");
    if (!fs.existsSync(pdfPath)) {
      return res.status(404).send("MasterPlan PDF not found. Upload it first.");
    }
    res.setHeader("Content-Type", "application/pdf");
    res.sendFile(pdfPath);
  } catch (err) {
    console.error("PDF SERVE ERROR:", err.message);
    res.status(500).json({ error: err.message });
  }
});


/* =====================
   PRINT WORK ORDER (HTML → Browser Print)
===================== */
app.get("/api/tasks/:id/print", async (req, res) => {
  const { id } = req.params;

  try {
    // 1️⃣ Fetch task + asset + line
    const result = await pool.query(`
      SELECT
        t.*, pp_display.*,
        a.model AS machine_name,
        a.serial_number,
        l.code AS line_code
      FROM maintenance_tasks t
      ${preventivePackageDisplayJoinSQL("t")}
      JOIN assets a ON a.id = t.asset_id
      JOIN lines l ON l.id = a.line_id
      WHERE t.id = $1
    `, [id]);

    if (result.rows.length === 0) {
      return res.status(404).send("Task not found");
    }

    const task = result.rows[0];

    // 2️⃣ Generate printable HTML
    const html = buildWorkOrderHTML(task);

    // 3️⃣ Send HTML (browser handles print → PDF)
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);

  } catch (err) {
    console.error("PRINT WORK ORDER ERROR:", err);
    res.status(500).send("Failed to generate work order");
  }
});

function buildWorkOrderHTML(task) {
  const escape = value => String(value ?? "—").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
  const value = input => escape(input === "" || input == null ? "—" : input);
  const executed = task.completed_at ? new Date(task.completed_at) : null;
  const executionDate = executed && !Number.isNaN(executed.getTime())
    ? executed.toLocaleString("en-GB", { timeZone: "Europe/Athens", hour12: false }) : "—";
  const printed = new Date().toLocaleDateString("en-GB", { timeZone: "Europe/Athens" });
  const workType = task.breakdown_id != null ? "Breakdown" :
    (task.preventive_package_visit_id || Number(task.frequency_hours) > 0) ? "Preventive" : task.is_planned ? "Planned" : "Breakdown";
  const statusColor = String(task.status).toLowerCase() === "done" ? "#137848" : "#8a6419";
  const formatDate = input => {
    if (!input) return "—";
    if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)) return input.split("-").reverse().join("/");
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-GB", { timeZone: "Europe/Athens", hour12: false });
  };
  const field = (label, content) => `<div class="field"><div class="label">${label}</div><div class="value">${value(content)}</div></div>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Work Order #${escape(task.id)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #17233c; font-family: Arial, Helvetica, sans-serif; font-size: 11px; line-height: 1.45; }
  .report { max-width: 186mm; margin: 0 auto; }
  .brand-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 13px; border-bottom: 2px solid #cad7e7; }
  .brand { font-size: 25px; line-height: 1.1; font-weight: 800; letter-spacing: -.5px; }
  .brand span { color: #2588e8; }
  .brand-sub { margin-top: 6px; font-size: 6px; letter-spacing: 1.2px; color: #63728b; }
  .report-meta { text-align: right; font-size: 9px; color: #63728b; }
  .report-meta strong { display: block; color: #21304c; font-size: 11px; }
  .job-heading { display: flex; align-items: center; gap: 12px; margin: 17px 0 5px; }
  h1 { margin: 0; font-size: 24px; line-height: 1.2; }
  .status { display: inline-block; padding: 3px 10px; border: 1px solid #79b193; border-radius: 16px; background: #f0f8f3; color: #137848; font-size: 8px; font-weight: 700; }
  .asset-name { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
  .asset-meta { color: #63728b; font-size: 10px; margin-top: 2px; }
  .task { margin-top: 15px; padding: 12px 14px; border: 1px solid #c9d8ea; border-left: 3px solid #6696c6; border-radius: 5px; background: #f1f5fb; }
  .task .value { font-size: 14px; font-weight: 700; }
  h2 { display: flex; align-items: center; gap: 10px; font-size: 11px; margin: 18px 0 8px; break-after: avoid; }
  h2::after { content: ""; flex: 1; height: 1px; background: #c7d5e7; }
  .grid { display: grid; gap: 8px; margin-bottom: 8px; }
  .three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .field { min-width: 0; padding: 9px 11px; border: 1px solid #d0dbea; border-radius: 5px; background: #f8fafd; break-inside: avoid; }
  .label { color: #64748b; font-size: 7px; letter-spacing: .4px; font-weight: 700; margin-bottom: 4px; }
  .value { overflow-wrap: anywhere; white-space: pre-wrap; }
  .notes { padding: 12px 14px; min-height: 64px; background: #f8fafd; border: 1px solid #d0dbea; border-radius: 5px; white-space: pre-wrap; overflow-wrap: anywhere; orphans: 3; widows: 3; }
  .signatures { margin-top: 24px; break-inside: avoid; }
  .signature { padding: 12px; border: 1px solid #ccd8e7; border-radius: 5px; }
  .signature strong { font-size: 10px; }
  .signature-line { margin: 30px 0 8px; border-bottom: 1px solid #718097; }
  .signature-date { color: #63728b; font-size: 9px; }
  .footer { display: flex; justify-content: space-between; gap: 12px; margin-top: 24px; padding-top: 7px; border-top: 1px solid #c7d5e7; color: #748197; font-size: 7px; break-inside: avoid; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  @media screen { body { padding: 24px; } }
</style>
</head>
<body>
<main class="report">
  <header class="brand-header">
    <div><div class="brand">ASTIR <span>CMMS</span></div><div class="brand-sub">MAINTENANCE MANAGEMENT SYSTEM</div></div>
    <div class="report-meta"><strong>WORK ORDER</strong>Maintenance Detail<br>Printed: ${printed}</div>
  </header>
  <div class="job-heading"><h1>WO #${escape(task.id)}</h1><span class="status" style="color: ${statusColor}; border-color: ${statusColor}; background: #fafbfd">${value(task.status)}</span></div>
  <div class="asset-name">${value(task.machine_name)}</div>
  <div class="asset-meta">S/N ${value(task.serial_number)} · Line ${value(task.line_code)}</div>
  <section class="task"><div class="label">TASK</div><div class="value">${value(task.task)}</div></section>
  <h2>ASSET &amp; LOCATION</h2>
  <div class="grid three">${field("MACHINE", task.machine_name)}${field("SERIAL NUMBER", task.serial_number)}${field("LINE", task.line_code)}</div>
  <div class="grid two">${field("SECTION", task.section)}${field("UNIT", task.unit)}</div>
  <h2>TASK DETAILS</h2>
  <div class="grid two">${field("WORK TYPE", workType)}${field("DUE DATE", formatDate(task.due_date))}</div>
  <div class="grid two">${field("FREQUENCY", preventiveTaskFrequencyLabel(task))}${field("ESTIMATED DURATION", task.duration_min == null ? "—" : task.duration_min + " min")}</div>
  ${task.completed_at ? `<h2>EXECUTION DETAILS</h2><div class="grid two">${field("EXECUTED BY", task.completed_by)}${field("EXECUTION DATE", executionDate)}</div>` : ""}
  <h2>NOTES</h2>
  <div class="notes">${value(task.notes)}</div>
  <div class="grid two signatures">
    <div class="signature"><strong>Technician signature</strong><div class="signature-line"></div><div class="signature-date">Date:</div></div>
    <div class="signature"><strong>Supervisor signature</strong><div class="signature-line"></div><div class="signature-date">Date:</div></div>
  </div>
  <footer class="footer"><span>ASTIR S.A. | CMMS</span><span>WO #${escape(task.id)}</span></footer>
</main>
<script>window.onload = () => window.print();</script>
</body>
</html>`;
}
/* =====================
   PRINT History task REPORT (HTML)
===================== */
app.get("/api/executions/:id/print", async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query(`
      SELECT
        e.id AS execution_id,
        e.executed_at,
        e.executed_by,

        t.task,
        t.section,
        t.unit,
        t.notes,
        t.type, t.frequency_hours, t.breakdown_id, pp_display.*,

        a.model AS machine_name,
        a.serial_number,
        l.code AS line_code

      FROM task_executions e
      JOIN maintenance_tasks t ON t.id = e.task_id
      ${preventivePackageDisplayJoinSQL("t")}
      JOIN assets a ON a.id = e.asset_id
      JOIN lines l ON l.id = a.line_id
      WHERE e.id = $1
    `, [id]);

    if (!result.rows.length) {
      return res.status(404).send("Execution not found");
    }

    const execution = result.rows[0];
    const html = buildExecutionReportHTML(execution);

    res.setHeader("Content-Type", "text/html");
    res.send(html);

  } catch (err) {
    console.error("PRINT EXECUTION ERROR:", err);
    res.status(500).send("Failed to generate execution report");
  }
});
function buildExecutionReportHTML(e) {
  const escape = value => String(value ?? "—").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
  const value = input => escape(input === "" || input == null ? "—" : input);
  const executed = e.executed_at ? new Date(e.executed_at) : null;
  const executionDate = executed && !Number.isNaN(executed.getTime())
    ? executed.toLocaleString("en-GB", { timeZone: "Europe/Athens", hour12: false }) : "—";
  const printed = new Date().toLocaleDateString("en-GB", { timeZone: "Europe/Athens" });
  const field = (label, content) => `<div class="field"><div class="label">${label}</div><div class="value">${value(content)}</div></div>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Job Report #${escape(e.execution_id)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #17233c; font-family: Arial, Helvetica, sans-serif; font-size: 11px; line-height: 1.45; }
  .report { max-width: 186mm; margin: 0 auto; }
  .brand-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 13px; border-bottom: 2px solid #cad7e7; }
  .brand { font-size: 25px; line-height: 1.1; font-weight: 800; letter-spacing: -.5px; }
  .brand span { color: #2588e8; }
  .brand-sub { margin-top: 6px; font-size: 6px; letter-spacing: 1.2px; color: #63728b; }
  .report-meta { text-align: right; font-size: 9px; color: #63728b; }
  .report-meta strong { display: block; color: #21304c; font-size: 11px; }
  .job-heading { display: flex; align-items: center; gap: 12px; margin: 17px 0 5px; }
  h1 { margin: 0; font-size: 24px; line-height: 1.2; }
  .status { display: inline-block; padding: 3px 10px; border: 1px solid #79b193; border-radius: 16px; background: #f0f8f3; color: #137848; font-size: 8px; font-weight: 700; }
  .asset-name { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
  .asset-meta { color: #63728b; font-size: 10px; margin-top: 2px; }
  .task { margin-top: 15px; padding: 12px 14px; border: 1px solid #c9d8ea; border-left: 3px solid #6696c6; border-radius: 5px; background: #f1f5fb; }
  .task .value { font-size: 14px; font-weight: 700; }
  h2 { display: flex; align-items: center; gap: 10px; font-size: 11px; margin: 18px 0 8px; break-after: avoid; }
  h2::after { content: ""; flex: 1; height: 1px; background: #c7d5e7; }
  .grid { display: grid; gap: 8px; margin-bottom: 8px; }
  .three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .field { min-width: 0; padding: 9px 11px; border: 1px solid #d0dbea; border-radius: 5px; background: #f8fafd; break-inside: avoid; }
  .label { color: #64748b; font-size: 7px; letter-spacing: .4px; font-weight: 700; margin-bottom: 4px; }
  .value { overflow-wrap: anywhere; white-space: pre-wrap; }
  .notes { padding: 12px 14px; min-height: 64px; background: #f8fafd; border: 1px solid #d0dbea; border-radius: 5px; white-space: pre-wrap; overflow-wrap: anywhere; orphans: 3; widows: 3; }
  .signatures { margin-top: 24px; break-inside: avoid; }
  .signature { padding: 12px; border: 1px solid #ccd8e7; border-radius: 5px; }
  .signature strong { font-size: 10px; }
  .signature-line { margin: 30px 0 8px; border-bottom: 1px solid #718097; }
  .signature-date { color: #63728b; font-size: 9px; }
  .footer { display: flex; justify-content: space-between; gap: 12px; margin-top: 24px; padding-top: 7px; border-top: 1px solid #c7d5e7; color: #748197; font-size: 7px; break-inside: avoid; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  @media screen { body { padding: 24px; } }
</style>
</head>
<body>
<main class="report">
  <header class="brand-header">
    <div><div class="brand">ASTIR <span>CMMS</span></div><div class="brand-sub">MAINTENANCE MANAGEMENT SYSTEM</div></div>
    <div class="report-meta"><strong>JOB EXECUTION REPORT</strong>Maintenance Detail<br>Printed: ${printed}</div>
  </header>
  <div class="job-heading"><h1>JOB #${escape(e.execution_id)}</h1><span class="status">COMPLETED</span></div>
  <div class="asset-name">${value(e.machine_name)}</div>
  <div class="asset-meta">S/N ${value(e.serial_number)} · Line ${value(e.line_code)}</div>
  <section class="task"><div class="label">TASK</div><div class="value">${value(e.task)}</div></section>
  <h2>ASSET &amp; LOCATION</h2>
  <div class="grid three">${field("MACHINE", e.machine_name)}${field("SERIAL NUMBER", e.serial_number)}${field("LINE", e.line_code)}</div>
  <div class="grid two">${field("SECTION", e.section)}${field("UNIT", e.unit)}</div>
  <h2>EXECUTION DETAILS</h2>
  <div class="grid two">${field("EXECUTED BY", e.executed_by)}${field("EXECUTION DATE", executionDate)}</div>
  ${field("MAINTENANCE TYPE", e.preventive_package_visit_id && e.breakdown_id == null ? "Preventive" : e.type)}
  ${e.preventive_package_visit_id ? field("FREQUENCY", preventiveTaskFrequencyLabel(e)) : ""}
  <h2>NOTES</h2>
  <div class="notes">${value(e.notes)}</div>
  <div class="grid two signatures">
    <div class="signature"><strong>Technician signature</strong><div class="signature-line"></div><div class="signature-date">Date:</div></div>
    <div class="signature"><strong>Supervisor signature</strong><div class="signature-line"></div><div class="signature-date">Date:</div></div>
  </div>
  <footer class="footer"><span>ASTIR S.A. | CMMS</span><span>JOB #${escape(e.execution_id)}</span></footer>
</main>
<script>window.onload = () => window.print();</script>
</body>
</html>`;
}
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

/* =====================================================
   Listen
===================================================== */

const PORT = process.env.PORT || 10000;
/* Personal mobile pilot. Explicit user allowlist; Admin 8 manages device access. */
const mobilePilotTokens = new Map();
const mobilePilotHash = value => createHash('sha256').update(value).digest('hex');
const mobilePilotCookieName = '__Secure-astirMobilePilot';
function mobilePilotCookie(req) {
  return String(req.get('Cookie') || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(mobilePilotCookieName+'='))?.slice(mobilePilotCookieName.length+1) || '';
}
function mobilePilotSetCookie(res, token, maxAge) {
  res.setHeader('Set-Cookie', mobilePilotCookieName+'='+token+'; Path=/mobile-pilot-api; HttpOnly; Secure; SameSite=Strict; Max-Age='+maxAge);
}
const mobilePilotAttempts = new Map();
const mobilePilotUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const mobilePilotEnabled = () => process.env.MOBILE_PILOT_ENABLED === 'true' && String(process.env.MOBILE_PILOT_ACCESS_KEY || '').length >= 24;
function mobilePilotError(status, message) { const error = new Error(message); error.status = status; throw error; }
const mobilePilotAllowedIds = new Set([6,7,8,12,24]);
const mobilePilotActorContext = new AsyncLocalStorage();
function mobilePilotActorId() {
  const id = mobilePilotActorContext.getStore();
  if (!Number.isSafeInteger(id) || !mobilePilotAllowedIds.has(id)) mobilePilotError(401, 'Personal mobile session is required.');
  return id;
}
async function mobilePilotUser(id, client=pool) {
  if (!mobilePilotAllowedIds.has(Number(id))) mobilePilotError(403,'Pilot access is unavailable.');
  const {rows}=await client.query(`SELECT t.id,t.name,t.role,t.active,t.is_user,p.enabled
    FROM technicians t JOIN mobile_pilot_users p ON p.technician_id=t.id WHERE t.id=$1`,[id]);
  const user=rows[0],role=String(user?.role||'').trim().toLowerCase();
  if(!user || !user.active || !user.is_user || !user.enabled || !['admin','technician','planner'].includes(role) || (Number(id)===8 && role!=='admin')) mobilePilotError(403,'Pilot access is unavailable.');
  return user;
}
function mobilePilotSameOrigin(req) {
  if(req.get('Origin')!=='https://'+req.get('Host')) mobilePilotError(403,'Open the pilot on this site to continue.');
}
function mobilePilotLoginAttempt(req) {
  const peer=req.socket.remoteAddress||'unknown',now=Date.now();
  for(const [key,value]of mobilePilotAttempts)if(value.until<now)mobilePilotAttempts.delete(key);
  const attempt=mobilePilotAttempts.get(peer)||{count:0,until:now+15*60*1000};
  if(attempt.count>=30)mobilePilotError(429,'Too many attempts. Try again in 15 minutes.');
  attempt.count++;mobilePilotAttempts.set(peer,attempt);return peer;
}
async function mobilePilotCreateSession(client,req,res,user,remember,deviceName) {
  const token=randomUUID()+randomUUID(),seconds=remember?30*24*60*60:8*60*60;
  // Replace this browser's previous credentials without touching other devices.
  for(const previous of new Set([mobilePilotCookie(req),req.get('X-Mobile-Pilot-Token')].filter(Boolean))) {
    await client.query('DELETE FROM mobile_pilot_sessions WHERE token_hash=$1',[mobilePilotHash(previous)]);
  }
  await client.query(`INSERT INTO mobile_pilot_sessions(token_hash,owner_id,key_hash,expires_at,device_name)
    VALUES($1,$2,$3,$4,$5)`,[mobilePilotHash(token),user.id,mobilePilotHash(process.env.MOBILE_PILOT_ACCESS_KEY),new Date(Date.now()+seconds*1000),deviceName]);
  return {token,seconds,remember};
}
function mobilePilotSessionResponse(res,user,session) {
  mobilePilotSetCookie(res,session.remember?session.token:'',session.remember?session.seconds:0);
  return res.json({token:session.remember?null:session.token,user:{id:user.id,name:user.name,role:user.role},expires_in:session.seconds});
}
async function requireMobilePilot(req,res,next) {
  res.setHeader('Cache-Control','no-store');
  try {
    if(!mobilePilotEnabled())mobilePilotError(403,'Mobile pilot is disabled.');
    const header=req.get('X-Mobile-Pilot-Token'),token=header||mobilePilotCookie(req);
    if(!token || !/^[0-9a-f-]{72}$/i.test(token))mobilePilotError(401,'Sign in to the mobile pilot.');
    if(!header&&!['GET','HEAD'].includes(req.method))mobilePilotSameOrigin(req);
    const {rows}=await pool.query(`SELECT owner_id FROM mobile_pilot_sessions
      WHERE token_hash=$1 AND key_hash=$2 AND expires_at>NOW()`,[mobilePilotHash(token),mobilePilotHash(process.env.MOBILE_PILOT_ACCESS_KEY)]);
    if(!rows.length)mobilePilotError(401,'Sign in to the mobile pilot.');
    req.mobilePilotUser=await mobilePilotUser(rows[0].owner_id);
    return mobilePilotActorContext.run(Number(req.mobilePilotUser.id),next);
  }catch(error){return res.status(error.status||500).json({error:error.status?error.message:'Pilot access failed.'});}
}
// The existing key remains an Admin-8 bootstrap credential only.
app.post('/mobile-pilot-api/login',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');let client;
  try {
    if(!mobilePilotEnabled())mobilePilotError(403,'Mobile pilot is disabled.');
    mobilePilotSameOrigin(req);const peer=mobilePilotLoginAttempt(req);
    const a=Buffer.from(typeof req.body?.access_key==='string'?req.body.access_key:''),b=Buffer.from(process.env.MOBILE_PILOT_ACCESS_KEY);
    if(a.length!==b.length||!timingSafeEqual(a,b))mobilePilotError(401,'Invalid pilot access key.');
    client=await pool.connect();await client.query('BEGIN');
    const user=await mobilePilotUser(8,client);
    const session=await mobilePilotCreateSession(client,req,res,user,req.body?.remember===true,'Admin browser');
    await client.query('COMMIT');mobilePilotAttempts.delete(peer);return mobilePilotSessionResponse(res,user,session);
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});return res.status(error.status||500).json({error:error.status?error.message:'Pilot login failed.'});}
  finally{client?.release();}
});
app.post('/mobile-pilot-api/activate',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');let client;
  try {
    if(!mobilePilotEnabled())mobilePilotError(403,'Mobile pilot is disabled.');
    mobilePilotSameOrigin(req);const peer=mobilePilotLoginAttempt(req);
    const token=req.body?.activation_token;
    if(typeof token!=='string'||!/^[0-9a-f-]{72}$/i.test(token))mobilePilotError(401,'Activation link is invalid or expired. Ask the administrator for a new link.');
    const device=String(req.body?.device_name||'Mobile browser').trim().slice(0,80)||'Mobile browser';
    client=await pool.connect();await client.query('BEGIN');
    const {rows}=await client.query(`SELECT owner_id FROM mobile_pilot_activations
      WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>NOW() FOR UPDATE`,[mobilePilotHash(token)]);
    if(!rows.length)mobilePilotError(401,'Activation link is invalid or expired. Ask the administrator for a new link.');
    const user=await mobilePilotUser(rows[0].owner_id,client);
    const session=await mobilePilotCreateSession(client,req,res,user,true,device);
    await client.query('UPDATE mobile_pilot_activations SET consumed_at=NOW() WHERE token_hash=$1',[mobilePilotHash(token)]);
    await client.query('COMMIT');mobilePilotAttempts.delete(peer);return mobilePilotSessionResponse(res,user,session);
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});return res.status(error.status||500).json({error:error.status?error.message:'Activation failed.'});}
  finally{client?.release();}
});
app.post('/mobile-pilot-api/logout',requireMobilePilot,async(req,res)=>{
  try{
    for(const token of new Set([mobilePilotCookie(req),req.get('X-Mobile-Pilot-Token')].filter(Boolean)))await pool.query('DELETE FROM mobile_pilot_sessions WHERE token_hash=$1',[mobilePilotHash(token)]);
    mobilePilotSetCookie(res,'',0);res.json({success:true});
  }catch(error){res.status(500).json({error:'Could not sign out.'});}
});
function requireMobilePilotManager(req,res,next){
  if(Number(req.mobilePilotUser?.id)!==8 || String(req.mobilePilotUser.role).trim().toLowerCase()!=='admin')return res.status(403).json({error:'Pilot administrator access required.'});
  next();
}
app.get('/mobile-pilot-api/access',requireMobilePilot,requireMobilePilotManager,async(req,res)=>{
  try{
    const {rows:users}=await pool.query(`SELECT t.id,t.name,t.role,p.enabled FROM mobile_pilot_users p JOIN technicians t ON t.id=p.technician_id
      WHERE t.active=true AND t.is_user=true AND t.id=ANY($1::bigint[]) ORDER BY t.name`,[[6,7,8,12,24]]);
    const {rows:devices}=await pool.query(`SELECT s.token_hash AS device_id,s.owner_id,t.name,s.device_name,s.created_at,s.expires_at
      FROM mobile_pilot_sessions s JOIN technicians t ON t.id=s.owner_id WHERE s.expires_at>NOW() AND s.key_hash=$1 ORDER BY s.created_at DESC`,[mobilePilotHash(process.env.MOBILE_PILOT_ACCESS_KEY)]);
    res.json({users,devices});
  }catch(error){res.status(500).json({error:'Could not load mobile access.'});}
});
app.post('/mobile-pilot-api/access/invitations',requireMobilePilot,requireMobilePilotManager,async(req,res)=>{
  try{
    const id=Number(req.body?.technician_id);await mobilePilotUser(id);
    const token=randomUUID()+randomUUID();
    // Issuing a replacement also cancels older unused links for this user.
    await mobilePilotTransaction(req,res,async client=>{
      await client.query('SELECT pg_advisory_xact_lock($1,$2)',[740127,id]);
      await client.query('UPDATE mobile_pilot_activations SET consumed_at=NOW() WHERE owner_id=$1 AND consumed_at IS NULL',[id]);
      const {rows}=await client.query(`INSERT INTO mobile_pilot_activations(token_hash,owner_id,issued_by,expires_at)
        VALUES($1,$2,8,NOW()+INTERVAL '15 minutes') RETURNING expires_at`,[mobilePilotHash(token),id]);
      return{activation_token:token,expires_at:rows[0].expires_at};
    });
  }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not issue activation link.'});}
});
app.delete('/mobile-pilot-api/access/devices/:id',requireMobilePilot,requireMobilePilotManager,async(req,res)=>{
  try{
    if(!/^[0-9a-f]{64}$/i.test(req.params.id))mobilePilotError(400,'Invalid device.');
    await pool.query('DELETE FROM mobile_pilot_sessions WHERE token_hash=$1',[req.params.id]);res.json({success:true});
  }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not revoke device.'});}
});

app.get('/mobile-pilot-api/bootstrap', requireMobilePilot, async(req,res) => {
  try {
    const {rows:assets} = await pool.query(`SELECT a.id,a.model,a.serial_number,l.code AS line FROM assets a LEFT JOIN lines l ON l.id=a.line_id WHERE a.active=true ORDER BY l.code,a.model,a.serial_number`);
    // Section/unit are stored on tasks, as in desktop Add Task. Include completed
    // non-deleted tasks so finishing the last task does not erase the asset's choices.
    const {rows:structure}=await pool.query("SELECT DISTINCT t.asset_id,BTRIM(t.section) AS section,BTRIM(t.unit) AS unit FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id WHERE a.active=true AND t.deleted_at IS NULL AND NULLIF(BTRIM(t.section),'') IS NOT NULL ORDER BY t.asset_id,section,unit");
    res.json({user:{id:req.mobilePilotUser.id,name:req.mobilePilotUser.name,role:req.mobilePilotUser.role,can_manage_access:Number(req.mobilePilotUser.id)===8},assets,structure});
  }catch(error){res.status(500).json({error:'Could not load assets.'});}
});
const mobilePilotItemsSQL = `SELECT m.id,m.kind,m.asset_id,m.breakdown_id,m.scheduled_maintenance_id,m.maintenance_task_id,m.created_at,
  a.model,a.serial_number,l.code AS line,COALESCE(t.section,pt.section) AS section,COALESCE(t.unit,pt.unit) AS unit,
  COALESCE(b.title,s.title,pt.task) AS title,COALESCE(b.description,s.description,pt.notes) AS description,
  COALESCE(b.status,s.status,pt.status) AS incident_status,b.started_at AS incident_started_at,b.closed_at AS incident_closed_at,
  COALESCE(s.scheduled_start_at,pt.due_date) AS scheduled_start_at,s.actual_started_at,
  w.id AS work_id,w.task_id,w.started_at AS work_started_at,w.completed_at AS work_completed_at,w.notes,
  COALESCE(t.status,pt.status) AS task_status,COALESCE(t.completed_at,pt.completed_at) AS task_completed_at
  FROM mobile_pilot_incidents m JOIN assets a ON a.id=m.asset_id LEFT JOIN lines l ON l.id=a.line_id
  LEFT JOIN breakdowns b ON b.id=m.breakdown_id LEFT JOIN scheduled_maintenance s ON s.id=m.scheduled_maintenance_id
  LEFT JOIN maintenance_tasks pt ON pt.id=m.maintenance_task_id
  LEFT JOIN mobile_pilot_work w ON w.incident_id=m.id LEFT JOIN maintenance_tasks t ON t.id=w.task_id
  WHERE m.owner_id=$1 AND (m.kind<>'TASK' OR (pt.id IS NOT NULL AND pt.deleted_at IS NULL))`;
app.get('/mobile-pilot-api/incidents',requireMobilePilot,async(req,res)=>{
  try{const {rows}=await pool.query(mobilePilotItemsSQL+' ORDER BY m.created_at DESC LIMIT 100',[mobilePilotActorId()]);res.json({incidents:rows});}
  catch(error){res.status(500).json({error:'Could not load pilot work. Check that the pilot SQL has been applied.'});}
});
async function mobilePilotTransaction(req,res,operation){
  let client;
  try{client=await pool.connect();await client.query('BEGIN');const result=await operation(client);await client.query('COMMIT');res.json(result);}
  catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});console.error('Mobile pilot operation:',error.message);res.status(error.status||500).json({error:error.status?error.message:'The operation failed. Your work has not been submitted.'});}
  finally{client?.release();}
}
async function mobilePilotStartWork(client,incident,user){
  const {rows:existing}=await client.query('SELECT * FROM mobile_pilot_work WHERE incident_id=$1',[incident.id]);
  if(incident.kind==='TASK'){
    const {rows:tasks}=await client.query('SELECT * FROM maintenance_tasks WHERE id=$1 FOR UPDATE',[incident.maintenance_task_id]);
    const task=tasks[0];
    if(!task || task.deleted_at || Number(task.asset_id)!==Number(incident.asset_id) || task.breakdown_id || task.scheduled_maintenance_id) mobilePilotError(409,'Planned task is unavailable or has changed.');
    if(existing.length)return existing[0];
    if(task.status!=='Planned')mobilePilotError(409,'Planned task is unavailable or has changed.');
    const {rows:otherWork}=await client.query('SELECT id FROM mobile_pilot_existing_work WHERE task_id=$1 AND completed_at IS NULL AND invalidated_at IS NULL',[task.id]);
    if(otherWork.length)mobilePilotError(409,'This task is already started in Today / Overdue. Resume it from In Progress.');
    const {rows}=await client.query('INSERT INTO mobile_pilot_work(id,incident_id,technician_id,task_id,started_at) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),incident.id,user.id,task.id,new Date()]);return rows[0];
  }
  if(existing.length)return existing[0];
  const table=incident.kind==='BD'?'breakdowns':'scheduled_maintenance';
  const parentId=incident.kind==='BD'?incident.breakdown_id:incident.scheduled_maintenance_id;
  const {rows:parents}=await client.query(`SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`,[parentId]);
  const parent=parents[0];
  if(!parent||parent.status==='CLOSED')mobilePilotError(409,'This incident is closed or unavailable.');
  if(incident.kind==='BD'&&!['OPEN','IN_PROGRESS'].includes(parent.status))mobilePilotError(409,'Breakdown cannot be started.');
  if(incident.kind==='SM'&&!['PLANNED','IN_PROGRESS'].includes(parent.status))mobilePilotError(409,'Scheduled maintenance cannot be started.');
  const now=new Date();
  if(incident.kind==='BD'){
    if(new Date(parent.started_at)>now)mobilePilotError(409,'Breakdown start is in the future.');
    await client.query("UPDATE breakdowns SET status='IN_PROGRESS',updated_at=NOW() WHERE id=$1 AND status='OPEN'",[parentId]);
  }else await client.query("UPDATE scheduled_maintenance SET status='IN_PROGRESS',actual_started_at=COALESCE(actual_started_at,$2),updated_at=NOW() WHERE id=$1",[parentId,now]);
  const {rows:tasks}=await client.query(`INSERT INTO maintenance_tasks
    (asset_id,task,type,impact,status,due_date,frequency_hours,is_planned,breakdown_id,scheduled_maintenance_id)
    VALUES($1,$2,$3,'normal','Planned',$4,0,true,$5,$6) RETURNING id`,
    [incident.asset_id,parent.title,incident.kind==='BD'?'Restoration':'Planned',now,incident.breakdown_id,incident.scheduled_maintenance_id]);
  const {rows}=await client.query('INSERT INTO mobile_pilot_work(id,incident_id,technician_id,task_id,started_at) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),incident.id,user.id,tasks[0].id,incident.kind==='BD'?new Date(parent.started_at):now]);
  return rows[0];
}
app.post('/mobile-pilot-api/incidents',requireMobilePilot,async(req,res)=>{
  const body=req.body||{};
  if(Object.keys(body).some(k=>!['request_id','kind','asset_id','title','description','incident_at','start_work','section','unit','new_unit'].includes(k)))return res.status(400).json({error:'Unexpected incident fields.'});
  const kind=body.kind,assetId=Number(body.asset_id),title=String(body.title||'').trim(),description=String(body.description||'').trim(),at=new Date(body.incident_at);
  if(!mobilePilotUUID.test(body.request_id||'')||!['BD','SM','TASK'].includes(kind)||!Number.isSafeInteger(assetId)||assetId<=0||!title||title.length>200||description.length>4000||typeof body.incident_at!=='string'||!/(Z|[+-]\d{2}:\d{2})$/i.test(body.incident_at)||Number.isNaN(at.getTime())||typeof body.start_work!=='boolean')return res.status(400).json({error:'Check Asset, title and date/time.'});
  if(kind==='BD'&&at.getTime()>Date.now()+60000)return res.status(400).json({error:'Breakdown start cannot be in the future.'});
  const section=typeof body.section==='string'?body.section.trim():'',unit=typeof body.unit==='string'?body.unit.trim():'';
  if(kind==='TASK'&&(!section||section.length>500))return res.status(400).json({error:'Select a Section for this Asset.',field:'section'});
  if(kind==='TASK'&&(!unit||unit.length>500))return res.status(400).json({error:'Select a Unit for this Section.',field:'unit'});
  if(body.new_unit!==undefined&&typeof body.new_unit!=='boolean')return res.status(400).json({error:'Invalid New unit selection.'});
  if(kind!=='TASK'&&(body.section!==undefined||body.unit!==undefined||body.new_unit!==undefined))return res.status(400).json({error:'Section and Unit apply only to Planned Task.'});
  const normalized={kind,asset_id:assetId,title,description,incident_at:at.toISOString(),start_work:body.start_work,...(kind==='TASK'?{section,unit,...(body.new_unit===true?{new_unit:true}:{})}:{})};
  return mobilePilotTransaction(req,res,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[body.request_id]);
    const {rows:previous}=await client.query('SELECT * FROM mobile_pilot_incidents WHERE id=$1',[body.request_id]);
    if(previous.length){
      if(previous[0].owner_id!=mobilePilotActorId()||JSON.stringify(previous[0].request_body)!==JSON.stringify(normalized)){
        // jsonb key ordering is unspecified: compare values, not serialized ordering.
        const saved=previous[0].request_body;
        if(previous[0].owner_id!=mobilePilotActorId()||Object.keys(normalized).some(k=>saved[k]!==normalized[k]))mobilePilotError(409,'This request ID belongs to a different draft.');
      }
      return{incident:previous[0],replayed:true};
    }
    const {rows:assets}=await client.query('SELECT id FROM assets WHERE id=$1 AND active=true FOR SHARE',[assetId]);
    if(!assets.length)mobilePilotError(409,'Asset is unavailable.');
    if(kind==='TASK'){
      // New unit may extend an existing Section, never create a Section.
      const {rows:matches}=body.new_unit===true
        ?await client.query("SELECT id FROM maintenance_tasks WHERE asset_id=$1 AND BTRIM(section)=$2 AND deleted_at IS NULL LIMIT 1 FOR SHARE",[assetId,section])
        :await client.query("SELECT id FROM maintenance_tasks WHERE asset_id=$1 AND BTRIM(section)=$2 AND BTRIM(unit)=$3 AND deleted_at IS NULL LIMIT 1 FOR SHARE",[assetId,section,unit]);
      if(!matches.length)mobilePilotError(409,'Section / Unit is not available for this Asset. Refresh My work and select again.');
    }
    let bd=null,sm=null,taskId=null;
    if(kind==='BD'){
      const {rows}=await client.query(`INSERT INTO breakdowns(asset_id,title,description,status,started_at,reported_by,reported_by_id,created_at,updated_at) VALUES($1,$2,$3,'OPEN',$4,$5,$6,NOW(),NOW()) RETURNING id`,[assetId,title,description||null,at,req.mobilePilotUser.name,mobilePilotActorId()]);bd=rows[0].id;
    }else if(kind==='SM'){
      const {rows}=await client.query(`INSERT INTO scheduled_maintenance(asset_id,title,description,status,scheduled_start_at,scheduled_end_at) VALUES($1,$2,$3,'PLANNED',$4,NULL) RETURNING id`,[assetId,title,description||null,at]);sm=rows[0].id;
    }else{
      const {rows}=await client.query("INSERT INTO maintenance_tasks(asset_id,task,notes,type,impact,status,due_date,frequency_hours,is_planned,section,unit) VALUES($1,$2,$3,'Planned','normal','Planned',$4,NULL,true,$5,$6) RETURNING id",[assetId,title,description||null,at,section,unit]);taskId=rows[0].id;
    }
    const {rows}=await client.query(`INSERT INTO mobile_pilot_incidents(id,owner_id,asset_id,kind,breakdown_id,scheduled_maintenance_id,maintenance_task_id,request_body) VALUES($1,${mobilePilotActorId()},$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`,[body.request_id,assetId,kind,bd,sm,taskId,JSON.stringify(normalized)]);
    if(body.start_work)await mobilePilotStartWork(client,rows[0],req.mobilePilotUser);
    return{incident:rows[0]};
  });
});
app.post('/mobile-pilot-api/incidents/:id/start-work',requireMobilePilot,async(req,res)=>{
  if(!mobilePilotUUID.test(req.params.id))return res.status(400).json({error:'Invalid pilot incident.'});
  return mobilePilotTransaction(req,res,async client=>{
    const {rows}=await client.query(`SELECT * FROM mobile_pilot_incidents WHERE id=$1 AND owner_id=${mobilePilotActorId()} FOR UPDATE`,[req.params.id]);
    if(!rows.length)mobilePilotError(404,'Pilot incident not found.');
    return{work:await mobilePilotStartWork(client,rows[0],req.mobilePilotUser)};
  });
});
app.patch('/mobile-pilot-api/work/:id/notes',requireMobilePilot,async(req,res)=>{
  if(!mobilePilotUUID.test(req.params.id)||typeof req.body?.notes!=='string'||req.body.notes.length>8000)return res.status(400).json({error:'Invalid notes.'});
  try{const {rowCount}=await pool.query(`UPDATE mobile_pilot_work SET notes=$2 WHERE id=$1 AND technician_id=${mobilePilotActorId()} AND completed_at IS NULL`,[req.params.id,req.body.notes]);if(!rowCount)return res.status(409).json({error:'Work is closed or unavailable.'});res.json({success:true});}
  catch(error){res.status(500).json({error:'Could not save notes.'});}
});
app.post('/mobile-pilot-api/work/:id/complete',requireMobilePilot,async(req,res)=>{
  try{
    if(!mobilePilotUUID.test(req.params.id))mobilePilotError(400,'Invalid work ID.');
    if(Object.keys(req.body||{}).some(k=>!['notes','work_started_at','work_ended_at','section','unit','new_unit'].includes(k))||typeof req.body?.notes!=='string'||req.body.notes.length>8000)mobilePilotError(400,'Invalid completion fields.');
    const startValue=req.body.work_started_at,endValue=req.body.work_ended_at;
    const zoned=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)&&Number.isFinite(new Date(value).getTime());
    if(!zoned(startValue)||!zoned(endValue))mobilePilotError(400,'Enter Work Start and Work End. Refresh the pilot if the fields are missing.');
    const startedAt=new Date(startValue),endedAt=new Date(endValue);
    if(endedAt<startedAt)mobilePilotError(400,'Work End must be at or after Work Start.');
    if(endedAt.getTime()>Date.now())mobilePilotError(400,'Work End cannot be in the future.');
    const {rows}=await pool.query(`SELECT * FROM mobile_pilot_work WHERE id=$1 AND technician_id=${mobilePilotActorId()}`,[req.params.id]);
    if(!rows.length)mobilePilotError(404,'Pilot work not found.');
    const work=rows[0];
    if(work.completed_at)return res.json({success:true,already_completed:true});
    if(!work.task_id)mobilePilotError(409,'The task was removed from CMMS.');
    const {rows:incidents}=await pool.query(`SELECT * FROM mobile_pilot_incidents WHERE id=$1 AND owner_id=${mobilePilotActorId()}`,[work.incident_id]);
    if(!incidents.length)mobilePilotError(404,'Pilot incident not found.');
    if(incidents[0].kind==='BD'){
      const section=typeof req.body.section==='string'?req.body.section.trim():'',unit=typeof req.body.unit==='string'?req.body.unit.trim():'';
      if(!section||section.length>500||!unit||unit.length>500||(req.body.new_unit!==undefined&&typeof req.body.new_unit!=='boolean'))mobilePilotError(400,'Select Section and Unit for this BD work. Refresh the pilot if the fields are missing.');
      req.mobilePilotWorkStructure={section,unit,newUnit:req.body.new_unit===true};
    }else if(['section','unit','new_unit'].some(key=>req.body[key]!==undefined))mobilePilotError(400,'Work Section / Unit fields apply only to BD work.');
    req.mobilePilotWorkId=work.id;
    req.mobilePilotTiming={startedAt,endedAt};
    req.params.id=String(work.task_id);
    req.body={technician_id:mobilePilotActorId(),completed_by:req.mobilePilotUser.name,completed_at:endedAt.toISOString(),notes:req.body.notes};
    // The canonical handler locks the task and commits task execution + pilot completion atomically.
    return await cmmsCompleteTaskHandler(req,res);
  }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not complete pilot work.'});}
});
app.post('/mobile-pilot-api/incidents/:id/restore',requireMobilePilot,async(req,res)=>{
  try{
    if(!mobilePilotUUID.test(req.params.id))mobilePilotError(400,'Invalid pilot incident.');
    if(Object.keys(req.body||{}).some(k=>!['closed_at','restored'].includes(k))||req.body?.restored!==true)mobilePilotError(400,'Confirm that the asset has been restored.');
    const at=req.body.closed_at;
    if(typeof at!=='string'||!/(Z|[+-]\d{2}:\d{2})$/i.test(at)||!Number.isFinite(new Date(at).getTime()))mobilePilotError(400,'Enter Restored At with its time zone.');
    if(new Date(at).getTime()>Date.now())mobilePilotError(400,'Restored At cannot be in the future.');
    const {rows}=await pool.query(`SELECT * FROM mobile_pilot_incidents WHERE id=$1 AND owner_id=${mobilePilotActorId()} AND kind='BD'`,[req.params.id]);
    if(!rows.length||!rows[0].breakdown_id)mobilePilotError(404,'Pilot BD not found.');
    req.mobilePilotCloseIncidentId=rows[0].id;req.params.id=String(rows[0].breakdown_id);req.body={closed_at:new Date(at).toISOString()};
    return await cmmsCloseBreakdownHandler(req,res);
  }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not restore the BD. Your completed work remains saved.'});}
});
/* Existing CMMS work in the admin mobile pilot. No tasks are copied. */
const mobileExistingSignature = `jsonb_build_object('asset',t.asset_id,'task',t.task,'section',t.section,'unit',t.unit,'type',t.type,'frequency',t.frequency_hours,'planned',t.is_planned,'due',t.due_date AT TIME ZONE 'UTC','completed',t.completed_at AT TIME ZONE 'UTC','notes',t.notes)`;
const mobileExistingLastExecution = `(SELECT COALESCE(MAX(e.id),0) FROM task_executions e WHERE e.task_id=t.id)`;
const mobileExistingEligible = `t.deleted_at IS NULL AND a.active=true AND t.status IN ('Planned','Overdue') AND t.due_date IS NOT NULL
 AND (t.frequency_hours>0 OR (t.is_planned=true AND COALESCE(t.type,'') NOT IN ('Restoration','Correction')))
 AND t.breakdown_id IS NULL AND t.scheduled_maintenance_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM preventive_package_visit_tasks p WHERE p.task_id=t.id)
 AND NOT EXISTS(SELECT 1 FROM mobile_pilot_work pw WHERE pw.task_id=t.id AND pw.completed_at IS NULL)`;
const mobileExistingFields = `t.id,t.asset_id,t.task,t.section,t.unit,t.type,t.frequency_hours,t.due_date,t.notes,t.status,t.duration_min AS estimated_duration_min,a.model,a.serial_number,l.code AS line,
 ${mobileExistingSignature} AS task_snapshot,${mobileExistingLastExecution} AS last_execution_id,
 w.id AS work_id,w.started_at AS work_started_at,w.notes AS work_notes,
 (w.id IS NULL OR (${mobileExistingSignature}=w.task_snapshot AND ${mobileExistingLastExecution}=w.last_execution_id)) AS work_available`;
const mobileExistingFrom = () => `FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id LEFT JOIN lines l ON l.id=a.line_id
 LEFT JOIN mobile_pilot_existing_work w ON w.task_id=t.id AND w.technician_id=${mobilePilotActorId()} AND w.completed_at IS NULL AND w.invalidated_at IS NULL`;
const mobileExistingToday = `(t.due_date AT TIME ZONE 'Europe/Athens')::date=(NOW() AT TIME ZONE 'Europe/Athens')::date`;
const mobileExistingOverdue = `(t.due_date AT TIME ZONE 'Europe/Athens')::date<(NOW() AT TIME ZONE 'Europe/Athens')::date`;
const mobileExistingId = value => Number.isSafeInteger(Number(value)) && Number(value)>0;
function mobileExistingJSON(value){if(value&&typeof value==='object'&&!Array.isArray(value))return JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])));return JSON.stringify(value);}
async function mobileExistingCounts(){
 const {rows}=await pool.query(`SELECT count(*) FILTER(WHERE ${mobileExistingToday})::int AS today,count(*) FILTER(WHERE ${mobileExistingOverdue})::int AS overdue FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id WHERE ${mobileExistingEligible}`);
 const {rows:active}=await pool.query(`SELECT count(*)::int AS in_progress FROM mobile_pilot_existing_work w JOIN maintenance_tasks t ON t.id=w.task_id JOIN assets a ON a.id=t.asset_id WHERE w.technician_id=${mobilePilotActorId()} AND w.completed_at IS NULL AND w.invalidated_at IS NULL AND t.deleted_at IS NULL AND a.active=true`);
 return{today:rows[0].today,overdue:rows[0].overdue,in_progress:active[0].in_progress};
}
app.get('/mobile-pilot-api/existing-tasks',requireMobilePilot,async(req,res)=>{
 try{
  const bucket=req.query.bucket||'today';if(!['today','overdue','in_progress'].includes(bucket))mobilePilotError(400,'Invalid work filter.');
  const counts=await mobileExistingCounts();
  if(bucket==='in_progress'){
   const {rows}=await pool.query(`SELECT t.id,w.id AS work_id,t.task,t.section,t.unit,t.due_date,a.model,a.serial_number,l.code AS line,
    (${mobileExistingEligible} AND ${mobileExistingSignature}=w.task_snapshot AND ${mobileExistingLastExecution}=w.last_execution_id) AS available
    FROM mobile_pilot_existing_work w JOIN maintenance_tasks t ON t.id=w.task_id JOIN assets a ON a.id=t.asset_id LEFT JOIN lines l ON l.id=a.line_id
    WHERE w.technician_id=${mobilePilotActorId()} AND w.completed_at IS NULL AND w.invalidated_at IS NULL AND t.deleted_at IS NULL AND a.active=true ORDER BY w.started_at DESC`);
   return res.json({counts,tasks:rows});
  }
  const due=bucket==='today'?mobileExistingToday:mobileExistingOverdue;
  if(req.query.asset_id!==undefined){
   if(!mobileExistingId(req.query.asset_id))mobilePilotError(400,'Invalid Asset.');
   const {rows}=await pool.query(`SELECT ${mobileExistingFields} ${mobileExistingFrom()} WHERE ${mobileExistingEligible} AND ${due} AND t.asset_id=$1 ORDER BY t.due_date,t.section,t.unit,t.id`,[Number(req.query.asset_id)]);
   return res.json({counts,tasks:rows});
  }
  const {rows}=await pool.query(`SELECT a.id AS asset_id,a.model,a.serial_number,l.code AS line,count(*)::int AS task_count
   FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id LEFT JOIN lines l ON l.id=a.line_id WHERE ${mobileExistingEligible} AND ${due}
   GROUP BY a.id,a.model,a.serial_number,l.code ORDER BY l.code,a.model,a.serial_number`);
  res.json({counts,assets:rows});
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not load CMMS work. Check that the mobile existing-work SQL is applied.'});}
});
app.get('/mobile-pilot-api/existing-tasks/:id',requireMobilePilot,async(req,res)=>{
 try{if(!mobileExistingId(req.params.id))mobilePilotError(400,'Invalid Task.');
  const {rows}=await pool.query(`SELECT ${mobileExistingFields} ${mobileExistingFrom()} WHERE t.id=$1 AND ${mobileExistingEligible}`,[Number(req.params.id)]);
  if(!rows.length)mobilePilotError(409,'This task is no longer available in Today / Overdue. Refresh the list.');
  res.json({task:rows[0]});
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not load task.'});}
});
app.post('/mobile-pilot-api/existing-tasks/:id/complete',requireMobilePilot,async(req,res)=>{
 try{
  const body=req.body||{};
  if(!mobileExistingId(req.params.id)||!mobilePilotUUID.test(body.request_id||'')||Object.keys(body).some(key=>!['request_id','task_snapshot','last_execution_id','work_started_at','service_minutes','estimated_duration_min','notes'].includes(key))||!body.task_snapshot||typeof body.task_snapshot!=='object'||Array.isArray(body.task_snapshot)||typeof body.notes!=='string'||body.notes.length>8000||!Number.isSafeInteger(Number(body.last_execution_id))||Number(body.last_execution_id)<0)mobilePilotError(400,'Refresh the task and check the completion fields.');
  if(typeof body.work_started_at!=='string'||!/(Z|[+-]\d{2}:\d{2})$/i.test(body.work_started_at)||!Number.isFinite(new Date(body.work_started_at).getTime()))mobilePilotError(400,'Enter a valid Start time.');
  if(body.service_minutes!==null&&(!Number.isInteger(body.service_minutes)||body.service_minutes<0||body.service_minutes>2147483647))mobilePilotError(400,'Service time must be a whole number of minutes, zero or greater.');
  if(!Object.prototype.hasOwnProperty.call(body,'estimated_duration_min')||(body.estimated_duration_min!==null&&(!Number.isInteger(body.estimated_duration_min)||body.estimated_duration_min<0)))mobilePilotError(400,'Refresh the task to load its estimated service time.');
  req.mobileExistingDirect={...body,startedAt:new Date(body.work_started_at)};
  req.body={technician_id:mobilePilotActorId(),completed_by:req.mobilePilotUser.name,notes:body.notes};
  return await cmmsCompleteTaskHandler(req,res);
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not complete this task.'});}
});
app.post('/mobile-pilot-api/existing-tasks/:id/start',requireMobilePilot,async(req,res)=>{
 const body=req.body||{},taskId=Number(req.params.id);
 if(!mobileExistingId(taskId)||!mobilePilotUUID.test(body.request_id||'')||Object.keys(body).some(key=>!['request_id','task_snapshot','last_execution_id'].includes(key))||!body.task_snapshot||typeof body.task_snapshot!=='object')return res.status(400).json({error:'Refresh the task before starting.'});
 return mobilePilotTransaction(req,res,async client=>{
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[body.request_id]);
  const {rows:replayed}=await client.query('SELECT * FROM mobile_pilot_existing_work WHERE id=$1',[body.request_id]);
  if(replayed.length){if(replayed[0].technician_id!=mobilePilotActorId()||Number(replayed[0].task_id)!==taskId)mobilePilotError(409,'Start request belongs to another task.');return{work:replayed[0],replayed:true};}
  // Same task lock order as canonical Complete; package work is excluded below.
  await lockPreventivePackVisitsForTasks(client,[taskId]);
  const {rows:locked}=await client.query('SELECT id FROM maintenance_tasks WHERE id=$1 FOR UPDATE',[taskId]);if(!locked.length)mobilePilotError(404,'Task not found.');
  const {rows}=await client.query(`SELECT ${mobileExistingFields} ${mobileExistingFrom()} WHERE t.id=$1 AND ${mobileExistingEligible} AND (${mobileExistingToday} OR ${mobileExistingOverdue})`,[taskId]);
  const task=rows[0];if(!task||mobileExistingJSON(task.task_snapshot)!==mobileExistingJSON(body.task_snapshot)||String(task.last_execution_id)!==String(body.last_execution_id))mobilePilotError(409,'Task changed or was completed. Refresh before starting.');
  if(task.work_id){
   if(!task.work_available)mobilePilotError(409,'An older work session needs to be dismissed from In Progress.');
   const {rows:active}=await client.query('SELECT * FROM mobile_pilot_existing_work WHERE id=$1',[task.work_id]);return{work:active[0]};
  }
  const {rows:work}=await client.query(`INSERT INTO mobile_pilot_existing_work(id,task_id,technician_id,task_snapshot,last_execution_id,started_at) VALUES($1,$2,${mobilePilotActorId()},$3::jsonb,$4,NOW()) RETURNING *`,[body.request_id,taskId,JSON.stringify(task.task_snapshot),task.last_execution_id]);
  return{work:work[0]};
 });
});
app.patch('/mobile-pilot-api/existing-work/:id/notes',requireMobilePilot,async(req,res)=>{
 try{if(!mobilePilotUUID.test(req.params.id)||Object.keys(req.body||{}).some(key=>key!=='notes')||typeof req.body?.notes!=='string'||req.body.notes.length>8000)mobilePilotError(400,'Invalid work notes.');
  const {rowCount}=await pool.query(`UPDATE mobile_pilot_existing_work SET notes=$2 WHERE id=$1 AND technician_id=${mobilePilotActorId()} AND completed_at IS NULL AND invalidated_at IS NULL`,[req.params.id,req.body.notes]);
  if(!rowCount)mobilePilotError(409,'This work session is no longer active.');res.json({success:true});
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not save notes.'});}
});
app.post('/mobile-pilot-api/existing-work/:id/complete',requireMobilePilot,async(req,res)=>{
 try{
  if(!mobilePilotUUID.test(req.params.id))mobilePilotError(400,'Invalid work session.');
  if(Object.keys(req.body||{}).some(key=>!['notes','work_started_at','work_ended_at'].includes(key))||typeof req.body?.notes!=='string'||req.body.notes.length>8000)mobilePilotError(400,'Invalid completion fields.');
  const zoned=value=>typeof value==='string'&&/(Z|[+-]\d{2}:\d{2})$/i.test(value)&&Number.isFinite(new Date(value).getTime());
  if(!zoned(req.body.work_started_at)||!zoned(req.body.work_ended_at))mobilePilotError(400,'Enter Work Start and Work End.');
  const startedAt=new Date(req.body.work_started_at),endedAt=new Date(req.body.work_ended_at);
  if(endedAt<startedAt||endedAt.getTime()>Date.now())mobilePilotError(400,'Check Work Start / End. Future completion is not allowed.');
  const {rows}=await pool.query(`SELECT * FROM mobile_pilot_existing_work WHERE id=$1 AND technician_id=${mobilePilotActorId()}`,[req.params.id]);
  const work=rows[0];if(!work)mobilePilotError(404,'Work session not found.');if(work.completed_at)return res.json({success:true,already_completed:true});if(work.invalidated_at||!work.task_id)mobilePilotError(409,'This work session is no longer available. Refresh the list.');
  req.mobileExistingWorkId=work.id;req.mobileExistingTiming={startedAt,endedAt};req.params.id=String(work.task_id);
  req.body={technician_id:mobilePilotActorId(),completed_by:req.mobilePilotUser.name,completed_at:endedAt.toISOString(),notes:req.body.notes};
  return await cmmsCompleteTaskHandler(req,res);
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not complete existing work.'});}
});
app.post('/mobile-pilot-api/existing-work/:id/dismiss',requireMobilePilot,async(req,res)=>{
 try{if(!mobilePilotUUID.test(req.params.id))mobilePilotError(400,'Invalid work session.');
  const {rowCount}=await pool.query(`UPDATE mobile_pilot_existing_work SET invalidated_at=NOW() WHERE id=$1 AND technician_id=${mobilePilotActorId()} AND completed_at IS NULL AND invalidated_at IS NULL`,[req.params.id]);
  if(!rowCount)mobilePilotError(409,'Work session is already closed.');res.json({success:true});
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not dismiss work session.'});}
});
async function mobileExistingPhotoAccess(req,res,next){
 try{if(!mobileExistingId(req.params.id))mobilePilotError(400,'Invalid task.');
  const {rows}=await pool.query(`SELECT t.id FROM maintenance_tasks t JOIN assets a ON a.id=t.asset_id WHERE t.id=$1 AND ${mobileExistingEligible}`,[Number(req.params.id)]);
  if(!rows.length)mobilePilotError(409,'Task is no longer available.');
  req.params.entityType='TASK';req.params.entityId=String(rows[0].id);next();
 }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not access task photos.'});}
}
app.post('/mobile-pilot-api/existing-tasks/:id/photos',requireMobilePilot,mobileExistingPhotoAccess,
 (req,res,next)=>attachmentUpload.array('files',5)(req,res,error=>error?res.status(400).json({error:'Up to 5 photos, 8 MB total. JPG, PNG or WebP.'}):next()),
 async(req,res)=>{if(!req.files?.length||req.files.some(file=>!['image/jpeg','image/png','image/webp'].includes(file.mimetype)))return res.status(400).json({error:'Select JPG, PNG or WebP photos.'});req.body={uploaded_by_id:mobilePilotActorId()};return cmmsAttachmentUploadHandler(req,res);});

async function mobilePilotPhotoOwner(req,res,next){
  try{
    if(!mobilePilotUUID.test(req.params.id))mobilePilotError(400,'Invalid pilot incident.');
    const {rows}=await pool.query(`SELECT * FROM mobile_pilot_incidents WHERE id=$1 AND owner_id=${mobilePilotActorId()}`,[req.params.id]);
    if(!rows.length)mobilePilotError(404,'Pilot incident not found.');
    req.mobilePilotIncident=rows[0];req.params.entityType=rows[0].kind==='TASK'?'TASK':rows[0].kind==='BD'?'BREAKDOWN':'SCHEDULED_MAINTENANCE';req.params.entityId=String(rows[0].breakdown_id||rows[0].scheduled_maintenance_id||rows[0].maintenance_task_id);if(req.params.entityId==='null')mobilePilotError(409,'The linked record was removed.');next();
  }catch(error){res.status(error.status||500).json({error:error.status?error.message:'Could not access photos.'});}
}
app.get('/mobile-pilot-api/incidents/:id/photos',requireMobilePilot,mobilePilotPhotoOwner,async(req,res)=>{
  try{const {rows}=await pool.query('SELECT id,file_name,mime_type,file_size FROM attachments WHERE entity_type=$1 AND entity_id=$2 ORDER BY uploaded_at',[req.params.entityType,req.params.entityId]);res.json({attachments:rows});}
  catch(error){res.status(500).json({error:'Could not load photos.'});}
});
app.post('/mobile-pilot-api/incidents/:id/photos',requireMobilePilot,mobilePilotPhotoOwner,
  (req,res,next)=>attachmentUpload.array('files',5)(req,res,error=>error?res.status(400).json({error:'Up to 5 photos, 8 MB total. JPG, PNG or WebP.'}):next()),
  async(req,res)=>{
    if(!req.files?.length||req.files.some(file=>!['image/jpeg','image/png','image/webp'].includes(file.mimetype)))return res.status(400).json({error:'Select JPG, PNG or WebP photos.'});
    req.body={uploaded_by_id:mobilePilotActorId()};
    return cmmsAttachmentUploadHandler(req,res);
  });

// Do not disguise an omitted pilot page as the normal CMMS shell.
app.get('/mobile-pilot.html', (req,res) => {
  res.sendFile(path.join(frontendPath,'mobile-pilot.html'), error => {
    if (error && !res.headersSent) res.status(404).type('text').send('Mobile pilot page is not deployed. Check the three new frontend files in your commit.');
  });
});

/* =====================================================
   SPA fallback
===================================================== */

app.get("*", (req, res) => {
  // change this if your entry file name differs
  res.sendFile(path.join(frontendPath, "index_v2.html"));
});

app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
