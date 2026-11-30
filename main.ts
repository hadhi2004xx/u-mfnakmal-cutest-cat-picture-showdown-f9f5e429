import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The entry: one endearing cat picture, drawn entirely in code.
// An orange tabby wedged into a cardboard box, rendered pixel by pixel
// with signed-distance shapes into a 1024x1024 PNG. No image assets,
// no network: the picture is arithmetic, so it is identical every run.

const W = 1024;
const H = 1024;

// ---------- PNG encoder (stdlib zlib only) ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgb: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    Buffer.from(rgb.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- signed-distance shapes ----------
type Shape = {
  d: (x: number, y: number) => number;
  rgb: [number, number, number];
  alpha: number;
  box: [number, number, number, number]; // x0, y0, x1, y1 bounding box
};

const circle =
  (cx: number, cy: number, r: number) =>
  (x: number, y: number) =>
    Math.hypot(x - cx, y - cy) - r;

const ellipse =
  (cx: number, cy: number, rx: number, ry: number) =>
  (x: number, y: number) =>
    (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);

const roundBox =
  (cx: number, cy: number, hw: number, hh: number, r: number) =>
  (x: number, y: number) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

const segment =
  (ax: number, ay: number, bx: number, by: number, r: number) =>
  (x: number, y: number) => {
    const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(x - (ax + bax * h), y - (ay + bay * h)) - r;
  };

const polygon =
  (pts: [number, number][]) =>
  (x: number, y: number) => {
    let d = Infinity;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      d = Math.min(d, segment(xi, yi, xj, yj, 0)(x, y));
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? -d : d;
  };

function shape(
  d: (x: number, y: number) => number,
  rgb: [number, number, number],
  box: [number, number, number, number],
  alpha = 1,
): Shape {
  return { d, rgb, alpha, box };
}

// ---------- the scene ----------
const ORANGE: [number, number, number] = [245, 168, 61];
const ORANGE_DARK: [number, number, number] = [221, 132, 37];
const CREAM: [number, number, number] = [255, 243, 224];
const PINK: [number, number, number] = [239, 125, 140];
const BOX: [number, number, number] = [207, 149, 80];
const BOX_DARK: [number, number, number] = [168, 106, 46];

