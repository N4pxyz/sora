
/*
 * Animein Provider for Nuvio
 * Final Version
 *
 * Features:
 * - Strict title matching
 * - Movie / TV separation
 * - Release year validation
 * - TV season and episode support
 * - Direct MP4 / M3U8 / GoogleVideo links
 * - Automatic quality sorting (highest to lowest)
 *
 * Embedded servers requiring CloudStream loadExtractor
 * are not resolved.
 */

const TMDB_API_KEY = "0e00e678e04e76d69b2fc7783a5f8d8a";

const GATE_URL = "https://gate.nextanimelist.com";
const DEFAULT_API_BASE = "https://animein.net";
const ALT_API_BASE = "https://api.animein.net";
const LEGACY_API_BASE = "https://xyz-api.animein.net";

const APK_VER = "5.3.1";

const API_HEADERS = {
  "User-Agent": "okhttp/4.12.0",
  "apk_ver": APK_VER,
  "Accept": "application/json"
};

const PLAYBACK_HEADERS = {
  "User-Agent": "okhttp/4.12.0"
};

// --------------------------------------------------
// AUTHENTICATION
// --------------------------------------------------

function authParams() {
  return "id_user=0&key_client=guest&apk_ver=" +
    encodeURIComponent(APK_VER);
}

function normalizeBase(value) {
  if (!value || typeof value !== "string") return null;

  let base = value.trim().replace(/\/+$/, "");

  if (!base || base.toLowerCase() === "null") return null;

  if (!/^https?:\/\//i.test(base)) {
    base = "https://" + base;
  }

  return base;
}

