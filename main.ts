// News image for Thursday 3 December 2026.
// Draws a 1024x1024 PNG news-summary front page with a hand-written 5x7
// bitmap font and a minimal PNG encoder. Stdlib only, no network,
// deterministic: the same bytes on every run.
import { deflateSync } from "node:zlib";
import * as fs from "node:fs";
import * as path from "node:path";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- PNG ----
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePNG(rgb: Uint8Array, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------ canvas -----
type RGB = [number, number, number];

class Canvas {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 3);
    this.fillRect(0, 0, w, h, bg);
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }
  fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c);
  }
  fillCircle(cx: number, cy: number, r: number, c: RGB): void {
    for (let yy = cy - r; yy <= cy + r; yy++)
      for (let xx = cx - r; xx <= cx + r; xx++) {
        if ((xx - cx) * (xx - cx) + (yy - cy) * (yy - cy) <= r * r)
          this.set(xx, yy, c);
      }
  }
  ring(cx: number, cy: number, r: number, t: number, c: RGB): void {
    for (let yy = cy - r - t; yy <= cy + r + t; yy++)
      for (let xx = cx - r - t; xx <= cx + r + t; xx++) {
        const d = Math.sqrt((xx - cx) * (xx - cx) + (yy - cy) * (yy - cy));
        if (d >= r - t / 2 && d <= r + t / 2) this.set(xx, yy, c);
      }
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.set(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
    }
  }
  // Thick line: draw a filled rect along the segment for short strokes.
  thickLine(x0: number, y0: number, x1: number, y1: number, t: number, c: RGB): void {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      this.fillRect(x - Math.floor(t / 2), y - Math.floor(t / 2), t, t, c);
    }
  }
  triangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
    const minX = Math.min(x0, x1, x2);
    const maxX = Math.max(x0, x1, x2);
    const minY = Math.min(y0, y1, y2);
    const maxY = Math.max(y0, y1, y2);
    const d = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (d === 0) return;
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const a = ((x1 - x) * (y2 - y) - (y1 - y) * (x2 - x)) / d;
        const b = ((x2 - x) * (y0 - y) - (y2 - y) * (x0 - x)) / d;
        const g = 1 - a - b;
        if (a >= 0 && b >= 0 && g >= 0) this.set(x, y, c);
      }
  }
}