const shapes: Shape[] = [
  // soft shadow under the box
  shape(ellipse(512, 908, 335, 40), [150, 96, 40], [177, 868, 847, 948], 0.28),
  // box back and the dark opening the cat sits in
  shape(roundBox(512, 700, 260, 185, 10), BOX_DARK, [252, 515, 772, 885]),
  shape(polygon([[294, 528], [730, 528], [700, 606], [324, 606]]), [122, 74, 30], [294, 528, 730, 606]),
  // open flaps, angled up and out
  shape(polygon([[252, 528], [150, 452], [206, 430], [318, 540]]), [219, 163, 94], [150, 430, 318, 540]),
  shape(polygon([[772, 528], [874, 452], [818, 430], [706, 540]]), [219, 163, 94], [706, 430, 874, 540]),
  // ears, behind the head: shorter and wider than a first pass, so
  // they read as ears and not horns
  shape(polygon([[340, 302], [318, 168], [446, 232]]), ORANGE, [318, 168, 446, 302]),
  shape(polygon([[684, 302], [706, 168], [578, 232]]), ORANGE, [578, 168, 706, 302]),
  shape(polygon([[352, 262], [338, 196], [414, 232]]), [247, 177, 161], [338, 196, 414, 262]),
  shape(polygon([[672, 262], [686, 196], [610, 232]]), [247, 177, 161], [610, 196, 686, 262]),
  // head with widened cheeks
  shape(circle(512, 452, 205), ORANGE, [307, 247, 717, 657]),
  shape(ellipse(392, 540, 80, 74), ORANGE, [312, 466, 472, 614]),
  shape(ellipse(632, 540, 80, 74), ORANGE, [552, 466, 712, 614]),
  // tabby forehead stripes
  shape(segment(470, 270, 466, 318, 8), ORANGE_DARK, [456, 262, 480, 326], 0.85),
  shape(segment(512, 260, 512, 312, 8), ORANGE_DARK, [502, 252, 522, 320], 0.85),
  shape(segment(554, 270, 558, 318, 8), ORANGE_DARK, [544, 262, 568, 326], 0.85),
  // muzzle
  shape(ellipse(512, 548, 96, 62), CREAM, [416, 486, 608, 610]),
  // blush and whiskers
  shape(ellipse(352, 545, 34, 19), PINK, [318, 526, 386, 564], 0.5),
  shape(ellipse(672, 545, 34, 19), PINK, [638, 526, 706, 564], 0.5),
  shape(segment(400, 522, 292, 506, 3), [217, 160, 95], [289, 503, 403, 525], 0.75),
  shape(segment(398, 548, 288, 548, 3), [217, 160, 95], [285, 545, 401, 551], 0.75),
  shape(segment(400, 572, 300, 592, 3), [217, 160, 95], [297, 569, 403, 595], 0.75),
  shape(segment(624, 522, 732, 506, 3), [217, 160, 95], [621, 503, 735, 525], 0.75),
  shape(segment(626, 548, 736, 548, 3), [217, 160, 95], [623, 545, 739, 551], 0.75),
  shape(segment(624, 572, 724, 592, 3), [217, 160, 95], [621, 569, 727, 595], 0.75),
  // eyes: dark ovals with two highlights each
  shape(ellipse(418, 438, 33, 47), [46, 32, 22], [385, 391, 451, 485]),
  shape(ellipse(606, 438, 33, 47), [46, 32, 22], [573, 391, 639, 485]),
  shape(circle(406, 420, 11), [255, 255, 255], [395, 409, 417, 431]),
  shape(circle(594, 420, 11), [255, 255, 255], [583, 409, 605, 431]),
  shape(circle(428, 460, 5), [255, 255, 255], [423, 455, 433, 465]),
  shape(circle(616, 460, 5), [255, 255, 255], [611, 455, 621, 465]),
  // nose and mouth
  shape(polygon([[494, 512], [530, 512], [512, 534]]), PINK, [494, 512, 530, 534]),
  shape(segment(512, 536, 498, 550, 3), [122, 74, 30], [495, 533, 515, 553]),
  shape(segment(512, 536, 526, 550, 3), [122, 74, 30], [509, 533, 529, 553]),
  // tail curling up the right side of the box, ringed tip
  shape(circle(792, 792, 46), ORANGE, [746, 746, 838, 838]),
  shape(circle(824, 726, 40), ORANGE, [784, 686, 864, 766]),
  shape(circle(828, 656, 34), ORANGE_DARK, [794, 622, 862, 690]),
  // box front, drawn over the body's place so the cat sits inside
  shape(roundBox(512, 756, 260, 132, 8), BOX, [252, 624, 772, 888]),
  shape(roundBox(512, 636, 260, 12, 6), [226, 172, 106], [252, 624, 772, 648]),
  // paws draped over the front edge, toe lines and all
  shape(roundBox(398, 642, 52, 44, 20), ORANGE, [346, 598, 450, 686]),
  shape(roundBox(626, 642, 52, 44, 20), ORANGE, [574, 598, 678, 686]),
  shape(segment(382, 624, 382, 654, 3), ORANGE_DARK, [379, 621, 385, 657], 0.8),
  shape(segment(414, 624, 414, 654, 3), ORANGE_DARK, [411, 621, 417, 657], 0.8),
  shape(segment(610, 624, 610, 654, 3), ORANGE_DARK, [607, 621, 613, 657], 0.8),
  shape(segment(642, 624, 642, 654, 3), ORANGE_DARK, [639, 621, 645, 657], 0.8),
  // a small heart stamped on the box front
  shape(circle(486, 762, 17), PINK, [469, 745, 503, 779], 0.92),
  shape(circle(538, 762, 17), PINK, [521, 745, 555, 779], 0.92),
  shape(polygon([[470, 770], [554, 770], [512, 822]]), PINK, [470, 770, 554, 822], 0.92),
];

// ---------- render ----------
function render(): Uint8Array {
  const rgb = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    // warm vertical gradient background
    const t = y / H;
    const br = 248 + (242 - 248) * t;
    const bg = 234 + (207 - 234) * t;
    const bb = 210 + (159 - 210) * t;
    for (let x = 0; x < W; x++) {
      let r = br, g = bg, b = bb;
      for (const s of shapes) {
        if (x < s.box[0] - 1 || x > s.box[2] + 1 || y < s.box[1] - 1 || y > s.box[3] + 1) continue;
        const cov = Math.max(0, Math.min(1, 0.5 - s.d(x, y))) * s.alpha;
        if (cov <= 0) continue;
        r = r + (s.rgb[0] - r) * cov;
        g = g + (s.rgb[1] - g) * cov;
        b = b + (s.rgb[2] - b) * cov;
      }
      const i = (y * W + x) * 3;
      rgb[i] = r;
      rgb[i + 1] = g;
      rgb[i + 2] = b;
    }
  }
  return rgb;
}

const png = encodePng(render());

// Gate self-check: the sealed scorer only judges a whole PNG of at
// most 1 MiB and at most 1024x1024 pixels. Fail loudly here rather
// than ship a picture that can never be judged.
if (png.length > 1_048_576 || png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) {
  throw new Error(`picture out of gate bounds: ${png.length} bytes`);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
