/*
 * NimeStream for Nuvio / Stremio
 * Version: 1.1.1
 *
 * Sources:
 * - Animein
 * - NanimeID
 *
 * Required Cloudflare Secret:
 * - TMDB_API_KEY
 */

const VERSION = "1.1.1";
const LOGO = "https://raw.githubusercontent.com/N4pxyz/Gambar/main/SoraKasugano.jpg";

const MANIFEST = {
  id: "com.n4pxyz.nimestream",
  version: VERSION,
  name: "NimeStream",
  description: "Anime streams from Animein and NanimeID",
  logo: LOGO,
  background: LOGO,
  resources: ["stream"],
  types: ["movie", "series"],
  idPrefixes: ["tmdb:", "tt", "kitsu:"],
  catalogs: [],
  behaviorHints: {
    configurable: false,
    configurationRequired: false,
    adult: false,
    p2p: false
  }
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};

const TMDB_BASE = "https://api.themoviedb.org/3";
const NANIME_BASE = "https://mainappsv1.nanimeid.xyz/2.1.0";
const NANIME_HEADERS = {
  "User-Agent": "okhttp/4.12.0",
  "Referer": "https://nanimeid.xyz/",
  "Accept": "application/json"
};

const ANIMEIN_HOSTS = [
  "https://gate.nextanimelist.com",
  "https://animein.net",
  "https://api.animein.net",
  "https://xyz-api.animein.net"
];

const ANIMEIN_AUTH = {
  id_user: "0",
  key_client: "guest",
  apk_ver: "5.3.1"
};

const ANIMEIN_HEADERS = {
  "User-Agent": "okhttp/4.12.0",
  "Accept": "application/json",
  "Content-Type": "application/json",
  "apk_ver": "5.3.1"
};

const timeoutSignal = (ms = 12000) => AbortSignal.timeout(ms);

