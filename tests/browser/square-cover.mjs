// Квадратная обложка (альбом) в высокой рамке 2:3 показывается целиком,
// а не режется по бокам – в настоящем браузере, на настоящих файлах.
//
// Раньше все рамки обложек были 2:3 с object-fit: cover, и у квадратного
// альбома пропадала треть картинки с краёв. Теперь js/utils.js ставит
// картинке класс cover-square, если она квадратная, а рамка высокая.
// Вертикальный постер при этом остаётся как был.
//
// Там же – клик по обложке в окне отзыва открывает её на весь экран.
//
// Запуск: node tests/browser/square-cover.mjs
// В npm run check не входит (нужен настоящий браузер), но гоняется
// отдельным CI-джобом (npm run test:browser).

import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import http from "node:http";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const { chromium } = (() => {
  try {
    return require("playwright");
  } catch {
    return require(join(execFileSync("npm", ["root", "-g"]).toString().trim(), "playwright"));
  }
})();

const failures = [];
const ok = (cond, msg) => {
  console.log((cond ? "  ✓ " : "  ✗ ") + msg);
  if (!cond) failures.push(msg);
};

// Однотонный PNG нужного размера без сторонних библиотек.
function makePng(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const dir = mkdtempSync(join(tmpdir(), "tasteid-sqcover-"));
mkdirSync(join(dir, "covers"), { recursive: true });
writeFileSync(join(dir, "covers", "album.png"), makePng(300, 300, [40, 60, 160]));
writeFileSync(join(dir, "covers", "poster.png"), makePng(200, 300, [150, 40, 50]));
const Y = new Date().getFullYear();
writeFileSync(
  join(dir, "reviews.json"),
  JSON.stringify([
    {
      id: 1,
      title: "Альбом",
      type: "movie",
      status: "completed",
      grade: "etalon",
      cover: "/covers/album.png",
      date_end: `${Y}-03-01`,
    },
    {
      id: 2,
      title: "Постер",
      type: "movie",
      status: "completed",
      grade: "etalon",
      cover: "/covers/poster.png",
      date_end: `${Y}-03-02`,
    },
  ])
);
writeFileSync(join(dir, "site-settings.json"), JSON.stringify({ tagSet: "author" }));

const port = await new Promise((resolve) => {
  const probe = http.createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address();
    probe.close(() => resolve(free));
  });
});
const server = spawn("node", ["scripts/serve.js", dir, String(port)], {
  stdio: ["ignore", "pipe", "inherit"],
});
process.on("exit", () => server.kill());
await new Promise((done, fail) => {
  const timer = setTimeout(() => fail(new Error("сервер не поднялся")), 10000);
  server.stdout.on("data", (d) => String(d).includes("http") && (clearTimeout(timer), done()));
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const jsErrors = [];
page.on("pageerror", (e) => jsErrors.push(e.message));
await page.goto(`http://127.0.0.1:${port}/#/`, { waitUntil: "domcontentloaded" });
await page.click('.tab-btn[aria-controls="tab-reviews"]');
await page.waitForSelector("#tab-reviews .card-poster img", { timeout: 15000 });
await page.waitForFunction(
  () =>
    [...document.querySelectorAll("#tab-reviews .card-poster img")].every(
      (i) => i.complete && i.naturalWidth
    ),
  null,
  { timeout: 15000 }
);

console.log("Карточки в «Отзывах»");
const fit = (title) =>
  page.evaluate((t) => {
    const card = [...document.querySelectorAll("#tab-reviews .card")].find((c) =>
      c.textContent.includes(t)
    );
    const img = card.querySelector(".card-poster img");
    const box = img.getBoundingClientRect();
    return {
      cls: img.className,
      fit: getComputedStyle(img).objectFit,
      ratio: box.width / box.height,
    };
  }, title);
const album = await fit("Альбом");
const poster = await fit("Постер");
ok(album.cls.includes("cover-square"), "квадратная обложка помечена cover-square");
ok(album.fit === "contain", "квадратная обложка показана целиком (contain)");
ok(Math.abs(album.ratio - 2 / 3) < 0.02, `рамка альбома осталась 2:3 (${album.ratio.toFixed(2)})`);
ok(!poster.cls.includes("cover-square"), "вертикальный постер не тронут");
ok(poster.fit === "cover", "вертикальный постер по-прежнему заполняет рамку (cover)");

console.log("Окно отзыва");
await page.evaluate(() => {
  const card = [...document.querySelectorAll("#tab-reviews .card")].find((c) =>
    c.textContent.includes("Альбом")
  );
  card.click();
});
await page.waitForSelector(".review-modal-cover", { timeout: 10000 });
await page.waitForFunction(() => document.querySelector(".review-modal-cover")?.complete);
const modal = await page.$eval(".review-modal-cover", (img) => ({
  cls: img.className,
  fit: getComputedStyle(img).objectFit,
}));
ok(
  modal.cls.includes("cover-square") && modal.fit === "contain",
  "в окне отзыва альбом тоже целиком"
);

console.log("Обложка на весь экран");
await page.click(".review-modal-cover");
await page.waitForSelector("#image-lightbox-overlay:not(.hidden)", { timeout: 5000 });
const big = await page.$eval("#image-lightbox-img", (img) => img.getAttribute("src") || "");
ok(big.includes("album.png"), "клик по обложке открывает её на весь экран");
await page.keyboard.press("Escape");
await page.waitForSelector("#image-lightbox-overlay.hidden", { state: "attached", timeout: 5000 });
ok(
  !(await page.$eval(".review-modal-overlay", (el) => el.classList.contains("hidden"))),
  "Escape закрыл только просмотр, окно отзыва осталось"
);
await page.click(".review-modal-cover");
await page.waitForSelector("#image-lightbox-overlay:not(.hidden)");
await page.click("#image-lightbox-overlay");
ok(
  await page.$eval("#image-lightbox-overlay", (el) => el.classList.contains("hidden")),
  "клик по просмотру закрывает его"
);

ok(jsErrors.length === 0, "в консоли нет ошибок" + (jsErrors.length ? ": " + jsErrors[0] : ""));

await browser.close();
server.kill();
if (failures.length) {
  console.log(`\n${failures.length} проверок провалились.`);
  process.exit(1);
}
console.log("\nВсе проверки прошли.");