function fixUrl(value, base) {
  if (!value || typeof value !== "string") return null;

  const v = value.trim();

  if (!v || v.toLowerCase() === "null") return null;
  if (v.startsWith("//")) return "https:" + v;
  if (/^https?:\/\//i.test(v)) return v;

  return (base || DEFAULT_API_BASE).replace(/\/+$/, "") +
    "/" + v.replace(/^\/+/, "");
}

async function fetchJson(url, headers) {
  try {
    const response = await fetch(url, {
      headers: headers || API_HEADERS
    });

    if (!response || !response.ok) return null;

    return await response.json();
  } catch (error) {
    console.error(
      "[Animein] Request failed:",
      error && error.message ? error.message : error
    );

    return null;
  }
}

let cachedApiBase = null;

async function getApiBase() {
  if (cachedApiBase) return cachedApiBase;

  const candidates = [
    DEFAULT_API_BASE,
    ALT_API_BASE,
    LEGACY_API_BASE,
    GATE_URL
  ];

  for (const host of candidates) {
    const data = await fetchJson(
      host.replace(/\/+$/, "") +
      "/data/setup/data?" + authParams()
    );

    const value = data &&
      data.data &&
      data.data.domain_api &&
      data.data.domain_api.value;

    const resolved = normalizeBase(value);

    if (resolved) {
      cachedApiBase = resolved;
      return resolved;
    }
  }

  cachedApiBase = LEGACY_API_BASE;
  return cachedApiBase;
}

async function apiGet(path, params) {
  const primary = await getApiBase();

  const bases = Array.from(new Set([
    primary,
    LEGACY_API_BASE,
    DEFAULT_API_BASE,
    ALT_API_BASE
  ].filter(Boolean)));

  const query = Object.assign({}, params || {});

  const suffix = Object.keys(query).map(function (key) {
    return encodeURIComponent(key) + "=" +
      encodeURIComponent(String(query[key]));
  }).join("&");

  const tail = authParams() + (suffix ? "&" + suffix : "");

  for (const base of bases) {
    const url = base.replace(/\/+$/, "") +
      "/" + path.replace(/^\/+/, "") +
      "?" + tail;

    const json = await fetchJson(url);

    if (json && !json.error) {
      cachedApiBase = base;

      return {
        json: json,
        base: base
      };
    }
  }

  return null;
}

// --------------------------------------------------
// RESPONSE PARSER
// --------------------------------------------------

function getArray(root, keys) {
  if (!root) return [];

  const data = root.data;

  if (Array.isArray(data)) return data;

  if (data && typeof data === "object") {
    for (const key of keys) {
      if (Array.isArray(data[key])) {
        return data[key];
      }
    }

    for (const key of Object.keys(data)) {
      if (
        Array.isArray(data[key]) &&
        data[key].length &&
        typeof data[key][0] === "object"
      ) {
        return data[key];
      }
    }
  }

  for (const key of keys) {
    if (Array.isArray(root[key])) {
      return root[key];
    }
  }

  return [];
}

// --------------------------------------------------
// TITLE NORMALIZATION
// --------------------------------------------------

function cleanTitle(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[：:]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeMatchTitle(value) {
  return cleanTitle(value)
    .replace(/\bthe\s+movie\b/g, "movie")
    .replace(/\s+/g, " ")
    .trim();
}

// Search aliases are only used as search queries.
// They are never used to validate a result.

function getSearchQueries(titles) {
  const output = [];

  for (const title of titles) {
    const raw = String(title || "").trim();

    if (!raw) continue;

    output.push(raw);

    const clean = cleanTitle(raw);

    if (clean) output.push(clean);

    const simplified = raw
      .replace(/\s*[-–—:]\s*.*/, "")
      .trim();

    if (simplified) {
      output.push(simplified);
    }
  }

  return Array.from(new Set(output)).filter(Boolean);
}

// --------------------------------------------------
// RELEASE TYPE VALIDATION
// --------------------------------------------------

function hasMovieMarker(value) {
  const title = cleanTitle(value);

  return /\b(movie|film|gekijouban|gekijoban)\b/i.test(title);
}

function getItemMediaType(item) {
  const values = [
    item && item.type,
    item && item.media_type,
    item && item.movie_type,
    item && item.category,
    item && item.kind
  ];

  return values
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function isWrongMediaType(item, mediaType) {
  const type = getItemMediaType(item);

  if (!type) return false;

  if (mediaType === "movie") {
    return /\b(tv|series|ova|special|episode)\b/i.test(type);
  }

  if (mediaType === "tv") {
    return /\b(movie|film)\b/i.test(type);
  }

  return false;
}

// --------------------------------------------------
// RELEASE YEAR
// --------------------------------------------------

function getReleaseYear(item) {
  const value = item && (
    item.year ||
    item.release_year ||
    item.release_date ||
    item.first_air_date ||
    item.date
  );

  const match = String(value || "").match(/\b(19|20)\d{2}\b/);

  return match ? match[0] : "";
}

// --------------------------------------------------
// TITLE MATCHING
// --------------------------------------------------

function titleScore(candidate, titles, mediaType, targetYear, item) {
  const candidateTitle = normalizeMatchTitle(candidate);

  if (!candidateTitle) return 0;

  // Exact match against actual TMDB titles only.
  const exactMatch = titles.some(function (title) {
    return normalizeMatchTitle(title) === candidateTitle;
  });

  if (!exactMatch) return 0;

  // Reject incompatible release types.
  if (isWrongMediaType(item, mediaType)) {
    return 0;
  }

  const itemYear = getReleaseYear(item);

  // Reject conflicting years when both are available.
  if (targetYear && itemYear && targetYear !== itemYear) {
    return 0;
  }

  // Movie must have a movie marker or matching year.
  if (mediaType === "movie") {
    const hasMarker = hasMovieMarker(candidate);

    if (!hasMarker && !(targetYear && itemYear === targetYear)) {
      return 0;
    }
  }

  return 100;
}

// --------------------------------------------------
// TMDB METADATA
// --------------------------------------------------

async function getTmdbInfo(tmdbId, mediaType) {
  const type = mediaType === "tv" ? "tv" : "movie";

  const url = "https://api.themoviedb.org/3/" +
    type + "/" +
    encodeURIComponent(String(tmdbId)) +
    "?api_key=" + encodeURIComponent(TMDB_API_KEY) +
    "&language=en-US";

  const info = await fetchJson(url, {});

  if (!info || info.success === false) {
    console.log("[Animein] TMDB metadata unavailable");
    return null;
  }

  const title = info.title || info.name || "";

  const titles = [
    title,
    info.original_title,
    info.original_name
  ].filter(Boolean);

  // Alternative titles.
  const altUrl = "https://api.themoviedb.org/3/" +
    type + "/" +
    encodeURIComponent(String(tmdbId)) +
    "/alternative_titles?api_key=" +
    encodeURIComponent(TMDB_API_KEY);

  const alt = await fetchJson(altUrl, {});

  const altList = alt && (
    alt.titles ||
    alt.results
  );

  if (Array.isArray(altList)) {
    for (const item of altList) {
      const name = item && (
        item.title ||
        item.name
      );

      if (name && !titles.includes(name)) {
        titles.push(name);
      }
    }
  }

  return {
    title: title,
    titles: Array.from(new Set(titles)),
    year: String(
      info.release_date ||
      info.first_air_date ||
      ""
    ).slice(0, 4),
    seasonCount: info.number_of_seasons || 1
  };
}

// --------------------------------------------------
// ANIMEIN SEARCH
// --------------------------------------------------

async function searchAnimein(titles, year, mediaType) {
  const queries = getSearchQueries(titles);

  let best = null;
  let bestScore = 0;

  const seenIds = new Set();

  for (const query of queries) {
    const result = await apiGet("3/2/explore/movie", {
      page: 0,
      sort: "views",
      keyword: query
    });

    if (!result) continue;

    const items = getArray(
      result.json,
      ["movie", "movies", "list", "items", "results"]
    );

    for (const item of items) {
      const name = item && (
        item.title ||
        item.movie_title ||
        item.name
      );

      const id = item && (
        item.id ||
        item.id_movie
      );

      if (!name || id == null) continue;

      const idString = String(id);

      if (seenIds.has(idString)) continue;

      seenIds.add(idString);

      const score = titleScore(
        name,
        titles,
        mediaType,
        year,
        item
      );

      if (score > bestScore) {
        bestScore = score;

        best = {
          id: idString,
          title: name,
          base: result.base,
          score: score
        };
      }
    }
  }

  return bestScore === 100 ? best : null;
}

// --------------------------------------------------
// SEASON AND EPISODE
// --------------------------------------------------

function getEpisodeNumber(item, index) {
  const raw = item && (
    item.index != null
      ? item.index
      : item.episode != null
        ? item.episode
        : item.number
  );

  const parsed = Number(raw);

  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : index + 1;
}

function getSeasonNumber(value) {
  const match = String(value || "1").match(/\d+/);

  return match ? Number(match[0]) : 1;
}

async function resolveSeasonId(animeId, requestedSeason) {
  const detailResult = await apiGet(
    "3/2/movie/detail/" + encodeURIComponent(String(animeId))
  );

  if (!detailResult || !detailResult.json) {
    return null;
  }

  const data = detailResult.json.data;

  const seasons = data && Array.isArray(data.season)
    ? data.season
    : [];

  if (!seasons.length) {
    return String(animeId);
  }

  const wanted = getSeasonNumber(requestedSeason);

  const selected = seasons.find(function (item) {
    return getSeasonNumber(item.season) === wanted;
  });

  return selected && selected.id != null
    ? String(selected.id)
    : null;
}

// --------------------------------------------------
// STREAM HELPERS
// --------------------------------------------------

function parseQuality(value) {
  const match = String(value || "").match(/(\d{3,4})/);

  return match ? match[1] + "p" : "Unknown";
}

function getQualityNumber(value) {
  const match = String(value || "").match(/(\d{3,4})/);

  return match ? Number(match[1]) : 0;
}

function isDirectLink(url, type) {
  const value = String(url || "").toLowerCase();

  return String(type || "").toLowerCase() === "direct" ||
    /\.(mp4|m3u8)(?:$|[?#])/i.test(value) ||
    value.includes("googlevideo") ||
    value.includes("storages.animein") ||
    value.includes("assets_xyz");
}

// --------------------------------------------------
// MAIN STREAM FUNCTION
// --------------------------------------------------

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const meta = await getTmdbInfo(tmdbId, mediaType);

    if (!meta || !meta.titles.length) {
      console.log("[Animein] No TMDB metadata");
      return [];
    }

    const anime = await searchAnimein(
      meta.titles,
      meta.year,
      mediaType
    );

    if (!anime) {
      console.log(
        "[Animein] No exact matching title:",
        meta.title,
        "Year:",
        meta.year,
        "Type:",
        mediaType
      );

      return [];
    }

    console.log(
      "[Animein] Exact match:",
      anime.title,
      "Score:",
      anime.score
    );

    const isTv = mediaType === "tv";
    const seasonNumber = getSeasonNumber(season);

    const seasonId = isTv
      ? await resolveSeasonId(anime.id, seasonNumber)
      : anime.id;

    if (!seasonId) {
      console.log(
        "[Animein] Season not found:",
        seasonNumber
      );

      return [];
    }

    const epResult = await apiGet(
      "3/2/movie/episode/" +
      encodeURIComponent(seasonId)
    );

    if (!epResult) return [];

    const episodes = getArray(
      epResult.json,
      ["episode", "episodes", "list", "items"]
    );

    if (!episodes.length) {
      console.log("[Animein] No episodes found");
      return [];
    }

    const requestedEpisode = isTv
      ? Number(episode || 1)
      : null;

    const target = isTv
      ? episodes.find(function (item, index) {
          return getEpisodeNumber(item, index) === requestedEpisode;
        })
      : episodes[0];

    if (!target || target.id == null) {
      console.log("[Animein] Target episode not found");
      return [];
    }

    const streamResult = await apiGet(
      "3/2/episode/streamnew/" +
      encodeURIComponent(String(target.id))
    );

    if (!streamResult) return [];

    const streamData = streamResult.json &&
      streamResult.json.data;

    const servers = streamData &&
      Array.isArray(streamData.server)
      ? streamData.server
      : [];

    const output = [];
    const seen = new Set();

    for (const server of servers) {
      const rawLink = server && (
        server.link ||
        server.url
      );

      const link = fixUrl(
        rawLink,
        streamResult.base
      );

      if (!link || seen.has(link)) continue;

      seen.add(link);

      if (!isDirectLink(link, server.type)) continue;

      const quality = parseQuality(server.quality);

      const episodeLabel = isTv
        ? " S" +
          String(seasonNumber).padStart(2, "0") +
          "•E" +
          String(requestedEpisode).padStart(2, "0")
        : "";

      output.push({
        name: quality,
        title: meta.title + episodeLabel,
        url: link,
        quality: quality,
        headers: Object.assign({}, PLAYBACK_HEADERS, {
          "Referer": (
            streamResult.base || DEFAULT_API_BASE
          ).replace(/\/+$/, "") + "/"
        })
      });
    }

    // Sort resolutions from highest to lowest.
    output.sort(function (a, b) {
      return getQualityNumber(b.quality) -
        getQualityNumber(a.quality);
    });

    console.log(
      "[Animein] Streams found:",
      output.length
    );

    console.log(
      "[Animein] Quality order:",
      output.map(function (item) {
        return item.quality;
      }).join(", ")
    );

    return output;

  } catch (error) {
    console.error(
      "[Animein] getStreams error:",
      error && error.message ? error.message : error
    );

    return [];
  }
}

module.exports = {
  getStreams
};