async function fetchJson(url, options = {}, timeout = 12000) {
  const response = await fetch(url, {
    ...options,
    signal: timeoutSignal(timeout)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${url}`);
  }

  return response.json();
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

function logError(provider, error) {
  console.error(`[NimeStream:${provider}]`, error?.message || error);
}

function cleanText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function baseTitle(value) {
  return cleanText(value)
    .replace(/\b(season|series|part|cour|chapter)\s*[0-9ivx]+\b/g, "")
    .replace(/\bs[0-9]{1,2}\b/g, "")
    .replace(/\b[0-9]{1,2}(st|nd|rd|th)\s+season\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function titleVariants(value) {
  const result = new Set();
  const normalized = cleanText(value);
  const base = baseTitle(value);

  if (normalized) result.add(normalized);
  if (base) result.add(base);

  if (
    normalized.includes("azumanga daioh") ||
    normalized.includes("azumanga daiou") ||
    normalized.includes("azumanga daio")
  ) {
    result.add("azumanga daioh");
    result.add("azumanga daiou");
    result.add("azumanga daio");
  }

  return [...result];
}

function isTitleMatch(candidateTitles, requestedTitles) {
  const candidates = candidateTitles
    .flatMap(titleVariants)
    .filter(Boolean);

  const requested = requestedTitles
    .flatMap(titleVariants)
    .filter(Boolean);

  return candidates.some(candidate =>
    requested.some(title => candidate === title)
  );
}

function extractStrings(value) {
  if (!value) return [];

  if (typeof value === "string") {
    return value
      .split(/[,|;]/)
      .map(x => x.trim())
      .filter(Boolean);
  }

  if (Array.isArray(value)) {
    return value.flatMap(extractStrings);
  }

  if (typeof value === "object") {
    return extractStrings(
      value.alias ||
      value.title ||
      value.nama_anime ||
      value.name ||
      value.tag ||
      ""
    );
  }

  return [];
}

function getCandidateTitles(item = {}) {
  const titles = [
    item.nama_anime,
    item.title,
    item.title_en,
    item.title_jp,
    item.name,
    item.judul,
    item.original_title,
    item.english_title,
    item.japanese_title
  ];

  titles.push(...extractStrings(item.aliases));
  titles.push(...extractStrings(item.synonyms));
  titles.push(...extractStrings(item.tags_anime));

  return [...new Set(titles.filter(Boolean).map(String))];
}

function getYear(item = {}) {
  const values = [
    item.aired_start,
    item.release_date,
    item.first_air_date,
    item.release_year,
    item.year,
    item.tahun
  ];

  for (const value of values) {
    if (!value) continue;

    const match = String(value).match(/\b(19|20)\d{2}\b/);
    if (match) return Number(match[0]);
  }

  return null;
}

function getItemType(item = {}) {
  const raw = [
    item.type,
    item.media_type,
    item.tipe,
    item.category,
    item.status_type
  ].filter(Boolean).join(" ").toLowerCase();

  if (/movie|film/.test(raw)) return "movie";
  if (/tv|series|anime|serial|season/.test(raw)) return "tv";

  return null;
}

function validateType(item, requestedType) {
  const actual = getItemType(item);

  if (!actual) return true;
  if (requestedType === "movie") return actual === "movie";
  return actual !== "movie";
}

function scoreCandidate(item, requestedTitles, requestedYear, requestedType) {
  const titles = getCandidateTitles(item);

  if (!isTitleMatch(titles, requestedTitles)) return -1;
  if (!validateType(item, requestedType)) return -1;

  const year = getYear(item);

  if (requestedYear && year && Math.abs(year - requestedYear) > 1) {
    return -1;
  }

  let score = 100;

  const normalizedTitles = titles.flatMap(titleVariants);
  const requested = requestedTitles.flatMap(titleVariants);

  if (normalizedTitles.some(t => requested.includes(t))) {
    score += 20;
  }

  if (requestedYear && year === requestedYear) score += 15;
  if (requestedYear && year && year !== requestedYear) score -= 10;

  if (getItemType(item) === requestedType) score += 10;

  return score;
}

function parseRequestedId(rawId, routeType) {
  const id = decodeURIComponent(rawId || "").replace(/\.json$/i, "");

  let source = "tmdb";
  let value = id;
  let season = null;
  let episode = null;

  const tmdbMatch = id.match(/^tmdb:(\d+)(?::(\d+):(\d+))?$/i);
  const imdbMatch = id.match(/^(tt\d+)(?::(\d+):(\d+))?$/i);
  const kitsuMatch = id.match(/^kitsu:(\d+)(?::(\d+):(\d+))?$/i);

  if (tmdbMatch) {
    value = tmdbMatch[1];
    season = tmdbMatch[2] ? Number(tmdbMatch[2]) : null;
    episode = tmdbMatch[3] ? Number(tmdbMatch[3]) : null;
  } else if (imdbMatch) {
    source = "imdb";
    value = imdbMatch[1];
    season = imdbMatch[2] ? Number(imdbMatch[2]) : null;
    episode = imdbMatch[3] ? Number(imdbMatch[3]) : null;
  } else if (kitsuMatch) {
    source = "kitsu";
    value = kitsuMatch[1];
    season = kitsuMatch[2] ? Number(kitsuMatch[2]) : null;
    episode = kitsuMatch[3] ? Number(kitsuMatch[3]) : null;
  } else if (/^\d+$/.test(id)) {
    value = id;
  } else {
    throw new Error("Unsupported content ID");
  }

  return {
    source,
    value,
    season,
    episode,
    mediaType: routeType === "series" ? "tv" : "movie"
  };
}

function getTmdbKey(env) {
  if (!env?.TMDB_API_KEY) {
    throw new Error("TMDB_API_KEY secret is missing");
  }
  return env.TMDB_API_KEY;
}

async function tmdbGet(path, key, params = {}) {
  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set("api_key", key);

  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(name, String(value));
    }
  }

  return fetchJson(url.toString());
}

async function resolveTmdbId(parsed, key) {
  if (parsed.source === "tmdb") {
    return {
      id: Number(parsed.value),
      mediaType: parsed.mediaType
    };
  }

  if (parsed.source === "imdb") {
    const found = await tmdbGet(
      `/find/${parsed.value}`,
      key,
      { external_source: "imdb_id" }
    );

    const list = parsed.mediaType === "movie"
      ? found.movie_results || []
      : found.tv_results || [];

    const item = list[0];
    if (!item) throw new Error("IMDb ID not found on TMDB");

    return {
      id: item.id,
      mediaType: parsed.mediaType
    };
  }

  if (parsed.source === "kitsu") {
    const kitsu = await fetchJson(
      `https://kitsu.io/api/edge/anime/${parsed.value}`,
      { headers: { Accept: "application/vnd.api+json" } }
    );

    const attributes = kitsu?.data?.attributes;
    if (!attributes) throw new Error("Kitsu metadata not found");

    const titles = [
      attributes.canonicalTitle,
      attributes.titles?.en,
      attributes.titles?.en_jp,
      attributes.titles?.ja_jp,
      ...(attributes.abbreviatedTitles || [])
    ].filter(Boolean);

    const year = attributes.startDate
      ? Number(String(attributes.startDate).slice(0, 4))
      : null;

    const query = titles[0];
    if (!query) throw new Error("Kitsu title is missing");

    const search = await tmdbGet(
      `/search/${parsed.mediaType}`,
      key,
      { query, year: year || undefined }
    );

    const results = search.results || [];
    const match = results.find(item =>
      isTitleMatch(
        [
          item.title,
          item.name,
          item.original_title,
          item.original_name
        ].filter(Boolean),
        titles
      )
    );

    if (!match) throw new Error("Kitsu title could not be matched on TMDB");

    return {
      id: match.id,
      mediaType: parsed.mediaType
    };
  }

  throw new Error("Unable to resolve content ID");
}

