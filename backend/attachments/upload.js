import multer from "multer";
import path from "node:path";

export const ATTACHMENT_MAX_FILES = 3;
export const INCIDENT_ATTACHMENT_MAX_FILES = 5;
export const ATTACHMENT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;

const images = new Set(["image/jpeg", "image/png", "image/webp"]);
const incidentTypes = new Set(["BREAKDOWN", "SCHEDULED_MAINTENANCE", "PREVENTIVE_VISIT"]);

export function getAttachmentMaxFiles(entityType) {
  return incidentTypes.has(entityType) ? INCIDENT_ATTACHMENT_MAX_FILES : ATTACHMENT_MAX_FILES;
}

class UnsupportedFile extends Error {}

export function parseAttachments(limit, { photosOnly = false } = {}) {
  const upload = multer({
    storage: multer.memoryStorage(),
    // Browser FormData sends UTF-8 bytes in the multipart filename parameter.
    defParamCharset: "utf8",
    // The handler also checks aggregate size, including existing attachments.
    limits: { files: INCIDENT_ATTACHMENT_MAX_FILES, fileSize: ATTACHMENT_MAX_TOTAL_BYTES },
    fileFilter(req, file, cb) {
      if (images.has(file.mimetype) || (!photosOnly && file.mimetype === "application/pdf")) {
        return cb(null, true);
      }
      cb(new UnsupportedFile(photosOnly
        ? "Select JPG, PNG or WebP photos."
        : "Only JPG, PNG, WEBP and PDF files are allowed"));
    }
  });

  return (req, res, next) => {
    const max = typeof limit === "function" ? limit(req) : limit;
    upload.array("files", max)(req, res, error => {
      if (!error) return next();
      if (error instanceof UnsupportedFile) return res.status(400).json({ error: error.message });
      if (!(error instanceof multer.MulterError)) return next(error);

      let message = error.message;
      if (error.code === "LIMIT_FILE_SIZE") {
        message = "Maximum total attachment size is 8 MB";
      } else if (error.code === "LIMIT_FILE_COUNT" ||
                 (error.code === "LIMIT_UNEXPECTED_FILE" && error.field === "files")) {
        message = "Maximum " + max + (photosOnly ? " photos allowed" : " attachments allowed");
      } else if (error.code === "LIMIT_UNEXPECTED_FILE") {
        message = "Upload attachments using the files field";
      }
      return res.status(400).json({ error: message });
    });
  };
}

export function cleanAttachmentFileName(name) {
  const base = path.win32.basename(String(name || "attachment"))
    .replace(/[\u0000-\u001F\u007F]/g, "").trim();
  return base.slice(0, 255).replace(/[\uD800-\uDBFF]$/, "") || "attachment";
}

// Keep the signed response header ASCII, with the original Unicode name in filename*.
export function inlineDisposition(name) {
  const clean = cleanAttachmentFileName(name);
  const fallback = clean.replace(/[^ -~]|["\\%]/g, "_");
  if (clean === fallback) return 'inline; filename="' + fallback + '"';
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, c =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return 'inline; filename="' + fallback + '"; filename*=UTF-8\'\'' + encoded;
}
