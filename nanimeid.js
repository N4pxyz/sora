
/*
 * NanimeID provider for Nuvio
 * Supports direct MP4 streams.
 * Uses TMDB metadata for title matching.
 */

const TMDB_API_KEY = "0e00e678e04e76d69b2fc7783a5f8d8a";

const BASE_URL = "https://mainappsv1.nanimeid.xyz";
const API_VERSION = "2.1.0";

const API_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Referer": "https://nanimeid.xyz"
};

async function fetchJson(url, headers) {
  try {
    const response = await fetch(url, {
      headers: headers || API_HEADERS
    });

    if (!response || !response.ok) return null;
    return await response.json();
  } catch (error) {
    console.error("[NanimeID] Request failed:", error);
    return null;
  }
}

function cleanTitle(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[：:]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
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
      const matches = words.filter(word => c.includes(word)).length;

      if (words.length) {
        best = Math.max(best, 60 * matches / words.length);
      }
    }
  }

  return best;
}

async function getTmdbInfo(tmdbId, mediaType) {
  const type = mediaType === "tv" ? "tv" : "movie";

  const url = "https://api.themoviedb.org/3/" +
    type + "/" + encodeURIComponent(String(tmdbId)) +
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
    type + "/" + encodeURIComponent(String(tmdbId)) +
    "/alternative_titles?api_key=" +
    encodeURIComponent(TMDB_API_KEY);

  const alt = await fetchJson(altUrl, {});
  const altList = alt && (alt.titles || alt.results);

  if (Array.isArray(altList)) {
    for (const item of altList) {
      const name = item && (item.title || item.name);
      if (name && !titles.includes(name)) titles.push(name);
    }
  }

  return { title, titles };
}

async function searchNanimeID(titles) {
  let best = null;
  let bestScore = 0;

  for (const title of titles.slice(0, 5)) {
    const url = BASE_URL + "/" + API_VERSION +
      "/anime/search?q=" + encodeURIComponent(title);

    const result = await fetchJson(url);
    const items = result && Array.isArray(result.data)
      ? result.data
      : [];

    for (const item of items) {
      if (!item || item.id == null || !item.nama_anime) continue;

      const score = titleScore(item.nama_anime, titles);

      if (score > bestScore) {
        bestScore = score;
        best = item;
      }

      if (bestScore >= 99) return best;
    }
  }

  return bestScore >= 55 ? best : null;
}

async function getAnimeDetail(id) {
  const url = BASE_URL + "/" + API_VERSION +
    "/anime/" + encodeURIComponent(String(id));

  const result = await fetchJson(url);

  return result && result.data ? result.data : null;
}

function getEpisodeNumber(item, index) {
  const number = Number(item && item.nomor_episode);

  return Number.isFinite(number) && number > 0
    ? number
    : index + 1;
}

function parseQuality(value) {
  const match = String(value || "").match(/(\d{3,4})/);
  return match ? Number(match[1]) : 0;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const meta = await getTmdbInfo(tmdbId, mediaType);
    if (!meta || !meta.titles.length) return [];

    const anime = await searchNanimeID(meta.titles);

    if (!anime) {
      console.log("[NanimeID] Anime not found:", meta.title);
      return [];
    }

    const detail = await getAnimeDetail(anime.id);

    if (!detail || !Array.isArray(detail.episodes)) return [];

    const isTv = mediaType === "tv";
    const requestedEpisode = isTv ? Number(episode || 1) : 1;

    const selectedEpisode = isTv
      ? detail.episodes.find((item, index) =>
          getEpisodeNumber(item, index) === requestedEpisode
        )
      : detail.episodes[0];

    if (!selectedEpisode) return [];

    const qualities = Array.isArray(selectedEpisode.qualities)
      ? selectedEpisode.qualities
      : [];

    const output = [];
    const seen = new Set();

    for (const item of qualities) {
      const link = item && item.source_quality;

      if (!link || !/^https?:\/\//i.test(link)) continue;
      if (!/\.mp4(?:$|[?#])/i.test(link)) continue;
      if (seen.has(link)) continue;

      seen.add(link);

      const quality = parseQuality(item.nama_quality);

      output.push({
        name: "NanimeID",
        title: meta.title +
          (isTv ? " - Episode " + requestedEpisode : "") +
          (item.nama_quality ? " - " + item.nama_quality : ""),
        url: link,
        quality: quality,
        headers: API_HEADERS
      });
    }

    return output;
  } catch (error) {
    console.error("[NanimeID] getStreams error:", error);
    return [];
  }
}

module.exports = {
  getStreams
};