async function getTmdbMetadata(parsed, env) {
  const key = getTmdbKey(env);
  const resolved = await resolveTmdbId(parsed, key);
  const mediaType = resolved.mediaType;

  const detail = await tmdbGet(
    `/${mediaType}/${resolved.id}`,
    key,
    { language: "en-US" }
  );

  const title = detail.title || detail.name || "";
  const originalTitle =
    detail.original_title ||
    detail.original_name ||
    "";

  const titleList = [
    title,
    originalTitle,
    detail.alternative_titles?.results
  ].filter(Boolean);

  let alternatives = [];

  try {
    const alt = await tmdbGet(
      `/${mediaType}/${resolved.id}/alternative_titles`,
      key
    );

    alternatives = mediaType === "movie"
      ? (alt.titles || []).map(x => x.title)
      : (alt.results || []).map(x => x.title);
  } catch (error) {
    logError("TMDB alternatives", error);
  }

  let seasonName = "";

  if (mediaType === "tv" && parsed.season) {
    try {
      const season = await tmdbGet(
        `/tv/${resolved.id}/season/${parsed.season}`,
        key
      );
      seasonName = season.name || "";
    } catch (error) {
      logError("TMDB season", error);
    }
  }

  const titles = [
    ...titleList,
    ...alternatives,
    seasonName
  ].filter(x => typeof x === "string" && x.trim());

  return {
    id: resolved.id,
    mediaType,
    title,
    originalTitle,
    titles: [...new Set(titles)],
    year: getYear({
      release_date: detail.release_date || detail.first_air_date
    }),
    season: parsed.season,
    episode: parsed.episode
  };
}

/* -------------------- NANIMEID -------------------- */

async function nanimeGet(path) {
  return fetchJson(`${NANIME_BASE}${path}`, {
    headers: NANIME_HEADERS
  });
}

function getNanimeArray(json) {
  const possible = [
    json?.data,
    json?.data?.data,
    json?.data?.anime,
    json?.data?.results,
    json?.results,
    json?.anime,
    json
  ];

  for (const value of possible) {
    if (Array.isArray(value)) return value;
  }

  return [];
}

function parseSeasonNumber(value) {
  const text = cleanText(value);

  const patterns = [
    /\bseason\s*(\d+)\b/,
    /\bs(\d+)\b/,
    /\bpart\s*(\d+)\b/,
    /\b(\d+)(st|nd|rd|th)\s+season\b/
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }

  return null;
}

async function searchNanime(meta) {
  const queries = [...new Set(meta.titles)].slice(0, 12);
  const results = new Map();

  await Promise.all(queries.map(async query => {
    try {
      const url = new URL(`${NANIME_BASE}/anime`);
      url.searchParams.set("keyword", query);

      const json = await fetchJson(url.toString(), {
        headers: NANIME_HEADERS
      });

      for (const item of getNanimeArray(json)) {
        const id = item.id || item.id_anime || item.anime_id;
        if (id !== undefined && id !== null) {
          results.set(String(id), item);
        }
      }
    } catch (error) {
      logError("NanimeID search", error);
    }
  }));

  const ranked = [];

  for (const item of results.values()) {
    const score = scoreCandidate(
      item,
      meta.titles,
      meta.year,
      meta.mediaType
    );

    if (score < 0) continue;

    const candidateSeason = parseSeasonNumber(
      [
        item.nama_anime,
        item.title,
        item.title_en,
        item.title_jp
      ].filter(Boolean).join(" ")
    );

    if (
      meta.season &&
      candidateSeason &&
      candidateSeason !== meta.season
    ) {
      continue;
    }

    ranked.push({ item, score });
  }

  ranked.sort((a, b) => b.score - a.score);

  if (ranked.length) return ranked[0].item;

  // Known Azumanga Daioh alternate title fallback.
  const isAzumanga = meta.titles.some(title =>
    titleVariants(title).some(x => x.includes("azumanga"))
  );

  if (isAzumanga) {
    try {
      const detail = await nanimeGet("/anime/549");
      const item = detail?.data || detail;

      if (
        isTitleMatch(getCandidateTitles(item), meta.titles) &&
        validateType(item, meta.mediaType)
      ) {
        const year = getYear(item);

        if (!meta.year || !year || Math.abs(year - meta.year) <= 1) {
          return item;
        }
      }
    } catch (error) {
      logError("NanimeID Azumanga fallback", error);
    }
  }

  return null;
}

