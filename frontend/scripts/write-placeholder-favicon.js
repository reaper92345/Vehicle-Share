const fs = require("fs");
const path = require("path");

const width = 32;
const height = 32;
const pixels = Buffer.alloc(width * height * 4);

function setPixel(x, y, r, g, b, a = 255) {
  const i = (y * width + x) * 4;
  pixels[i] = b;
  pixels[i + 1] = g;
  pixels[i + 2] = r;
  pixels[i + 3] = a;
}

const bg = [0x2e, 0x6f, 0x3d];

for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const left = x < 4 ? 4 - x : 0;
    const right = x > 27 ? x - 27 : 0;
    const top = y < 4 ? 4 - y : 0;
    const bottom = y > 27 ? y - 27 : 0;
    const corner = Math.hypot(left || right, top || bottom);
    if (x < 1 || y < 1 || x > 30 || y > 30 || corner > 4) {
      setPixel(x, y, 0, 0, 0, 0);
    } else {
      setPixel(x, y, bg[0], bg[1], bg[2], 255);
    }
  }
}

for (let y = 7; y <= 24; y++) {
  for (let x = 9; x <= 22; x++) {
    const stem = x <= 12;
    const topBar = y <= 10;
    const midBar = y >= 14 && y <= 17 && x <= 19;
    const botBar = y >= 21;
    if (stem || topBar || midBar || botBar) {
      setPixel(x, y, 255, 255, 255, 255);
    }
  }
}

const xor = Buffer.alloc(width * height * 4);
const and = Buffer.alloc(height * 4);
for (let y = 0; y < height; y++) {
  const srcY = height - 1 - y;
  for (let x = 0; x < width; x++) {
    const si = (srcY * width + x) * 4;
    const di = (y * width + x) * 4;
    xor[di] = pixels[si];
    xor[di + 1] = pixels[si + 1];
    xor[di + 2] = pixels[si + 2];
    xor[di + 3] = pixels[si + 3];
    if (pixels[si + 3] < 128) {
      and[y * 4 + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
}

const dib = Buffer.alloc(40);
dib.writeUInt32LE(40, 0);
dib.writeInt32LE(width, 4);
dib.writeInt32LE(height * 2, 8);
dib.writeUInt16LE(1, 12);
dib.writeUInt16LE(32, 14);
dib.writeUInt32LE(xor.length + and.length, 20);

const image = Buffer.concat([dib, xor, and]);
const file = Buffer.alloc(6 + 16 + image.length);
file.writeUInt16LE(0, 0);
file.writeUInt16LE(1, 2);
file.writeUInt16LE(1, 4);
file.writeUInt8(width, 6);
file.writeUInt8(height, 7);
file.writeUInt16LE(1, 10);
file.writeUInt16LE(32, 12);
file.writeUInt32LE(image.length, 14);
file.writeUInt32LE(22, 18);
image.copy(file, 22);

const out = path.join(__dirname, "..", "public", "favicon.ico");
fs.writeFileSync(out, file);
console.log(`wrote ${out} (${file.length} bytes)`);
