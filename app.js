(function () {
  'use strict';

  // DOM Elements
  const gridEl = document.getElementById('grid');
  const loadingEl = document.getElementById('loading');
  const noticeEl = document.getElementById('notice');
  const refreshBtn = document.getElementById('refreshBtn');
  const apiKeyBtn = document.getElementById('apiKeyBtn');
  const apiKeyModal = document.getElementById('apiKeyModal');
  const apiKeyInput = document.getElementById('apiKeyInput');
  const saveApiKeyBtn = document.getElementById('saveApiKey');
  const cancelApiKeyBtn = document.getElementById('cancelApiKey');

  // Constants
  const LS_API_KEY = 'YT_API_KEY';
  const CACHE_KEY_PREFIX = 'KR_SHORTS_TODAY_CACHE';
  const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
  const MAX_RESULTS_PER_PAGE = 50;
  const MAX_PAGES = 5; // up to 250 items scan
  const TARGET_COUNT = 9; // show up to 9 items
  const REGION_CODE = 'KR';

  // Utilities
  function show(el) { el.classList.remove('hidden'); }
  function hide(el) { el.classList.add('hidden'); }

  function setNotice(message, isError = false) {
    if (!message) {
      hide(noticeEl);
      noticeEl.textContent = '';
      return;
    }
    noticeEl.textContent = message;
    noticeEl.style.background = isError ? '#2a1a1d' : '#1a2a25';
    noticeEl.style.color = isError ? '#ffb3be' : '#b3ffdd';
    noticeEl.style.borderColor = isError ? '#4a2a2f' : '#2a4a3c';
    show(noticeEl);
  }

  function getKSTDate(date) {
    // Convert given date to KST local time by round-tripping through locale string
    return new Date(date.toLocaleString('en-US', { timeZone: 'Asia/Seoul' }));
  }

  function formatKSTDateISO(date) {
    const k = getKSTDate(date);
    const y = k.getFullYear();
    const m = String(k.getMonth() + 1).padStart(2, '0');
    const d = String(k.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function rfc3339KSTStartOfToday() {
    // Example: 2025-09-09T00:00:00+09:00
    const dateStr = formatKSTDateISO(new Date());
    return `${dateStr}T00:00:00+09:00`;
  }

  function rfc3339HoursAgoUTC(hours) {
    const d = new Date(Date.now() - hours * 60 * 60 * 1000);
    return d.toISOString();
  }

  function isSameKSTDay(a, b) {
    const ka = getKSTDate(a);
    const kb = getKSTDate(b);
    return ka.getFullYear() === kb.getFullYear() && ka.getMonth() === kb.getMonth() && ka.getDate() === kb.getDate();
  }

  function parseISODurationToSeconds(iso) {
    // Example: PT1M5S, PT45S, PT2M
    const regex = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/;
    const match = iso.match(regex);
    if (!match) return 0;
    const hours = parseInt(match[1] || '0', 10);
    const minutes = parseInt(match[2] || '0', 10);
    const seconds = parseInt(match[3] || '0', 10);
    return hours * 3600 + minutes * 60 + seconds;
  }

  function formatViewCount(n) {
    const num = typeof n === 'string' ? parseInt(n, 10) : n;
    if (num < 1000) return `조회수 ${num}회`;
    const units = [
      { v: 1e8, s: '억' },
      { v: 1e4, s: '만' },
      { v: 1e3, s: '천' }
    ];
    for (const u of units) {
      if (num >= u.v) {
        const base = Math.floor((num / u.v) * 10) / 10; // 1 decimal
        return `조회수 ${base}${u.s}회`;
      }
    }
    return `조회수 ${new Intl.NumberFormat('ko-KR').format(num)}회`;
  }

  function timeAgoKorean(date) {
    const now = new Date();
    const rtf = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' });
    const diffMs = date - now; // negative means past
    const absSec = Math.round(Math.abs(diffMs) / 1000);
    if (absSec < 60) return '방금 전';
    const absMin = Math.round(absSec / 60);
    if (absMin < 60) return rtf.format(-absMin, 'minute');
    const absHour = Math.round(absMin / 60);
    if (absHour < 24) return rtf.format(-absHour, 'hour');
    const absDay = Math.round(absHour / 24);
    return rtf.format(-absDay, 'day');
  }

  function getCacheKeyForTodayKST() {
    const dateStr = formatKSTDateISO(new Date());
    return `${CACHE_KEY_PREFIX}:${dateStr}`;
  }

  function readCache() {
    try {
      const key = getCacheKeyForTodayKST();
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items) || !parsed.timestamp) return null;
      const isFresh = Date.now() - parsed.timestamp < CACHE_TTL_MS;
      const sameDay = parsed.dateKST === formatKSTDateISO(new Date());
      if (isFresh && sameDay) {
        return parsed.items;
      }
      return null;
    } catch (e) {
      console.warn('Cache read failed', e);
      return null;
    }
  }

  function writeCache(items) {
    try {
      const key = getCacheKeyForTodayKST();
      const payload = {
        timestamp: Date.now(),
        dateKST: formatKSTDateISO(new Date()),
        items
      };
      localStorage.setItem(key, JSON.stringify(payload));
    } catch (e) {
      console.warn('Cache write failed', e);
    }
  }

  function readApiKey() {
    return localStorage.getItem(LS_API_KEY) || '';
  }

  function saveApiKey(key) {
    localStorage.setItem(LS_API_KEY, key);
  }

  function openApiKeyModal(prefill = '') {
    apiKeyInput.value = prefill;
    show(apiKeyModal);
    apiKeyInput.focus();
  }

  function closeApiKeyModal() {
    hide(apiKeyModal);
  }

  async function fetchTrendingShortsToday(apiKey) {
    const endpoint = 'https://www.googleapis.com/youtube/v3/videos';
    const collected = [];
    let pageToken = '';
    let pagesFetched = 0;

    while (pagesFetched < MAX_PAGES) {
      const params = new URLSearchParams({
        key: apiKey,
        part: 'snippet,contentDetails,statistics',
        chart: 'mostPopular',
        regionCode: REGION_CODE,
        maxResults: String(MAX_RESULTS_PER_PAGE),
      });
      if (pageToken) params.set('pageToken', pageToken);

      const url = `${endpoint}?${params.toString()}`;
      const res = await fetch(url);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`API 오류 (${res.status}): ${text}`);
      }
      const data = await res.json();
      pagesFetched += 1;

      const items = Array.isArray(data.items) ? data.items : [];
      for (const it of items) {
        try {
          const durationSec = parseISODurationToSeconds(it?.contentDetails?.duration || 'PT0S');
          const publishedAt = new Date(it?.snippet?.publishedAt);
          const isToday = isSameKSTDay(publishedAt, new Date());
          if (durationSec < 60 && isToday) {
            const viewCount = parseInt(it?.statistics?.viewCount || '0', 10);
            collected.push({
              id: it.id,
              title: it?.snippet?.title || '제목 없음',
              channelTitle: it?.snippet?.channelTitle || '채널',
              viewCount,
              publishedAt: it?.snippet?.publishedAt,
              thumbnailUrl: selectBestThumbnail(it?.snippet?.thumbnails),
              durationSec
            });
          }
        } catch (e) {
          // skip malformed item
        }
      }

      if (!data.nextPageToken || collected.length >= 60) {
        break;
      }
      pageToken = data.nextPageToken;
    }

    // Sort by views descending and take top TARGET_COUNT
    collected.sort((a, b) => b.viewCount - a.viewCount);
    return collected.slice(0, TARGET_COUNT);
  }

  async function fetchTopShortsTodayViaSearch(apiKey) {
    // Use search API to ensure enough results for today + short duration
    const searchEndpoint = 'https://www.googleapis.com/youtube/v3/search';
    const publishedAfter = rfc3339KSTStartOfToday();
    const searchParams = new URLSearchParams({
      key: apiKey,
      part: 'snippet',
      type: 'video',
      maxResults: '50',
      order: 'viewCount',
      regionCode: REGION_CODE,
      relevanceLanguage: 'ko',
      videoDuration: 'short',
      publishedAfter,
    });
    const searchUrl = `${searchEndpoint}?${searchParams.toString()}`;
    const sRes = await fetch(searchUrl);
    if (!sRes.ok) {
      const text = await sRes.text();
      throw new Error(`검색 API 오류 (${sRes.status}): ${text}`);
    }
    const sData = await sRes.json();
    const ids = (sData.items || []).map((it) => it?.id?.videoId).filter(Boolean);
    if (ids.length === 0) return [];

    const videosEndpoint = 'https://www.googleapis.com/youtube/v3/videos';
    const vParams = new URLSearchParams({
      key: apiKey,
      part: 'snippet,contentDetails,statistics',
      id: ids.join(','),
      maxResults: '50',
    });
    const vUrl = `${videosEndpoint}?${vParams.toString()}`;
    const vRes = await fetch(vUrl);
    if (!vRes.ok) {
      const text = await vRes.text();
      throw new Error(`동영상 API 오류 (${vRes.status}): ${text}`);
    }
    const vData = await vRes.json();
    const items = (vData.items || []).map((it) => {
      return {
        id: it.id,
        title: it?.snippet?.title || '제목 없음',
        channelTitle: it?.snippet?.channelTitle || '채널',
        viewCount: parseInt(it?.statistics?.viewCount || '0', 10),
        publishedAt: it?.snippet?.publishedAt,
        thumbnailUrl: selectBestThumbnail(it?.snippet?.thumbnails),
        durationSec: parseISODurationToSeconds(it?.contentDetails?.duration || 'PT0S'),
      };
    })
    // ensure filters
    .filter((it) => it.durationSec < 60 && isSameKSTDay(new Date(it.publishedAt), new Date()));

    items.sort((a, b) => b.viewCount - a.viewCount);
    return items.slice(0, TARGET_COUNT);
  }

  async function fetchTopShortsToday(apiKey) {
    // Try trending first
    let items = await fetchTrendingShortsToday(apiKey);
    if (items.length < TARGET_COUNT) {
      try {
        const viaSearch = await fetchTopShortsTodayViaSearch(apiKey);
        // Merge unique by id
        const map = new Map();
        for (const it of [...items, ...viaSearch]) {
          if (!map.has(it.id)) map.set(it.id, it);
        }
        items = Array.from(map.values()).sort((a, b) => b.viewCount - a.viewCount).slice(0, TARGET_COUNT);
      } catch (e) {
        // If search fails, keep what we have
        console.warn('Fallback search failed', e);
      }
    }
    // If still not enough, broaden timeframe to last 48h and 7 days
    if (items.length < TARGET_COUNT) {
      try {
        const add48h = await fetchRecentShortsFallback(apiKey, 48);
        const map = new Map(items.map((x) => [x.id, x]));
        for (const it of add48h) { if (!map.has(it.id)) map.set(it.id, it); }
        items = Array.from(map.values()).sort((a, b) => b.viewCount - a.viewCount).slice(0, TARGET_COUNT);
      } catch (e) { console.warn('48h fallback failed', e); }
    }
    if (items.length < TARGET_COUNT) {
      try {
        const add7d = await fetchRecentShortsFallback(apiKey, 24 * 7);
        const map = new Map(items.map((x) => [x.id, x]));
        for (const it of add7d) { if (!map.has(it.id)) map.set(it.id, it); }
        items = Array.from(map.values()).sort((a, b) => b.viewCount - a.viewCount).slice(0, TARGET_COUNT);
      } catch (e) { console.warn('7d fallback failed', e); }
    }
    return items;
  }

  async function fetchRecentShortsFallback(apiKey, hoursBack) {
    const searchEndpoint = 'https://www.googleapis.com/youtube/v3/search';
    const publishedAfter = rfc3339HoursAgoUTC(hoursBack);
    const searchParams = new URLSearchParams({
      key: apiKey,
      part: 'snippet',
      type: 'video',
      maxResults: '50',
      order: 'viewCount',
      regionCode: REGION_CODE,
      relevanceLanguage: 'ko',
      videoDuration: 'short',
      publishedAfter,
    });
    const sRes = await fetch(`${searchEndpoint}?${searchParams.toString()}`);
    if (!sRes.ok) {
      const text = await sRes.text();
      throw new Error(`검색(최근) API 오류 (${sRes.status}): ${text}`);
    }
    const sData = await sRes.json();
    const ids = (sData.items || []).map((it) => it?.id?.videoId).filter(Boolean);
    if (!ids.length) return [];

    const videosEndpoint = 'https://www.googleapis.com/youtube/v3/videos';
    const vParams = new URLSearchParams({
      key: apiKey,
      part: 'snippet,contentDetails,statistics',
      id: ids.join(','),
    });
    const vRes = await fetch(`${videosEndpoint}?${vParams.toString()}`);
    if (!vRes.ok) {
      const text = await vRes.text();
      throw new Error(`동영상(최근) API 오류 (${vRes.status}): ${text}`);
    }
    const vData = await vRes.json();
    const items = (vData.items || []).map((it) => ({
      id: it.id,
      title: it?.snippet?.title || '제목 없음',
      channelTitle: it?.snippet?.channelTitle || '채널',
      viewCount: parseInt(it?.statistics?.viewCount || '0', 10),
      publishedAt: it?.snippet?.publishedAt,
      thumbnailUrl: selectBestThumbnail(it?.snippet?.thumbnails),
      durationSec: parseISODurationToSeconds(it?.contentDetails?.duration || 'PT0S'),
    }))
    .filter((it) => it.durationSec < 60);

    items.sort((a, b) => b.viewCount - a.viewCount);
    return items.slice(0, TARGET_COUNT);
  }

  function selectBestThumbnail(thumbs) {
    if (!thumbs) return '';
    // Prefer maxres > standard > high > medium > default
    const order = ['maxres', 'standard', 'high', 'medium', 'default'];
    for (const key of order) {
      if (thumbs[key]?.url) return thumbs[key].url;
    }
    const candidates = Object.values(thumbs);
    return candidates.length ? candidates[0].url : '';
  }

  function renderItems(items) {
    if (!items || items.length === 0) {
      gridEl.innerHTML = '';
      setNotice('오늘 업로드된 인기 쇼츠를 찾지 못했습니다. 잠시 후 다시 시도하세요.', false);
      return;
    }
    const allToday = items.every((it) => isSameKSTDay(new Date(it.publishedAt), new Date()));
    if (allToday) {
      setNotice('오늘 업로드된 인기 쇼츠 TOP 9을 표시합니다.');
    } else {
      setNotice('최근 인기 쇼츠 TOP 9을 표시합니다. (오늘 영상 우선)');
    }
    const html = items.map((it) => {
      const videoUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(it.id)}`;
      const publishedDate = new Date(it.publishedAt);
      const timeAgo = timeAgoKorean(publishedDate);
      const views = formatViewCount(it.viewCount);
      return `
      <article class="card">
        <a class="thumb-wrap" href="${videoUrl}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(it.title)}">
          <img src="${it.thumbnailUrl}" alt="${escapeHtml(it.title)}" loading="lazy" />
          <span class="duration-badge">Shorts</span>
        </a>
        <div class="info">
          <h3 class="title" title="${escapeHtml(it.title)}">${escapeHtml(it.title)}</h3>
          <div class="meta">
            <span class="channel">${escapeHtml(it.channelTitle)}</span>
            <span class="dot">•</span>
            <span class="views">${views}</span>
            <span class="dot">•</span>
            <span class="time">${timeAgo}</span>
          </div>
        </div>
      </article>`;
    }).join('');

    gridEl.innerHTML = html;
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  async function load({ useCache } = { useCache: true }) {
    const apiKey = readApiKey();
    if (!apiKey) {
      openApiKeyModal('');
      setNotice('먼저 API 키를 설정하세요.', true);
      return;
    }

    try {
      show(loadingEl);
      setNotice('최신 데이터를 불러오는 중입니다...');

      let items = null;
      if (useCache) {
        items = readCache();
      }
      if (!items) {
        items = await fetchTopShortsToday(apiKey);
        writeCache(items);
      }
      renderItems(items);
    } catch (e) {
      console.error(e);
      setNotice(e.message || '데이터를 불러오는 중 오류가 발생했습니다.', true);
    } finally {
      hide(loadingEl);
    }
  }

  // Event listeners
  refreshBtn.addEventListener('click', () => {
    load({ useCache: false });
  });

  apiKeyBtn.addEventListener('click', () => {
    openApiKeyModal(readApiKey());
  });

  saveApiKeyBtn.addEventListener('click', () => {
    const key = apiKeyInput.value.trim();
    if (!key) {
      setNotice('유효한 API 키를 입력하세요.', true);
      return;
    }
    saveApiKey(key);
    closeApiKeyModal();
    load({ useCache: false });
  });

  cancelApiKeyBtn.addEventListener('click', () => {
    closeApiKeyModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !apiKeyModal.classList.contains('hidden')) {
      closeApiKeyModal();
    }
  });

  // Initial load
  window.addEventListener('DOMContentLoaded', () => {
    const key = readApiKey();
    if (!key) {
      openApiKeyModal('');
      setNotice('YouTube API 키가 필요합니다.', true);
      return;
    }
    load({ useCache: true });
  });
})();