async function getNanimeStreams(meta) {
  try {
    const anime = await searchNanime(meta);
    if (!anime) return [];

    const animeId = anime.id || anime.id_anime || anime.anime_id;
    if (!animeId) return [];

    const detailJson = await nanimeGet(`/anime/${animeId}`);
    const detail = detailJson?.data || detailJson;

    const episodes =
      detail?.episodes ||
      detail?.episode ||
      detail?.data?.episodes ||
      [];

    if (!Array.isArray(episodes) || !episodes.length) return [];

    let selectedEpisode = null;

    if (meta.episode) {
      selectedEpisode = episodes.find((ep, index) => {
        const number = Number(
          ep.nomor_episode ||
          ep.episode ||
          ep.episode_number ||
          index + 1
        );
        return number === meta.episode;
      });
    } else if (meta.mediaType === "movie") {
      selectedEpisode = episodes[0];
    }

    if (!selectedEpisode) return [];

    const qualities =
      selectedEpisode.qualities ||
      selectedEpisode.quality ||
      [];

    if (!Array.isArray(qualities)) return [];

    const streams = [];

    for (const qualityItem of qualities) {
      const url =
        qualityItem.source_quality ||
        qualityItem.url ||
        qualityItem.link ||
        qualityItem.stream_url;

      if (!url || !/^https?:\/\//i.test(url)) continue;

      const quality = String(
        qualityItem.quality ||
        qualityItem.resolution ||
        qualityItem.name ||
        "Unknown"
      );

      streams.push({
        provider: "NanimeID",
        quality,
        url,
        headers: NANIME_HEADERS
      });
    }

    return streams;
  } catch (error) {
    logError("NanimeID", error);
    return [];
  }
}

/* -------------------- ANIMEIN -------------------- */

let animeinBaseCache = null;

function addQuery(url, params = {}) {
  const parsed = new URL(url);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      parsed.searchParams.set(key, String(value));
    }
  }

  return parsed.toString();
}

async function getAnimeinBase() {
  if (animeinBaseCache) return animeinBaseCache;

  for (const host of ANIMEIN_HOSTS) {
    try {
      const setup = await fetchJson(
        addQuery(`${host}/data/setup/data`, ANIMEIN_AUTH),
        { headers: ANIMEIN_HEADERS },
        9000
      );

      const domain =
        setup?.data?.data?.domain_api?.value ||
        setup?.data?.domain_api?.value ||
        setup?.domain_api?.value;

      if (domain) {
        animeinBaseCache = domain.startsWith("http")
          ? domain.replace(/\/$/, "")
          : `https://${domain.replace(/\/$/, "")}`;

        return animeinBaseCache;
      }
    } catch (error) {
      logError("Animein setup", error);
    }
  }

  animeinBaseCache = ANIMEIN_HOSTS[0];
  return animeinBaseCache;
}

