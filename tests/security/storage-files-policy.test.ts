import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  classifyStorageObjectAccess,
  contentDispositionFor,
} from "../../src/app/api/storage/files/[...key]/policy";
import { validateUpload } from "@/server/storage";

test("F2: storage files route policy is private by default with explicit public allowlist", () => {
  // Course documents (PDFs) must be gated on lesson enrollment; uploaded cover images (webp/png/jpeg) are public; SVG/HTML in course/ stay denied
  assert.deepEqual(classifyStorageObjectAccess("course/2026-12-15/lesson.pdf", "application/pdf"), {
    access: "course_document",
  });
  assert.deepEqual(classifyStorageObjectAccess("course/2026-12-15/cover.webp", "image/webp"), {
    access: "public",
  });
  assert.deepEqual(classifyStorageObjectAccess("course/2026-12-15/cover.png", "image/png"), {
    access: "public",
  });
  assert.deepEqual(classifyStorageObjectAccess("course/2026-12-15/xss.svg", "image/svg+xml"), {
    access: "deny",
  });
  assert.deepEqual(classifyStorageObjectAccess("course/2026-12-15/payload.html", "text/html"), {
    access: "deny",
  });

  // Videos must be gated on video entitlement
  assert.deepEqual(classifyStorageObjectAccess("video/2026-12-15/clip.mp4", "video/mp4"), {
    access: "video",
  });

  // Non-image resources must be gated on resource entitlement; resource images are public
  assert.deepEqual(classifyStorageObjectAccess("resource/2026-12-15/guide.pdf", "application/pdf"), {
    access: "resource",
  });
  assert.deepEqual(classifyStorageObjectAccess("resource/2026-12-15/cover.webp", "image/webp"), {
    access: "public",
  });

  // Explicit public allowlist: safe raster images, course-cover/, news/
  assert.deepEqual(classifyStorageObjectAccess("course-cover/2026-12-15/cover.jpg", "image/jpeg"), {
    access: "public",
  });
  assert.deepEqual(classifyStorageObjectAccess("news/2026-12-15/banner.png", "image/png"), {
    access: "public",
  });
  assert.deepEqual(classifyStorageObjectAccess("avatar/2026-12-15/user.webp", "image/webp"), {
    access: "public",
  });

  // Active/SVG/HTML/unknown prefixes are denied by default
  assert.deepEqual(classifyStorageObjectAccess("course-cover/2026-12-15/xss.svg", "image/svg+xml"), {
    access: "deny",
  });
  assert.deepEqual(classifyStorageObjectAccess("news/2026-12-15/payload.html", "text/html"), {
    access: "deny",
  });
  assert.deepEqual(classifyStorageObjectAccess("care/2026-12-15/note.png", "image/png"), {
    access: "deny",
  });
  assert.deepEqual(classifyStorageObjectAccess("certificate/2026-12-15/cert.pdf", "application/pdf"), {
    access: "deny",
  });
  assert.deepEqual(classifyStorageObjectAccess("general/2026-12-15/blob.bin", "application/octet-stream"), {
    access: "deny",
  });
});

test("F2: Content-Disposition forces attachment for non-media types and inline for safe media", () => {
  assert.match(contentDispositionFor("application/pdf", "cours.pdf"), /^attachment; filename="cours\.pdf"$/);
  assert.match(contentDispositionFor("text/vtt", "sub.vtt"), /^attachment; filename="sub\.vtt"$/);
  assert.match(contentDispositionFor("application/octet-stream", "file.bin"), /^attachment; filename="file\.bin"$/);
  assert.match(contentDispositionFor("image/png", "cover.png"), /^inline; filename="cover\.png"$/);
  assert.match(contentDispositionFor("video/mp4", "clip.mp4"), /^inline; filename="clip\.mp4"$/);
});

test("F2: upload MIME allowlist rejects dangerous content types and accepts allowed types", async () => {
  assert.throws(() => validateUpload({ contentType: "text/html", contentLength: 100 }), /UNSUPPORTED_MEDIA_TYPE/);
  assert.throws(() => validateUpload({ contentType: "image/svg+xml", contentLength: 100 }), /UNSUPPORTED_MEDIA_TYPE/);
  assert.throws(() => validateUpload({ contentType: "application/javascript", contentLength: 100 }), /UNSUPPORTED_MEDIA_TYPE/);
  assert.throws(() => validateUpload({ contentType: "application/octet-stream", contentLength: 100 }), /UNSUPPORTED_MEDIA_TYPE/);

  assert.doesNotThrow(() => validateUpload({ contentType: "application/pdf", contentLength: 1024 }));
  assert.doesNotThrow(() => validateUpload({ contentType: "image/jpeg", contentLength: 1024 }));
  assert.doesNotThrow(() => validateUpload({ contentType: "image/png", contentLength: 1024 }));
  assert.doesNotThrow(() => validateUpload({ contentType: "image/webp", contentLength: 1024 }));

  const [uploadRoute, filesRoute] = await Promise.all([
    readFile("src/app/api/storage/upload/route.ts", "utf8"),
    readFile("src/app/api/storage/files/[...key]/route.ts", "utf8"),
  ]);
  assert.match(uploadRoute, /validateUpload\(/);
  assert.match(filesRoute, /canReadCourseDocument\(/);
  assert.match(filesRoute, /classifyStorageObjectAccess\(/);
  assert.match(filesRoute, /contentDispositionFor\(/);
  assert.match(filesRoute, /X-Content-Type-Options":\s*"nosniff"/);
});
