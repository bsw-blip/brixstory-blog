// 본체 코드 — 탬퍼몽키에 직접 설치하지 않음. 로더(brixstory-daily-blog.user.js)가 받아서 실행함
// ---- 정보 ----
// @name         브릭스토리 데일리 블로그 초안
// @namespace    brickstory.bandblog
// @version      0.12.2
// @description  수령일을 고르면 그날 수령하는 밴드 공구 품목을 모아, 품목별 사진+간단 소개(가격 제외) 블로그 초안을 자동으로 만듭니다(AI 없이, 무료). 발행은 직접.
// @match        https://band.us/*
// @match        https://www.band.us/*
// @match        https://blog.naver.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_download
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      pstatic.net
// @connect      *
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/bsw-blip/brixstory-blog/main/brixstory-daily-blog.user.js
// @downloadURL  https://raw.githubusercontent.com/bsw-blip/brixstory-blog/main/brixstory-daily-blog.user.js
// @homepageURL  https://github.com/bsw-blip/brixstory-blog
// ---- 정보 끝 ----

(function () {
  'use strict';
  if (window.__BBD_LOADED__) return; // 로더로 두 번 실행돼도 한 번만
  window.__BBD_LOADED__ = true;

  /* ==================================================================
   * 1. 설정 (탬퍼몽키 메뉴 → "데일리 블로그 설정")
   *    값 이름은 모두 blog_ 로 시작해서 밴드봇 설정과 섞이지 않음
   * ================================================================== */
  const DEFAULTS = {
    storeName: '브릭스토리',
    photosPerItem: 1,
    scanScrolls: 120,
    headerText: '',
    closingText: '매일 다양한 품목들이 올라와요 😊\n자세한 주문이나 내용은 브릭스토리 밴드에서 확인해주세요!\n👉 https://band.us/band/102781182\n(네이버 밴드에서 \'브릭스토리\'를 검색하셔도 돼요)',
    introText: '안녕하세요, {매장}예요 😊\n{날짜} 수령하는 품목들을 소개해 드릴게요!',  // {매장} {날짜} 사용 가능
    hashtagText: '브릭스토리 공동구매 공구 오늘의품목 데일리',  // 기본 해시태그 (품목 이름은 자동 추가)
    titleFormat: '{월}월 {일}일 브릭스토리 일상',  // {월} {일} {요일} 사용 가능
  };
  const P = 'blog_';
  const cfg = {};
  Object.keys(DEFAULTS).forEach((k) => { cfg[k] = GM_getValue(P + k, DEFAULTS[k]); });
  const save = (k, v) => { cfg[k] = v; GM_setValue(P + k, v); };
  // 예전 기본 마무리 문구를 그대로 쓰고 있었다면 새 기본 문구로 바꿈
  if (/^이런 것들이 올라와요/.test(cfg.closingText || '')) save('closingText', DEFAULTS.closingText);
  // AI(Claude)는 더 이상 쓰지 않음. 예전에 저장된 키는 지움
  try { localStorage.removeItem('bbd_claude_key'); } catch (e) { /* 무시 */ }
  ['apiKey', 'model', 'effort', 'extraRules'].forEach((k) => { try { GM_setValue(P + k, ''); } catch (e) { /* 무시 */ } });
  const getBasket = () => GM_getValue(P + 'basket', []);
  const setBasket = (b) => GM_setValue(P + 'basket', b);

  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

  /* ==================================================================
   * 1-1. 밴드가 화면에 글을 그릴 때 받아오는 글 목록 데이터(JSON)를 옆에서 같이 받아 둠
   *      → 화면 모양과 상관없이 전체 본문·게시 시간·사진·공지 여부를 정확히 얻음
   *      (페이지를 열 때부터 켜져 있어야 해서 @run-at document-start)
   * ================================================================== */
  const captured = new Map();   // id → { id, url, text, posted(Date), images, notice }
  const rawSamples = [];        // 진단용
  const netLog = [];            // 진단용: 밴드 서버 응답 주소(값 없이)와 그 안에서 찾은 글 수
  let lastIngestCount = 0;
  let scanRunning = false;     // 글 찾기 진행 중 (밴드봇에 '작업 중' 알림용)
  const logNet = (url, kind, ct, len) => {
    try { const u = new URL(url, location.href); netLog.push({ path: u.host + u.pathname, params: Array.from(u.searchParams.keys()).join(','), kind, ct: (ct || '').slice(0, 30), len, posts: lastIngestCount, at: new Date().toLocaleTimeString() }); } catch (e) { /* 무시 */ }
    if (netLog.length > 60) netLog.shift();
  };
  // 밴드봇이 5분마다 새로고침해도 이어지도록, 받아 둔 글은 브라우저에 저장(40일 지난 건 정리)
  (function loadCaptured() {
    const keep = Date.now() - 40 * 86400000;
    GM_getValue(P + 'posts', []).forEach((p) => { if (p.posted && p.posted > keep) captured.set(p.id, { ...p, posted: new Date(p.posted) }); });
  })();
  let saveTimer = null;
  function saveCaptured() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const keep = Date.now() - 40 * 86400000;
      const arr = Array.from(captured.values()).filter((p) => p.posted && p.posted.getTime() > keep)
        .sort((a, b) => b.posted - a.posted).slice(0, 3000).map((p) => ({ ...p, posted: p.posted.getTime() }));
      GM_setValue(P + 'posts', arr);
    }, 1000);
  }
  const PHOTO_RE = /^https?:\/\/[^\s"']*(?:pstatic\.net|phinf)[^\s"']*/i;
  const pick = (o, keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return null; };
  const TEXT_KEYS = ['content', 'body', 'post_content', 'text'];
  const TIME_KEYS = ['created_at', 'createdAt', 'written_at', 'posted_at', 'create_time', 'created_time'];
  const isNoticeObj = (o) => Object.keys(o).some((k) => /notice|announce/i.test(k) && (o[k] === true || o[k] === 1 || o[k] === 'Y' || o[k] === 'true'));

  function photosOf(o, depth, out) {
    if (!o || depth > 6) return out;
    if (typeof o === 'string') { if (PHOTO_RE.test(o) && /\.(jpe?g|png|gif|webp|heic)(\?|$)/i.test(o) && !/profile|sticker|emoticon|\.mp4|video/i.test(o)) out.push(o); return out; }
    if (Array.isArray(o)) { o.forEach((x) => photosOf(x, depth + 1, out)); return out; }
    if (typeof o === 'object') {
      Object.keys(o).forEach((k) => { if (!/author|profile|comment|member|writer|cover|band$|sticker|emotion|owner/i.test(k)) photosOf(o[k], depth + 1, out); });
    }
    return out;
  }

  function walk(o, depth, out) {
    if (!o || typeof o !== 'object' || depth > 10) return;
    if (Array.isArray(o)) { o.forEach((x) => walk(x, depth + 1, out)); return; }
    const keys = Object.keys(o);
    const isComment = keys.some((k) => /^comment_?(key|no|id)$/i.test(k));
    const hasPostId = keys.some((k) => /^post_?(key|no|id)$/i.test(k));
    const text = pick(o, TEXT_KEYS); const time = pick(o, TIME_KEYS);
    if (!isComment && hasPostId && typeof text === 'string' && time != null) out.push(o);
    else keys.forEach((k) => { if (!/comment/i.test(k)) walk(o[k], depth + 1, out); });
  }

  function toDate(t) {
    if (typeof t === 'number') return new Date(t < 1e12 ? t * 1000 : t);
    const n = Number(t); if (!isNaN(n)) return toDate(n);
    const d = new Date(t); return isNaN(d) ? null : d;
  }

  // 밴드 데이터의 사진 주소는 http://coresos.phinf.naver.net/… 형태라 https 페이지에서 막힘
  // → 같은 사진의 https 주소(coresos-phinf.pstatic.net)로 바꿈
  const fixPhotoUrl = (u) => String(u).replace(/^http:\/\/([a-z0-9]+)\.phinf\.naver\.net/i, 'https://$1-phinf.pstatic.net').replace(/^http:\/\//i, 'https://');
  // 이미 저장돼 있던 글의 사진 주소도 고침
  captured.forEach((p) => { p.images = (p.images || []).map((i) => ({ url: fixPhotoUrl(i.url), thumb: fixPhotoUrl(i.thumb) })); });

  function ingestObj(obj) {
    const found = []; walk(obj, 0, found);
    lastIngestCount = found.length;
    if (found.length && rawSamples.length < 3) rawSamples.push(found[0]);
    found.forEach((o) => {
      const id = String(pick(o, ['post_key', 'postKey', 'post_no', 'postNo', 'post_id', 'postId']));
      const no = pick(o, ['post_no', 'postNo']);
      const bandNo = (location.pathname.match(/\/band\/([^/]+)/) || [])[1] || pick(o, ['band_no', 'bandNo']);
      const text = String(pick(o, TEXT_KEYS)).replace(/<band:[^>]*>([^<]*)<\/band:[^>]*>/g, '$1').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
      const images = [...new Set(photosOf(o, 0, []).map(fixPhotoUrl))].map((u) => ({ url: toOriginalUrl(u), thumb: u }));
      captured.set(id, {
        id, url: no && bandNo ? `https://band.us/band/${bandNo}/post/${no}` : location.href,
        text, posted: toDate(pick(o, TIME_KEYS)), images: images.filter((x, i, a) => a.findIndex((y) => y.url === x.url) === i),
        notice: isNoticeObj(o),
      });
    });
    if (found.length) saveCaptured();
  }
  function ingestText(t) {
    if (!t || t.length < 20) return;
    let j = null;
    try { j = JSON.parse(t); } catch (e) {
      const a = t.indexOf('{'), b = t.lastIndexOf('}');
      if (a >= 0 && b > a) { try { j = JSON.parse(t.slice(a, b + 1)); } catch (e2) { /* 무시 */ } }
    }
    if (j) ingestObj(j);
  }

  const IS_BLOG = /(^|\.)blog\.naver\.com$/.test(location.hostname);
  // 밴드가 글 목록을 부를 때 쓴 요청(주소·헤더)과 응답의 "다음 페이지" 정보를 기억해 두었다가
  // 스크롤 대신 같은 방식으로 다음 페이지를 직접 요청함
  let lastPostsReq = null;   // { method, url, headers, withCredentials }
  let lastNext = null;       // 응답의 paging.next_params
  let replayBroken = '';     // 직접 요청이 막히면 이유 기록
  function findPaging(o, depth) {
    if (!o || typeof o !== 'object' || depth > 5) return null;
    if (o.paging && typeof o.paging === 'object') return o.paging;
    for (const k of Object.keys(o)) { const r = findPaging(o[k], depth + 1); if (r) return r; }
    return null;
  }

  (function hookNetwork() {
    if (IS_BLOG) return;
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    try {
      const of = W.fetch;
      if (of) {
        W.fetch = function () {
          const pr = of.apply(this, arguments);
          // 응답은 건드리지 않고 복사본만 읽음. 밴드 서버의 JSON 응답만 대상
          pr.then((r) => {
            try {
              const ct = (r.headers && r.headers.get('content-type')) || '';
              if (/band\.us/.test(r.url || '')) r.clone().text().then((t) => { lastIngestCount = 0; if (/json|javascript|text/.test(ct)) ingestText(t); logNet(r.url, 'fetch', ct, t.length); }).catch(() => {});
            } catch (e) { /* 무시 */ }
          }).catch(() => {});
          return pr;
        };
      }
      const XP = W.XMLHttpRequest && W.XMLHttpRequest.prototype;
      if (XP) {
        const os = XP.send, oo = XP.open, oh = XP.setRequestHeader;
        XP.open = function (method, url) { this.__bbd = { method, url: String(url), headers: {} }; return oo.apply(this, arguments); };
        XP.setRequestHeader = function (k, v) { if (this.__bbd) this.__bbd.headers[k] = v; return oh.apply(this, arguments); };
        XP.send = function () {
          const info = this.__bbd;
          if (info && /get_posts_and_announcements|get_posts\b/.test(info.url) && !this.__bbdReplay) {
            lastPostsReq = { ...info, withCredentials: this.withCredentials };
          }
          this.addEventListener('load', () => {
            try {
              if (!/band\.us/.test(this.responseURL || '')) return;
              if (/get_posts_and_announcements|get_posts\b/.test(this.responseURL)) {
                try { const pg = findPaging(JSON.parse(this.responseText), 0); lastNext = pg && pg.next_params ? pg.next_params : null; } catch (e) { /* 무시 */ }
              }
              lastIngestCount = 0;
              if (this.responseType === '' || this.responseType === 'text') ingestText(this.responseText);
              else if (this.responseType === 'json') ingestObj(this.response);
              logNet(this.responseURL, 'xhr', this.getResponseHeader && this.getResponseHeader('content-type'), (this.responseText || '').length);
            } catch (e) { /* 무시 */ }
          });
          return os.apply(this, arguments);
        };
      }
    } catch (e) { console.warn('[데일리 블로그] 네트워크 연결 실패', e); }
  })();

  // 다음 페이지 직접 요청. 성공하면 받은 글 수, 실패하면 -1
  function replayNext() {
    return new Promise((resolve) => {
      if (!lastPostsReq || !lastNext || replayBroken) return resolve(-1);
      const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      let u;
      try {
        u = new URL(lastPostsReq.url, location.href);
        Object.entries(lastNext).forEach(([k, v]) => u.searchParams.set(k, v));
        if (u.searchParams.has('ts')) u.searchParams.set('ts', String(Date.now()));
      } catch (e) { replayBroken = 'url'; return resolve(-1); }
      const before = captured.size;
      const prevNext = lastNext;
      const x = new W.XMLHttpRequest();
      x.__bbdReplay = true;
      x.open(lastPostsReq.method || 'GET', u.toString());
      Object.entries(lastPostsReq.headers || {}).forEach(([k, v]) => { try { x.setRequestHeader(k, v); } catch (e) { /* 무시 */ } });
      x.withCredentials = !!lastPostsReq.withCredentials;
      x.onload = () => setTimeout(() => {
        let ok = false;
        try { const j = JSON.parse(x.responseText); ok = x.status === 200 && (j.result_code === 1 || j.result_code === undefined); if (!ok) replayBroken = `code ${j.result_code} ${(j.result_data && j.result_data.message) || ''}`.slice(0, 80); } catch (e) { replayBroken = 'parse'; }
        if (ok && lastNext === prevNext) lastNext = null; // 다음 페이지 없음
        resolve(ok ? captured.size - before : -1);
      }, 0);
      x.onerror = () => { replayBroken = 'network'; resolve(-1); };
      x.send();
    });
  }

  /* ==================================================================
   * 2. 밴드 화면에서 글 읽기
   * ================================================================== */
  const postIdOf = (href) => { const m = /\/band\/([^/]+)\/post\/(\d+)/.exec(href || ''); return m ? `${m[1]}/${m[2]}` : null; };
  const isPostPage = () => !!postIdOf(location.pathname);
  const isBandPage = () => /^\/band\/[^/]+(\/post)?\/?$/.test(location.pathname);

  function toOriginalUrl(src) {
    try { const u = new URL(src, location.href); u.searchParams.delete('type'); return u.toString().replace(/\?$/, ''); } catch (e) { return src; }
  }

  function extractImages(root) {
    const seen = new Set(); const out = [];
    const add = (src) => {
      if (!src || !/pstatic\.net|phinf/.test(src)) return;
      if (/profile|emoticon|sticker|icon|badge/i.test(src)) return;
      const orig = toOriginalUrl(src);
      if (seen.has(orig)) return;
      seen.add(orig); out.push({ url: orig, thumb: src });
    };
    root.querySelectorAll('img').forEach((img) => {
      const w = img.naturalWidth || img.width;
      if (w && w < 100) return;
      add(img.currentSrc || img.src || img.getAttribute('data-src'));
    });
    root.querySelectorAll('[style*="background-image"]').forEach((e) => {
      const m = /url\(["']?([^"')]+)["']?\)/.exec(e.style.backgroundImage); if (m) add(m[1]);
    });
    return out;
  }

  function cleanText(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll('.cComment, .commentWrap, ._commentList, .sCommentList, button, nav, .uProfile, .postWriterInfoWrap').forEach((n) => n.remove());
    for (const sel of ['.postText', '.txtBody', '._postText', '.dPostTextView', '.postBody']) {
      const t = clone.querySelector(sel); if (t && t.innerText.trim().length > 10) return t.innerText.trim();
    }
    return clone.innerText.trim();
  }

  // 게시 시간: "2026년 12월 4일 오전 8:35", "12월 4일 오전 8:35", "3시간 전", "어제 오후 2:10"
  const STAMP_RE = /(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일\s*(?:오전|오후)\s*\d{1,2}:\d{2}|(\d+)\s*(분|시간)\s*전|방금\s*전|(어제)\s*(?:오전|오후)\s*\d{1,2}:\d{2}/g;
  const countStamps = (t) => (t.match(STAMP_RE) || []).length;
  function postedDateOf(t) {
    STAMP_RE.lastIndex = 0;
    const m = STAMP_RE.exec(t);
    STAMP_RE.lastIndex = 0;
    if (!m) return null;
    const now = new Date();
    if (m[2]) return new Date(m[1] ? Number(m[1]) : now.getFullYear(), Number(m[2]) - 1, Number(m[3]));
    if (m[6]) { const y = new Date(now); y.setDate(y.getDate() - 1); return new Date(y.getFullYear(), y.getMonth(), y.getDate()); }
    if (m[5] === '시간' && Number(m[4]) > now.getHours()) { const y = new Date(now); y.setDate(y.getDate() - 1); return new Date(y.getFullYear(), y.getMonth(), y.getDate()); }
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const linkIds = (n) => new Set(Array.from(n.querySelectorAll('a[href*="/post/"]')).map((x) => postIdOf(x.getAttribute('href'))).filter(Boolean));

  // 글 카드 찾기: 링크·게시 시간·수령일 글자를 출발점으로, 작성자 표시 1개 + 글 번호 1개만 담은 가장 큰 상위 요소를 한 글로 봄
  function collectCards() {
    const seeds = [];
    document.querySelectorAll('a[href*="/post/"]').forEach((a) => seeds.push(a));
    document.querySelectorAll('p, span, div, time, a').forEach((e) => {
      if (e.children.length > 6 || e.closest('#bbd-panel')) return;
      const t = e.textContent || '';
      if (t.length > 4000 || t.length < 4) return;
      STAMP_RE.lastIndex = 0;
      if ((t.length < 60 && STAMP_RE.test(t)) || (/\d{1,2}\s*일/.test(t) && /수령|픽업|도착/.test(t))) seeds.push(e);
      STAMP_RE.lastIndex = 0;
    });
    const roots = new Set();
    seeds.forEach((seed) => {
      let node = seed, best = null;
      for (let i = 0; i < 20 && node.parentElement && node.parentElement !== document.body; i++) {
        node = node.parentElement;
        const t = node.textContent || '';
        // 글 경계: 작성자 표시("운영자")가 2개 이상이면 다음 글까지 넘어간 것. 댓글 시간 때문에 게시 시간은 여러 개일 수 있음
        if (t.length > 8000 || (t.match(/운영자/g) || []).length > 1 || countStamps(t) > 4 || linkIds(node).size > 1) break;
        best = node;
      }
      if (best && countStamps(best.textContent || '') >= 1) roots.add(best);
    });
    // 안쪽 요소가 다른 후보 안에 들어 있으면 바깥 것만 남김
    const list = Array.from(roots).filter((r) => !Array.from(roots).some((o) => o !== r && o.contains(r)));
    return list.map((root) => {
      const raw = root.innerText || root.textContent || '';
      const ids = Array.from(linkIds(root));
      const text = (root.innerText || cleanText(root)).replace(/\d+\s*명이\s*읽었습니다/g, '').trim();
      return {
        id: ids[0] || ('txt:' + text.replace(/\s+/g, '').slice(0, 80)),
        url: ids[0] ? `https://band.us/band/${ids[0].replace('/', '/post/')}` : location.href,
        text, posted: postedDateOf(raw), images: extractImages(root),
      };
    }).filter((p) => p.text.length > 10);
  }

  function readCurrentPost() {
    const id = postIdOf(location.pathname);
    let root = null;
    for (const s of ['.postWrap', '.postMain', '.postDetail', '._postMainWrap', 'article.cCard', '.cCard', 'article']) {
      const list = Array.from(document.querySelectorAll(s)).filter((e) => e.offsetParent !== null);
      if (list.length) { root = list.sort((a, b) => b.innerText.length - a.innerText.length)[0]; break; }
    }
    root = root || document.querySelector('main') || document.body;
    const sel = window.getSelection().toString().trim();
    return { id, url: location.href.split('?')[0], text: sel.length > 20 ? sel : cleanText(root), images: extractImages(root) };
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 밴드는 창 대신 안쪽 영역이 스크롤되는 경우가 있어, 마지막 글로 이동 + 스크롤 가능한 영역을 모두 내림.
  // 글 수가 4번 연속 늘지 않으면 끝까지 온 것으로 보고 멈춤.
  async function autoScroll(times, statusEl, acc) {
    const grab = () => collectCards().forEach((p) => {
      const k = p.id;
      const prev = acc.get(k);
      if (!prev || p.text.length > prev.text.length || p.images.length > prev.images.length) acc.set(k, p);
    });
    grab();
    let last = acc.size, still = 0;
    for (let i = 0; i < times && still < 5; i++) {
      const links = document.querySelectorAll('a[href*="/post/"]');
      if (links.length) links[links.length - 1].scrollIntoView({ block: 'end' });
      window.scrollBy(0, window.innerHeight * 0.9);
      document.querySelectorAll('div,main,section').forEach((e) => {
        if (e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop += e.clientHeight * 0.9;
      });
      await sleep(1500);
      grab(); // 밴드가 지나간 글을 화면에서 지워도 놓치지 않게 매번 모음
      still = acc.size === last ? still + 1 : 0; last = acc.size;
      statusEl.textContent = `피드 읽는 중… 글 ${acc.size}개 (${i + 1}/${times})`;
    }
    window.scrollTo(0, 0);
  }

  /* ==================================================================
   * 3. 수령일 찾기: "12/4", "12.4", "12월 4일", "4일(금)" = 확실 / "4일 … 수령" = 애매
   * ================================================================== */
  // 2 = 확실(체크), 1 = 애매(체크 해제), 0 = 아님
  // "4일(수요일)수령"처럼 요일이 붙어 있는데 고른 날짜의 요일과 다르면 다른 달의 4일이므로 제외
  function dateMatch(text, d) {
    const M = d.getMonth() + 1, D = d.getDate(), W = WEEK[d.getDay()];
    const t = text.replace(/\s+/g, ' ');
    const md = [
      new RegExp(`(^|[^0-9])${M}\\s*[/.]\\s*0?${D}(?![0-9])`),
      new RegExp(`(^|[^0-9])${M}\\s*월\\s*0?${D}\\s*일`),
    ];
    const hasMonthDay = md.some((r) => r.test(t));
    const dayRe = new RegExp(`(^|[^0-9/.월])0?${D}\\s*일(?:\\s*(?:[(\\[]\\s*([일월화수목금토])|([일월화수목금토])\\s*요일))?`, 'g');
    let sameW = false, otherW = false, bare = false, m;
    while ((m = dayRe.exec(t))) {
      const w = m[2] || m[3];
      if (!w) bare = true; else if (w === W) sameW = true; else otherW = true;
    }
    if (hasMonthDay || sameW) return 2;
    if (otherW) return 1; // 요일만 다름: 요일 오타일 수 있어 '확인 필요'로 보여줌 (다른 달 글은 게시 날짜 범위로 이미 걸러짐)
    if (bare && /수령|픽업|도착|입고|배송/.test(t)) return 1;
    return 0;
  }
  const PRODUCE_RE = new RegExp([
    '과일', '야채', '채소', '상추', '로메인', '사과', '감귤', '귤', '딸기', '포도', '샤인머스캣', '머스캣', '토마토', '바나나', '키위', '수박', '참외',
    '복숭아', '자두', '망고', '오렌지', '한라봉', '천혜향', '레드향', '황금향', '배추', '양배추', '양파', '대파', '쪽파', '감자', '고구마', '당근', '오이',
    '애호박', '단호박', '버섯', '시금치', '깻잎', '브로콜리', '파프리카', '마늘', '생강', '블루베리', '체리', '멜론', '단감', '홍시', '석류', '자몽',
    '레몬', '아보카도', '콩나물', '숙주', '고추', '가지', '미나리', '냉이', '달래', '부추', '쌈채소', '청경채', '연근', '우엉', '무화과', '살구', '매실',
  ].join('|'));
  // 첫 줄(제목 부분)에 과일·야채 이름이 있으면 과일·야채 글로 봄. 밀키트 재료 설명 속 "양파" 같은 건 무시하기 위해 앞부분만 확인
  const headOf = (t) => t.replace(/[❌✖️]/g, '').replace(/마감\s*되었습니다|마감/g, '').replace(/\d+\s*명이\s*읽었습니다/g, '')
    .replace(/브릭스토리\s*(운영자|리더|공동리더)?/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  // 상품이 아닌 글: 재공지·공지·수령 안내·휴무 안내 등 (글 앞부분 기준)
  const firstLine = (t) => (t.split('\n').map((l) => l.replace(/[❌✖️]/g, '').replace(/마감\s*되었습니다/g, '').trim()).find((l) => l.length > 1) || '').slice(0, 40);
  const isInfoPost = (t) => {
    const f = firstLine(t);
    if (/재\s*공지|공지|수령\s*(안내|시간|방법|품목)|픽업\s*(안내|시간)|안내\s*(드립니다|드려요|입니다)|휴무|영업\s*시간/.test(f)) return true;
    // "내일 4일(금요일) 입고되는 / ✔ 한우 / ✔ 삼겹살 …" 같은 다시 알림 글
    if (/입고\s*(되는|될|예정|안내|소식)|(내일|오늘|모레)\s*\d{1,2}\s*일.*(입고|수령|도착)/.test(f)) return true;
    return false;
  };
  const isProduce = (t) => { const h = headOf(t); return PRODUCE_RE.test(h) && !/밀키트|아이스크림|과자|음료|주스|잼|즙|케이크|빵/.test(h); };
  const fmtDate = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일(${WEEK[d.getDay()]})`;

  /* ==================================================================
   * 4. 초안 만들기 (AI 없이 규칙으로 정리 — 무료)
   *    글마다: 첫 줄 = 품목 이름, 그다음 설명 몇 줄 (가격·주문·계좌·마감·수령일 줄은 뺌)
   * ================================================================== */
  const EMOJI_RE = /[\p{Extended_Pictographic}️‍⃣]/gu;
  const DECOR_RE = /[✔✓☑✅❤♥♡★☆◆◇■□●○◎▶▷►▲△▼▽※→←↑↓➡⬇✨🔥〰~＊*#=_|·•…ㅡ─━-]+/g;
  const cleanLine = (l) => l.replace(EMOJI_RE, ' ').replace(DECOR_RE, ' ')
    .replace(/^[^\p{L}\p{N}(\[【「『]+/u, '').replace(/[^\p{L}\p{N})\]】」』%!?.]+$/u, '')
    .replace(/\s+/g, ' ').trim();
  // 설명에서 빼는 줄: 돈·주문·수령일·마감·연락 관련
  const SKIP_RE = new RegExp([
    '\\d[\\d,]*\\s*원', '₩', '만\\s*원', '가격', '판매가', '할인', '정상가', '공구가', '특가', '택배비', '배송비',
    '주문', '댓글', '계좌', '입금', '예금주', '은행', '농협', '국민', '신한', '카카오뱅크', '마감', '선착순', '한정', '수량',
    '수령', '픽업', '도착', '입고', '예약', '문의', '전화', '010', '카톡', '오픈채팅', '현장', '결제', '카드',
    '\\d{1,2}\\s*월\\s*\\d{1,2}\\s*일', '\\d{1,2}\\s*일\\s*[(（]', '\\d{1,2}\\s*일\\s*[월화수목금토일]요일', '오전|오후|\\d{1,2}\\s*시',
    'https?://', 'band\\.us', '읽었습니다', '공지', '안내',
  ].join('|'));

  function pickName(lines) {
    for (const l of lines) {
      if (/마감/.test(l) && cleanLine(l.replace(/마감\s*(되었습니다|됐습니다|완료)?/g, '')).length < 2) continue;
      const c = cleanLine(l.replace(/[❌✖️]/g, '').replace(/마감\s*되었습니다/g, ''));
      if (c.length < 2) continue;
      if (/^(재\s*)?공지|^\d{1,2}\s*일\s*[(（]|^\d{1,2}\s*월\s*\d{1,2}\s*일|수령\s*(일|날)?$/.test(c)) continue;
      return { name: c.replace(/\d[\d,]*\s*원.*$/, '').trim().slice(0, 40) || c.slice(0, 40), line: l };
    }
    return { name: '', line: null };
  }

  function localItem(p, i) {
    const lines = p.text.split('\n').map((l) => l.trim()).filter(Boolean);
    const { name, line } = pickName(lines);
    const desc = [];
    const startAt = line ? lines.indexOf(line) + 1 : 0;
    for (let k = startAt; k < lines.length && desc.length < 3; k++) {
      const raw = lines[k];
      if (SKIP_RE.test(raw)) continue;
      const c = cleanLine(raw);
      if (c.length < 4 || c === name) continue;
      if (/^#/.test(raw.trim())) continue;
      desc.push(c.length > 80 ? c.slice(0, 78) + '…' : c);
    }
    return { index: i + 1, is_product: !isInfoPost(p.text), name: name || `품목 ${i + 1}`, description: desc.join('\n'), noName: !name };
  }

  function buildLocalDraft(dateLabel, posts) {
    const items = posts.map(localItem);
    const tags = (cfg.hashtagText || '').split(/[\s,#]+/).filter(Boolean);
    items.filter((it) => it.is_product && !it.noName).forEach((it) => {
      const w = it.name.replace(/[()[\]【】]/g, ' ').split(/\s+/).reverse().find((x) => /^\p{L}{2,10}$/u.test(x));
      if (w && !tags.includes(w) && tags.length < 14) tags.push(w);
    });
    const intro = (cfg.introText || DEFAULTS.introText).replace(/\{매장\}/g, cfg.storeName).replace(/\{날짜\}/g, dateLabel);
    const check = items.filter((it) => it.noName).map((it) => `${it.index}번 글은 품목 이름을 못 찾았어요. 직접 고쳐주세요.`);
    return { titles: [], intro, items, hashtags: tags, check_points: check };
  }

  /* ==================================================================
   * 5. 글 조립: 사진 번호는 프로그램이 매겨서 다운로드 파일 번호와 항상 일치
   * ================================================================== */
  const PRICE_RE = /\d[\d,]*\s*원|₩\s*\d/;

  function assemble(draft, posts) {
    const photos = []; const sections = [];
    draft.items.forEach((it) => {
      const p = posts[it.index - 1];
      if (!p || it.is_product === false) return; // 공지·재공지는 빼기
      const marks = p.images.slice(0, p.photoCount).map((img) => { photos.push(img); return `[사진 ${String(photos.length).padStart(2, '0')}]`; });
      sections.push({ name: it.name, marks, description: it.description });
    });
    const warn = [...(draft.check_points || [])];
    draft.items.forEach((it) => { if (PRICE_RE.test(it.description) || PRICE_RE.test(it.name)) warn.push(`"${it.name}"에 가격으로 보이는 표현이 있어요. 지워주세요.`); });
    posts.forEach((p, i) => { if (p.photoCount > 0 && p.images.length === 0) warn.push(`${i + 1}번 글에서 사진을 못 찾았어요. 직접 넣어주세요.`); });
    return { photos, sections, warn };
  }

  const tags = (h) => h.map((t) => '#' + t.replace(/^#/, '').replace(/\s+/g, '')).join(' ');

  function toText(draft, a) {
    const out = [];
    if (cfg.headerText.trim()) out.push(cfg.headerText.trim());
    out.push(draft.intro);
    a.sections.forEach((s) => out.push([`■ ${s.name}`, ...s.marks, s.description].join('\n')));
    out.push(cfg.closingText.trim());
    if (draft.hashtags.length) out.push(tags(draft.hashtags));
    return out.filter(Boolean).join('\n\n');
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const para = (t) => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`;
  function toHtml(draft, a) {
    const out = [];
    if (cfg.headerText.trim()) out.push(para(cfg.headerText.trim()));
    out.push(para(draft.intro));
    a.sections.forEach((s) => {
      out.push(`<h3>${esc(s.name)}</h3>`);
      s.marks.forEach((m) => out.push(`<p style="color:#2db400"><b>${esc(m)}</b></p>`));
      out.push(para(s.description));
    });
    out.push('<hr>' + para(cfg.closingText.trim()));
    if (draft.hashtags.length) out.push(para(tags(draft.hashtags)));
    return out.join('\n');
  }

  async function downloadPhotos(photos, statusEl) {
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    for (let i = 0; i < photos.length; i++) {
      const m = /\.(jpe?g|png|gif|webp)(?:$|\?)/i.exec(photos[i].url);
      const ext = m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
      await new Promise((res) => GM_download({ url: photos[i].url, name: `${cfg.storeName}_${stamp}_${String(i + 1).padStart(2, '0')}.${ext}`, headers: { Referer: 'https://band.us/' }, onload: res, onerror: res, ontimeout: res }));
      statusEl.textContent = `사진 다운로드 ${i + 1}/${photos.length}`;
    }
    statusEl.textContent = `사진 ${photos.length}장 다운로드 완료. 파일 번호 = 본문 [사진 NN] 번호예요.`;
  }

  /* ==================================================================
   * 6. 화면(UI) — 버튼은 왼쪽 아래에 두어 밴드봇 화면과 겹치지 않게
   * ================================================================== */
  const CSS = `
  .bbd-fab{position:fixed;left:24px;z-index:99999;background:#2db400;color:#fff;border:none;border-radius:24px;padding:12px 18px;font-size:14px;font-weight:bold;box-shadow:0 2px 8px rgba(0,0,0,.25);cursor:pointer}
  .bbd-fab:hover{filter:brightness(.9)}
  #bbd-panel{position:fixed;top:0;left:0;width:min(600px,100vw);height:100vh;z-index:100000;background:#fff;box-shadow:4px 0 16px rgba(0,0,0,.2);display:flex;flex-direction:column;font-size:14px;color:#222}
  #bbd-panel header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #eee;font-weight:bold}
  #bbd-panel .bbd-body{flex:1;overflow:auto;padding:16px}
  #bbd-panel h4{margin:16px 0 6px;font-size:13px;color:#2db400}
  #bbd-panel textarea,#bbd-panel input[type=text],#bbd-panel input[type=password],#bbd-panel input[type=date],#bbd-panel select{width:100%;box-sizing:border-box;border:1px solid #ddd;border-radius:6px;padding:8px;font-size:13px;font-family:inherit}
  #bbd-panel textarea{min-height:90px;resize:vertical}
  #bbd-panel .row{display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap}
  #bbd-panel .row input[type=text]{flex:1}
  #bbd-panel button.b{background:#f2f2f2;border:1px solid #ddd;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:13px;white-space:nowrap}
  #bbd-panel button.p{background:#2db400;color:#fff;border-color:#2db400}
  #bbd-panel .item{display:flex;gap:8px;align-items:flex-start;border:1px solid #eee;border-radius:8px;padding:8px;margin:6px 0}
  #bbd-panel .item img{width:56px;height:56px;object-fit:cover;border-radius:4px;flex:none}
  #bbd-panel .item .t{flex:1;font-size:12px;color:#444;max-height:56px;overflow:hidden;white-space:pre-line}
  #bbd-panel .item input[type=number]{width:44px}
  #bbd-panel .tag{font-size:11px;padding:1px 5px;border-radius:3px;background:#e8f5e9;color:#2e7d32;margin-right:4px}
  #bbd-panel .thumbs{display:flex;flex-wrap:wrap;gap:6px}
  #bbd-panel .thumbs>div{position:relative;width:72px;height:72px}
  #bbd-panel .thumbs>div>div{width:72px!important;height:72px!important}
  #bbd-panel .thumbs span{position:absolute;left:2px;top:2px;background:#2db400;color:#fff;font-size:11px;padding:1px 4px;border-radius:3px}
  #bbd-panel .warn{background:#fff8e1;border:1px solid #ffe082;border-radius:6px;padding:8px 10px;margin:4px 0;font-size:13px}
  #bbd-panel .status{color:#666;font-size:12px;margin-top:6px}
  #bbd-panel label{display:block;margin-top:10px;font-weight:bold;font-size:13px}
  `;

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (k === 'onclick') e.addEventListener('click', v);
      else if (k === 'text') e.textContent = v;
      else if (k === 'checked') e.checked = !!v;
      else if (k === 'value') e.value = v;
      else e.setAttribute(k, v);
    });
    kids.flat(3).forEach((k) => k != null && e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k));
    return e;
  }
  // 사진 받기: 밴드 사진 서버는 다른 사이트에서 바로 띄우면 막히므로, 탬퍼몽키로 직접 받아 옴
  function photoTries(img) {
    const base = img.url.split('?')[0];
    return [img.url, img.thumb, base + '?type=w966', base + '?type=w300'].filter((u, i, a) => u && a.indexOf(u) === i);
  }
  function gmBlob(url) {
    return new Promise((res, rej) => GM_xmlhttpRequest({
      method: 'GET', url, responseType: 'blob', headers: { Referer: 'https://band.us/' }, timeout: 12000,
      onload: (r) => (r.status === 200 && r.response && r.response.size > 500 ? res(r.response) : rej(new Error('HTTP ' + r.status))),
      onerror: () => rej(new Error('network')), ontimeout: () => rej(new Error('timeout')),
    }));
  }
  async function fetchPhoto(img) {
    for (const u of photoTries(img)) { try { return await gmBlob(u); } catch (e) { /* 다음 주소 */ } }
    throw new Error('사진을 못 받았어요: ' + img.url);
  }
  const blobToDataUrl = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
  function thumbImg(img) {
    const box = el('div', { style: 'width:56px;height:56px;background:#f2f2f2;border-radius:4px;flex:none;font-size:10px;color:#999;display:flex;align-items:center;justify-content:center;overflow:hidden', text: '…' });
    const show = (src) => { box.textContent = ''; box.appendChild(el('img', { src, style: 'width:100%;height:100%;object-fit:cover' })); };
    const viaGM = () => fetchPhoto(img).then(blobToDataUrl).then(show).catch(() => { box.textContent = '미리보기 없음'; });
    if (IS_BLOG) { viaGM(); return box; }
    // 밴드 화면에서는 밴드가 쓰는 작은 사진 주소로 바로 띄우고, 안 되면 직접 받아서 띄움
    const t = new Image();
    t.onload = () => show(t.src);
    t.onerror = viaGM;
    t.src = img.url.split('?')[0] + '?type=s150';
    return box;
  }

  function openPanel(title, content) {
    closePanel();
    document.body.appendChild(el('div', { id: 'bbd-panel' },
      el('header', {}, title, el('button', { class: 'b', onclick: userClose, text: '닫기 ✕' })),
      el('div', { class: 'bbd-body' }, content)));
  }
  function closePanel() { const p = document.getElementById('bbd-panel'); if (p) p.remove(); }
  // 화면 상태 저장: 새로고침돼도 같은 화면으로 돌아옴
  const getState = () => GM_getValue(P + 'state', {});
  const setState = (patch) => GM_setValue(P + 'state', { ...getState(), ...patch, savedAt: Date.now() });
  function userClose() { setState({ view: null, scanning: null }); closePanel(); }
  function copyBtn(label, getter, html) {
    const b = el('button', { class: 'b', text: label });
    b.addEventListener('click', () => {
      GM_setClipboard(getter(), html ? { type: 'html', mimetype: 'text/html' } : 'text');
      const o = b.textContent; b.textContent = '복사됨 ✓'; setTimeout(() => { b.textContent = o; }, 1200);
    });
    return b;
  }
  function toast(msg) {
    const t = el('div', { style: 'position:fixed;left:24px;bottom:140px;z-index:100001;background:#333;color:#fff;padding:10px 14px;border-radius:8px;font-size:13px', text: msg });
    document.body.appendChild(t); setTimeout(() => t.remove(), 2000);
  }

  /* ---------- 설정 ---------- */
  function showSettings() {
    const f = {};
    const saved = el('span', { style: 'color:#2db400;font-size:12px;margin-left:8px' });
    const field = (key, label, kind, options) => {
      let input;
      if (kind === 'select') input = el('select', {}, Object.entries(options).map(([v, t]) => { const o = el('option', { value: v, text: t }); if (String(cfg[key]) === v) o.selected = true; return o; }));
      else if (kind === 'textarea') input = el('textarea', { value: cfg[key] });
      else input = el('input', { type: kind || 'text', value: cfg[key] });
      f[key] = input;
      // 입력하는 즉시 저장 (저장 버튼을 안 눌러도 유지됨)
      const saveIt = () => { save(key, ['photosPerItem', 'scanScrolls'].includes(key) ? Number(input.value) || 0 : input.value.trim ? input.value.trim() : input.value); saved.textContent = '저장됨 ✓'; };
      input.addEventListener('input', saveIt); input.addEventListener('change', saveIt);
      return [el('label', { text: label }), input];
    };
    openPanel('데일리 블로그 설정', el('div', {},
      el('div', { class: 'status', text: '입력하면 바로 저장돼요. 한 번 넣으면 다시 물어보지 않아요.' }, saved),
      field('storeName', '매장 이름'),
      field('titleFormat', '제목 형식 ({월} {일} {요일}이 날짜로 바뀜. 예: {월}월 {일}일 브릭스토리 상품)'),
      field('photosPerItem', '품목당 사진 수 (기본값)', 'select', { 1: '1장', 2: '2장', 3: '3장', 0: '사진 없음' }),
      field('headerText', '머리말 (비워두면 생략)', 'textarea'),
      field('closingText', '마무리 고정 문구', 'textarea'),
      field('introText', '첫 인사 ({매장} {날짜}가 바뀜)', 'textarea'),
      field('hashtagText', '기본 해시태그 (띄어쓰기로 구분, 품목 이름은 자동 추가)'),
      field('scanScrolls', '피드 검색 시 스크롤 횟수 (글을 못 찾으면 늘리기)'),
      el('div', { class: 'row', style: 'margin-top:16px' }, el('button', { class: 'b p', text: '저장하고 닫기', onclick: () => {
        Object.entries(f).forEach(([k, inp]) => save(k, ['photosPerItem', 'scanScrolls'].includes(k) ? Number(inp.value) || 0 : inp.value));
        closePanel();
      } }))));
  }

  /* ---------- 글 상세 화면: 담기 ---------- */
  function addCurrentToBasket() {
    const p = readCurrentPost();
    if (!p.text || p.text.length < 10) { alert('글 내용을 찾지 못했습니다. 본문을 드래그로 선택한 뒤 다시 눌러주세요.'); return; }
    const b = getBasket().filter((x) => x.id !== p.id);
    b.push({ ...p, addedAt: Date.now() });
    setBasket(b);
    toast(`담았어요 (지금 ${b.length}개)`);
  }

  /* ---------- 메인: 수령일 → 품목 모으기 ---------- */
  const todayStr = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

  function showCollector(opts) {
    opts = opts || {};
    const st = getState();
    const dateInput = el('input', { type: 'date', value: GM_getValue(P + 'lastDate', todayStr()) });
    const status = el('div', { class: 'status' });
    const list = el('div', {});
    let found = (st.date === dateInput.value && Array.isArray(st.found)) ? st.found : [];
    const persist = () => setState({ view: 'collector', date: dateInput.value, found });
    dateInput.addEventListener('change', () => { found = found.filter((x) => x.source === '담음'); persist(); renderList(); });

    const renderList = () => {
      list.innerHTML = '';
      if (!found.length) { list.appendChild(el('div', { class: 'status', text: '아직 모은 글이 없어요. 위에서 찾기를 누르거나, 글 상세 화면에서 "이 글 담기"로 추가하세요.' })); return; }
      found.forEach((p) => {
        const cb = el('input', { type: 'checkbox', checked: p.checked });
        cb.addEventListener('change', () => { p.checked = cb.checked; persist(); });
        const n = el('input', { type: 'number', min: '0', max: '10', value: String(p.photoCount) });
        n.addEventListener('change', () => { p.photoCount = Math.max(0, Number(n.value) || 0); persist(); });
        list.appendChild(el('div', { class: 'item' }, cb,
          p.images[0] ? thumbImg(p.images[0]) : el('div', { style: 'width:56px;height:56px;background:#f2f2f2;border-radius:4px;flex:none' }),
          el('div', { class: 't' }, el('span', { class: 'tag', text: p.source }), p.text.split('\n').filter((l) => l.trim() && !/마감\s*되었습니다/.test(l)).join('\n').slice(0, 160)),
          el('div', { style: 'font-size:11px;text-align:center' }, '사진', el('br', {}), n, el('br', {}), `/${p.images.length}`)));
      });
    };

    const merge = (posts, source, checkedFn) => {
      posts.forEach((p) => {
        if (found.some((x) => x.id === p.id)) return;
        found.push({ ...p, source, checked: checkedFn(p), photoCount: Math.min(cfg.photosPerItem, p.images.length || cfg.photosPerItem) });
      });
    };

    const scan = async () => {
      if (scanRunning) return;
      scanRunning = true;
      try { await scanInner(); } finally { scanRunning = false; }
    };
    const scanInner = async () => {
      const d = new Date(dateInput.value + 'T00:00:00');
      if (isNaN(d)) { status.textContent = '날짜를 골라주세요.'; return; }
      GM_setValue(P + 'lastDate', dateInput.value);
      if (isPostPage()) { status.textContent = '글 하나만 열린 화면이에요. 밴드 글 목록 화면에서 눌러주세요.'; return; }
      const from = new Date(d); from.setDate(from.getDate() - 14);          // 수령일 2주 전부터
      const to = new Date(d); to.setDate(to.getDate() + 1);                 // 수령일 당일까지
      if (!captured.size) {
        status.textContent = '아직 글 목록 데이터를 못 받았어요. 페이지를 새로고침(F5)한 뒤 다시 눌러주세요.';
        return;
      }
      // 2주 전 글이 나올 때까지 피드를 내림 (중간에 새로고침되면 다시 열릴 때 이어서 진행)
      setState({ view: 'collector', date: dateInput.value, found, scanning: { at: Date.now() } });
      let still = 0, last = captured.size;
      for (let i = 0; i < cfg.scanScrolls && still < 10; i++) {
        // 맨 위에 고정된 오래된 공지 1~2개 때문에 바로 멈추지 않도록, 2주보다 오래된 일반 글이 3개 이상 보일 때 멈춤
        const normal = Array.from(captured.values()).filter((p) => p.posted && !p.notice);
        const olderCount = normal.filter((p) => p.posted < from).length;
        const inWin = normal.filter((p) => p.posted >= from);
        const oldest = inWin.length ? Math.min(...inWin.map((p) => p.posted.getTime())) : Infinity;
        if (olderCount >= 3) break;
        const got = await replayNext();
        if (got >= 0) {
          still = got === 0 && !lastNext ? 99 : 0; last = captured.size;
          status.textContent = `글 불러오는 중… ${captured.size}개 (가장 오래된 글 ${isFinite(oldest) ? fmtDate(new Date(oldest)) : '-'})`;
          await sleep(400);
          continue;
        }
        const links = document.querySelectorAll('a[href*="/post/"]');
        if (links.length) links[links.length - 1].scrollIntoView({ block: 'end' });
        window.scrollBy(0, window.innerHeight * 2);
        document.querySelectorAll('div,main,section').forEach((e) => {
          if (e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
        });
        await sleep(2000);
        still = captured.size === last ? still + 1 : 0; last = captured.size;
        const od = isFinite(oldest) ? new Date(oldest) : null;
        status.textContent = `글 불러오는 중… ${captured.size}개 (가장 오래된 글 ${od ? fmtDate(od) : '-'})`;
      }
      window.scrollTo(0, 0);
      const inRange = Array.from(captured.values()).filter((p) => p.posted && p.posted >= from && p.posted < to);
      const notices = inRange.filter((p) => p.notice || isInfoPost(p.text)).length;
      const sameDay = (x) => x && x.getFullYear() === d.getFullYear() && x.getMonth() === d.getMonth() && x.getDate() === d.getDate();
      const hits = inRange.filter((p) => !p.notice && !isInfoPost(p.text)).map((p) => {
        const s = dateMatch(p.text, d);
        if (s === 2) return { p, s };
        // 규칙: 과일·야채 글은 수령일 표기 없이 당일에 올라오므로 게시 날짜로 판단
        if (isProduce(p.text) && !/\d{1,2}\s*일\s*\(?\s*[일월화수목금토]\s*(요일)?\)?\s*수령/.test(p.text)) return { p, s: sameDay(p.posted) ? 3 : 0 };
        return { p, s };
      }).filter((x) => x.s > 0).sort((a, b) => a.p.posted - b.p.posted);
      found = found.filter((x) => x.source === '담음');
      hits.forEach((x) => merge([{ ...x.p, score: x.s }], x.s === 3 ? '과일·야채 당일 글' : x.s === 2 ? '수령일 일치' : '확인 필요', () => x.s >= 2));
      status.textContent = `${fmtDate(from)}~${fmtDate(d)}에 올라온 글 ${inRange.length}개(공지·재공지·수령 안내 ${notices}개 제외) 중 ${hits.length}개가 ${fmtDate(d)} 수령이에요.`;
      if (!inRange.length) {
        const ds = Array.from(captured.values()).filter((p) => p.posted).map((p) => p.posted.getTime());
        const span = ds.length ? `${fmtDate(new Date(Math.min(...ds)))} ~ ${fmtDate(new Date(Math.max(...ds)))}` : '없음';
        status.textContent = `이 기간 글을 못 받았어요. (지금까지 받은 글 ${captured.size}개, 날짜 범위: ${span})\n` +
          '→ 밴드 글 목록 화면에서 F5(새로고침) 후 다시 찾기를 눌러주세요. 계속 0개면 "진단 정보 복사"를 눌러 보내주세요.';
        status.style.whiteSpace = 'pre-line';
      }
      setState({ view: 'collector', date: dateInput.value, found, scanning: null });
      renderList();
    };

    const copyDiag = () => {
      const all = Array.from(captured.values());
      const info = { url: location.href, captured: all.length, notices: all.filter((p) => p.notice).length,
        sample: all.slice(0, 5).map((p) => ({ posted: p.posted && p.posted.toString(), notice: p.notice, photos: p.images.length, photo1: p.images[0] && p.images[0].url, text: p.text.slice(0, 80) })),
        rawKeys: rawSamples.map((o) => Object.keys(o)),
        photoSamples: all.filter((p) => p.images.length).slice(0, 3).map((p) => p.images.slice(0, 2)),
        replay: { hasReq: !!lastPostsReq, reqParams: lastPostsReq ? Array.from(new URL(lastPostsReq.url, location.href).searchParams.keys()) : null, headerNames: lastPostsReq ? Object.keys(lastPostsReq.headers) : null, next: lastNext ? Object.keys(lastNext) : null, broken: replayBroken },
        net: netLog.slice(-40) };
      GM_setClipboard(JSON.stringify(info, null, 1), 'text');
      status.textContent = '진단 정보를 복사했어요. 채팅에 붙여넣어 주세요.';
    };

    merge(getBasket(), '담음', () => true);
    persist();

    openPanel('데일리 블로그 초안', el('div', {},
      el('label', { text: '수령일' }), dateInput,
      el('div', { class: 'row' },
        el('button', { class: 'b p', text: '🔍 이 날짜 수령 품목 찾기', onclick: scan }),
        el('button', { class: 'b', text: '담은 글 비우기', onclick: () => { setBasket([]); found = found.filter((x) => x.source !== '담음'); renderList(); } }),
        el('button', { class: 'b', text: '설정', onclick: showSettings }),
        el('button', { class: 'b', text: '진단 정보 복사', onclick: copyDiag })),
      status,
      el('h4', { text: '들어갈 품목 (체크 / 품목별 사진 수)' }), list,
      el('div', { class: 'row', style: 'margin-top:12px' }, el('button', { class: 'b p', text: '📝 초안 만들기', onclick: () => {
        const d = new Date(dateInput.value + 'T00:00:00');
        const picked = found.filter((p) => p.checked);
        if (!picked.length) { status.textContent = '체크된 품목이 없어요.'; return; }
        generate(isNaN(d) ? '수령일' : fmtDate(d), picked);
      } }))));
    renderList();
    if (opts.resumeScan) { status.textContent = '새로고침돼서 이어서 찾는 중…'; setTimeout(scan, 2500); }
  }

  function generate(dateLabel, posts) {
    // AI 없이 바로 정리 (비용 없음, 기다릴 필요 없음)
    renderDraft(buildLocalDraft(dateLabel, posts), posts, dateLabel);
  }

  function renderDraft(draft, posts, dateLabel, savedText) {
    const a = assemble(draft, posts);
    const ta = el('textarea', { style: 'min-height:340px', value: savedText || toText(draft, a) });
    setState({ view: 'draft', draft, posts, dateLabel, text: ta.value });
    ta.addEventListener('input', () => setState({ text: ta.value })); // 직접 고친 내용도 보관
    const dl = el('div', { class: 'status' });
    openPanel(`${dateLabel} 블로그 초안`, el('div', {},
      a.warn.length ? [el('h4', { text: '⚠ 발행 전 확인' }), a.warn.map((w) => el('div', { class: 'warn', text: w }))] : null,
      el('h4', { text: '제목 (형식은 설정에서 변경)' }),
      (() => { const t = makeTitle(); return el('div', { class: 'row' }, el('input', { type: 'text', value: t }), copyBtn('복사', () => document.querySelector('#bbd-panel .row input[type=text]').value)); })(),
      el('h4', { text: '본문 (직접 고쳐도 됨)' }), ta,
      el('div', { class: 'row' },
        copyBtn('본문 텍스트 복사', () => ta.value),
        copyBtn('본문만 복사 (사진 제외)', () => buildPackage(makeTitle(), ta.value, a.photos).blocks.filter((b) => b.type === 'text').map((b) => linesToHtml(b.lines)).join(''), true),
        el('button', { class: 'b', text: '다시 만들기', onclick: () => generate(dateLabel, posts) }),
        el('button', { class: 'b', text: '품목 다시 고르기', onclick: () => showCollector() })),
      el('h4', { text: '네이버 블로그로 보내기' }),
      el('div', { class: 'row' }, el('button', { class: 'b p', text: '🚀 블로그 글쓰기 열기 (초안 같이 보내기)', onclick: () => {
        const titleInput = document.querySelector('#bbd-panel .row input[type=text]');
        sendToBlog((titleInput && titleInput.value) || makeTitle(), ta.value, a.photos);
      } })),
      el('div', { class: 'status', text: '글쓰기 화면 왼쪽 아래 상자에 순서가 나와요. 글은 복사 → Ctrl+V, 사진은 "사진 넣기" 버튼만 누르면 그 자리에 올라가요. 마지막에 "발행".' }),
      a.photos.length ? [
        el('h4', { text: `사진 (${a.photos.length}장, 번호 = 본문 [사진 NN])` }),
        el('div', { class: 'thumbs' }, a.photos.map((p, i) => el('div', {}, thumbImg(p), el('span', { text: String(i + 1).padStart(2, '0') })))),
        el('div', { class: 'row' }, el('button', { class: 'b p', text: '사진 번호 순서대로 일괄 다운로드', onclick: () => downloadPhotos(a.photos, dl) })),
      ] : null,
      dl,
      el('h4', { text: '사용 순서' }),
      el('div', { class: 'status', text: '① 사진 일괄 다운로드 → ② 블로그 글쓰기에 제목·본문 붙여넣기 → ③ [사진 NN] 자리에 같은 번호 사진 넣기 → ④ 확인 후 발행' })));
  }

  /* ==================================================================
   * 6-1. 네이버 블로그로 보내기
   *      밴드 화면: 초안(제목·본문·사진 주소)을 탬퍼몽키 저장소에 넣고 글쓰기 화면을 엶
   *      블로그 화면: 에디터에 제목 → 본문 → 사진 순서대로 붙여넣기 (사진은 에디터가 직접 업로드)
   * ================================================================== */
  function makeTitle() {
    const d = new Date(GM_getValue(P + 'lastDate', todayStr()) + 'T00:00:00');
    return (cfg.titleFormat || DEFAULTS.titleFormat).replace(/\{월\}/g, d.getMonth() + 1).replace(/\{일\}/g, d.getDate()).replace(/\{요일\}/g, WEEK[d.getDay()]);
  }

  function buildPackage(title, text, photos) {
    const blocks = [];
    let buf = [];
    const flush = () => { if (buf.length) { blocks.push({ type: 'text', lines: buf }); buf = []; } };
    text.split('\n').forEach((line) => {
      const m = /^\s*\[사진\s*(\d+)\]\s*$/.exec(line);
      if (m && photos[Number(m[1]) - 1]) { flush(); blocks.push({ type: 'photo', img: photos[Number(m[1]) - 1] }); }
      else buf.push(line);
    });
    flush();
    return { title, blocks, createdAt: Date.now() };
  }
  function sendToBlog(title, text, photos) {
    GM_setValue(P + 'outbox', buildPackage(title, text, photos));
    window.open('https://blog.naver.com/GoBlogWrite.naver', '_blank');
  }

  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  // 탬퍼몽키 안에서 window/MouseEvent가 페이지 것과 달라 오류가 나므로, 대상 문서의 MouseEvent로 만들고 실패해도 멈추지 않음
  function fireMouse(node, type, opt) {
    const o = Object.assign({ bubbles: true, cancelable: true }, opt || {});
    delete o.view;
    try {
      const W = (node.ownerDocument && node.ownerDocument.defaultView) || window;
      node.dispatchEvent(new W.MouseEvent(type, o));
    } catch (e) {
      try { node.dispatchEvent(new MouseEvent(type, o)); } catch (e2) { /* 클릭 흉내는 없어도 선택은 됨 */ }
    }
  }
  function fireEvent(target, type) {
    try { target.dispatchEvent(new Event(type, { bubbles: true })); } catch (e) { /* 무시 */ }
  }
  function placeCaretAtEnd(node) {
    fireMouse(node, 'mousedown', { bubbles: true });
    fireMouse(node, 'mouseup', { bubbles: true });
    fireMouse(node, 'click', { bubbles: true });
    const ce = node.closest('[contenteditable="true"]');
    if (ce) ce.focus();
    const r = document.createRange(); r.selectNodeContents(node); r.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    return ce || node;
  }
  function pasteInto(target, { text, html, files }) {
    const dt = new DataTransfer();
    if (text != null) dt.setData('text/plain', text);
    if (html != null) dt.setData('text/html', html);
    (files || []).forEach((f) => dt.items.add(f));
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    (target || document.activeElement || document.body).dispatchEvent(ev);
  }
  const linesToHtml = (lines) => lines.map((l) => {
    if (!l.trim()) return '<p><br></p>';
    if (/^■\s*/.test(l)) return `<p><b><span style="font-size:19px">${esc(l.replace(/^■\s*/, ''))}</span></b></p>`;
    return `<p>${esc(l)}</p>`;
  }).join('');

  async function fillEditor(pkg, status) {
    const q = (sel) => document.querySelector(sel);
    const titleP = q('.se-documentTitle .se-text-paragraph') || q('.se-section-documentTitle .se-text-paragraph') || q('.se-title-text .se-text-paragraph');
    if (!titleP) { status.textContent = '에디터를 아직 못 찾았어요. 글쓰기 화면이 다 뜬 뒤 다시 눌러주세요.'; return; }
    status.textContent = '제목 넣는 중…';
    const tTarget = placeCaretAtEnd(titleP); await sleepMs(300);
    pasteInto(tTarget, { text: pkg.title });
    await sleepMs(800);
    if (!(titleP.textContent || '').includes(pkg.title.slice(0, 5))) {
      status.textContent = '자동 입력이 이 에디터에서 막혀 있어요. 아래 ①② 복사 버튼 → 붙여넣기(Ctrl+V)로 넣어주세요.';
      return false;
    }

    const bodyPara = () => {
      const all = Array.from(document.querySelectorAll('.se-main-container .se-text-paragraph, .se-component.se-text .se-text-paragraph'))
        .filter((e) => !e.closest('.se-documentTitle, .se-section-documentTitle'));
      return all[all.length - 1];
    };
    const imgCount = () => document.querySelectorAll('.se-component.se-image, .se-image-resource, .se-module-image').length;

    let i = 0;
    for (const b of pkg.blocks) {
      i++;
      const target = bodyPara();
      if (!target) { status.textContent = '본문 자리를 못 찾았어요.'; return; }
      const pTarget = placeCaretAtEnd(target); await sleepMs(250);
      if (b.type === 'text') {
        status.textContent = `본문 넣는 중… (${i}/${pkg.blocks.length})`;
        pasteInto(pTarget, { text: b.lines.join('\n'), html: linesToHtml(b.lines) });
        await sleepMs(700);
      } else {
        status.textContent = `사진 올리는 중… (${i}/${pkg.blocks.length})`;
        let blob;
        try { blob = await fetchPhoto(b.img); } catch (e) { status.textContent = e.message; continue; }
        const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        const file = new File([blob], `${cfg.storeName}_${String(i).padStart(2, '0')}.${ext}`, { type: blob.type || 'image/jpeg' });
        const before = imgCount();
        pasteInto(pTarget, { files: [file] });
        for (let w = 0; w < 40 && imgCount() <= before; w++) await sleepMs(500); // 업로드 기다림(최대 20초)
        await sleepMs(800);
      }
    }
    const bodyText = Array.from(document.querySelectorAll('.se-main-container')).map((e) => e.textContent).join('');
    const firstLine = ((pkg.blocks.find((b) => b.type === 'text') || { lines: [''] }).lines.find((l) => l.trim()) || '').trim().slice(0, 8);
    if (firstLine && !bodyText.includes(firstLine)) {
      status.textContent = '제목은 들어갔는데 본문은 자동으로 안 들어갔어요. ② 본문+사진 복사 → 본문 클릭 → Ctrl+V 해주세요.';
      return false;
    }
    status.textContent = '다 넣었어요! 내용 확인하고 오른쪽 위 "발행"을 눌러주세요.';
    return true;
  }

  // 붙여넣기용 HTML: 사진은 밴드(네이버) 사진 주소 그대로 넣으면 에디터가 사진으로 올려줌
  function packageHtml(pkg) {
    return pkg.blocks.map((b) => (b.type === 'photo'
      ? `<p><img src="${esc(b.img.url)}" alt=""></p>`
      : linesToHtml(b.lines))).join('');
  }
  // 밴드 사진 주소는 네이버 에디터가 못 가져가므로(존재하지 않는 이미지), 사진 자체를 받아
  // 1200px로 줄인 뒤 HTML 안에 직접 넣어 복사 → 붙여넣으면 에디터가 블로그 서버에 올림
  async function shrinkToDataUrl(blob) {
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, 900 / bmp.width);
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.7);
    } catch (e) { return blobToDataUrl(blob); }
  }
  // 네이버 에디터는 한 번에 5MB까지만 붙여넣기 가능 → 3.5MB 이하 묶음으로 나눔
  const CHUNK_LIMIT = 3.5 * 1024 * 1024;
  async function packageChunks(pkg, onProgress) {
    const total = pkg.blocks.filter((b) => b.type === 'photo').length;
    let n = 0, failed = 0;
    const chunks = []; let cur = '';
    const add = (h) => { if (cur && cur.length + h.length > CHUNK_LIMIT) { chunks.push(cur); cur = ''; } cur += h; };
    for (const b of pkg.blocks) {
      if (b.type !== 'photo') { add(linesToHtml(b.lines)); continue; }
      n++; if (onProgress) onProgress(`사진 준비 중… ${n}/${total}`);
      try { add(`<p><img src="${await shrinkToDataUrl(await fetchPhoto(b.img))}" alt=""></p>`); }
      catch (e) { failed++; }
    }
    if (cur) chunks.push(cur);
    return { chunks, total, failed };
  }
  // ② 버튼: 사진을 준비해 묶음별 복사 버튼(②-1, ②-2 …)을 만들어 줌
  async function copyBodyWithPhotos(pkg, btn, statusEl) {
    const o = btn.textContent; btn.disabled = true;
    const say = (t) => { btn.textContent = t; };
    let r;
    try { r = await packageChunks(pkg, say); } catch (e) { say('준비 실패: ' + e.message); btn.disabled = false; return; }
    btn.textContent = o; btn.disabled = false;
    const holder = statusEl;
    holder.textContent = '';
    holder.style.whiteSpace = 'pre-line';
    const note = r.failed ? `\n(사진 ${r.failed}장은 못 받았어요)` : '';
    if (r.chunks.length === 1) {
      GM_setClipboard(r.chunks[0], { type: 'html', mimetype: 'text/html' });
      holder.textContent = `복사됨 (사진 ${r.total - r.failed}장) → 본문 칸 클릭 후 Ctrl+V` + note;
      return;
    }
    holder.appendChild(el('div', { text: `용량 때문에 ${r.chunks.length}번에 나눠 붙여넣어요. 순서대로: 버튼 누르기 → 본문 맨 끝 클릭 → Ctrl+V` + note }));
    r.chunks.forEach((h, i) => {
      const b = el('button', { style: 'margin:4px 4px 0 0;padding:6px 10px;border:none;border-radius:6px;cursor:pointer;background:#2db400;color:#fff;font-size:13px', text: `②-${i + 1} 복사` });
      b.addEventListener('click', () => { GM_setClipboard(h, { type: 'html', mimetype: 'text/html' }); b.textContent = `②-${i + 1} 복사됨 ✓ → Ctrl+V`; b.style.background = '#888'; });
      holder.appendChild(b);
    });
  }
  const packageText = (pkg) => pkg.blocks.map((b) => (b.type === 'photo' ? '' : b.lines.join('\n'))).join('\n');

  /* ---------- 블로그 에디터 쪽 ----------
   * 글자는 HTML 붙여넣기(Ctrl+V)로 잘 들어감. 사진은 에디터가 붙여넣은 HTML 속 사진을 거부하므로
   * 에디터의 "사진" 버튼이 여는 파일 선택 창에 사진 파일을 직접 넣어 줌(네이버가 정상 업로드).
   * 그게 안 되면 사진을 한 장씩 클립보드에 이미지로 복사 → Ctrl+V. */
  let armed = null; // { files, done }
  function injectFiles(input) {
    const a = armed; armed = null;
    const dt = new DataTransfer();
    a.files.forEach((f) => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    a.done(true);
  }
  function hookFileInputs() {
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    try {
      const IP = W.HTMLInputElement.prototype;
      const oc = IP.click;
      IP.click = function () { if (armed && this.type === 'file') { injectFiles(this); return undefined; } return oc.apply(this, arguments); };
      if (IP.showPicker) { const osp = IP.showPicker; IP.showPicker = function () { if (armed && this.type === 'file') { injectFiles(this); return undefined; } return osp.apply(this, arguments); }; }
    } catch (e) { /* 무시 */ }
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (armed && t && t.tagName === 'INPUT' && t.type === 'file') { e.preventDefault(); injectFiles(t); }
    }, true);
  }
  function findPhotoButton() {
    return document.querySelector('button.se-image-toolbar-button, button[data-name="image"], .se-toolbar-item-image button')
      || Array.from(document.querySelectorAll('button')).find((b) => /^\s*사진\s*$/.test(b.textContent || '') || /사진/.test(b.getAttribute('aria-label') || ''));
  }
  function uploadViaEditor(files) {
    return new Promise((resolve) => {
      const btn = findPhotoButton();
      if (!btn) return resolve('nobutton');
      armed = { files, done: () => resolve('injected') };
      btn.click();
      setTimeout(() => { if (armed) { armed = null; resolve('nohook'); } }, 3000);
    });
  }
  async function toPngBlob(blob) {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    return new Promise((r) => c.toBlob(r, 'image/png'));
  }
  const inTitle = () => { const n = window.getSelection().anchorNode; const e = n && (n.nodeType === 1 ? n : n.parentElement); return !!(e && e.closest && e.closest('.se-documentTitle, .se-section-documentTitle, .se-title-text')); };

  function blogInit() {
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    hookFileInputs();
    setInterval(() => {
      const pkg = GM_getValue(P + 'outbox', null);
      const hasEditor = document.querySelector('.se-documentTitle, .se-section-documentTitle, .se-main-container');
      const box = document.getElementById('bbd-blogbox');
      if (pkg && hasEditor && !box) buildBlogBox(pkg);
      if (!pkg && box) box.remove();
    }, 1000);
  }

  // ---- 빠른 모드: 본문 한 번 붙여넣기 + 사진 자동 채우기 ----
  // 본문에는 [사진] 표시를 넣지 않음. 사진은 각 품목 이름 줄 "바로 뒤"에 넣음 (지울 표시가 없음)
  const normLine = (s) => String(s || '').replace(/^\s*■\s*/, '').replace(/[\s ​‌‍﻿]/g, '');
  function fullBodyHtml(pkg) {
    return pkg.blocks.filter((b) => b.type !== 'photo').map((b) => linesToHtml(b.lines)).join('');
  }
  // 연속된 사진 묶음마다, 바로 앞 글 줄(보통 "■ 품목 이름")을 기준 줄로 삼음. 같은 줄이 여러 번이면 몇 번째인지도 기억
  function photoGroups(pkg) {
    const groups = []; const seen = {};
    let lastLine = null; let lastOcc = 0;
    pkg.blocks.forEach((b) => {
      if (b.type === 'photo') {
        const g = groups[groups.length - 1];
        if (g && g.open) g.imgs.push(b.img);
        else groups.push({ id: groups.length + 1, anchor: lastLine, occ: lastOcc, imgs: [b.img], open: true });
        return;
      }
      if (groups.length) groups[groups.length - 1].open = false;
      b.lines.forEach((l) => {
        const n = normLine(l);
        if (!n) return;
        seen[n] = (seen[n] || 0) + 1;
        lastLine = n; lastOcc = seen[n];
      });
    });
    return groups;
  }
  const editorRoot = () => document.querySelector('.se-main-container, .se-components-wrap, .se-content') || document.body;
  const skipNode = (n) => { const e = n.nodeType === 1 ? n : n.parentElement; return !e || !!e.closest('#bbd-blogbox, .se-documentTitle, .se-section-documentTitle, .se-title-text, script, style'); };
  // 에디터 본문을 "줄" 단위로 나눔 (문단 경계·<br> 기준). 줄마다 마지막 글자 위치를 기억
  function editorLines() {
    const lines = []; let cur = null;
    const end = () => { if (cur && cur.text) lines.push(cur); cur = null; };
    const walk = (node) => {
      if (skipNode(node)) return;
      if (node.nodeType === 3) {
        const v = node.nodeValue || '';
        if (!cur) cur = { text: '', last: null };
        cur.text += v;
        const t = v.replace(/[\s ​‌‍﻿]+$/, '');
        if (t.length) cur.last = { node, offset: t.length };
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.tagName === 'BR') { end(); return; }
      const block = /^(P|DIV|LI|H\d|SECTION|ARTICLE|TABLE|TR|TD)$/.test(node.tagName);
      if (block) end();
      node.childNodes.forEach(walk);
      if (block) end();
    };
    walk(editorRoot());
    end();
    return lines.map((l) => ({ norm: normLine(l.text), last: l.last })).filter((l) => l.norm && l.last);
  }
  function findAnchor(g) {
    if (!g.anchor) return null;
    const hits = editorLines().filter((l) => l.norm === g.anchor);
    const h = hits[g.occ - 1];
    return h ? h.last : null;
  }
  // 줄 맨 끝에 커서 두기: 에디터는 마우스 좌표로 커서를 정하므로, 마지막 글자 오른쪽을 클릭한 것처럼 함
  function caretAt(pos) {
    const { node, offset } = pos;
    const el0 = node.parentElement;
    const para = el0.closest('.se-text-paragraph, p') || el0;
    let x = 0; let y = 0;
    try {
      const rr = document.createRange(); rr.setStart(node, Math.max(0, offset - 1)); rr.setEnd(node, offset);
      const b = rr.getBoundingClientRect();
      if (b && (b.width || b.height)) { x = b.right - 1; y = b.top + b.height / 2; }
    } catch (e) { /* 무시 */ }
    if (!x && !y) { const b = para.getBoundingClientRect(); x = b.right - 2; y = b.top + b.height / 2; }
    const opt = { clientX: x, clientY: y, button: 0 };
    fireMouse(el0, 'mousedown', opt);
    const r = document.createRange(); r.setStart(node, offset); r.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    fireMouse(el0, 'mouseup', opt);
    fireMouse(el0, 'click', opt);
    fireEvent(document, 'selectionchange');
    return para;
  }
  // 에디터 안 사진 수 (클래스 이름이 바뀌어도 잡히게 여러 방법 중 가장 큰 값)
  function editorImgCount() {
    const root = editorRoot();
    const q = (s) => Array.from(root.querySelectorAll(s)).filter((e) => !skipNode(e)).length;
    return Math.max(
      q('.se-component.se-image'), q('.se-image-resource'), q('.se-module-image'),
      q('img[src*="pstatic.net"], img[src*="blogfiles"], img[src*="postfiles"], img[src^="blob:"], img[src^="data:image"]'),
    );
  }
  async function autoFillPhotos(pkg, files, msg, onDone) {
    const groups = photoGroups(pkg);
    const total = groups.reduce((s, g) => s + g.imgs.length, 0);
    pkg.doneGroups = pkg.doneGroups || [];
    let doneCount = groups.filter((g) => pkg.doneGroups.includes(g.id)).reduce((s, g) => s + g.imgs.length, 0);
    // 뒤에서부터 채움: 앞쪽 줄 위치가 안 바뀌게
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      if (pkg.doneGroups.includes(g.id)) continue;
      const fs = g.imgs.map((img) => files.get(img.url));
      if (fs.some((f) => !f)) { msg.textContent = '사진을 아직 다 못 받았어요. 잠시 후 다시 눌러주세요.'; return false; }
      const pos = findAnchor(g);
      if (!pos) { msg.textContent = `본문에서 "${g.anchor || '(품목 이름)'}" 줄을 못 찾았어요. ② 본문 전체를 먼저 붙여넣어 주세요. 이어서 하려면 다시 누르세요.`; return false; }
      const para = pos.node.parentElement;
      if (para.scrollIntoView) para.scrollIntoView({ block: 'center' });
      await sleepMs(300);
      caretAt(pos);
      await sleepMs(500);
      const before = editorImgCount();
      msg.textContent = `사진 넣는 중… ${doneCount + 1}/${total} (기다려 주세요)`;
      const r = await uploadViaEditor(fs);
      if (r !== 'injected') { msg.textContent = r === 'nobutton' ? '에디터의 사진 버튼을 못 찾았어요.' : '자동 업로드가 안 됐어요. 아래 "한 단계씩" 모드를 써주세요.'; return false; }
      // 업로드 끝날 때까지 (최대 90초) 기다림
      let ok = false;
      for (let w = 0; w < 180; w++) { await sleepMs(500); if (editorImgCount() >= before + fs.length) { ok = true; break; } }
      if (!ok && editorImgCount() > before) ok = true; // 일부만 세어져도 올라간 것으로 봄
      if (!ok) { msg.textContent = `사진이 올라가는 걸 확인 못 했어요 (${doneCount + 1}/${total}). 화면에 사진이 들어갔으면 다시 눌러 이어서 하세요.`; pkg.doneGroups.push(g.id); GM_setValue(P + 'outbox', pkg); return false; }
      doneCount += fs.length;
      pkg.doneGroups.push(g.id); GM_setValue(P + 'outbox', pkg);
      await sleepMs(1500); // 에디터가 정리할 시간
    }
    msg.textContent = `✓ 사진 ${total}장 모두 넣었어요. 각 품목 이름 아래에 들어갔는지 확인 후 "발행"을 누르세요.`;
    if (onDone) onDone();
    return true;
  }

  function buildBlogBox(pkg) {
    // 단계 만들기: 글자 묶음 / 연속된 사진 묶음
    const steps = [{ type: 'title' }];
    pkg.blocks.forEach((b) => {
      const lastS = steps[steps.length - 1];
      if (b.type === 'photo') { if (lastS.type === 'photo') lastS.imgs.push(b.img); else steps.push({ type: 'photo', imgs: [b.img] }); }
      else steps.push({ type: 'text', lines: b.lines });
    });
    const files = new Map(); // url → File (미리 받아 둠)
    const allImgs = steps.filter((x) => x.type === 'photo').flatMap((x) => x.imgs);
    const head = el('div', { style: 'font-weight:bold;margin-bottom:6px', text: '📥 ' + pkg.title });
    const prep = el('div', { style: 'font-size:12px;color:#ccc;margin-bottom:6px', text: `사진 ${allImgs.length}장 준비 중…` });
    const msg = el('div', { style: 'font-size:12px;color:#9f9;margin-top:6px;white-space:pre-line' });
    const list = el('div', { style: 'max-height:46vh;overflow:auto' });
    const qStyle = 'display:block;width:100%;margin:4px 0;padding:9px 10px;border:none;border-radius:6px;cursor:pointer;font-size:13px;text-align:left;background:#2db400;color:#fff';
    const q1 = el('button', { style: qStyle, text: '① 제목 복사 → 제목 칸에 Ctrl+V' });
    q1.addEventListener('click', () => { GM_setClipboard(pkg.title, 'text'); q1.textContent = '① 복사됨 ✓ 제목 칸 클릭 → Ctrl+V'; });
    const q2 = el('button', { style: qStyle, text: '② 본문 전체 복사 → 본문 칸에 Ctrl+V' });
    q2.addEventListener('click', () => {
      GM_setClipboard(fullBodyHtml(pkg), { type: 'html', mimetype: 'text/html' });
      q2.textContent = '② 복사됨 ✓ 본문 칸 클릭 → Ctrl+V';
      msg.textContent = inTitle() ? '⚠ 커서가 제목 칸에 있어요. 본문 칸을 클릭한 뒤 Ctrl+V 하세요.' : '';
    });
    const nPhotos = pkg.blocks.filter((b) => b.type === 'photo').length;
    const q3 = el('button', { style: qStyle, text: `③ 사진 ${nPhotos}장 자동으로 넣기` });
    q3.addEventListener('click', async () => {
      q3.disabled = true;
      try { await autoFillPhotos(pkg, files, msg, () => { q3.textContent = '③ 완료 ✓'; }); } catch (e) { msg.textContent = '오류: ' + e.message; }
      q3.disabled = false;
    });
    const stepToggle = el('button', { style: 'margin-top:6px;padding:5px 8px;border:none;border-radius:6px;cursor:pointer;font-size:12px;background:#555;color:#ddd', text: '한 단계씩 하기 ▾' });
    list.style.display = 'none';
    stepToggle.addEventListener('click', () => { list.style.display = list.style.display === 'none' ? 'block' : 'none'; });
    const box = el('div', { id: 'bbd-blogbox', style: 'position:fixed;left:16px;bottom:16px;z-index:100001;background:#333;color:#fff;padding:12px 14px;border-radius:10px;font-size:13px;width:340px;box-shadow:0 2px 10px rgba(0,0,0,.3)' },
      head, prep, q1, q2, q3, msg, stepToggle, list,
      el('button', { style: 'margin-top:8px;padding:6px 10px;border:none;border-radius:6px;cursor:pointer', text: '완료(닫기)', onclick: () => { GM_setValue(P + 'outbox', null); box.remove(); } }));
    document.body.appendChild(box);

    (async () => {
      let ok = 0;
      for (let i = 0; i < allImgs.length; i++) {
        try {
          const blob = await fetchPhoto(allImgs[i]);
          files.set(allImgs[i].url, new File([blob], `${cfg.storeName}_${String(i + 1).padStart(2, '0')}.jpg`, { type: blob.type || 'image/jpeg' }));
          ok++;
        } catch (e) { /* 아래에서 표시 */ }
        prep.textContent = `사진 준비 중… ${i + 1}/${allImgs.length}`;
      }
      prep.textContent = ok === allImgs.length ? `사진 ${ok}장 준비 완료 ✓` : `사진 ${ok}/${allImgs.length}장 준비됨 (${allImgs.length - ok}장은 밴드에서 못 받음)`;
    })();

    const btnStyle = (on) => `margin:3px 4px 3px 0;padding:6px 9px;border:none;border-radius:6px;cursor:pointer;font-size:12px;${on ? 'background:#2db400;color:#fff' : 'background:#666;color:#eee'}`;
    let photoNo = 0;
    steps.forEach((st, idx) => {
      const row = el('div', { style: 'border-top:1px solid #444;padding:4px 0' });
      const mark = (b, t) => { b.textContent = t; b.setAttribute('style', btnStyle(false)); };
      if (st.type === 'title') {
        const b = el('button', { style: btnStyle(true), text: '제목 복사' });
        b.addEventListener('click', () => { GM_setClipboard(pkg.title, 'text'); mark(b, '복사됨 → 제목 칸에 Ctrl+V'); });
        row.append(el('span', { text: `${idx + 1}. 제목  ` }), b);
      } else if (st.type === 'text') {
        const preview = (st.lines.find((l) => l.trim()) || '').replace(/^■\s*/, '').slice(0, 18);
        const b = el('button', { style: btnStyle(true), text: '복사' });
        b.addEventListener('click', () => {
          GM_setClipboard(linesToHtml(st.lines), { type: 'html', mimetype: 'text/html' });
          mark(b, '복사됨 → 본문에 Ctrl+V');
          msg.textContent = inTitle() ? '⚠ 지금 커서가 제목 칸에 있어요. 본문 칸(맨 끝)을 클릭한 뒤 Ctrl+V 하세요.' : '';
        });
        row.append(el('span', { text: `${idx + 1}. 글: ${preview}…  ` }), b);
      } else {
        const from = photoNo + 1; photoNo += st.imgs.length;
        const label = st.imgs.length > 1 ? `사진 ${from}~${photoNo}` : `사진 ${from}`;
        const b = el('button', { style: btnStyle(true), text: '사진 넣기' });
        b.addEventListener('click', async () => {
          const fl = st.imgs.map((im) => files.get(im.url)).filter(Boolean);
          if (!fl.length) { msg.textContent = '사진을 아직 준비 중이거나 못 받았어요. 잠시 후 다시 눌러주세요.'; return; }
          if (inTitle()) { msg.textContent = '⚠ 커서가 제목 칸에 있어요. 본문 맨 끝을 클릭한 뒤 다시 눌러주세요.'; return; }
          b.disabled = true; b.textContent = '올리는 중…';
          const before = editorImgCount();
          const r = await uploadViaEditor(fl);
          if (r === 'injected') {
            for (let w = 0; w < 40 && editorImgCount() < before + fl.length; w++) await sleepMs(500);
            const added = editorImgCount() - before;
            if (added > 0) { mark(b, `✓ ${added}장 올라감`); msg.textContent = added < fl.length ? `${fl.length - added}장은 아직 안 보여요. 조금 기다리거나 아래 한 장씩 복사를 써주세요.` : ''; return; }
          }
          // 자동 업로드 실패 → 한 장씩 이미지로 복사해 Ctrl+V
          b.disabled = false; b.textContent = '사진 넣기';
          msg.textContent = (r === 'nobutton' ? '에디터의 사진 버튼을 못 찾았어요.' : '자동 업로드가 안 됐어요.') + '\n아래 버튼으로 한 장씩 복사 → 본문에 Ctrl+V 해주세요.';
          fl.forEach((f, k) => {
            const cb = el('button', { style: btnStyle(true), text: `${from + k}번 복사` });
            cb.addEventListener('click', async () => {
              try {
                const png = await toPngBlob(f);
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
                mark(cb, `${from + k}번 복사됨 → Ctrl+V`);
              } catch (e) { cb.textContent = '복사 실패'; msg.textContent = '이미지 복사가 막혔어요: ' + e.message; }
            });
            row.appendChild(cb);
          });
        });
        row.append(el('span', { text: `${idx + 1}. ${label}  ` }), b);
      }
      list.appendChild(row);
    });
  }

  /* ==================================================================
   * 7. 버튼 (밴드는 화면 전환이 페이지 이동 없이 일어나서 1초마다 확인)
   * ================================================================== */
  function ensureButtons() {
    if (!document.getElementById('bbd-main')) document.body.appendChild(el('button', { id: 'bbd-main', class: 'bbd-fab', style: 'bottom:24px', text: '📝 데일리 블로그', onclick: () => showCollector() }));
    const add = document.getElementById('bbd-add');
    if (isPostPage() && !add) document.body.appendChild(el('button', { id: 'bbd-add', class: 'bbd-fab', style: 'bottom:80px;background:#555', text: '📥 이 글 담기', onclick: addCurrentToBasket }));
    if (!isPostPage() && add) add.remove();
    // 블로그 작업 중 표시 (밴드봇이 이 값을 보고 새로고침을 미룰 수 있게)
    // 주의: 예전에는 "창이 열려 있기만 하면" 1초마다 3분씩 연장해서, 새로고침 뒤 자동 복원된 창이
    //       아무도 안 쓰는데 30분 동안 밴드봇(자동답글)을 붙잡아 두었음 → 사람이 최근 3분 안에
    //       창을 실제로 만졌거나 글 찾기가 돌고 있을 때만 표시함
    try {
      const active = document.getElementById('bbd-panel') && (scanRunning || Date.now() - lastPanelUse < 3 * 60000);
      if (active) localStorage.setItem('bbd_blog_busy_until', String(Date.now() + 60000));
      else localStorage.removeItem('bbd_blog_busy_until');
    } catch (e) { /* 무시 */ }
  }
  // 사람이 창을 직접 만진 시간 (자동 복원은 포함 안 함)
  let lastPanelUse = 0;
  ['pointerdown', 'keydown', 'input', 'wheel'].forEach((t) => document.addEventListener(t, (e) => {
    if (e.isTrusted && e.target && e.target.closest && e.target.closest('#bbd-panel, .bbd-fab')) lastPanelUse = Date.now();
  }, true));

  // 새로고침 뒤 하던 화면으로 복원 (10분 안에 하던 작업만)
  function restore() {
    const st = getState();
    if (!st.view || !st.savedAt || Date.now() - st.savedAt > 10 * 60000) return;
    if (st.view === 'collector') showCollector({ resumeScan: !!(st.scanning && Date.now() - st.scanning.at < 5 * 60000) });
    else if (st.view === 'generating' && st.posts) generate(st.dateLabel, st.posts);
    else if (st.view === 'generating') showCollector();
    else if (st.view === 'draft' && st.draft) renderDraft(st.draft, st.posts, st.dateLabel, st.text);
  }

  function init() {
    if (IS_BLOG) { blogInit(); return; }
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('데일리 블로그 설정', showSettings);
      GM_registerMenuCommand('데일리 블로그 초안', () => showCollector());
    }
    setInterval(ensureButtons, 1000);
    ensureButtons();
    setTimeout(restore, 1500); // 밴드 화면이 뜬 뒤 복원
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