async function animeinGet(path, params = {}) {
  const resolved = await getAnimeinBase();

  const hosts = [
    resolved,
    ...ANIMEIN_HOSTS
  ].filter((host, index, array) => array.indexOf(host) === index);

  let lastError = null;

  for (const host of hosts) {
    try {
      const url = addQuery(
        `${host}/${path.replace(/^\/+/, "")}`,
        { ...ANIMEIN_AUTH, ...params }
      );

      return await fetchJson(url, {
        headers: {
          ...ANIMEIN_HEADERS,
          Referer: `${host}/`
        }
      });
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("Animein API unavailable");
}

function getAnimeinArray(json) {
  const possible = [
    json?.data?.data,
    json?.data?.movie,
    json?.data?.list,
    json?.data?.result,
    json?.data,
    json?.result,
    json?.results,
    json?.movie
  ];

  for (const value of possible) {
    if (Array.isArray(value)) return value;
  }

  return [];
}

function animeinId(item = {}) {
  return (
    item.id ||
    item.id_movie ||
    item.movie_id ||
    item.id_anime ||
    item.anime_id ||
    null
  );
}

async function getAnimeinDetail(id) {
  const json = await animeinGet(`3/2/movie/detail/${id}`);
  return json?.data?.movie ||
    json?.data?.data?.movie ||
    json?.data?.movie_detail ||
    json?.data ||
    json;
}

async function searchAnimein(meta) {
  const queries = [...new Set(meta.titles)].slice(0, 10);
  const found = new Map();

  await Promise.all(queries.map(async query => {
    try {
      const json = await animeinGet("3/2/explore/movie", {
        page: 0,
        sort: "views",
        keyword: query
      });

      for (const item of getAnimeinArray(json)) {
        const id = animeinId(item);
        if (id !== null) found.set(String(id), item);
      }
    } catch (error) {
      logError("Animein search", error);
    }
  }));

  const ranked = [];

  for (const item of found.values()) {
    let candidate = item;
    let score = scoreCandidate(
      candidate,
      meta.titles,
      meta.year,
      meta.mediaType
    );

    // Enrich incomplete search results with detail metadata.
    if (score < 0 || !getCandidateTitles(candidate).length) {
      const id = animeinId(item);

      if (id !== null) {
        try {
          const detail = await getAnimeinDetail(id);
          candidate = { ...item, ...detail };
          score = scoreCandidate(
            candidate,
            meta.titles,
            meta.year,
            meta.mediaType
          );
        } catch (error) {
          logError("Animein candidate detail", error);
        }
      }
    }

    if (score < 0) continue;

    const year = getYear(candidate);

    if (meta.year && year && Math.abs(year - meta.year) > 1) {
      continue;
    }

    ranked.push({ item: candidate, score });
  }

  ranked.sort((a, b) => b.score - a.score);

  return ranked[0]?.item || null;
}

function getAnimeinSeasons(detail) {
  const values = [
    detail?.season,
    detail?.seasons,
    detail?.data?.season,
    detail?.data?.seasons
  ];

  for (const value of values) {
    if (Array.isArray(value)) return value;
  }

  return [];
}

function getSeasonId(season) {
  return (
    season?.id ||
    season?.id_season ||
    season?.season_id ||
    null
  );
}

function getEpisodeId(episode) {
  return (
    episode?.id ||
    episode?.id_episode ||
    episode?.episode_id ||
    null
  );
}

function getEpisodeNumber(episode, index) {
  const values = [
    episode?.episode,
    episode?.episode_number,
    episode?.nomor_episode,
    episode?.number,
    episode?.episode_no
  ];

  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) return number;
  }

  return index + 1;
}

function qualityNumber(value) {
  const match = String(value || "").match(/(\d{3,4})\s*p?/i);
  return match ? Number(match[1]) : 0;
}

