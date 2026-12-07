import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseMp4DurationSeconds } from "../../src/server/media/mp4-duration";

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function makeMvhdV0(timescale: number, duration: number): Uint8Array {
  const payload = new Uint8Array(24);
  const view = new DataView(payload.buffer);
  payload[0] = 0; // version 0
  view.setUint32(12, timescale, false);
  view.setUint32(16, duration, false);
  return makeBox("mvhd", payload);
}

function makeMvhdV1(timescale: number, duration: bigint): Uint8Array {
  const payload = new Uint8Array(36);
  const view = new DataView(payload.buffer);
  payload[0] = 1; // version 1
  view.setUint32(20, timescale, false);
  view.setBigUint64(24, duration, false);
  return makeBox("mvhd", payload);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

test("parseMp4DurationSeconds reads duration from bundled demo MP4 fixtures", async () => {
  for (const name of ["video.mp4", "inclusion-intro.mp4", "avs-practice.mp4", "classroom-tools.mp4"]) {
    const bytes = await readFile(`public/demo/${name}`);
    assert.equal(parseMp4DurationSeconds(bytes), 5, `Expected 5s duration for ${name}`);
  }
});

test("parseMp4DurationSeconds parses version 0 and version 1 mvhd inside moov", () => {
  const mp4V0 = concatBytes(makeBox("ftyp", new Uint8Array(8)), makeBox("moov", makeMvhdV0(1000, 42_300)));
  assert.equal(parseMp4DurationSeconds(mp4V0), 42);

  const mp4V1 = concatBytes(makeBox("ftyp", new Uint8Array(8)), makeBox("moov", makeMvhdV1(600, BigInt(75_600))));
  assert.equal(parseMp4DurationSeconds(mp4V1), 126);
});

test("parseMp4DurationSeconds handles tail-moov slices and rejects invalid buffers", () => {
  const tailSlice = concatBytes(new Uint8Array(128).fill(0xff), makeBox("moov", makeMvhdV0(1000, 19_600)));
  assert.equal(parseMp4DurationSeconds(tailSlice), 20);

  assert.equal(parseMp4DurationSeconds(new Uint8Array(0)), null);
  assert.equal(parseMp4DurationSeconds(new TextEncoder().encode("not an mp4 stream")), null);
  assert.equal(parseMp4DurationSeconds(makeBox("moov", makeMvhdV0(0, 10_000))), null);
});
