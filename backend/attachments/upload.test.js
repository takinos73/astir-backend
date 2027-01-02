import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import {
  parseAttachments, getAttachmentMaxFiles, inlineDisposition,
  ATTACHMENT_MAX_FILES, INCIDENT_ATTACHMENT_MAX_FILES
} from "./upload.js";

test("Multipart filenames, limits and JSON errors without database or R2", async t => {
  const app = express();
  const names = (req, res) => res.json(req.files.map(f => f.originalname));
  app.post("/library", parseAttachments(ATTACHMENT_MAX_FILES), names);
  app.post("/mobile", parseAttachments(INCIDENT_ATTACHMENT_MAX_FILES, { photosOnly: true }), names);
  app.post("/:type", parseAttachments(req => getAttachmentMaxFiles(req.params.type)), names);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");

  async function send(route, count, type, status, size = 1) {
    const data = new FormData();
    const file = new Blob([new Uint8Array(size)], { type });
    for (let i = 0; i < count; i++) data.append("files", file, "δοκιμή 01.png");
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/" + route,
      { method: "POST", body: data });
    assert.equal(response.status, status);
    const body = await response.json();
    if (status === 400) assert.ok(body.error);
    else assert.deepEqual(body, Array(count).fill("δοκιμή 01.png"));
  }

  for (const route of ["TASK", "library"]) {
    await send(route, 3, "image/png", 200);
    await send(route, 4, "image/png", 400);
  }
  for (const route of ["BREAKDOWN", "SCHEDULED_MAINTENANCE", "PREVENTIVE_VISIT", "mobile"]) {
    await send(route, 5, "image/png", 200);
    await send(route, 6, "image/png", 400);
  }
  await send("mobile", 1, "application/pdf", 400);
  await send("BREAKDOWN", 1, "text/plain", 400);
  await send("TASK", 1, "image/png", 200, 8388608);
  await send("TASK", 1, "image/png", 400, 8388609);
});

test("Signed download headers preserve UTF-8 and simple ASCII names", () => {
  assert.equal(inlineDisposition("test.pdf"), 'inline; filename="test.pdf"');
  const name = "Έλεγχος (Α) 100%.pdf";
  const header = inlineDisposition(name);
  assert.match(header, /^[ -~]+$/);
  assert.equal(decodeURIComponent(header.split("filename*=UTF-8''")[1]), name);
  assert.doesNotMatch(inlineDisposition("α\r\nβ.pdf"), /[\r\n]/);
});
