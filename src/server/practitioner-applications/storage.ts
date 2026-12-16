import "server-only";
import crypto from "node:crypto";
import { env } from "@/server/env";
import {
  deletePrivateObject,
  getPrivateObjectBytes,
  putPrivateObjectBytes,
} from "@/server/storage";
import {
  deleteUploadedFile,
  getFullFileData,
  saveUploadedFile,
} from "@/server/storage/app-storage";
import type { AllowedDocumentMime } from "./constants";
import {
  signDocumentOpenToken,
  verifyDocumentOpenToken,
  type VerifyDocumentTokenResult,
} from "./signed-token";

const MIME_EXT: Record<AllowedDocumentMime, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export function buildPrivateDocumentObjectKey(
  applicationId: string,
  documentId: string,
  mime: AllowedDocumentMime,
): string {
  const safeApp = applicationId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeDoc = documentId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `practitioner-applications/${safeApp}/${safeDoc}.${MIME_EXT[mime]}`;
}

export function computeDocumentSha256(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export async function saveApplicationDocumentBytes(input: {
  objectKey: string;
  filename: string;
  mime: AllowedDocumentMime;
  bytes: Uint8Array;
}): Promise<void> {
  if (env.STORAGE_PROVIDER === "s3-compatible") {
    await putPrivateObjectBytes({
      objectKey: input.objectKey,
      contentType: input.mime,
      bytes: input.bytes,
    });
    return;
  }

  await saveUploadedFile({
    objectKey: input.objectKey,
    category: "practitioner-application",
    filename: input.filename,
    contentType: input.mime,
    data: Buffer.from(input.bytes),
  });
}

export async function readApplicationDocumentBytes(objectKey: string): Promise<Uint8Array | null> {
  if (env.STORAGE_PROVIDER === "s3-compatible") {
    const res = await getPrivateObjectBytes(objectKey);
    return res?.bytes ?? null;
  }

  const data = await getFullFileData(objectKey);
  return data ? new Uint8Array(data) : null;
}

export async function deleteApplicationDocumentBytes(objectKey: string): Promise<void> {
  if (env.STORAGE_PROVIDER === "s3-compatible") {
    await deletePrivateObject(objectKey);
    return;
  }

  await deleteUploadedFile(objectKey);
}

export function issueDocumentSignedOpenUrl(input: {
  docId: string;
  actorId: string;
  ttlSeconds?: number;
}): { signedUrl: string; expiresAt: Date } {
  const { token, expiresAt } = signDocumentOpenToken(
    {
      docId: input.docId,
      actorId: input.actorId,
      ttlSeconds: input.ttlSeconds,
    },
    env.BETTER_AUTH_SECRET,
  );
  return {
    signedUrl: `/api/practitioner-applications/documents/${encodeURIComponent(input.docId)}/file?token=${encodeURIComponent(token)}`,
    expiresAt,
  };
}

export function verifyDocumentSignedToken(token: string, expectedDocId: string): VerifyDocumentTokenResult {
  return verifyDocumentOpenToken(token, expectedDocId, env.BETTER_AUTH_SECRET);
}
