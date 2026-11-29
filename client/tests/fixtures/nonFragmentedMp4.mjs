/**
 * Minimal spec-compliant non-fragmented ISO BMFF MP4 muxer for H.264 (avc1) test fixtures.
 * Produces `ftyp + moov(stbl: stsd, stts, stss, stsc, stsz, stco) + mdat`
 * with `isFragmented = false`, or `ftyp + mdat + moov` when `moovAtEnd = true`.
 */

function u32(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

function u16(v) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff, false);
  return b;
}

function ascii(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

function concat(...parts) {
  let len = 0;
  for (const p of parts) len += p.byteLength;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function box(type, ...payloads) {
  const body = concat(...payloads);
  return concat(u32(8 + body.byteLength), ascii(type), body);
}

function fullBox(type, version, flags, ...payloads) {
  const vf = new Uint8Array(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >> 16) & 0xff;
  vf[2] = (flags >> 8) & 0xff;
  vf[3] = flags & 0xff;
  return box(type, vf, ...payloads);
}

export function buildNonFragmentedH264Mp4({
  width,
  height,
  timescale = 30000,
  sampleDuration = 1000,
  avcConfigRecord,
  samples, // Array<{ data: Uint8Array, isKey: boolean }>
  moovAtEnd = false,
}) {
  const sampleCount = samples.length;
  const totalDuration = sampleCount * sampleDuration;

  const ftyp = box(
    "ftyp",
    ascii("isom"),
    u32(0x200),
    ascii("isom"),
    ascii("iso2"),
    ascii("avc1"),
    ascii("mp41")
  );

  // mvhd
  const matrix = new Uint8Array(36);
  const mv = new DataView(matrix.buffer);
  mv.setUint32(0, 0x00010000, false);
  mv.setUint32(16, 0x00010000, false);
  mv.setUint32(32, 0x40000000, false);

  const mvhd = fullBox(
    "mvhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u32(0x00010000),
    u16(0x0100),
    new Uint8Array(10),
    matrix,
    new Uint8Array(24),
    u32(2) // next_track_id
  );

  // tkhd
  const tkhd = fullBox(
    "tkhd",
    0,
    3, // track_enabled | track_in_movie
    u32(0),
    u32(0),
    u32(1), // track_id
    u32(0),
    u32(totalDuration),
    new Uint8Array(8),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    matrix,
    u32(width << 16),
    u32(height << 16)
  );

  const mdhd = fullBox(
    "mdhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u16(0x55c4),
    u16(0)
  );

  const hdlr = fullBox(
    "hdlr",
    0,
    0,
    u32(0),
    ascii("vide"),
    new Uint8Array(12),
    ascii("VideoHandler\0")
  );

  const vmhd = fullBox("vmhd", 0, 1, new Uint8Array(8));
  const urlBox = fullBox("url ", 0, 1);
  const dref = fullBox("dref", 0, 0, u32(1), urlBox);
  const dinf = box("dinf", dref);

  // stsd -> avc1 -> avcC
  const avcC = box("avcC", avcConfigRecord);
  const compressorName = new Uint8Array(32);
  const avc1 = box(
    "avc1",
    new Uint8Array(6),
    u16(1), // data_reference_index
    new Uint8Array(16),
    u16(width),
    u16(height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    compressorName,
    u16(24),
    u16(0xffff),
    avcC
  );
  const stsd = fullBox("stsd", 0, 0, u32(1), avc1);

  // stts: 1 entry for all samples
  const stts = fullBox(
    "stts",
    0,
    0,
    u32(1),
    u32(sampleCount),
    u32(sampleDuration)
  );

  // stss: sync samples (1-based)
  const syncIndices = [];
  for (let i = 0; i < sampleCount; i++) {
    if (samples[i].isKey) syncIndices.push(i + 1);
  }
  const stssBuf = new Uint8Array(4 + syncIndices.length * 4);
  const stssView = new DataView(stssBuf.buffer);
  stssView.setUint32(0, syncIndices.length, false);
  for (let i = 0; i < syncIndices.length; i++) {
    stssView.setUint32(4 + i * 4, syncIndices[i], false);
  }
  const stss = fullBox("stss", 0, 0, stssBuf);

  // stsc: 1 sample per chunk
  const stsc = fullBox(
    "stsc",
    0,
    0,
    u32(1),
    u32(1),
    u32(1),
    u32(1)
  );

  // stsz
  const stszBuf = new Uint8Array(8 + sampleCount * 4);
  const stszView = new DataView(stszBuf.buffer);
  stszView.setUint32(0, 0, false); // sample_size = 0 (variable)
  stszView.setUint32(4, sampleCount, false);
  let totalMdatPayload = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sz = samples[i].data.byteLength;
    stszView.setUint32(8 + i * 4, sz, false);
    totalMdatPayload += sz;
  }
  const stsz = fullBox("stsz", 0, 0, stszBuf);

  // stco placeholder (fill after moov size is known)
  const stcoBuf = new Uint8Array(4 + sampleCount * 4);
  const stcoView = new DataView(stcoBuf.buffer);
  stcoView.setUint32(0, sampleCount, false);

  function assembleMoov(chunkOffsets) {
    for (let i = 0; i < sampleCount; i++) {
      stcoView.setUint32(4 + i * 4, chunkOffsets[i], false);
    }
    const stco = fullBox("stco", 0, 0, stcoBuf);
    const stbl = box("stbl", stsd, stts, stss, stsc, stsz, stco);
    const minf = box("minf", vmhd, dinf, stbl);
    const mdia = box("mdia", mdhd, hdlr, minf);
    const trak = box("trak", tkhd, mdia);
    return box("moov", mvhd, trak);
  }

  // Compute moov size with dummy offsets
  const dummyOffsets = new Array(sampleCount).fill(0);
  const moovSize = assembleMoov(dummyOffsets).byteLength;

  const mdatPayloadStart = moovAtEnd
    ? ftyp.byteLength + 8
    : ftyp.byteLength + moovSize + 8;

  const offsets = new Array(sampleCount);
  let cur = mdatPayloadStart;
  for (let i = 0; i < sampleCount; i++) {
    offsets[i] = cur;
    cur += samples[i].data.byteLength;
  }
  const moov = assembleMoov(offsets);

  const mdatHeader = concat(u32(8 + totalMdatPayload), ascii("mdat"));
  const mdatParts = new Uint8Array(8 + totalMdatPayload);
  mdatParts.set(mdatHeader, 0);
  let mOff = 8;
  for (let i = 0; i < sampleCount; i++) {
    mdatParts.set(samples[i].data, mOff);
    mOff += samples[i].data.byteLength;
  }

  return moovAtEnd
    ? concat(ftyp, mdatParts, moov)
    : concat(ftyp, moov, mdatParts);
}
