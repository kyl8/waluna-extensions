import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW_BASE = (
	process.env.WALUNA_REPO_RAW_BASE ||
	"https://raw.githubusercontent.com/kyl8/waluna-extensions/main"
).replace(/\/+$/, "");

const COSMETICS_DIR = path.join(ROOT, "cosmetics");
const CONFIG_PATH = path.join(COSMETICS_DIR, "sources.json");
const GENERATED_PACK = path.join(COSMETICS_DIR, "pack.json");
const PLUGIN_PACK = path.join(
	ROOT,
	"plugins",
	"avatar_decorations",
	"pack.json",
);
const FALLBACK_BASE = (
	process.env.WALUNA_COSMETICS_FALLBACK_BASE || `${RAW_BASE}/cosmetics`
).replace(/\/+$/, "");

function resolveBuilderDir() {
	const candidates = [
		process.env.WALUNA_COSMETICS_BUILDER_DIR,
		path.resolve(ROOT, "..", "tools", "cosmetics-builder"),
		path.resolve(ROOT, ".tools-waluna", "tools", "cosmetics-builder"),
	].filter(Boolean);

	for (const dir of candidates) {
		if (existsSync(path.join(dir, "go.mod"))) {
			return dir;
		}
	}
	throw new Error(
		`Unable to locate tools/cosmetics-builder (checked: ${candidates.join(", ")}). Set WALUNA_COSMETICS_BUILDER_DIR.`,
	);
}

const extraArgs = process.argv.slice(2);
const isCheckOnly = extraArgs.includes("--check-only");
const hasSourceOverride = extraArgs.some(
	(arg) => arg === "--source" || arg.startsWith("--source="),
);
const builderDir = resolveBuilderDir();

mkdirSync(COSMETICS_DIR, { recursive: true });

const goArgs = [
	"run",
	".",
	"--output",
	COSMETICS_DIR,
	"--prefer-upstream",
	"--fallback-base-url",
	FALLBACK_BASE,
	"--pack-id",
	"avatar-decorations",
	"--pack-name",
	"Avatar Decorations",
];

if (!hasSourceOverride) {
	goArgs.push("--config", CONFIG_PATH);
}
goArgs.push(...extraArgs);

console.log(`Running cosmetics-builder from ${builderDir}...`);
const buildResult = spawnSync("go", goArgs, {
	cwd: builderDir,
	stdio: "inherit",
	env: {
		...process.env,
		CGO_ENABLED: "0",
	},
});

if (buildResult.error) {
	throw buildResult.error;
}
if (buildResult.status !== 0) {
	process.exit(buildResult.status ?? 1);
}

if (isCheckOnly) {
	process.exit(0);
}

if (!existsSync(GENERATED_PACK)) {
	throw new Error(`Expected generated pack at ${GENERATED_PACK}`);
}

const parsedPack = JSON.parse(readFileSync(GENERATED_PACK, "utf8"));
if (!Array.isArray(parsedPack.items) || parsedPack.items.length === 0) {
	throw new Error(
		`Generated pack at ${GENERATED_PACK} has 0 items; aborting before overwriting plugin pack.json.`,
	);
}

mkdirSync(path.dirname(PLUGIN_PACK), { recursive: true });
copyFileSync(GENERATED_PACK, PLUGIN_PACK);
console.log(
	`Synced ${GENERATED_PACK} (${parsedPack.items.length} items) -> ${PLUGIN_PACK}`,
);

const indexResult = spawnSync(
	process.execPath,
	[path.join(ROOT, "scripts", "build-index.mjs")],
	{
		cwd: ROOT,
		stdio: "inherit",
	},
);

if (indexResult.error) {
	throw indexResult.error;
}
if (indexResult.status !== 0) {
	process.exit(indexResult.status ?? 1);
}