// -------------------------------------------------------------- font -----
// 5x7 bitmap font. Each glyph is 7 rows; each row is a 5-bit number.
const FONT: Record<string, number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  "3": [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  ".": [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ",": [0x00, 0x00, 0x00, 0x00, 0x0c, 0x04, 0x08],
  ":": [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  ";": [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x04, 0x08],
  "-": [0x00, 0x00, 0x00, 0x0e, 0x00, 0x00, 0x00],
  "'": [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  "(": [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ")": [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  "/": [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  "&": [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  "%": [0x19, 0x1a, 0x02, 0x04, 0x08, 0x0b, 0x13],
  "+": [0x00, 0x04, 0x04, 0x0e, 0x04, 0x04, 0x00],
  "=": [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  "!": [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  "?": [0x0e, 0x11, 0x01, 0x06, 0x04, 0x00, 0x04],
  $: [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '"': [0x0a, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00],
  "*": [0x00, 0x04, 0x15, 0x0e, 0x15, 0x04, 0x00],
  "<": [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  ">": [0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08],
  " ": [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
};

function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale;
}

function drawText(cv: Canvas, x: number, y: number, s: string, scale: number, c: RGB): void {
  let cx = x;
  for (const ch of s.toUpperCase()) {
    const g = FONT[ch] ?? FONT["?"];
    for (let r = 0; r < 7; r++) {
      const row = g[r];
      for (let col = 0; col < 5; col++) {
        if (row & (1 << (4 - col))) {
          cv.fillRect(cx + col * scale, y + r * scale, scale, scale, c);
        }
      }
    }
    cx += 6 * scale;
  }
}

function wrapText(s: string, maxWidth: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(t, scale) <= maxWidth) {
      cur = t;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function centerText(cv: Canvas, y: number, s: string, scale: number, c: RGB): void {
  drawText(cv, Math.round((W - textWidth(s, scale)) / 2), y, s, scale, c);
}

// ------------------------------------------------------------- palette ---
const NAVY: RGB = [13, 27, 46];
const NAVY2: RGB = [18, 38, 62];
const PANEL: RGB = [23, 48, 76];
const PANEL2: RGB = [28, 58, 90];
const WHITE: RGB = [240, 244, 248];
const MUTED: RGB = [176, 196, 214];
const GOLD: RGB = [232, 184, 64];
const RED: RGB = [214, 72, 72];
const BLUE: RGB = [84, 160, 232];
const TEAL: RGB = [64, 200, 184];
const PURPLE: RGB = [176, 128, 232];
const ORANGE: RGB = [240, 140, 64];
const GREEN: RGB = [96, 200, 120];

// -------------------------------------------------------------- icons ----
function iconTrain(cv: Canvas, x: number, y: number, s: number): void {
  // armoured train front, red body, gold trim
  cv.fillRect(x, y + 8 * s, 30 * s, 16 * s, RED);
  cv.fillRect(x + 3 * s, y, 24 * s, 10 * s, RED);
  cv.fillRect(x + 5 * s, y + 11 * s, 7 * s, 6 * s, [255, 240, 190]);
  cv.fillRect(x + 18 * s, y + 11 * s, 7 * s, 6 * s, [255, 240, 190]);
  cv.fillRect(x + 2 * s, y + 24 * s, 26 * s, 2 * s, GOLD);
  cv.fillCircle(x + 8 * s, y + 28 * s, 3 * s, [30, 30, 30]);
  cv.fillCircle(x + 22 * s, y + 28 * s, 3 * s, [30, 30, 30]);
  cv.fillRect(x - 2 * s, y + 31 * s, 34 * s, 2 * s, MUTED);
}

function iconFlags(cv: Canvas, x: number, y: number, s: number): void {
  // two flags on poles, crossed: Ukraine blue/yellow, US stars/stripes
  cv.thickLine(x + 6 * s, y + 2 * s, x + 2 * s, y + 30 * s, 2 * s, MUTED);
  cv.thickLine(x + 24 * s, y + 2 * s, x + 28 * s, y + 30 * s, 2 * s, MUTED);
  cv.fillRect(x + 6 * s, y + 2 * s, 14 * s, 5 * s, [0, 91, 187]);
  cv.fillRect(x + 6 * s, y + 7 * s, 14 * s, 5 * s, [255, 213, 0]);
  cv.fillRect(x + 10 * s, y + 2 * s, 14 * s, 10 * s, [178, 34, 52]);
  cv.fillRect(x + 10 * s, y + 2 * s, 6 * s, 5 * s, [60, 59, 110]);
  for (let i = 0; i < 3; i++)
    cv.fillRect(x + 10 * s, y + (7 + i * 2) * s, 14 * s, 1 * s, WHITE);
  cv.fillRect(x + 2 * s, y + 30 * s, 26 * s, 2 * s, GOLD);
}

function iconQuake(cv: Canvas, x: number, y: number, s: number): void {
  // wave + cracked ground + big 7.5
  cv.thickLine(x, y + 8 * s, x + 8 * s, y + 4 * s, 2 * s, TEAL);
  cv.thickLine(x + 8 * s, y + 4 * s, x + 16 * s, y + 8 * s, 2 * s, TEAL);
  cv.thickLine(x + 16 * s, y + 8 * s, x + 24 * s, y + 4 * s, 2 * s, TEAL);
  cv.thickLine(x + 24 * s, y + 4 * s, x + 30 * s, y + 8 * s, 2 * s, TEAL);
  cv.thickLine(x + 2 * s, y + 14 * s, x + 10 * s, y + 20 * s, 2 * s, ORANGE);
  cv.thickLine(x + 10 * s, y + 20 * s, x + 6 * s, y + 26 * s, 2 * s, ORANGE);
  cv.thickLine(x + 10 * s, y + 20 * s, x + 18 * s, y + 28 * s, 2 * s, ORANGE);
  cv.fillRect(x + 18 * s, y + 16 * s, 12 * s, 2 * s, MUTED);
  cv.fillRect(x + 18 * s, y + 26 * s, 12 * s, 2 * s, MUTED);
}

function iconDome(cv: Canvas, x: number, y: number, s: number): void {
  // capitol dome + columns
  cv.fillRect(x + 13 * s, y, 4 * s, 4 * s, WHITE);
  cv.fillCircle(x + 15 * s, y + 10 * s, 8 * s, WHITE);
  cv.fillRect(x + 4 * s, y + 10 * s, 22 * s, 3 * s, WHITE);
  for (let i = 0; i < 5; i++)
    cv.fillRect(x + (5 + i * 5) * s, y + 13 * s, 2 * s, 12 * s, WHITE);
  cv.fillRect(x + 2 * s, y + 25 * s, 26 * s, 3 * s, PURPLE);
  cv.fillRect(x + 24 * s, y + 28 * s, 6 * s, 4 * s, GOLD);
}

function iconBulldozer(cv: Canvas, x: number, y: number, s: number): void {
  // house being levelled: cracked house + dozer blade
  cv.fillRect(x + 2 * s, y + 12 * s, 14 * s, 12 * s, [232, 200, 150]);
  cv.triangle(x, y + 12 * s, x + 9 * s, y + 4 * s, x + 18 * s, y + 12 * s, RED);
  cv.thickLine(x + 9 * s, y + 6 * s, x + 12 * s, y + 12 * s, 2 * s, [60, 40, 20]);
  cv.thickLine(x + 12 * s, y + 12 * s, x + 9 * s, y + 18 * s, 2 * s, [60, 40, 20]);
  cv.fillRect(x + 20 * s, y + 16 * s, 10 * s, 8 * s, ORANGE);
  cv.fillCircle(x + 22 * s, y + 26 * s, 3 * s, [30, 30, 30]);
  cv.fillCircle(x + 28 * s, y + 26 * s, 3 * s, [30, 30, 30]);
  cv.fillRect(x + 18 * s, y + 30 * s, 14 * s, 2 * s, MUTED);
}

function iconRocket(cv: Canvas, x: number, y: number, s: number): void {
  // rocket + orbit ring + star
  cv.triangle(x + 12 * s, y, x + 8 * s, y + 10 * s, x + 16 * s, y + 10 * s, WHITE);
  cv.fillRect(x + 8 * s, y + 10 * s, 8 * s, 12 * s, WHITE);
  cv.fillRect(x + 10 * s, y + 12 * s, 4 * s, 5 * s, BLUE);
  cv.triangle(x + 8 * s, y + 16 * s, x + 4 * s, y + 24 * s, x + 8 * s, y + 22 * s, RED);
  cv.triangle(x + 16 * s, y + 16 * s, x + 20 * s, y + 24 * s, x + 16 * s, y + 22 * s, RED);
  cv.triangle(x + 10 * s, y + 22 * s, x + 14 * s, y + 22 * s, x + 12 * s, y + 30 * s, GOLD);
  cv.ring(x + 15 * s, y + 15 * s, 14 * s, 1 * s, GREEN);
  cv.fillCircle(x + 27 * s, y + 4 * s, 2 * s, GOLD);
}

// ------------------------------------------------------------- stories ----
interface Story {
  kicker: string;
  headline: string;
  body: string;
  accent: RGB;
  icon: (cv: Canvas, x: number, y: number, s: number) => void;
}

const STORIES: Story[] = [
  {
    kicker: "ASIA  /  DIPLOMACY",
    headline: "KIM IN BEIJING",
    body: "Kim Jong Un arrives by armoured train for his first state visit to China in 15 years.",
    accent: RED,
    icon: iconTrain,
  },
  {
    kicker: "EUROPE  /  UKRAINE WAR",
    headline: "PUTIN MEETS TRUMP ENVOYS",
    body: "Putin holds five hours of talks in Moscow with Trump's envoys over outlines for a peace deal.",
    accent: BLUE,
    icon: iconFlags,
  },
  {
    kicker: "AMERICAS  /  NATURE",
    headline: "ALASKA QUAKE 7.5",
    body: "A magnitude 7.5 earthquake strikes near the Aleutian Islands and a tsunami warning is issued.",
    accent: TEAL,
    icon: iconQuake,
  },
  {
    kicker: "USA  /  POLITICS",
    headline: "EPSTEIN FILES VOTE",
    body: "The US House votes 419-4 to force publication of more Epstein files; a judge approves a $35m settlement.",
    accent: PURPLE,
    icon: iconDome,
  },
  {
    kicker: "MIDDLE EAST  /  WEST BANK",
    headline: "ISRAEL RAZES SIX SETTLER OUTPOSTS",
    body: "Israeli troops demolish six settler outposts in a rare large-scale crackdown on settler violence.",
    accent: ORANGE,
    icon: iconBulldozer,
  },
  {
    kicker: "EUROPE  /  DEFENCE",
    headline: "GERMANY'S SPACE SHIELD",
    body: "Berlin plans a EUR 6.7bn space defence package to boost the armed forces' capabilities in orbit.",
    accent: GREEN,
    icon: iconRocket,
  },
];

// -------------------------------------------------------------- render ----
function render(): Buffer {
  const cv = new Canvas(W, H, NAVY);

  // ---- header band ----
  cv.fillRect(0, 0, W, 148, NAVY2);
  cv.fillRect(0, 148, W, 4, GOLD);
  centerText(cv, 22, "THE WORLD IN ONE DAY", 5, WHITE);
  centerText(cv, 78, "THURSDAY 3 DECEMBER 2026", 4, GOLD);
  centerText(cv, 122, "SIX STORIES THAT DEFINED THE DAY", 2, MUTED);

  // ---- story grid: 2 cols x 3 rows ----
  const gx = 16;
  const gy = 168;
  const pw = 488;
  const ph = 236;
  const gap = 16;
  STORIES.forEach((st, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = gx + col * (pw + gap);
    const y = gy + row * (ph + gap);
    cv.fillRect(x, y, pw, ph, PANEL);
    cv.fillRect(x, y, pw, 6, st.accent);
    // icon box
    cv.fillRect(x + 16, y + 26, 96, 96, PANEL2);
    st.icon(cv, x + 16 + 16, y + 26 + 16, 2);
    // kicker
    drawText(cv, x + 128, y + 24, st.kicker, 2, st.accent);
    // headline (wrapped, scale 3)
    const headLines = wrapText(st.headline, pw - 128 - 16, 3);
    headLines.forEach((ln, li) =>
      drawText(cv, x + 128, y + 52 + li * 26, ln, 3, WHITE),
    );
    // body (wrapped, scale 2)
    const bodyLines = wrapText(st.body, pw - 32, 2);
    const bodyY = y + 140;
    bodyLines.slice(0, 3).forEach((ln, li) =>
      drawText(cv, x + 16, bodyY + li * 18, ln, 2, MUTED),
    );
    if (bodyLines.length > 3 || headLines.length > 2) {
      // overflow guard: should never happen with these strings
      throw new Error(`text overflow in story ${i + 1}`);
    }
  });

  // ---- footer ticker ----
  const fy = gy + 3 * ph + 2 * gap + 8; // 920
  cv.fillRect(0, fy, W, 4, GOLD);
  cv.fillRect(0, fy + 4, W, H - fy - 4, NAVY2);
  centerText(
    cv,
    fy + 22,
    "ALSO TODAY: 6.8 QUAKE SHAKES MEXICO - TRUMP CLEARS SYRIA FOR US MILITARY AID",
    2,
    WHITE,
  );
  centerText(
    cv,
    fy + 48,
    "BRENT CRUDE ABOVE $96 - INDIA PASSES DELIMITATION BILL - NVIDIA CEO ON THE HILL",
    2,
    MUTED,
  );

  return encodePNG(cv.px, W, H);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  fs.mkdirSync(outDir, { recursive: true });
  const png = render();
  fs.writeFileSync(path.join(outDir, "entry.png"), png);
}

main();
