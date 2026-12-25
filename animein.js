const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const ANIMEIN_HOST = "https://animeinweb.com";
const ANIMEIN_PATH = "/api/proxy/3/2";

// Helper HTTP universal (mendukung fetch maupun axios di sandbox Nuvio)
async function httpGetJson(url, customHeaders) {
  const headers = Object.assign({
    "User-Agent": "okhttp/4.12.0",
    "Accept": "application/json"
  }, customHeaders || {});

  if (typeof fetch === "function") {
    const res = await fetch(url, { headers: headers });
    const text = await res.text();
    try {
      return { ok: res.ok, status: res.status, data: JSON.parse(text), raw: text };
    } catch (e) {
      return { ok: false, status: res.status, data: null, raw: text.slice(0, 120) };
    }
  } else if (typeof axios !== "undefined") {
    const res = await axios.get(url, { headers: headers });
    return { ok: true, status: res.status, data: res.data, raw: "" };
  }
  throw new Error("Tidak ada fungsi fetch atau axios di sandbox Nuvio");
}

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbUrl = "https://api." + "themoviedb.org/3/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    const tmdbRes = await httpGetJson(tmdbUrl);

    if (!tmdbRes.data) {
      return ["ERR_TMDB_HTTP_" + tmdbRes.status + ": " + tmdbRes.raw];
    }

    const tmdbData = tmdbRes.data;
    const mainTitle = tmdbData.title || tmdbData.name;
    const origTitle = tmdbData.original_title || tmdbData.original_name;
    if (mainTitle) titles.add(mainTitle);
    if (origTitle) titles.add(origTitle);

    if (mainTitle) {
      const jikanUrl = "https://api." + "jikan.moe/v4/anime?q=" + encodeURIComponent(mainTitle) + "&limit=2";
      const jikanRes = await httpGetJson(jikanUrl);
      if (jikanRes.data && Array.isArray(jikanRes.data.data)) {
        for (const anime of jikanRes.data.data) {
          if (anime.title) titles.add(anime.title);
          if (anime.title_english) titles.add(anime.title_english);
        }
      }
    }
  } catch (e) {
    return ["ERR_META: " + String(e && e.message ? e.message : e)];
  }
  return Array.from(titles);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = [];
  const epNum = mediaType === "movie" ? 1 : Number(episode) || 1;
  const seasonNum = Number(season) || 1;
  const baseApi = ANIMEIN_HOST + ANIMEIN_PATH;

  try {
    const titles = await getAnimeTitles(tmdbId, mediaType);
    if (titles.length === 0 || titles[0].startsWith("ERR_")) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: titles[0] || "Judul kosong (tmdbId=" + tmdbId + ")",
        url: "https://example.com",
        quality: "INFO"
      });
      return streams;
    }

    let matchedMovie = null;
    let lastStatus = "Belum cek";

    for (const rawTitle of titles) {
      const queries = seasonNum > 1
        ? [rawTitle + " Season " + seasonNum, rawTitle]
        : [rawTitle];

      for (const q of queries) {
        const searchUrl = baseApi + "/movie/search?keyword=" + encodeURIComponent(q) + "&page=0";
        const res = await httpGetJson(searchUrl);
        lastStatus = "HTTP " + res.status + " (" + q + ")";

        if (!res.ok || !res.data) continue;
        const results = (res.data.data && res.data.data.movie) || res.data.data || [];

        if (Array.isArray(results) && results.length > 0) {
          matchedMovie = results[0];
          break;
        }
      }
      if (matchedMovie) break;
    }

    if (!matchedMovie || !matchedMovie.id) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Tidak ketemu | " + lastStatus,
        url: "https://example.com",
        quality: "INFO"
      });
      return streams;
    }

    const epListUrl = baseApi + "/episode/list?id_movie=" + matchedMovie.id + "&page=0";
    const epRes = await httpGetJson(epListUrl);
    const episodes = (epRes.data && epRes.data.data && epRes.data.data.episode) || (epRes.data && epRes.data.data) || [];

    const targetEp = Array.isArray(episodes)
      ? episodes.find((ep) => Number(ep.index) === epNum || Number(ep.episode) === epNum)
      : null;

    if (!targetEp || !targetEp.id) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Ketemu (" + matchedMovie.title + "), Ep " + epNum + " kosong",
        url: "https://example.com",
        quality: "INFO"
      });
      return streams;
    }

    const streamApiUrl = baseApi + "/episode/stream?id_episode=" + targetEp.id;
    const streamRes = await httpGetJson(streamApiUrl);
    const serverList = (streamRes.data && streamRes.data.data && streamRes.data.data.server) || (streamRes.data && streamRes.data.data) || [];

    for (const srv of serverList) {
      const videoUrl = srv.link || srv.url || srv.file;
      if (!videoUrl) continue;

      streams.push({
        name: "AnimeIn (" + (srv.server || srv.name || "Server") + ")",
        title: (matchedMovie.title || "Anime") + " - Ep " + epNum + " [Sub Indo]",
        url: videoUrl,
        quality: String(srv.quality || srv.resolusi || "720p"),
        headers: {
          "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36",
          "Referer": ANIMEIN_HOST + "/"
        }
      });
    }

    if (streams.length === 0) {
      streams.push({
        name: "AnimeIn [DEBUG]",
        title: "Ep " + epNum + " ada, server kosong",
        url: "https://example.com",
        quality: "INFO"
      });
    }
  } catch (err) {
    streams.push({
      name: "AnimeIn [ERROR]",
      title: "Crash: " + String(err && err.message ? err.message : err),
      url: "https://example.com",
      quality: "ERR"
    });
  }

  return streams;
}

module.exports = { getStreams };
