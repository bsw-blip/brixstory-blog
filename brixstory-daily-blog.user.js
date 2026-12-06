// ==UserScript==
// @name         브릭스토리 데일리 블로그 초안
// @namespace    brickstory.bandblog
// @version      1.0.0
// @description  (자동 업데이트 로더) 페이지를 열 때마다 GitHub에서 최신 본체를 받아 실행합니다. "업데이트 확인"을 누를 필요가 없습니다.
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
// ==/UserScript==

/*
 * 이 파일은 작은 "로더"입니다. 실제 기능(본체)은 GitHub의 body.js 에 있고,
 * 페이지를 열 때마다 최신 본체를 받아서 실행합니다.
 * - 블로그 화면: 최신본을 받아 바로 실행 (1.5초 안에 못 받으면 저장본)
 * - 밴드 화면: 저장본을 즉시 실행하고 최신본은 받아 두었다가 다음 새로고침에 적용
 * - 설정·API 등 저장값(blog_ 로 시작)은 그대로 유지됨
 */
(function () {
  'use strict';
  const BODY_URL = 'https://raw.githubusercontent.com/bsw-blip/brixstory-blog/main/body.js';
  const CACHE_KEY = 'loader_body_cache';
  const WAIT_MS = 1500;
  let ran = false;

  const versionOf = (code) => { const m = /@version\s+([\d.]+)/.exec(code || ''); return m ? m[1] : '?'; };

  function run(code, from) {
    if (ran || !code) return;
    ran = true;
    try {
      // 본체가 쓰는 탬퍼몽키 기능을 그대로 넘겨줌
      const fn = new Function(
        'GM_xmlhttpRequest', 'GM_getValue', 'GM_setValue', 'GM_setClipboard', 'GM_download', 'GM_registerMenuCommand', 'unsafeWindow',
        code + '\n//# sourceURL=brixstory-blog-body.js'
      );
      fn(GM_xmlhttpRequest, GM_getValue, GM_setValue, GM_setClipboard, GM_download, GM_registerMenuCommand, unsafeWindow);
      try { window.__BBD_BODY__ = { version: versionOf(code), from }; } catch (e) { /* 무시 */ }
    } catch (e) {
      console.error('[브릭스토리 블로그 로더] 본체 실행 오류', e);
    }
  }

  const cached = GM_getValue(CACHE_KEY, null); // { code, version, at }
  const IS_BAND = /(^|\.)band\.us$/.test(location.hostname);

  // 밴드 화면: 밴드가 글 목록을 받기 전에 본체가 먼저 켜져 있어야 해서, 받아 둔 본체를 즉시 실행
  //            (새 버전은 받아서 저장 → 다음 새로고침 때 적용, 밴드봇이 5분마다 새로고침하니 길어야 5분)
  // 블로그 화면: 최신본을 먼저 받아서 실행 (못 받으면 저장본)
  if (IS_BAND && cached && cached.code) run(cached.code, 'cache');

  GM_xmlhttpRequest({
    method: 'GET',
    url: BODY_URL + '?t=' + Date.now(), // 캐시 무시
    headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    timeout: 20000,
    onload: (r) => {
      const code = r.status === 200 ? r.responseText : '';
      if (!code || !/brickstory|브릭스토리/.test(code) || code.length < 5000) return; // 이상한 응답이면 무시
      if (!cached || cached.code !== code) GM_setValue(CACHE_KEY, { code, version: versionOf(code), at: Date.now() });
      run(code, 'github');
    },
  });

  if (!IS_BAND && cached && cached.code) setTimeout(() => run(cached.code, 'cache'), WAIT_MS);

  GM_registerMenuCommand('블로그 도우미 버전 보기', () => {
    const c = GM_getValue(CACHE_KEY, null);
    alert('로더 1.0.0\n본체 ' + ((window.__BBD_BODY__ && window.__BBD_BODY__.version) || (c && c.version) || '?') +
      ' (' + ((window.__BBD_BODY__ && window.__BBD_BODY__.from) === 'cache' ? '저장본' : 'GitHub 최신') + ')');
  });
})();
