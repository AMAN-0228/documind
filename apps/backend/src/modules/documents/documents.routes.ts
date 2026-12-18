import { Router, type RequestHandler } from "express";
import multer from "multer";
import { getAuth } from "../../http/middleware/require-auth.ts";
import { AppError, badRequest, notFound } from "../../lib/errors.ts";
import { documentIdSchema, UPLOAD_FIELD } from "./documents.schemas.ts";
import type { DocumentsService } from "./documents.service.ts";

export interface DocumentsRouterDeps {
  documents: DocumentsService;
  maxUploadBytes: number;
}

function uploadError(err: unknown, maxUploadBytes: number): AppError {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      const mb = Math.round(maxUploadBytes / (1024 * 1024));
      return new AppError(413, "FILE_TOO_LARGE", `Files can be at most ${mb} MB`);
    }
    if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") {
      return badRequest(`Send exactly one file, in the "${UPLOAD_FIELD}" field`);
    }
    return badRequest("Invalid upload");
  }
  // Malformed multipart bodies surface as plain errors from busboy.
  return badRequest("Invalid upload");
}

/**
 * Single file, held in memory (at most maxUploadBytes per request; fine at MVP scale).
 * File names are decoded as UTF-8; multer's default (latin1) garbles non-ASCII names.
 */
function singleFileUpload(maxUploadBytes: number): RequestHandler {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes, files: 1, fields: 5, parts: 6 },
    defParamCharset: "utf8",
  }).single(UPLOAD_FIELD);
  return (req, res, next) => {
    parse(req, res, (err: unknown) => next(err ? uploadError(err, maxUploadBytes) : undefined));
  };
}

/** Mounted behind requireAuth. Every call is scoped to req.auth.workspaceId. */
export function documentsRouter(deps: DocumentsRouterDeps): Router {
  const router = Router();

  router.post("/documents", singleFileUpload(deps.maxUploadBytes), async (req, res) => {
    const { workspaceId } = getAuth(req);
    if (!req.file) throw badRequest(`Send exactly one file, in the "${UPLOAD_FIELD}" field`);
    const result = await deps.documents.upload(
      workspaceId,
      { originalName: req.file.originalname, mimeType: req.file.mimetype, bytes: req.file.buffer },
      req.log,
    );
    res.status(201).json(result);
  });

  router.get("/documents", async (req, res) => {
    const documents = await deps.documents.list(getAuth(req).workspaceId);
    res.json({ documents });
  });

  /** 202: hidden now, purged by the sweeper within about a minute (D-43). */
  router.delete("/documents/:id", async (req, res) => {
    const id = documentIdSchema.safeParse(req.params.id);
    if (!id.success) throw notFound("Document");
    await deps.documents.delete(getAuth(req).workspaceId, id.data, req.log);
    res.status(202).end();
  });

  router.get("/documents/:id", async (req, res) => {
    const id = documentIdSchema.safeParse(req.params.id);
    if (!id.success) throw notFound("Document");
    const document = await deps.documents.get(getAuth(req).workspaceId, id.data);
    res.json({ document });
  });

  return router;
}
