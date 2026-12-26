
/*
 * Animein provider for Nuvio
 * Supports direct MP4/M3U8/GoogleVideo-style links.
 * Improved movie title matching and search aliases.
 * Resolves individual season IDs before fetching episodes.
 * Embedded servers requiring CloudStream loadExtractor are not resolved.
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

function getArray(root, keys) {
  if (!root) return [];

  const data = root.data;

  if (Array.isArray(data)) return data;

  if (data && typeof data === "object") {
    for (const key of keys) {
      if (Array.isArray(data[key])) return data[key];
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
    if (Array.isArray(root[key])) return root[key];
  }

  return [];
}

function cleanTitle(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[：:]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\b( season \d+| s\d+| cour \d+)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleScore(candidate, titles) {
  const c = cleanTitle(candidate);

  if (!c) return 0;

  let best = 0;

  for (const raw of titles) {
    const t = cleanTitle(raw);

    if (!t) continue;

    if (c === t) {
      best = Math.max(best, 100);
    } else if (c.includes(t) || t.includes(c)) {
      best = Math.max(best, 80);
    } else {
      const words = t.split(" ").filter(Boolean);

      const matches = words.filter(function (word) {
        return c.includes(word);
      }).length;

      if (words.length) {
        best = Math.max(
          best,
          60 * matches / words.length
        );
      }
    }
  }

  return best;
}

function getMovieAliases(titles) {
  const aliases = [];

  for (const title of titles) {
    const normalized = cleanTitle(title);

    if (
      normalized === "your name" ||
      normalized === "your name kimi no na wa" ||
      normalized === "kimi no na wa" ||
      normalized === "kimi no nawa" ||
      normalized === "kimi no namae"
    ) {
      aliases.push(
        "Your Name",
        "Your Name.",
        "Kimi no Na wa",
        "Kimi No Nawa",
        "Kimi no Nawa",
        "Kimi no Namae"
      );
    }
  }

  return Array.from(new Set(aliases));
}

async function getTmdbInfo(tmdbId, mediaType) {
  const type = mediaType === "tv" ? "tv" : "movie";

  const url = "https://api.themoviedb.org/3/" +
    type + "/" +
    encodeURIComponent(String(tmdbId)) +
    "?api_key=" + encodeURIComponent(TMDB_API_KEY) +
    "&language=en-US";

  const info = await fetchJson(url, {});

  if (!info) return null;

  const title = info.title || info.name || "";

  const titles = [
    title,
    info.original_title,
    info.original_name
  ].filter(Boolean);

  const altUrl = "https://api.themoviedb.org/3/" +
    type + "/" +
    encodeURIComponent(String(tmdbId)) +
    "/alternative_titles?api_key=" +
    encodeURIComponent(TMDB_API_KEY);

  const alt = await fetchJson(altUrl, {});

  const altList = alt && (alt.titles || alt.results);

  if (Array.isArray(altList)) {
    for (const item of altList) {
      const name = item && (item.title || item.name);

      if (name && !titles.includes(name)) {
        titles.push(name);
      }
    }
  }

  const aliases = type === "movie"
    ? getMovieAliases(titles)
    : [];

  for (const alias of aliases) {
    if (!titles.includes(alias)) {
      titles.push(alias);
    }
  }

  return {
    title: title,
    titles: titles,
    year: String(
      info.release_date || info.first_air_date || ""
    ).slice(0, 4),
    seasonCount: info.number_of_seasons || 1
  };
}

async function searchAnimein(titles) {
  const candidates = Array.from(new Set([
    ...titles,
    ...getMovieAliases(titles)
  ].filter(Boolean)));

  let best = null;
  let bestScore = 0;

  for (const title of candidates) {
    const result = await apiGet("3/2/explore/movie", {
      page: 0,
      sort: "views",
      keyword: title
    });

    if (!result) continue;

    const items = getArray(
      result.json,
      ["movie", "movies", "list", "items", "results"]
    );

    for (const item of items) {
      const name = item &&
        (item.title || item.movie_title || item.name);

      const id = item && (item.id || item.id_movie);

      if (!name || !id) continue;

      const score = titleScore(name, candidates);

      if (score > bestScore) {
        bestScore = score;

        best = {
          id: String(id),
          title: name,
          base: result.base
        };
      }
    }

    if (bestScore >= 99) return best;
  }

  return bestScore >= 55 ? best : null;
}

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

  if (!detailResult || !detailResult.json) return null;

  const data = detailResult.json.data;

  const seasons = data && Array.isArray(data.season)
    ? data.season
    : [];

  if (!seasons.length) {
    return String(animeId);
  }

  const wanted = getSeasonNumber(requestedSeason);

  const selected = seasons.find(function (item) {
    const seasonNumber = getSeasonNumber(item.season);
    return seasonNumber === wanted;
  });

  return selected && selected.id != null
    ? String(selected.id)
    : null;
}

function parseQuality(value) {
  const match = String(value || "").match(/(\d{3,4})/);

  return match ? match[1] + "p" : "Unknown";
}

function isDirectLink(url, type) {
  const value = String(url || "").toLowerCase();

  return String(type || "").toLowerCase() === "direct" ||
    /\.(mp4|m3u8)(?:$|[?#])/i.test(value) ||
    value.includes("googlevideo") ||
    value.includes("storages.animein") ||
    value.includes("assets_xyz");
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const meta = await getTmdbInfo(tmdbId, mediaType);

    if (!meta || !meta.titles.length) return [];

    const anime = await searchAnimein(meta.titles);

    if (!anime) {
      console.log("[Animein] No matching title:", meta.title);
      return [];
    }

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
      "3/2/movie/episode/" + encodeURIComponent(seasonId)
    );

    if (!epResult) return [];

    const episodes = getArray(
      epResult.json,
      ["episode", "episodes", "list", "items"]
    );

    if (!episodes.length) return [];

    const requestedEpisode = isTv
      ? Number(episode || 1)
      : null;

    const target = isTv
      ? episodes.find(function (item, index) {
          return getEpisodeNumber(item, index) === requestedEpisode;
        })
      : episodes[0];

    if (!target || target.id == null) return [];

    const streamResult = await apiGet(
      "3/2/episode/streamnew/" +
      encodeURIComponent(String(target.id))
    );

    const streamData = streamResult &&
      streamResult.json &&
      streamResult.json.data;

    const servers = streamData &&
      Array.isArray(streamData.server)
      ? streamData.server
      : [];

    const output = [];
    const seen = new Set();

    for (const server of servers) {
      const rawLink = server && (server.link || server.url);

      const link = fixUrl(rawLink, streamResult.base);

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
