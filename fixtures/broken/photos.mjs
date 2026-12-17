import { writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

// A photo copied into the site by hand instead of with add-photo.
export async function mutate(dir) {
  writeFileSync(join(dir, "src", "assets", "img", "by-hand.jpg"), await sharp({ create: { width: 60, height: 40, channels: 3, background: "#7799aa" } }).jpeg().toBuffer());
}
