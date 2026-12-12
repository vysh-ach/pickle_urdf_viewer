// three r160's toCreasedNormals for the normals tests. tests/normals/vendor/BufferGeometryUtils.js is a byte-for-byte
// copy of handoffs/p3-browser/vendor/BufferGeometryUtils.js (sha256 pinned below and checked here); it imports the
// bare specifier 'three', which node cannot resolve, so the copy is read as text, that one specifier is pointed at the
// vendored three r160 (tests/sensors/vendor/three.module.js) and the result is imported as a data: URL module.
// The file on disk is never modified.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const BGU_SHA256 = "9be041e96308775d00e2695cc607645b9a9b64fd7c0e759dd8f7c00a8d92becb";
const bguPath = fileURLToPath(new URL("./vendor/BufferGeometryUtils.js", import.meta.url));
const threeUrl = new URL("../sensors/vendor/three.module.js", import.meta.url);

const text = readFileSync(bguPath, "utf8");
const sha = createHash("sha256").update(readFileSync(bguPath)).digest("hex");
if (sha !== BGU_SHA256) throw new Error(`vendored BufferGeometryUtils.js sha256 ${sha}, expected ${BGU_SHA256}`);
const marker = "} from 'three';";
if (text.split(marker).length !== 2) throw new Error("expected exactly one import from 'three'");
const mapped = text.replace(marker, `} from ${JSON.stringify(threeUrl.href)};`);

export const THREE = await import(threeUrl.href);
export const { toCreasedNormals } = await import("data:text/javascript;base64," + Buffer.from(mapped).toString("base64"));
