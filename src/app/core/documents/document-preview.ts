import type { DocumentVersionDto } from "./document.models";

export const previewableTypes = new Set(["application/pdf", "image/png", "image/jpeg"]);

/** Never display arbitrary HTML or SVG. Use a typed blob of the authorized, pinned version. */
export async function verifiedPreview(blob: Blob, version: DocumentVersionDto): Promise<Blob> {
  const type = version.contentType.toLowerCase();
  if (!previewableTypes.has(type) || !version.blobAvailable || version.securityStatus !== "clean" ||
      blob.type.toLowerCase().split(";")[0] !== type || blob.size !== version.sizeBytes || !blob.size)
    throw new Error("DOCUMENT_PREVIEW_INVALID");
  const bytes = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const magic = type === "application/pdf" ? [37,80,68,70,45] :
    type === "image/png" ? [137,80,78,71,13,10,26,10] : [255,216,255];
  if (!magic.every((value, i) => bytes[i] === value)) throw new Error("DOCUMENT_PREVIEW_INVALID");
  if (!/^[a-f0-9]{64}$/i.test(version.sha256) || !globalThis.crypto?.subtle)
    throw new Error("DOCUMENT_PREVIEW_INTEGRITY_UNAVAILABLE");
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  const hash = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
  if (hash !== version.sha256.toLowerCase()) throw new Error("DOCUMENT_PREVIEW_INTEGRITY_MISMATCH");
  return blob.slice(0, blob.size, type);
}
