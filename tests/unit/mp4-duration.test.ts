import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  inspectRemoteMp4DurationSeconds,
  parseMp4DurationSeconds,
} from "../../src/server/media/mp4-duration";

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

test("parseMp4DurationSeconds rejects malformed MP4s, arbitrary mvhd bytes, zero timescale, and zero duration", () => {
  assert.equal(parseMp4DurationSeconds(new Uint8Array(0)), null);
  assert.equal(parseMp4DurationSeconds(new TextEncoder().encode("not an mp4 stream at all")), null);

  // Garbage prefix before fake `mvhd` box must be rejected (no root ISO BMFF structure)
  const spoofedTail = concatBytes(new Uint8Array(128).fill(0xff), makeBox("moov", makeMvhdV0(1000, 19_600)));
  assert.equal(parseMp4DurationSeconds(spoofedTail), null);

  // Truncated/malformed box length
  const truncated = concatBytes(makeBox("ftyp", new Uint8Array(8)), new Uint8Array([0, 0, 1, 0, 0x6d, 0x6f, 0x6f, 0x76]));
  assert.equal(parseMp4DurationSeconds(truncated), null);

  // Zero timescale & zero duration & invalid version
  assert.equal(parseMp4DurationSeconds(concatBytes(makeBox("ftyp", new Uint8Array(8)), makeBox("moov", makeMvhdV0(0, 10_000)))), null);
  assert.equal(parseMp4DurationSeconds(concatBytes(makeBox("ftyp", new Uint8Array(8)), makeBox("moov", makeMvhdV0(1000, 0)))), null);
  const badVersion = makeMvhdV0(1000, 10_000);
  badVersion[8] = 2; // version 2 invalid in ISO BMFF mvhd
  assert.equal(parseMp4DurationSeconds(concatBytes(makeBox("ftyp", new Uint8Array(8)), makeBox("moov", badVersion))), null);
});

test("inspectRemoteMp4DurationSeconds locates moov/mvhd outside first 64KB and last 256KB via bounded Range hops", async () => {
  // Layout: [ftyp 16B] [mdat 140KB] [moov 40B] [free 320KB]
  // Head sample covers 0..64KB; tail sample covers last 256KB; moov sits strictly in the unsampled gap!
  const ftyp = makeBox("ftyp", new Uint8Array(8));
  const mdatPayload = new Uint8Array(140 * 1024);
  const mdat = makeBox("mdat", mdatPayload);
  const moov = makeBox("moov", makeMvhdV0(1000, 42_000));
  const free = makeBox("free", new Uint8Array(320 * 1024));
  const fullMp4 = concatBytes(ftyp, mdat, moov, free);

  let rangeCalls = 0;
  const duration = await inspectRemoteMp4DurationSeconds({
    contentLength: fullMp4.length,
    readRange: async (start, end) => {
      rangeCalls += 1;
      return fullMp4.subarray(start, end + 1);
    },
  });

  assert.equal(duration, 42);
  assert.ok(rangeCalls <= 4, `Expected <= 4 tiny range reads, saw ${rangeCalls}`);
});

test("inspectRemoteMp4DurationSeconds handles oversized (>4MB) moov via child-box Range hops and rejects invalid remote MP4s", async () => {
  const ftyp = makeBox("ftyp", new Uint8Array(8));
  const mvhd = makeMvhdV0(1000, 73_000);
  const bigUdtaSize = 4 * 1024 * 1024 + 64;
  const moovSize = 8 + bigUdtaSize + mvhd.length;

  // Virtual file helper without allocating 4MB+ of zeros
  const headerPrefix = concatBytes(ftyp, (() => {
    const h = new Uint8Array(16);
    const v = new DataView(h.buffer);
    v.setUint32(0, moovSize, false);
    h.set([0x6d, 0x6f, 0x6f, 0x76], 4); // moov
    v.setUint32(8, bigUdtaSize, false);
    h.set([0x75, 0x64, 0x74, 0x61], 12); // udta
    return h;
  })());
  const mvhdOffset = ftyp.length + 8 + bigUdtaSize;
  const totalSize = ftyp.length + moovSize;

  const duration = await inspectRemoteMp4DurationSeconds({
    contentLength: totalSize,
    readRange: async (start, end) => {
      const len = end - start + 1;
      const out = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        const pos = start + i;
        if (pos < headerPrefix.length) out[i] = headerPrefix[pos];
        else if (pos >= mvhdOffset && pos < mvhdOffset + mvhd.length) out[i] = mvhd[pos - mvhdOffset];
      }
      return out;
    },
  });
  assert.equal(duration, 73);

  // Zero timescale remote MP4 rejects cleanly
  const badMp4 = concatBytes(makeBox("ftyp", new Uint8Array(8)), makeBox("moov", makeMvhdV0(0, 42_000)));
  const badDuration = await inspectRemoteMp4DurationSeconds({
    contentLength: badMp4.length,
    readRange: async (start, end) => badMp4.subarray(start, end + 1),
  });
  assert.equal(badDuration, null);
});
