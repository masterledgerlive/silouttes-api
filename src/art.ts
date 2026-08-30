import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DATA_URL = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/;

function extFor(mime: string): string {
  const sub = mime.split("/")[1] || "png";
  if (sub === "jpeg") return "jpg";
  if (sub === "svg+xml") return "svg";
  return sub.replace(/[^a-z0-9]/gi, "") || "bin";
}

export function persistDataUrlImage(
  img: unknown,
  opts: { dataDir: string; publicAppUrl: string },
): string | undefined {
  if (typeof img !== "string" || !img) return typeof img === "string" ? img : undefined;
  if (!img.startsWith("data:")) return img;
  const m = DATA_URL.exec(img.replace(/\s+/g, ""));
  if (!m) return img;
  const ext = extFor(m[1]);
  const filename = `${crypto.randomUUID()}.${ext}`;
  const dir = path.join(opts.dataDir, "art");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), Buffer.from(m[2], "base64"));
  return `${opts.publicAppUrl.replace(/\/$/, "")}/art/${filename}`;
}
