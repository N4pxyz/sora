
const BASE_URL = "https://mainappsv1.nanimeid.xyz/2.1.0";

// Masukkan TMDB API Key milikmu.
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

  const base = `https://api.themoviedb.org/3/${type}/${tmdbId}`;

  const key = `api_key=${encodeURIComponent(TMDB_API_KEY)}`;

  const requests = [
    fetchJson(`${base}?${key}&language=en-US`),
    fetchJson(`${base}/alternative_titles?${key}`)
  ];

  if (type === "tv" && Number(season) > 0) {
    requests.push(
      fetchJson(`${base}/season/${season}?${key}&language=en-US`)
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
    titles.push(item.title);
  }

  if (seasonData?.name) {
    titles.push(
      `${main.name || main.title} ${seasonData.name}`
    );
  }

  const uniqueTitles = [...new Set(
    titles.filter(Boolean)
  )];

  return {
    title: main.title || main.name,
    titles: uniqueTitles,
    year: (
      main.release_date ||
      main.first_air_date ||
      ""
    ).slice(0, 4)
  };
}

// ========================================
// TITLE MATCHING
// ========================================

function normalizeTitle(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function titleSimilarity(a, b) {
  const first = normalizeTitle(a);
  const second = normalizeTitle(b);

  if (!first || !second) return 0;

  if (first === second) return 100;

  if (first.includes(second) || second.includes(first)) {
    return 88;
  }

  const wordsA = new Set(first.split(/\s+/));
  const wordsB = new Set(second.split(/\s+/));

  const intersection = [...wordsA].filter(
    word => wordsB.has(word)
  ).length;

  const union = new Set([...wordsA, ...wordsB]).size;

  return union ? (intersection / union) * 80 : 0;
}

function getCandidateTitles(item) {
  return [
    item.nama_anime,
    item.title_en,
    item.title_jp,
    ...(item.aliases || []).map(a => a.alias),
    ...(item.tags_anime || [])
  ].filter(Boolean);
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

    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}

function getCandidateSeason(item) {
  const titles = getCandidateTitles(item);

  for (const title of titles) {
    const season = getSeasonNumber(title);

    if (season !== null) return season;
  }

  return null;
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
    queries.map(q => q.trim()).filter(Boolean)
  )].slice(0, 8);

  const candidates = new Map();

  for (const query of uniqueQueries) {
    try {
      const url = `${BASE_URL}/anime/search?q=${encodeURIComponent(query)}`;
      const result = await fetchJson(url);

      for (const item of result.data || []) {
        if (item.id != null) {
          candidates.set(String(item.id), item);
        }
      }
    } catch (error) {
      // Lanjutkan pencarian dengan judul berikutnya.
    }
  }

  let bestItem = null;
  let bestScore = -Infinity;

  for (const item of candidates.values()) {
    const label = String(item.label_anime || "").toLowerCase();

    // Pisahkan film dan serial TV.
    if (mediaType === "movie") {
      if (label && !label.includes("movie")) continue;
    } else {
      if (label.includes("movie")) continue;
    }

    const candidateTitles = getCandidateTitles(item);

    let score = 0;

    for (const sourceTitle of meta.titles) {
      for (const candidateTitle of candidateTitles) {
        score = Math.max(
          score,
          titleSimilarity(sourceTitle, candidateTitle)
        );
      }
    }

    // Prioritas pencocokan season.
    if (mediaType !== "movie") {
      const candidateSeason = getCandidateSeason(item);

      if (Number(season) > 1) {
        if (candidateSeason === Number(season)) {
          score += 45;
        } else if (candidateSeason !== null) {
          score -= 45;
        } else {
          score -= 12;
        }
      } else if (candidateSeason !== null && candidateSeason > 1) {
        score -= 35;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  if (!bestItem || bestScore < 35) {
    return null;
  }

  return bestItem;
}

// ========================================
// ANIME DETAIL
// ========================================

async function getAnimeDetail(id) {
  const result = await fetchJson(
    `${BASE_URL}/anime/${id}`
  );

  return result.data || null;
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

  if (match) {
    return Number(match[1]);
  }

  return index + 1;
}

function selectEpisode(detail, mediaType, episodeNumber) {
  const episodes = detail?.episodes || [];

  if (!episodes.length) return null;

  // Film menggunakan satu entri episode.
  if (mediaType === "movie") {
    return episodes[0];
  }

  // Cari nomor episode yang benar.
  const target = Number(episodeNumber);

  return episodes.find((item, index) => {
    return getEpisodeNumber(item, index) === target;
  }) || null;
}

// ========================================
// QUALITY SORTING
// ========================================

function qualityRank(value) {
  const match = String(value || "").match(/(\d+)p/i);

  return match ? Number(match[1]) : 0;
}

// ========================================
// MAIN STREAM FUNCTION
// ========================================

async function getStreams(
  tmdbId,
  mediaType,
  season,
  episode
) {
  try {
    const type = mediaType === "movie" ? "movie" : "tv";

    if (!TMDB_API_KEY || TMDB_API_KEY === "YOUR_TMDB_API_KEY") {
      throw new Error("TMDB API Key belum diisi");
    }

    // 1. Ambil metadata TMDB.
    const meta = await getTmdbInfo(
      tmdbId,
      type,
      season
    );

    // 2. Cari anime di NanimeID.
    const anime = await searchNanimeID(
      meta,
      type,
      season
    );

    if (!anime) return [];

    // 3. Ambil detail anime.
    const detail = await getAnimeDetail(anime.id);

    if (!detail) return [];

    // 4. Pilih episode atau film.
    const selectedEpisode = selectEpisode(
      detail,
      type,
      episode
    );

    if (!selectedEpisode) return [];

    // 5. Ambil daftar kualitas.
    const qualities = selectedEpisode.qualities || [];

    const sortedQualities = [...qualities].sort(
      (a, b) => qualityRank(b.nama_quality) -
                qualityRank(a.nama_quality)
    );

    const streams = [];

    for (const item of sortedQualities) {
      const url = item.source_quality;

      // Terima URL video HTTP/HTTPS,
      // termasuk URL yang tidak berakhiran .mp4.
      if (
        typeof url !== "string" ||
        !/^https?:\/\//i.test(url)
      ) {
        continue;
      }

      const quality = item.nama_quality || "Unknown";

      let title;

      if (type === "movie") {
        title = `${meta.title} • ${quality}`;
      } else {
        title = `${meta.title} • S${season}E${episode} • ${quality}`;
      }

      streams.push({
        name: "NanimeID",
        title,
        url,
        quality,
        headers: STREAM_HEADERS
      });
    }

    return streams;

  } catch (error) {
    console.error("NanimeID Error:", error);
    return [];
  }
}

// ========================================
// EXPORT
// ========================================

module.exports = {
  getStreams
};
