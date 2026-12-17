import { z } from "zod";

/** Route param; anything that isn't a UUID can't be a document, so callers answer 404, not 400. */
export const documentIdSchema = z.uuid();

/** The multipart field the file must be sent in. */
export const UPLOAD_FIELD = "file";
