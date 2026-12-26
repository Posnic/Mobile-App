import { z } from "zod";
const title = z.string().trim().min(1).max(500);
const documentCitation = z.object({
  title,
  document_id: z.string().regex(/^[a-f0-9]{24}$/),
  source_version: z.string().regex(/^[a-f0-9]{64}$/),
  chunk: z.number().int().nonnegative().safe(),
  revision: z.union([
    z.number().int().nonnegative().safe(),
    z.string().min(1).max(120),
  ]),
});
export type DocumentCitation = z.infer<typeof documentCitation>;
export const citations = z
  .array(
    z.union([documentCitation, z.object({ central: z.literal(true), title })]),
  )
  .max(10)
  .optional()
  .catch(undefined);
export function citationPath(input: DocumentCitation) {
  const c = documentCitation.parse(input);
  return (
    "/documents/" +
    c.document_id +
    "?revision=" +
    encodeURIComponent(String(c.revision)) +
    "&chunk=" +
    c.chunk +
    "&source_version=" +
    c.source_version
  );
}
export function readCitation(input: DocumentCitation, raw: unknown) {
  const doc = z
    .object({
      data: z.object({
        _id: z.literal(input.document_id),
        source_version: z.literal(input.source_version),
        title: z.literal(input.title),
        content: z.string().min(1),
        sections: z
          .array(
            z.object({ page: z.number().int().positive(), text: z.string() }),
          )
          .optional(),
      }),
    })
    .parse(raw).data;
  return doc.sections?.length
    ? doc.sections.map((s) => String(s.page) + "\n" + s.text).join("\n\n")
    : doc.content;
}
