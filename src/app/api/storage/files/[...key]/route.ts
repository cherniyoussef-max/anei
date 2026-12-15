import { NextResponse } from "next/server";
import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "@/server/db";
import { courses, enrollments, lessons, purchases, resources } from "@/server/db/schema";
import { getSession } from "@/server/auth/session";
import { getAdminSessionFor } from "@/server/auth/admin";
import { getFileMetadata, getFileSlice, getFullFileData } from "@/server/storage/app-storage";
import { classifyStorageObjectAccess, contentDispositionFor } from "./policy";

const privateCache = "private, no-store";

async function canPlayStoredVideo(objectKey: string) {
  const session = await getSession();
  if (session?.user.role === "ADMIN" || session?.user.role === "SUPER_ADMIN") {
    if (await getAdminSessionFor("courses.update")) return true;
  }
  const userId = session?.user.id;
  const [match] = await db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(courses, eq(courses.id, lessons.courseId))
    .leftJoin(
      enrollments,
      and(
        eq(enrollments.courseId, courses.id),
        eq(enrollments.userId, userId ?? ""),
        inArray(enrollments.status, ["active", "completed"]),
      ),
    )
    .where(
      and(
        inArray(lessons.videoUrl, [objectKey, `/api/storage/files/${objectKey}`]),
        userId
          ? or(and(eq(lessons.preview, true), eq(courses.published, true)), eq(enrollments.userId, userId))
          : and(eq(lessons.preview, true), eq(courses.published, true)),
      ),
    )
    .limit(1);
  return Boolean(match);
}

async function canReadCourseDocument(objectKey: string) {
  const session = await getSession();
  if (session?.user.role === "ADMIN" || session?.user.role === "SUPER_ADMIN") {
    if (await getAdminSessionFor("courses.update")) return true;
  }
  const userId = session?.user.id;
  const [match] = await db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(courses, eq(courses.id, lessons.courseId))
    .leftJoin(
      enrollments,
      and(
        eq(enrollments.courseId, courses.id),
        eq(enrollments.userId, userId ?? ""),
        inArray(enrollments.status, ["active", "completed"]),
      ),
    )
    .where(
      and(
        inArray(lessons.documentUrl, [objectKey, `/api/storage/files/${objectKey}`]),
        userId
          ? or(and(eq(lessons.preview, true), eq(courses.published, true)), eq(enrollments.userId, userId))
          : and(eq(lessons.preview, true), eq(courses.published, true)),
      ),
    )
    .limit(1);
  return Boolean(match);
}

async function canReadStoredResource(objectKey: string) {
  if (await getAdminSessionFor("resources.manage")) return true;
  const session = await getSession();
  const userId = session?.user.id;
  const [resource] = await db
    .select({ id: resources.id })
    .from(resources)
    .leftJoin(
      purchases,
      and(eq(purchases.resourceId, resources.id), eq(purchases.userId, userId ?? "")),
    )
    .where(
      and(
        inArray(resources.downloadUrl, [objectKey, `/api/storage/files/${objectKey}`]),
        userId
          ? or(and(eq(resources.published, true), eq(resources.priceMillimes, 0)), eq(purchases.userId, userId))
          : and(eq(resources.published, true), eq(resources.priceMillimes, 0)),
      ),
    )
    .limit(1);
  return Boolean(resource);
}

