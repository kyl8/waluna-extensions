// TypeScript declarations for Waluna JS Sources (QuickJS sandbox).
// All public helpers live strictly under globalThis.waluna (camelCase).

export interface WalunaHtmlNode {
	select(css: string): WalunaHtmlNode[];
	first(css: string): WalunaHtmlNode | null;
	text(): string;
	html(): string;
	attr(name: string): string | null;
}

export interface WalunaParsedTitle {
	title: string | null;
	episode: number | null;
	season: number | null;
	resolution: string | null;
	group: string | null;
	subs: string | null;
	audio: string | null;
	year: number | null;
}

export interface WalunaIdQuery {
	anilistId?: number;
	malId?: number;
	tmdbId?: number;
	anidbId?: number;
}

export interface WalunaResolvedIds {
	anilistId?: number | null;
	malId?: number | null;
	tmdbId?: number | null;
	anidbId?: number | null;
}

export interface WalunaFeedEnclosure {
	url: string;
	mimeType?: string | null;
	length?: number | null;
}

export interface WalunaFeedEntry {
	title: string;
	link: string | null;
	published: string | null;
	summary: string | null;
	enclosures: WalunaFeedEnclosure[];
}

export interface WalunaBrowserFetchOptions {
	waitForSelector?: string;
	timeoutMs?: number;
	headers?: Record<string, string>;
	returnCookies?: boolean;
}

export interface WalunaBrowserCookie {
	name: string;
	value: string;
	domain?: string;
	path?: string;
}

export interface WalunaBrowserFetchResult {
	status: number;
	url: string;
	html: string;
	cookies: WalunaBrowserCookie[];
}

export interface WalunaSubtitleItem {
	url: string;
	lang: string;
	label: string;
	format: "srt" | "ass" | "vtt" | string;
}

export interface WalunaSdk {
	readonly html: {
		parse(rawHtml: string): WalunaHtmlNode;
	};
	readonly crypto: {
		md5(input: string): string;
		sha256(input: string): string;
		hmacSha256(key: string, data: string): string;
		aesEncrypt(
			data: string,
			key: string,
			iv: string,
			mode?: "cbc",
		): string;
		aesDecrypt(
			data: string,
			key: string,
			iv: string,
			mode?: "cbc",
		): string;
	};
	readonly bytes: {
		fromBase64(input: string): number[];
		toBase64(bytes: number[] | Uint8Array): string;
		fromHex(input: string): number[];
		toHex(bytes: number[] | Uint8Array): string;
		fromUtf8(bytes: number[] | Uint8Array): string;
		toUtf8(text: string): number[];
	};
	readonly text: {
		unpack(packedJs: string): string;
	};
	readonly media: {
		parseTitle(filename: string): WalunaParsedTitle;
	};
	readonly ids: {
		resolve(query: WalunaIdQuery): Promise<WalunaResolvedIds>;
	};
	readonly feed: {
		parse(xml: string): WalunaFeedEntry[];
	};
	readonly torrent: {
		toMagnet(base64OrBytes: string | number[] | Uint8Array): string;
	};
	readonly browser: {
		available(): boolean;
		fetch(
			url: string,
			options?: WalunaBrowserFetchOptions,
		): Promise<WalunaBrowserFetchResult>;
	};
	readonly config: {
		get<T = unknown>(key: string): T | null;
		all(): Record<string, unknown>;
	};
	readonly store: {
		get<T = unknown>(key: string): T | null;
		set(key: string, value: unknown): void;
		del(key: string): void;
	};
}

export interface WalunaSourceContract {
	id: string;
	search?(query: string, ctx?: unknown): unknown;
	getEpisodes?(anime: unknown, ctx?: unknown): unknown;
	getStreams?(episode: unknown, ctx?: unknown): unknown;
	getTrending?(ctx?: unknown): unknown;
	getSeason?(season: unknown, ctx?: unknown): unknown;
	getDetails?(item: unknown, ctx?: unknown): unknown;
	getSubtitles?(ctx?: unknown): WalunaSubtitleItem[] | Promise<WalunaSubtitleItem[]>;
	checkCached?(hashes: string[], ctx?: unknown): unknown;
	resolveStream?(magnetOrHash: string, ctx?: unknown): unknown;
}

declare global {
	// eslint-disable-next-line no-var
	var waluna: WalunaSdk;
	// eslint-disable-next-line no-var
	var source: WalunaSourceContract;
}
