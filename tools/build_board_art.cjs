// REQ: board_artwork - build-time split of the attached piece sheet into
// one image per piece. The sheet (row 0 white, row 1 black; columns rook,
// knight, bishop, queen, king, pawn) is decoded with only node:zlib, each
// cell is trimmed to its opaque bounds, hidden background color noise in
// fully transparent pixels is cleared, and the cell is re-encoded as PNG.
// The board source is copied in the same way. When no sheet is found the
// already built pieces are kept, so offline rebuilds stay green; when the
// pieces are missing too the build fails clearly instead of shipping glyphs
// silently.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const BOARD_FILE = path.join(ROOT, "public", "images", "board.png");
const SHEET_FILE = path.join(ROOT, "public", "images", "pieces-sheet.png");
const PIECES_DIR = path.join(ROOT, "public", "images", "pieces");

const TYPES = ["rook", "knight", "bishop", "queen", "king", "pawn"];
const COLORS = ["white", "black"];

function attachmentCandidates(pattern) {
  const dir = path.join(ROOT, ".trumpet", "attachments");
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => pattern.test(name))
      .map((name) => path.join(dir, name))
      .sort();
  } catch {
    return [];
  }
}

function ensureFile(target, attachments) {
  if (fs.existsSync(target)) return target;
  for (const source of attachments) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    console.log(`board_artwork: copied ${path.basename(source)} to ${path.relative(ROOT, target)}`);
    return target;
  }
  return null;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

// REQ: board_artwork - minimal PNG reader: 8-bit non-interlaced truecolor
// with or without alpha, the shapes the attached artwork uses.
function decodePng(file) {
  const png = fs.readFileSync(file);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (colorType !== 2 && colorType !== 6) {
    throw new Error(`${file}: unsupported color type ${colorType}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  let cursor = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[cursor++];
    const row = raw.subarray(cursor, cursor + stride);
    cursor += stride;
    const current = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? current[i - channels] : 0;
      const up = previous[i];
      const upperLeft = i >= channels ? previous[i - channels] : 0;
      let value = row[i];
      if (filter === 1) value = (value + left) & 0xff;
      else if (filter === 2) value = (value + up) & 0xff;
      else if (filter === 3) value = (value + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upperLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upperLeft);
        value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upperLeft)) & 0xff;
      }
      current[i] = value;
    }
    for (let x = 0; x < width; x++) {
      const from = x * channels;
      const to = (y * width + x) * 4;
      pixels[to] = current[from];
      pixels[to + 1] = current[from + 1];
      pixels[to + 2] = current[from + 2];
      pixels[to + 3] = channels === 4 ? current[from + 3] : 0xff;
    }
    previous = current;
  }
  return { width, height, pixels };
}

// REQ: board_artwork - trims a cell to its visible bounds and clears the
// hidden RGB noise the sheet keeps in fully transparent pixels, which
// would otherwise fringe the scaled pieces.
function cleanCell(image, left, top, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = image.pixels[((top + y) * image.width + left + x) * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { left, top, width, height };
  const pad = 6;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  return { left: left + minX, top: top + minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function encodePng(image, left, top, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const from = ((top + y) * image.width + left + x) * 4;
      const to = y * (stride + 1) + 1 + x * 4;
      raw[to] = image.pixels[from];
      raw[to + 1] = image.pixels[from + 1];
      raw[to + 2] = image.pixels[from + 2];
      raw[to + 3] = image.pixels[from + 3];
      // REQ: board_artwork - background cleanup: fully transparent pixels
      // carry no color, so scaling never bleeds the old backdrop in.
      if (raw[to + 3] === 0) {
        raw[to] = 0;
        raw[to + 1] = 0;
        raw[to + 2] = 0;
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function pieceName(colorIndex, typeIndex) {
  return `${COLORS[colorIndex]}-${TYPES[typeIndex]}.png`;
}

// REQ: board_artwork - the sheet pieces are not on an even grid, so the
// columns split at the empty gaps between pieces (no visible pixel in any
// row) instead of at even widths; an even split would cut into neighbors
// and bake their slivers into the piece. Expects one interior gap per
// piece boundary and fails clearly otherwise.
function columnSplits(image) {
  const emptyRuns = [];
  let start = -1;
  for (let x = 0; x <= image.width; x++) {
    let seen = false;
    for (let y = 0; y < image.height && x < image.width; y++) {
      if (image.pixels[(y * image.width + x) * 4 + 3] > 8) {
        seen = true;
        break;
      }
    }
    if (!seen && x < image.width) {
      if (start < 0) start = x;
    } else if (start >= 0) {
      emptyRuns.push([start, x - 1]);
      start = -1;
    }
  }
  const interior = emptyRuns.filter(([from, to]) => from > 0 && to < image.width - 1);
  if (interior.length !== TYPES.length - 1) {
    throw new Error(`board_artwork: sheet needs ${TYPES.length - 1} gaps, found ${interior.length}`);
  }
  const edges = [0];
  for (const [from, to] of interior) edges.push(Math.floor((from + to) / 2) + 1);
  edges.push(image.width);
  return edges;
}

function main() {
  ensureFile(BOARD_FILE, attachmentCandidates(/1000045865\.png$/));
  const sheet =
    ensureFile(SHEET_FILE, attachmentCandidates(/1000045864\.png$|231c8210814da5e39a61a9b1\.png$/));
  const expected = COLORS.flatMap((_, color) => TYPES.map((__, type) => pieceName(color, type)));
  if (sheet === null) {
    const missing = expected.filter((name) => !fs.existsSync(path.join(PIECES_DIR, name)));
    if (missing.length === 0) {
      console.log("board_artwork: no sheet found, keeping built pieces");
      return 0;
    }
    console.error(`board_artwork: no piece sheet found, missing: ${missing.join(", ")}`);
    return 1;
  }
  const image = decodePng(sheet);
  if (image.height % COLORS.length !== 0) {
    console.error(`board_artwork: sheet ${image.width}x${image.height} does not split into ${COLORS.length} rows`);
    return 1;
  }
  const cellHeight = image.height / COLORS.length;
  let edges;
  try {
    edges = columnSplits(image);
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  fs.mkdirSync(PIECES_DIR, { recursive: true });
  for (let color = 0; color < COLORS.length; color++) {
    for (let type = 0; type < TYPES.length; type++) {
      const left = edges[type];
      const box = cleanCell(image, left, color * cellHeight, edges[type + 1] - left, cellHeight);
      const out = path.join(PIECES_DIR, pieceName(color, type));
      fs.writeFileSync(out, encodePng(image, box.left, box.top, box.width, box.height));
    }
  }
  console.log(`board_artwork: split ${image.width}x${image.height} into ${expected.length} pieces`);
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = { main, decodePng, encodePng, cleanCell, columnSplits };
