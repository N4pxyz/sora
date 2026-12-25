const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const ANIMEIN_HOST = "https://animeinweb.com";
const ANIMEIN_PATH = "/api/proxy/3/2";

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbUrl = "https://themoviedb.org" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    const tmdbRes = await fetch(tmdbUrl);
    const tmdbData = await tmdbRes.json();

    const mainTitle = tmdbData.title || tmdbData.name;
    const origTitle = tmdbData.original_title || tmdbData.original_name;
    if (mainTitle) titles.add(mainTitle);
    if (origTitle) titles.add(origTitle);

    if (mainTitle) {
      const jikanUrl = "https://jikan.moe" + encodeURIComponent(mainTitle) + "&limit=2";
      const jikanRes = await fetch(jikanUrl);
      const jikanData = await jikanRes.json();
      if (Array.isArray(jikanData.data)) {
        for (const anime of jikanData.data) {
          if (anime.title) titles.add(anime.title);
          if (anime.title_english) titles.add(anime.title_english);
          if (Array.isArray(anime.title_synonyms)) {
            anime.title_synonyms.forEach((s) => titles.add(s));
          }
        }
      }
    }
  } catch (e) {
    console.error("[AnimeIn] Metadata error:", e.message);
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
    if (titles.length === 0) return [];

    let matchedMovie = null;

    for (const rawTitle of titles) {
      const queries = seasonNum > 1
        ? [rawTitle + " Season " + seasonNum, rawTitle + " " + seasonNum, rawTitle]
        : [rawTitle];

      for (const q of queries) {
        const searchUrl = baseApi + "/movie/search?keyword=" + encodeURIComponent(q) + "&page=0";
        const res = await fetch(searchUrl, {
          headers: {
            "User-Agent": "okhttp/4.12.0",
            "Accept": "application/json"
          }
        });

        if (!res.ok) continue;
        const json = await res.json();
        const results = json?.data?.movie || json?.data || [];

        if (Array.isArray(results) && results.length > 0) {
          matchedMovie = results[0];
          break;
        }
      }
      if (matchedMovie) break;
    }

    if (!matchedMovie || !matchedMovie.id) return [];

    let targetEp = null;
    for (let page = 0; page <= 2; page++) {
      const epListUrl = baseApi + "/episode/list?id_movie=" + matchedMovie.id + "&page=" + page;
      const epRes = await fetch(epListUrl, {
        headers: { "User-Agent": "okhttp/4.12.0" }
      });
      if (!epRes.ok) break;
      const epJson = await epRes.json();
      const episodes = epJson?.data?.episode || epJson?.data || [];
      if (!Array.isArray(episodes) || episodes.length === 0) break;

      targetEp = episodes.find(
        (ep) => Number(ep.index) === epNum || Number(ep.episode) === epNum
      );
      if (targetEp) break;
    }

    if (!targetEp || !targetEp.id) return [];

    const streamApiUrl = baseApi + "/episode/stream?id_episode=" + targetEp.id;
    const streamRes = await fetch(streamApiUrl, {
      headers: { "User-Agent": "okhttp/4.12.0" }
    });
    const streamJson = await streamRes.json();
    const serverList = streamJson?.data?.server || streamJson?.data || [];

    for (const srv of serverList) {
      const videoUrl = srv.link || srv.url || srv.file;
      if (!videoUrl) continue;

      const quality = srv.quality || srv.resolusi || "720p";
      const serverName = srv.server || srv.name || "AnimeIn";

      streams.push({
        name: "AnimeIn (" + serverName + ")",
        title: (matchedMovie.title || "Anime") + " - Ep " + epNum + " [Sub Indo]",
        url: videoUrl,
        quality: String(quality),
        headers: {
          "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36",
          "Referer": ANIMEIN_HOST + "/"
        }
      });
    }
  } catch (err) {
    console.error("[AnimeIn] Error:", err.message);
  }

  return streams;
}

module.exports = { getStreams };