async function authorizeObjectAccess(objectKey: string, contentType: string) {
  const policy = classifyStorageObjectAccess(objectKey, contentType);
  if (policy.access === "public") return { allowed: true, privateFile: false };
  if (policy.access === "deny") return { allowed: false, privateFile: true };
  if (policy.access === "video") {
    return { allowed: await canPlayStoredVideo(objectKey), privateFile: true };
  }
  if (policy.access === "course_document") {
    return { allowed: await canReadCourseDocument(objectKey), privateFile: true };
  }
  return { allowed: await canReadStoredResource(objectKey), privateFile: true };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ key: string[] }> },
) {
  const { key: keyParts } = await context.params;
  const objectKey = Array.isArray(keyParts) ? keyParts.join("/") : String(keyParts || "");

  if (!objectKey) {
    return NextResponse.json({ error: "INVALID_KEY" }, { status: 400 });
  }

  const meta = await getFileMetadata(objectKey);
  if (!meta) {
    return NextResponse.json({ error: "FILE_NOT_FOUND" }, { status: 404, headers: { "Cache-Control": privateCache } });
  }

  const { allowed, privateFile } = await authorizeObjectAccess(objectKey, meta.contentType);
  if (!allowed) {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": privateCache } });
  }

  const rangeHeader = request.headers.get("range");
  const totalSize = meta.fileSize;
  const isVideo = objectKey.startsWith("video/") || meta.contentType.startsWith("video/");

  // Handle HTTP 206 Partial Content (Video / Audio streaming & scrubbing)
  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const rangeParts = rangeHeader.replace("bytes=", "").split("-");
    const start = parseInt(rangeParts[0], 10);
    let end = rangeParts[1] ? parseInt(rangeParts[1], 10) : totalSize - 1;

    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || start >= totalSize || start < 0) {
      return new NextResponse(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${totalSize}`,
          ...(privateFile ? { "Cache-Control": privateCache } : {}),
        },
      });
    }

    // Limit chunk size to 2 MB per streaming slice to maintain optimal latency
    const maxChunk = 2 * 1024 * 1024;
    if (end - start + 1 > maxChunk) {
      end = start + maxChunk - 1;
    }
    if (end >= totalSize) {
      end = totalSize - 1;
    }

    const chunkLength = end - start + 1;
    const sliceBuffer = await getFileSlice(objectKey, start, chunkLength);

    if (!sliceBuffer) {
      return NextResponse.json({ error: "READ_ERROR" }, { status: 500, headers: { "Cache-Control": privateCache } });
    }

    return new NextResponse(new Uint8Array(sliceBuffer), {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${totalSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(sliceBuffer.length),
        "Content-Type": meta.contentType || "application/octet-stream",
        "Content-Disposition": contentDispositionFor(meta.contentType, meta.filename),
        "Cache-Control": privateFile ? privateCache : "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (isVideo && rangeHeader) {
    return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${totalSize}`, "Cache-Control": privateCache } });
  }

  const fullData = await getFullFileData(objectKey);
  if (!fullData) {
    return NextResponse.json({ error: "READ_ERROR" }, { status: 500, headers: { "Cache-Control": privateCache } });
  }

  return new NextResponse(new Uint8Array(fullData), {
    status: 200,
    headers: {
      "Content-Type": meta.contentType || "application/octet-stream",
      "Content-Length": String(totalSize),
      "Accept-Ranges": "bytes",
      "Content-Disposition": contentDispositionFor(meta.contentType, meta.filename),
      "Cache-Control": privateFile ? privateCache : "public, max-age=86400, stale-while-revalidate=604800",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function HEAD(
  _request: Request,
  context: { params: Promise<{ key: string[] }> },
) {
  const { key: keyParts } = await context.params;
  const objectKey = Array.isArray(keyParts) ? keyParts.join("/") : String(keyParts || "");

  if (!objectKey) {
    return new NextResponse(null, { status: 400, headers: { "Cache-Control": privateCache } });
  }

  const meta = await getFileMetadata(objectKey);
  if (!meta) {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": privateCache } });
  }

  const { allowed, privateFile } = await authorizeObjectAccess(objectKey, meta.contentType);
  if (!allowed) {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": privateCache } });
  }

  return new NextResponse(null, {
    status: 200,
    headers: {
      "Content-Type": meta.contentType || "application/octet-stream",
      "Content-Length": String(meta.fileSize),
      "Accept-Ranges": "bytes",
      "Content-Disposition": contentDispositionFor(meta.contentType, meta.filename),
      "Cache-Control": privateFile ? privateCache : "public, max-age=86400, stale-while-revalidate=604800",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
