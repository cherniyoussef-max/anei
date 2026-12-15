import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mapPushedLiveSessionRow } from "@/server/queries/live";
import { GET } from "@/app/api/learning/live/pushed/route";

test("F6: mapPushedLiveSessionRow never preserves replayUrl on COURSE_SPECIFIC or GLOBAL_WEBINAR sessions", () => {
  const rowWithLeakedReplay = {
    id: "session-1",
    titleFr: "Session cours",
    titleAr: "جلسة",
    descriptionFr: null,
    descriptionAr: null,
    provider: "ZOOM",
    embedMode: "EXTERNAL",
    scope: "COURSE_SPECIFIC",
    courseId: "course-1",
    speakerName: "Dr. Test",
    replayUrl: "https://secret-replay.example.com/private.mp4",
    status: "LIVE_NOW",
    scheduledStartAt: new Date("2026-12-15T12:00:00.000Z"),
    durationMinutes: 60,
    isBroadcastPushed: true,
    category: "AUTISM",
    courseTitleFr: "Formation privée",
    courseTitleAr: "دورة خاصة",
    courseSlug: "formation-privee",
  };

  const mapped = mapPushedLiveSessionRow(rowWithLeakedReplay);
  assert.equal(mapped.replayUrl, null);
});

test("F6: /api/learning/live/pushed omits replayUrl from query and response payload", async () => {
  const [querySource, routeSource] = await Promise.all([
    readFile("src/server/queries/live.ts", "utf8"),
    readFile("src/app/api/learning/live/pushed/route.ts", "utf8"),
  ]);

  const pushedFnStart = querySource.indexOf("export async function getPushedLiveWebinars");
  const pushedFnBody = querySource.slice(pushedFnStart, pushedFnStart + 1400);
  assert.equal(
    pushedFnBody.includes("liveSessions.replayUrl"),
    false,
    "getPushedLiveWebinars must not select liveSessions.replayUrl",
  );
  assert.match(routeSource, /replayUrl:/, "route handler must strip replayUrl before serializing");

  const response = await GET();
  assert.equal(response.status, 200);
  const body = (await response.json()) as { ok: boolean; sessions: Array<Record<string, unknown>> };
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.sessions));
  for (const session of body.sessions) {
    assert.equal("replayUrl" in session, false, "public pushed live payload must not include replayUrl");
  }
});
