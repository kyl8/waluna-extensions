import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW_BASE = (
	process.env.WALUNA_REPO_RAW_BASE ||
	"https://raw.githubusercontent.com/kyl8/waluna-extensions/main"
).replace(/\/+$/, "");

function safeRelative(baseDir, rawEntry) {
	const cleaned = String(rawEntry || "").replace(/^\.\//, "");
	const resolved = path.resolve(baseDir, cleaned);
	const rel = path.relative(baseDir, resolved);
	if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
		throw new Error(`Unsafe payload path "${rawEntry}" in ${baseDir}`);
	}
	return { resolved, posix: rel.split(path.sep).join("/") };
}

function sha256File(filePath) {
	return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function findIconUrl(id, manifestIconUrl) {
	for (const ext of ["jpg", "png", "webp", "jpeg"]) {
		const candidate = path.join(ROOT, "icons", `${id}.${ext}`);
		try {
			if (statSync(candidate).isFile()) {
				return `${RAW_BASE}/icons/${id}.${ext}`;
			}
		} catch {
			// continue
		}
	}
	return manifestIconUrl || null;
}

function collectExtraFiles(extDir, urlPrefix, skipSet) {
	const extras = [];
	const walk = (dir) => {
		for (const name of readdirSync(dir).sort()) {
			if (name === "cache" || name.endsWith(".log") || name.endsWith(".db")) {
				continue;
			}
			const full = path.join(dir, name);
			const st = statSync(full);
			if (st.isDirectory()) {
				walk(full);
			} else if (st.isFile()) {
				const rel = path.relative(extDir, full).split(path.sep).join("/");
				if (skipSet.has(rel)) continue;
				extras.push({
					path: rel,
					url: `${urlPrefix}/${rel.split("/").map(encodeURIComponent).join("/")}`,
					sha256: sha256File(full),
				});
			}
		}
	};
	walk(extDir);
	return extras;
}

function collectKind(folderName, kind) {
	const dir = path.join(ROOT, folderName);
	let entries = [];
	try {
		entries = readdirSync(dir);
	} catch {
		return [];
	}
	const items = [];
	const manifestName = kind === "plugin" ? "plugin.json" : "source.json";

	for (const entry of entries.sort()) {
		const extDir = path.join(dir, entry);
		if (!statSync(extDir).isDirectory()) continue;
		const manifestPath = path.join(extDir, manifestName);
		const manifest = JSON.parse(
			readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""),
		);

		for (const field of ["id", "name", "version"]) {
			if (typeof manifest[field] !== "string" || !manifest[field].trim()) {
				throw new Error(`Missing "${field}" in ${manifestPath}`);
			}
		}

		const payloadField =
			kind === "plugin" ? manifest.entry : manifest.file || manifest.entry;
		if (typeof payloadField !== "string" || !payloadField.trim()) {
			throw new Error(`Missing payload entry field in ${manifestPath}`);
		}

		const payload = safeRelative(extDir, payloadField);
		const hash = sha256File(payload.resolved);
		const urlPrefix = `${RAW_BASE}/${folderName}/${entry}`;
		const languages = Array.isArray(manifest.languages)
			? manifest.languages
			: Array.isArray(manifest.language)
				? manifest.language
				: [];

		const skipSet = new Set([manifestName, payload.posix]);
		const files = collectExtraFiles(extDir, urlPrefix, skipSet);

		items.push({
			id: manifest.id,
			kind,
			name: manifest.name,
			version: manifest.version,
			minWalunaVersion: manifest.minWalunaVersion || "0.1.10",
			platforms: Array.isArray(manifest.platforms)
				? manifest.platforms
				: ["desktop"],
			media: manifest.media || "both",
			languages,
			nsfw: Boolean(manifest.nsfw),
			description: manifest.description || "",
			author: manifest.author || "Waluna",
			iconUrl: findIconUrl(manifest.id, manifest.iconUrl),
			manifestUrl: `${urlPrefix}/${manifestName}`,
			payloadUrl: `${urlPrefix}/${payload.posix}`,
			sha256: hash,
			permissions: Array.isArray(manifest.permissions)
				? manifest.permissions
				: [],
			allow: manifest.allow || { domains: [], readPaths: [], writePaths: [] },
			unsafeFlags: Array.isArray(manifest.unsafeFlags)
				? manifest.unsafeFlags
				: [],
			...(files.length > 0 ? { files } : {}),
			...(kind === "source" && manifest.sourceType
				? { sourceType: manifest.sourceType }
				: {}),
		});
	}

	return items;
}

const items = [
	...collectKind("plugins", "plugin"),
	...collectKind("sources", "source"),
];

const seen = new Set();
for (const item of items) {
	const key = `${item.kind}:${item.id}`;
	if (seen.has(key)) throw new Error(`Duplicate extension entry: ${key}`);
	seen.add(key);
}

const catalog = {
	schemaVersion: 1,
	name: "Waluna Extensions",
	updatedAt: new Date().toISOString(),
	items,
};

const outPath = path.join(ROOT, "marketplace.json");
writeFileSync(outPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
console.log(`Wrote ${outPath} with ${items.length} item(s).`);
