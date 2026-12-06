# brixstory-blog

브릭스토리 데일리 블로그 초안 (Tampermonkey 유저스크립트)

- 설치/업데이트: [brixstory-daily-blog.user.js](https://raw.githubusercontent.com/bsw-blip/brixstory-blog/main/brixstory-daily-blog.user.js) 를 열면 탬퍼몽키가 설치 화면을 띄웁니다. 이것은 작은 로더이고, 페이지를 열 때마다 `body.js`(본체)의 최신본을 받아 실행합니다. 그래서 "업데이트 확인"을 누를 필요가 없습니다.
- 수정은 `body.js`에만 하면 됩니다 (밴드 화면은 다음 새로고침, 블로그 화면은 바로 적용).
- 밴드에서 수령일을 고르면 그날 수령 품목을 모아 블로그 초안을 자동으로 정리하고(AI 없음, 무료), 네이버 블로그 에디터에 제목·본문·사진을 넣는 것을 돕습니다. 발행은 직접 합니다.
- 품목 이름은 글 첫 줄, 소개는 다음 몇 줄에서 가져오고 가격·주문·계좌·마감·수령일 줄은 뺍니다.
