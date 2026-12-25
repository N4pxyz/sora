const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const NANIME_API = "https://nanimeid.xyz";

async function httpGetJson(url) {
  const headers = {
    "User-Agent": "okhttp/4.12.0",
    "Accept": "application/json"
  };

  if (typeof fetch === "function") {
    const res = await fetch(url, { headers: headers });
    const text = await res.text();
    try {
      return { ok: res.ok, status: res.status, data: JSON.parse(text) };
    } catch (e) {
      return { ok: false, status: res.status, data: null };
    }
  } else if (typeof axios !== "undefined") {
    const res = await axios.get(url, { headers: headers, validateStatus: () => true });
    return { ok: res.status >= 200 && res.status < 300, status: res.status, data: res.data };
  }
  return { ok: false, status: 0, data: null };
}

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbUrl = "https://api." + "themoviedb.org/3/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    const tmdbRes = await httpGetJson(tmdbUrl);
    if (!tmdbRes.data) return [];

    const mainTitle = tmdbRes.data.title || tmdbRes.data.name;
    const origTitle = tmdbRes.data.original_title || tmdbRes.data.original_name;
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
  } catch (e) {}
  return Array.from(titles);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = [];
  const epNum = mediaType === "movie" ? 1 : Number(episode) || 1;
  const seasonNum = Number(season) || 1;

  try {
    const titles = await getAnimeTitles(tmdbId, mediaType);
    if (titles.length === 0) return [];

    let matchedAnime = null;

    for (const rawTitle of titles) {
      const queries = seasonNum > 1
        ? [rawTitle + " Season " + seasonNum, rawTitle]
        : [rawTitle];

      for (const q of queries) {
        const searchUrl = NANIME_API + "/search?q=" + encodeURIComponent(q);
        const res = await httpGetJson(searchUrl);
        if (!res.ok || !res.data) continue;

        const list = res.data.data || res.data.results || res.data || [];
        if (Array.isArray(list) && list.length > 0) {
          matchedAnime = list[0];
          break;
        }
      }
      if (matchedAnime) break;
    }

    const animeSlug = matchedAnime && (matchedAnime.slug || matchedAnime.id || matchedAnime.endpoint);
    if (!animeSlug) return [];

    const detailUrl = NANIME_API + "/anime/" + animeSlug;
    const detailRes = await httpGetJson(detailUrl);
    const detailData = (detailRes.data && detailRes.data.data) || detailRes.data || {};
    const epList = detailData.episode_lists || detailData.episodes || [];

    const targetEp = Array.isArray(epList)
      ? epList.find((ep) => {
          const num = ep.episode_number || ep.episode || ep.index || String(ep.title || "").match(/(\d+)/)?.[1];
          return Number(num) === epNum;
        })
      : null;

    const epSlug = targetEp && (targetEp.slug || targetEp.id || targetEp.endpoint);
    if (!epSlug) return [];

    const streamUrl = NANIME_API + "/episode/" + epSlug;
    const streamRes = await httpGetJson(streamUrl);
    const streamData = (streamRes.data && streamRes.data.data) || streamRes.data || {};

    const directUrl = streamData.stream_url || streamData.url || streamData.video_url;
    if (directUrl) {
      streams.push({
        name: "NanimeID (Direct)",
        title: (matchedAnime.title || "Anime") + " - Ep " + epNum + " [Sub Indo]",
        url: directUrl,
        quality: "720p",
        headers: { "User-Agent": "okhttp/4.12.0" }
      });
    }

    const mirrorList = streamData.mirrors || streamData.servers || streamData.streams || [];
    if (Array.isArray(mirrorList)) {
      for (const m of mirrorList) {
        const u = m.url || m.link || m.src;
        if (!u) continue;
        streams.push({
          name: "NanimeID (" + (m.server || m.name || m.quality || "Server") + ")",
          title: (matchedAnime.title || "Anime") + " - Ep " + epNum + " [Sub Indo]",
          url: u,
          quality: String(m.quality || "720p"),
          headers: { "User-Agent": "okhttp/4.12.0" }
        });
      }
    }
  } catch (e) {}

  return streams;
}

module.exports = { getStreams };
