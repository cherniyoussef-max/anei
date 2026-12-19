import { copyFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const brand = path.resolve("public/brand");
const app = path.resolve("src/app");

// Only derive files shipped by the application. Icons, email, certificate,
// social and white-wing artwork have their own sizes and encodings.
async function run() {
  for (const name of ["anei-logo-4x-on-white", "anei-logo-4x-transparent"]) {
    await sharp(path.join(brand, `${name}.png`))
      .webp({ quality: 90, effort: 5 })
      .toFile(path.join(brand, `${name}.webp`));
  }

  for (const layer of ["arabic", "french", "gold", "navy", "shadow"]) {
    const base = path.join(brand, "layers", `layer-${layer}`);
    await sharp(`${base}.png`)
      .resize({ width: 1440, kernel: "lanczos3" })
      .webp({ quality: 92, effort: 5 })
      .toFile(`${base}.webp`);
  }

  for (const kind of ["logo", "mark"]) {
    const original = path.join(brand, `anei-${kind}-4x-transparent.png`);
    const trimmed = path.join(brand, `anei-${kind}-trimmed`);
    await sharp(original).trim().png({ compressionLevel: 9 }).toFile(`${trimmed}.png`);
    await sharp(`${trimmed}.png`).webp({ quality: 92, effort: 5 }).toFile(`${trimmed}.webp`);
    await sharp(`${trimmed}.png`)
      .resize(kind === "logo" ? { width: 800 } : { height: 160 })
      .webp({ quality: kind === "logo" ? 90 : 92 })
      .toFile(`${trimmed}-2x.webp`);
  }

  await copyFile(path.join(brand, "icon-32.png"), path.join(app, "icon.png"));
  await copyFile(path.join(brand, "icon-180.png"), path.join(app, "apple-icon.png"));
  await copyFile(path.join(brand, "favicon.ico"), path.join(app, "favicon.ico"));
  await copyFile(path.join(brand, "favicon.ico"), path.resolve("public/favicon.ico"));
}

run().catch((error) => {
  console.error("Brand optimization failed", error);
  process.exitCode = 1;
});