function isDirectAnimeinUrl(url, type) {
  if (!url || !/^https?:\/\//i.test(url)) return false;

  const value = url.toLowerCase();

  if (type === "direct") return true;

  return (
    /\.(mp4|m3u8)(\?|$)/i.test(value) ||
    value.includes("googlevideo.com") ||
    value.includes("storages.animein") ||
    value.includes("assets_xyz")
  );
}

function extractAnimeinStreams(json) {
  const root = json?.data?.data || json?.data || json;
  const servers = [
    root?.server,
    root?.servers,
    root?.stream,
    root?.streams,
    root?.data?.server
  ];

  let list = [];

  for (const item of servers) {
    if (Array.isArray(item)) {
      list = item;
      break;
    }
  }

  if (!list.length && root && typeof root === "object") {
    list = Object.values(root).filter(
      item => item && typeof item === "object"
    );
  }

  const streams = [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;

    const url =
      item.url ||
      item.link ||
      item.file ||
      item.source ||
      item.stream_url;

    const type = String(item.type || item.server_type || "").toLowerCase();

    if (!isDirectAnimeinUrl(url, type)) continue;

    streams.push({
      provider: "Animein",
      quality: String(
        item.quality ||
        item.resolution ||
        item.name ||
        "Unknown"
      ),
      url,
      headers: {
        ...ANIMEIN_HEADERS,
        Referer: `${animeinBaseCache || ANIMEIN_HOSTS[0]}/`
      }
    });
  }

  return streams;
}

async function getAnimeinStreams(meta) {
  try {
    const anime = await searchAnimein(meta);
    if (!anime) return [];

    const id = animeinId(anime);
    if (id === null) return [];

    const detail = await getAnimeinDetail(id);
    const seasons = getAnimeinSeasons(detail);

    let selectedSeason = null;

    if (meta.mediaType === "movie") {
      selectedSeason = seasons[0] || detail;
    } else if (meta.season) {
      selectedSeason = seasons.find((season, index) => {
        const number = Number(
          season.season_number ||
          season.number ||
          season.season ||
          index + 1
        );
        return number === meta.season;
      });

      if (!selectedSeason && seasons.length === 1) {
        selectedSeason = seasons[0];
      }
    } else {
      selectedSeason = seasons[0] || detail;
    }

    if (!selectedSeason) return [];

    const seasonId = getSeasonId(selectedSeason);

    let episodeJson;

    if (seasonId) {
      episodeJson = await animeinGet(
        `3/2/movie/episode/${seasonId}`
      );
    } else {
      episodeJson = selectedSeason;
    }

    const episodes = getAnimeinArray(episodeJson);

    if (!episodes.length) return [];

    let selectedEpisode;

    if (meta.mediaType === "movie") {
      selectedEpisode = episodes[0];
    } else {
      selectedEpisode = episodes.find((episode, index) =>
        getEpisodeNumber(episode, index) === meta.episode
      );
    }

    if (!selectedEpisode) return [];

    const episodeId = getEpisodeId(selectedEpisode);
    if (!episodeId) return [];

    const streamJson = await animeinGet(
      `3/2/episode/streamnew/${episodeId}`
    );

    return extractAnimeinStreams(streamJson);
  } catch (error) {
    logError("Animein", error);
    return [];
  }
}

/* -------------------- STREAM OUTPUT -------------------- */

function formatEpisode(meta) {
  if (meta.mediaType === "movie") return "Movie";

  const season = String(meta.season || 1).padStart(2, "0");
  const episode = String(meta.episode || 1).padStart(2, "0");

  return `S${season} • E${episode}`;
}

function formatStream(stream, meta) {
  const quality = stream.quality || "Unknown";
  const headers = stream.headers || {};

  return {
    name: `${stream.provider} • ${quality}`,
    description: `${meta.title} ${formatEpisode(meta)}\nSource: ${stream.provider}`,
    url: stream.url,
    behaviorHints: {
      notWebReady: false,
      proxyHeaders: {
        request: headers
      }
    }
  };
}

function deduplicateStreams(streams) {
  const seen = new Set();
  const output = [];

  for (const stream of streams) {
    const key = String(stream.url || "").trim();

    if (!key || seen.has(key)) continue;

    seen.add(key);
    output.push(stream);
  }

  return output;
}

async function handleStream(parsed, env) {
  const meta = await getTmdbMetadata(parsed, env);

  if (meta.mediaType === "tv" && !meta.episode) {
    return { streams: [] };
  }

  const [animein, nanime] = await Promise.all([
    getAnimeinStreams(meta),
    getNanimeStreams(meta)
  ]);

  const merged = deduplicateStreams([
    ...animein,
    ...nanime
  ]);

  merged.sort((a, b) => {
    const qualityDiff =
      qualityNumber(b.quality) - qualityNumber(a.quality);

    if (qualityDiff !== 0) return qualityDiff;

    if (a.provider === "Animein" && b.provider !== "Animein") {
      return -1;
    }

    if (b.provider === "Animein" && a.provider !== "Animein") {
      return 1;
    }

    return 0;
  });

  return {
    streams: merged.map(stream => formatStream(stream, meta))
  };
}

/* -------------------- WORKER ROUTER -------------------- */

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    if (request.method !== "GET") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    if (pathname === "/" || pathname === "/manifest.json") {
      return jsonResponse(MANIFEST);
    }

    const match = pathname.match(
      /^\/stream\/(movie|series)\/(.+)\.json$/
    );

    if (match) {
      try {
        const parsed = parseRequestedId(match[2], match[1]);
        const result = await handleStream(parsed, env);
        return jsonResponse(result);
      } catch (error) {
        logError("Worker", error);

        return jsonResponse({
          streams: [],
          error: error?.message || "Stream request failed"
        });
      }
    }

    return jsonResponse({
      error: "Not found",
      version: VERSION
    }, 404);
  }
};