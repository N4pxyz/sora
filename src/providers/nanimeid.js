
/*
 * NanimeID Provider for Nuvio
 * Version 1.1.1
 *
 * Fix:
 * - Support tags_anime as title aliases
 * - Strict title matching retained
 * - Movie / TV / OVA / Special separation
 * - Release year validation
 * - Season and episode matching
 * - Automatic quality sorting
 * - Duplicate stream removal
 */

const BASE_URL = "https://mainappsv1.nanimeid.xyz/2.1.0";

// Gunakan TMDB API Key BARU setelah merotasi key lama.
const TMDB_API_KEY = "0e00e678e04e76d69b2fc7783a5f8d8a";

const API_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121.0.0.0 Mobile Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Referer": "https://nanimeid.xyz/"
};

const STREAM_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121.0.0.0 Mobile Safari/537.36",
  "Referer": "https://nanimeid.xyz/"
};

// ========================================
// HTTP
// ========================================

async function fetchJson(url, headers = API_HEADERS) {
  const response = await fetch(url, { headers });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

// ========================================
// TMDB METADATA
// ========================================

async function getTmdbInfo(tmdbId, mediaType, season) {
  const type = mediaType === "movie" ? "movie" : "tv";

  const base = `https://api.themoviedb.org/3/${type}/${encodeURIComponent(tmdbId)}`;
  const key = `api_key=${encodeURIComponent(TMDB_API_KEY)}`;

  const requests = [
    fetchJson(`${base}?${key}&language=en-US`),
    fetchJson(`${base}/alternative_titles?${key}`)
  ];

  if (type === "tv" && Number(season) > 0) {
    requests.push(
      fetchJson(`${base}/season/${encodeURIComponent(season)}?${key}&language=en-US`)
    );
  }

  const results = await Promise.allSettled(requests);

  const main = results[0].status === "fulfilled"
    ? results[0].value
    : null;

  if (!main) {
    throw new Error("TMDB metadata tidak ditemukan");
  }

  const alternative = results[1].status === "fulfilled"
    ? results[1].value
    : {};

  const seasonData = results[2]?.status === "fulfilled"
    ? results[2].value
    : null;

  const titles = [
    main.title,
    main.name,
    main.original_title,
    main.original_name
  ];

  const altTitles = [
    ...(alternative.titles || []),
    ...(alternative.results || [])
  ];

  for (const item of altTitles) {
    const name = item && (item.title || item.name);

    if (name) titles.push(name);
  }

  if (seasonData?.name) {
    titles.push(`${main.name || main.title} ${seasonData.name}`);
  }

  return {
    title: main.title || main.name,
    titles: [...new Set(titles.filter(Boolean))],
    year: String(
      main.release_date ||
      main.first_air_date ||
      ""
    ).slice(0, 4)
  };
}

// ========================================
// TITLE NORMALIZATION
// ========================================

function normalizeTitle(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeBaseTitle(value) {
  return normalizeTitle(value)
    .replace(/\bseason\s+\d+\b/g, " ")
    .replace(/\b\d+(?:st|nd|rd|th)\s+season\b/g, " ")
    .replace(/\bpart\s+\d+\b/g, " ")
    .replace(/\bs\d+\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ========================================
// CANDIDATE TITLE EXTRACTION
// ========================================

function addAliasValues(output, value) {
  if (!value) return;

  if (typeof value === "string") {
    // Support comma / pipe separated aliases.
    output.push(
      ...value.split(/[,|]/)
    );
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      addAliasValues(output, item);
    }
    return;
  }

  if (typeof value === "object") {
    addAliasValues(output, [
      value.alias,
      value.title,
      value.nama_anime,
      value.name,
      value.tag
    ]);
  }
}

function getCandidateTitles(item) {
  const output = [
    item.nama_anime,
    item.title_en,
    item.title_jp
  ];

  // Original aliases.
  addAliasValues(output, item.aliases);

  // FIX: NanimeID stores alternative titles here.
  addAliasValues(output, item.tags_anime);

  return [...new Set(
    output
      .filter(value => typeof value === "string")
      .map(value => value.trim())
      .filter(Boolean)
  )];
}

// ========================================
// RELEASE YEAR
// ========================================

function getReleaseYear(item) {
  const values = [
    item.tahun,
    item.tahun_anime,
    item.tahun_rilis,
    item.year,
    item.release_year,
    item.release_date,
    item.first_air_date,
    item.tanggal_rilis,
    item.date
  ];

  for (const value of values) {
    const match = String(value || "").match(/\b(19|20)\d{2}\b/);

    if (match) return match[0];
  }

  return "";
}

// ========================================
// MEDIA TYPE VALIDATION
// ========================================

function getItemMediaType(item) {
  return [
    item.label_anime,
    item.type,
    item.media_type,
    item.movie_type,
    item.category,
    item.kind
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function isWrongMediaType(item, mediaType) {
  const type = getItemMediaType(item);

  if (!type) return false;

  const isSpecial = /\b(ova|oad|special|episode)\b/i.test(type);
  const isSeries = /\b(tv|series|tv series)\b/i.test(type);
  const isMovie = /\b(movie|film)\b/i.test(type);

  if (mediaType === "movie") {
    return isSpecial || isSeries;
  }

  return isMovie || isSpecial;
}

// ========================================
// SEASON DETECTION
// ========================================

function getSeasonNumber(value) {
  const text = String(value || "");

  const patterns = [
    /\bseason\s*(\d+)\b/i,
    /\b(\d+)(?:st|nd|rd|th)\s*season\b/i,
    /\bpart\s*(\d+)\b/i,
    /\bs(\d+)\b/i,
    /第\s*(\d+)\s*期/,
    /\b(\d+)\s*期/
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match) return Number(match[1]);
  }

  return null;
}

function getCandidateSeason(item) {
  const values = [
    item.season,
    item.season_number,
    item.nomor_season,
    item.nama_anime,
    item.title_en,
    item.title_jp
  ];

  for (const value of values) {
    const season = getSeasonNumber(value);

    if (season !== null) return season;
  }

  return null;
}

// ========================================
// STRICT TITLE MATCHING
// ========================================

function titleScore(candidate, titles, mediaType, year, item) {
  const candidateTitle = normalizeTitle(candidate);
  const candidateBase = normalizeBaseTitle(candidate);

  if (!candidateTitle || !candidateBase) return 0;

  if (isWrongMediaType(item, mediaType)) {
    return 0;
  }

  const exactMatch = titles.some(function(title) {
    const normalized = normalizeTitle(title);
    const base = normalizeBaseTitle(title);

    return (
      candidateTitle === normalized ||
      candidateBase === base
    );
  });

  if (!exactMatch) return 0;

  const itemYear = getReleaseYear(item);

  if (year && itemYear && year !== itemYear) {
    return 0;
  }

  if (mediaType === "movie") {
    const type = getItemMediaType(item);

    if (/\b(tv|series|ova|oad|special|episode)\b/i.test(type)) {
      return 0;
    }
  }

  return 100;
}

// ========================================
// NANIMEID SEARCH
// ========================================

async function searchNanimeID(meta, mediaType, season) {
  const queries = [...meta.titles];

  if (mediaType !== "movie" && Number(season) > 1) {
    queries.push(
      `${meta.title} season ${season}`,
      `${meta.title} ${season}`
    );
  }

  const uniqueQueries = [...new Set(
    queries.map(q => String(q).trim()).filter(Boolean)
  )];

  const candidates = new Map();

  for (const query of uniqueQueries) {
    try {
      const url = `${BASE_URL}/anime/search?q=${encodeURIComponent(query)}`;
      const result = await fetchJson(url);

      const items = Array.isArray(result.data)
        ? result.data
        : [];

      for (const item of items) {
        if (item && item.id != null) {
          candidates.set(String(item.id), item);
        }
      }
    } catch (error) {
      console.log("[NanimeID] Search failed:", error.message);
    }
  }

  let bestItem = null;
  let bestScore = 0;

  for (const item of candidates.values()) {
    const candidateTitles = getCandidateTitles(item);

    if (!candidateTitles.length) continue;

    let score = 0;

    for (const candidateTitle of candidateTitles) {
      score = Math.max(
        score,
        titleScore(
          candidateTitle,
          meta.titles,
          mediaType,
          meta.year,
          item
        )
      );
    }

    if (mediaType !== "movie") {
      const requestedSeason = Number(season || 1);
      const candidateSeason = getCandidateSeason(item);

      if (requestedSeason > 1) {
        if (
          candidateSeason !== null &&
          candidateSeason !== requestedSeason
        ) {
          score = 0;
        }
      } else if (
        candidateSeason !== null &&
        candidateSeason > 1
      ) {
        score = 0;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  if (!bestItem || bestScore !== 100) {
    console.log("[NanimeID] No exact title match");
    return null;
  }

  console.log(
    "[NanimeID] Matched:",
    bestItem.nama_anime,
    "Score:",
    bestScore
  );

  return bestItem;
}

// ========================================
// ANIME DETAIL
// ========================================

async function getAnimeDetail(id) {
  const result = await fetchJson(
    `${BASE_URL}/anime/${encodeURIComponent(String(id))}`
  );

  return result && result.data
    ? result.data
    : null;
}

// ========================================
// EPISODE MATCHING
// ========================================

function getEpisodeNumber(item, index) {
  const number = Number(item.nomor_episode);

  if (Number.isFinite(number) && number > 0) {
    return number;
  }

  const match = String(
    item.judul_episode || ""
  ).match(/episode\s*(\d+)/i);

  if (match) return Number(match[1]);

  return index + 1;
}

function selectEpisode(detail, mediaType, episodeNumber) {
  const episodes = detail?.episodes || [];

  if (!episodes.length) return null;

  if (mediaType === "movie") {
    return episodes[0];
  }

  const target = Number(episodeNumber || 1);

  return episodes.find(function(item, index) {
    return getEpisodeNumber(item, index) === target;
  }) || null;
}

// ========================================
// QUALITY SORTING
// ========================================

function qualityRank(value) {
  const match = String(value || "").match(/(\d{3,4})/);

  return match ? Number(match[1]) : 0;
}

// ========================================
// MAIN STREAM FUNCTION
// ========================================

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const type = mediaType === "movie" ? "movie" : "tv";

    if (
      !TMDB_API_KEY ||
      TMDB_API_KEY === "YOUR_NEW_TMDB_API_KEY"
    ) {
      throw new Error("TMDB API Key belum diisi");
    }

    // 1. TMDB metadata.
    const meta = await getTmdbInfo(
      tmdbId,
      type,
      season
    );

    if (!meta || !meta.titles.length) {
      return [];
    }

    // 2. Search NanimeID.
    const anime = await searchNanimeID(
      meta,
      type,
      season
    );

    if (!anime) return [];

    // 3. Anime detail.
    const detail = await getAnimeDetail(anime.id);

    if (!detail) return [];

    // 4. Select episode.
    const selectedEpisode = selectEpisode(
      detail,
      type,
      episode
    );

    if (!selectedEpisode) return [];

    // 5. Get qualities.
    const qualities = Array.isArray(selectedEpisode.qualities)
      ? selectedEpisode.qualities
      : [];

    const streams = [];
    const seenUrls = new Set();

    for (const item of qualities) {
      const url = item && item.source_quality;

      if (
        typeof url !== "string" ||
        !/^https?:\/\//i.test(url)
      ) {
        continue;
      }

      if (seenUrls.has(url)) continue;

      seenUrls.add(url);

      const quality = item.nama_quality || "Unknown";

      const title = type === "movie"
        ? `${meta.title} • ${quality}`
        : `${meta.title} • S${String(season || 1).padStart(2, "0")}E${String(episode || 1).padStart(2, "0")} • ${quality}`;

      streams.push({
        name: "NanimeID",
        title,
        url,
        quality,
        headers: Object.assign({}, STREAM_HEADERS)
      });
    }

    // 6. Highest resolution first.
    streams.sort(function(a, b) {
      return qualityRank(b.quality) - qualityRank(a.quality);
    });

    console.log(
      "[NanimeID] Streams found:",
      streams.length
    );

    console.log(
      "[NanimeID] Quality order:",
      streams.map(item => item.quality).join(", ")
    );

    return streams;

  } catch (error) {
    console.error(
      "[NanimeID] Error:",
      error && error.message ? error.message : error
    );

    return [];
  }
}

// ========================================
// EXPORT
// ========================================

module.exports = {
  getStreams
};
