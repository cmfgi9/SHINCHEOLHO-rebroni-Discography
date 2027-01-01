# CLAUDE.md

SHINCHEOLHO-rebroni(Rebroni Music)의 공식 디스코그래피 사이트. 운영 주소: https://music.rebroni.com

## 스택

- 빌드 도구 없는 정적 사이트: HTML + CSS + 바닐라 JS. `package.json`/번들러 없음.
- 호스팅: **Cloudflare Pages** (프로젝트 `shincheolho-rebroni-discography`, 기본 주소 `shincheolho-rebroni-discography.pages.dev`)
  — `main`에 push하면 자동 배포. `functions/`는 Pages Functions로 함께 배포됨.
  저장소 루트 전체가 그대로 배포되므로 `CLAUDE.md`·`*.rules` 등 모든 파일이 공개 URL로 열린다.
  Workers 배포는 쓰지 않는다 (예전에 자동 생성됐던 Worker와 `wrangler.jsonc`는 삭제함 — 다시 추가하지 말 것).
- 음원 파일: **Cloudflare R2** 버킷(Pages 바인딩 이름 `MEDIA`)이 연결돼 있으면 R2, 아니면 Firebase Storage (admin이 자동 판별).
  R2 파일은 Pages Function이 같은 도메인 `/media/…`로 제공(Range 지원). 바인딩은 Pages 프로젝트 설정이며 Workers 배포와 무관.
- 데이터/인증/파일: **Firebase** 프로젝트 `rebroni-music-web` (Firestore, Google 로그인, Storage).
  SDK는 `gstatic.com` CDN에서 동적 import하며 버전은 `10.12.2`로 고정.
- 영상/플레이어: YouTube IFrame API.
- 비주얼라이저·마스터링은 서버 없이 **브라우저 안에서만** 처리 (업로드 없음).

## 페이지와 기능

| 경로 | 기능 | 주요 파일 |
|---|---|---|
| `/` | **홈** — 대표 캐릭터 히어로(순환), 4개 영역 입구, 캐릭터 띠(→ 캐릭터 페이지), 최신 앨범, 구독 안내. 예전 주소 `/#a3`·`/#guestbook` 등은 `/music/#…`로 넘긴다(`index.html` 머리 스크립트) | `index.html`, `home.js`, `characters-data.js` |
| `/characters/` | **캐릭터** — 목록, `?id=`별 상세(대표 이미지·소개·연결 앨범·이미지 갤러리·넘겨 보기 뷰어 ←/→/Esc·스와이프) | `characters/index.html`, `characters/page.js` |
| `/healing/`·`/studio/`·`/story/` | **영역 허브** — Healing(Rest·Wisdom·Sutra·Temple·Meditate + 엘리시아의 성간우주 명상여행 interstellar.rebroni.com), Studio(Visualizer·Lofi·Lumen Score·음원 스캐너·Mastering·Light DAW 준비 중), Story(Journal·Fan Wall·뉴스레터·심법심경). 정적 카드만 | `healing/`, `studio/`, `story/` |
| `/music/` | **Music & Archive** — 디스코그래피(앨범·트랙·가사·검색·테마), 뉴스레터 구독/해지, 방명록(Fan Wall) | `music/index.html`, `app.js`, `community.js` |
| `/music/` 하단 플레이어 | **전체 앨범 통합 Playlist** — 곡/앨범 선택, 이름 붙여 저장, 연속재생·셔플·반복·볼륨 | `playlist.js` |
| `/videos.html` | **Videos** — 유튜브 영상 갤러리(앨범곡/미발매곡/기타/Shorts 필터, 앨범·검색, 공유 링크 `#v=ID`, `?album=ID`) | `videos.html`, `videos.js` |
| `/journal.html` | **Journal(창작 노트)** — 공개 노트 타임라인, 태그 필터, 정렬, 노트별 링크 `#note-…` | `journal.html`, `journal.js` |
| `/privacy.html` | **개인정보 처리방침** (시행일·변경 이력 포함) | `privacy.html` |
| `/visualizer/` | **쇼츠 영상 제작 Visualizer** — 음원 + 9:16 배경(이미지/영상 슬라이드쇼) + 스펙트럼 → MP4 추출(1080p~4K). PWA | `visualizer/` |
| `/lofi/` | **Lofi Visualizer** — 음원 플레이리스트 + 16:9 배경(이미지/반복 영상) + Lofi 효과 → 1~3시간 유튜브용 MP4 **오프라인 렌더링**, 유튜브 챕터 생성 | `lofi/` |
| `/lumen/` | **빛의 악보 Lumen Score** — **발매곡**(사이트 앨범에서 고르면 음원·가사·커버가 함께, 감상·지문 카드만)이나 **내 파일**을 브라우저에서 통째로 분석(멜로디·박·마디·구간·조성·가사 음절 정렬, 어긋난 곡은 **듣기 고치기**로 바로잡음)해 음악 자체를 빛으로 그림: 멜로디 리본, **악보**(소리를 꺼도 멜로디를 따라가는 음높이 악보), 화성 별자리, 박·킥·스네어, 구간 전환, 가사, **소수 우주**(소수 극좌표 나선: 6k±1 두 팔=태극 → 44나선 → 710빛줄기). 배경 이미지·영상(최대 10개, 영상 3개)은 곡의 구간마다 크로스페이드로 바뀌고 빛의 색도 따라감. 화면 비율 자동(첫 배경 모양)·16:9·9:16·1:1, 1080p **오프라인 렌더링**으로 MP4 만들기, 가사 LRC·SRT·VTT·글, **나이테**(곡 전체 원형 지문) 층, **빛의 성운**(흐름장 입자)·**손짓**(터치 중력, 기록해 영상에도), **공감각**(음 높이→색, 음색→모양)·**밝은 곳 피하기**(배경 밝기 지도로 얼굴 위 빛을 덜어 냄), **장면 프리셋**(소수 우주·빛의 성운·빛의 유체·소리 지형·나이테·악보), **움직임**(부드럽게·박·마디)·**배경 밝기**(은은하게·밝게·원본), **돌아오는 빛**(후렴처럼 다시 나오는 구간마다 같은 꽃이 돌아옴, 화음의 긴장·풀림), **빛의 연출가**(구간마다 장면이 저절로 바뀌고 후렴에는 같은 장면이 돌아옴, 구간·장면을 손으로 고침), **악기마다 제 빛**(Suno 스템을 함께 넣으면 베이스·건반·신스·관악·드럼이 저마다의 빛으로, 노래가 쉬면 앞에 나선 악기가 멜로디를 이어받음), **사운드 지문 카드**(나이테/소수 우주 + 제목·가사 한 줄 → 9:16·1:1 PNG·공유). **듣는 사람에게**: `/music/` 곡마다 [빛으로 보기] → `?song=앨범-번호`(미리 만든 빛 파일로 받으면서 바로 재생, 연출가 켜짐, 다음 곡·공유·잠금 화면 조작) | `lumen/` |
| `/meditate/` | **Meditate(명상)** — 자연의 소리 믹서(브라우저 합성), 생성형 앰비언트·스템 재조합·앨범 음원, 명상/슬립 타이머·벨, 가이드 명상, 호흡 가이드, 야간 모드, 프리셋·공유 링크, 캘린더 알림. PWA | `meditate/` |
| `/rest/` | **Rest(쉼터)** — 5개 공간: 촛불의 방·소원의 뜰(풍등·기도·돌탑)·나를 찾는 명상·숲길 산책·푸른 바다(수영). 전체 화면 캔버스 + 브라우저 합성 사운드, 주소 `#candle`·`#wish`·`#self`·`#walk`·`#ocean` | `rest/` |
| `/temple/` | **온라인 법당** — 여러 사람이 기본 캐릭터로 절 마당·대웅전·공양간을 거닐며 합장·절(108배)·범종·목탁·좌복·연등 달기, 불전 공양(공양미·초·향·꽃), 공양간 음식 받기·나눠 주기. 안내 스님·법사 스님·공양주 보살(NPC), 📿 수행 메뉴(예불 순서 따라 하기·1분 명상·오늘의 법구·발원 노트·오늘의 수행·소리 설정), 법당 나누기(방 20곳·주소 `?room=N`), 오늘의 흔적(다녀간 이웃·합계), 레브로니 앨범 배경 음악. 자유 채팅 없음(정해진 인사말만). 실시간 동기화는 Firebase **Realtime Database** + 익명 로그인. PWA | `temple/`, `database.rules.json` |
| `/wisdom/` | **마음 처방전** — 《법구경》 카드: 오늘의 카드 뽑기(하루 한 장), 고민별 처방(8가지 마음 → 26품 매칭), AI 마음 문답, 마음 기록·감사 일기(기기 저장). 공유 링크 `#card=품-게송` | `wisdom/`, `functions/api/counsel.js` |
| `/sutra/` | **경전 서재** — 불교 경전을 처음부터 끝까지 읽는 곳. 입구(이어 읽기·본문 검색·책장·오늘의 한 구절)와 `/sutra/heart/` **반야심경**(한자·독음·우리말·산스크리트어 켜고 끄기, 새겨 읽기, 목탁에 맞춘 독송), `/sutra/dhammapada/` **법구경**(26품 423게송 전체). `/sutra/seonga/` **선가귀감**(본문 81단락을 하루 한 대목, 서른 대목으로 — 전체 공개) | `sutra/` |
| `/grammar-of-mind/` | **심법심경 心法心經 · Grammar of Mind v1.1** — 레브로니 유니버스 핵심 철학. 경전·공식 해설서(한국어·English·漢文·हिन्दी·Sanskrit IAST)와 AI Alignment Specification(영어), 문서마다 PDF·DOCX·Markdown, YAML 헌장(`grammar_of_mind_v1.yaml`, 내부 1.1.0). 소개와 경전 사이에 이미지 캐러셀(한국어 / English·漢文 / हिन्दी·Saṃskṛtam 각 15장). 자바스크립트 없이도 본문 전체가 읽힘(정적 HTML `<details>`, 메뉴·푸터는 site-nav.js, 캐러셀은 carousel.js). Story 허브 카드·공통 푸터 링크, 루트 `llms.txt`가 안내 | `grammar-of-mind/`, `llms.txt`, `_headers` |
| `/scan/` | **음원 스캐너 Sound Scanner** — 내 파일이나 발매곡을 기기 안에서 분석해 보여 줌: 빠르기·박자·조성·화음·멜로디·구성 + 음량·주파수·스테레오·파일 상태(고음이 끊긴 자리·클리핑·무음), 같은 시간축의 다섯 줄(구성·멜로디·파형·음량·주파수), 살펴볼 점, 텍스트 리포트, **악보 초안**(노래·베이스·건반 스템 → 오선지, MIDI·MusicXML 저장). 고치지 않고 Mastering·Light DAW로 넘김 | `scan/` |
| `/mastering/` | **음원 Mastering** — 라우드니스(BS.1770/EBU R128)·트루피크 분석, 무드/레퍼런스 기반 자동 마스터링, A/B 비교, WAV·리포트 저장 | `mastering/` |
| `/daw/` | **Light DAW (관리자용)** — AI 음원 멀티트랙 편집: 파형·자르기·이동·트림·클립 음량·페이드, 트랙 음량·팬·뮤트·솔로, 되돌리기, WAV(16/24bit)·MP3 내보내기, Mastering으로 넘기기. 2단계: Suno 스템 한꺼번에 불러오기, BPM·마디 격자·구간 표시(구간 반복·복제·삭제), 마이크 녹음(카운트인·메트로놈·지연 보정·테이크), 트랙 출처(AI/AI+편집/내 녹음), 덕킹. 공개 메뉴·sitemap 미등록(`noindex`), admin 앨범 목록에서 링크(`/studio/` 카드는 아직 "준비 중") | `daw/` |
| `/admin.html` | 관리자: 앨범·트랙·가사·음원·커버·빛으로 보기 배경(앨범 기본·곡별), 창작 노트 편집기, 영상 관리, 캐릭터·이미지 갤러리, 심법심경 방문 집계, 방명록·구독자 관리 | `admin.html`, `admin.js`, `admin-characters.js`, `admin-gom-stats.js` |
| `/api/tracks` | `audioUrl` 있는 곡 목록 JSON (CORS `*`, 외부 게임 등에서 사용) | `functions/api/tracks.js` |
| `/api/media` | R2 음원·빛으로 보기 배경·빛 파일 업로드·삭제 (관리자 전용: Firebase ID 토큰 → Firestore `admins/{uid}` 읽기로 확인), `GET`은 R2 연결 여부 | `functions/api/media.js` |
| `/api/counsel` | 마음 문답 AI(Claude API). `POST {text, mood}` → `{empathy, insight, practice, cardIds, mood, crisis}`, `GET`은 AI 연결 여부. 키 없으면 503 → 화면이 키워드 매칭으로 대체 | `functions/api/counsel.js` |
| `/api/gom-stats` | 심법심경 방문 집계 읽기(관리자 전용, `/api/media`와 같은 토큰 확인). `GET ?days=30` → `{ready, since, today, rows[{day,path,kind,agent,n}]}`, D1 바인딩 없으면 `{ready:false}` | `functions/api/gom-stats.js` |
| `/api/sutra-cards` | 법구경 그림 카드 목록(R2 `sutra/` 파일 이름에서 읽음, 공개) | `functions/api/sutra-cards.js` |
| `/media/*` | R2 음원·배경·빛 파일·그림 카드 제공 (`tracks/`, `meditate/`, `lumen/`, `sutra/`만, Range·CORS `*`) | `functions/media/[[path]].js` |

공용 모듈:
- `site-nav.js` + `site.css` — 공통 상단 메뉴(Music·Healing·Studio·Story)와 푸터(SNS·QR·심법심경·개인정보). `<div id="rb-header">`, `<div id="rb-footer">` 자리에 그리고,
  `<body data-page="…">`로 현재 메뉴 표시. 링크는 모듈 위치(루트) 기준. 클래스는 모두 `rb-` 접두어(디스코그래피 `styles.css`와 충돌 방지).
  `/music/`은 `data-theme-external`(테마는 app.js가 관리)이고, 기존 `.stickybar`를 `position: sticky`로 바꿔 쓴다(`body` 높이 `auto` 필요).
- 캐릭터: `characters-data.js`의 `loadCharacters()` — Firestore `characters`(`published == true`) 우선, 실패·빈 컬렉션이면 `characters.json` 폴백.
  이미지 객체 `{id, sm, md, lg, w, h, caption, paths[]}`, `images[0]`이 대표. 정적 이미지는 `characters/{이름}.jpg`(1152px)·`-md.jpg`(800px)·`-sm.jpg`(480px).
  캐릭터 추가·이미지 업로드는 **관리자 캐릭터 탭**(`admin-characters.js`): 브라우저에서 480/800/1800px WebP(실패 시 JPEG)로 줄여 Storage `characters/{id}/`에 올린다.
  저장 전 취소하면 새로 올린 파일을 지우고, 저장된 이미지 삭제는 저장할 때 파일까지 지운다.
- `app.js`는 `/music/`에서 실행되므로 커버·명상 링크를 `siteUrl()`(모듈 위치 기준)로 만든다. 문서 기준 상대 경로를 새로 넣지 말 것.
- `data-service.js` — 앨범 로딩: Firestore 우선 → 실패/빈 컬렉션이면 `albums.json` 폴백. `firebaseConfigReady()` 제공.
- `youtube.js` — 유튜브 주소 파싱(watch/youtu.be/shorts/live/embed), 썸네일·재생 URL, 라이트 플레이어. admin·videos·journal 공용.
- `journal-format.js` — 창작 노트 HTML **허용 목록 기반 정화(sanitize)** + 렌더링. admin 편집기와 공개 Journal 공용.
- `firebase-config.js` — 웹용 Firebase 설정(공개 키, 비밀 아님).

### Visualizer (`visualizer/`)
- 비모듈 IIFE 스크립트(`viz.js`). Web Audio `AnalyserNode` → 캔버스 합성 → `MediaRecorder` 녹화 →
  `vendor/mediabunny.min.mjs`로 MP4 길이 헤더 보정/재다중화. 2K/4K는 `VideoEncoder` 지원 여부를 확인.
- 설정은 localStorage `rebroni-visualizer-settings` (쇼츠 문구 `captions[]` 포함, 최대 6개).
- EQ 스타일 12종(`STYLES` + `draw.*`), 위치 5단계(`POS_Y`: top·upper·center·lower·bottom). 새 스타일은 `centerY(세로 절반 크기)`로 중심을 받아
  최상단·최하단에서도 화면 밖으로 잘리지 않게 한다. `showViz: false`면 EQ만 숨기고 비트 줌·제목·진행 바·문구는 그대로.
- 쇼츠 문구(🔤 문구 탭): 문구마다 캔버스에 한 번 그려 캐시(`captionCanvas`) 후 프레임마다 붙임. 시간은 추출 구간 시작 기준.
  글꼴은 `visualizer/fonts/`(Black Han Sans·Jua·Gowun Batang 700)와 `../lofi/fonts/`(Nanum Pen·IBM Plex Mono)를 **자체 호스팅**.
  스타일은 공유 파일 `viz.css`가 아니라 `captions.css`에 둔다(Lofi·Mastering 영향 방지).
- PWA: `sw.js`가 앱 셸을 캐시. **`viz.js`/`viz.css`를 고치면 `index.html`의 `?v=`, `sw.js`의 `SHELL` 목록 `?v=`, `VERSION`을 모두 올린다.**
  캐시 저장소(Cache Storage)는 사이트 전체가 공유하므로, 서비스 워커는 **자기 접두어 캐시만 지운다**
  (Visualizer `viz-…`, Meditate `meditate-…`). 다른 페이지 캐시를 지우는 `k !== VERSION` 같은 조건을 쓰지 말 것.

### Lofi Visualizer (`lofi/`)
- 비모듈 IIFE 스크립트(`lofi.js`). 스타일은 `../visualizer/viz.css`를 공유하고 `lofi.css`로 덧붙임.
- **실시간 녹화가 아닌 오프라인 렌더링**: 곡마다 `OfflineAudioContext`로 48kHz 디코딩 → 직접 FFT(AnalyserNode와 같은 방식)로 스펙트럼 →
  프레임을 한 장씩 그려 `../visualizer/vendor/mediabunny.min.mjs`의 `CanvasSource`/`AudioBufferSource`로 인코딩.
  결과는 File System Access API(`showSaveFilePicker`) + `StreamTarget`으로 디스크에 바로 기록(메모리 사용 일정, 1~3시간 가능).
  `showSaveFilePicker`가 없는 브라우저(모바일·Safari·Firefox)는 메모리 버퍼로 **20분 이하만** 허용.
- 장면 요소(입자·LP 회전 등)는 시간 `t`만으로 결정되게 그린다(미리보기 = 결과). 상태를 프레임 간에 쌓는 효과를 넣지 말 것.
- 렌더링 속도: 매 프레임 화면 전체에 덧칠하는 작업이 가장 비싸다. 정지 배경은 색감·어둡게·비네팅·그레인(무늬 4종)을
  미리 합친 캐시를 프레임마다 돌려 쓰고, 글자 블록(그림자 포함)도 캐시한다. 새 효과를 넣을 때 전체 화면 패스를 늘리지 말 것.
- 날씨·입자 효과(`FX` 목록, `drawParticles`): 비·눈·빛 먼지·꽃잎/낙엽·반딧불·별·유리창 물방울·안개. 각각 켜기(`cfg[key]`) + 세기 1~5(`cfg[key+"Lv"]`, 개수 배율 `FX_LEVELS`).
  작은 그림은 `sprite()`로 한 번만 만들어 찍는다. 안개는 미리 그린 폭 2W 띠 2장(`fogStrip`)을 옆으로 흘리고 세기는 짙기로만 바꾼다(속도 일정).
- 배경 목록(`bgItems`)은 **이미지만(최대 10장) 또는 영상만(최대 5개)** — 섞지 않는다.
  이미지는 `slideAt(t)`로 시간 간격마다 크로스페이드(지금 장·다음 장의 배경 캐시만 유지), 영상은 **곡이 바뀔 때** 다음 영상으로(앞뒤 0.6초 검은 화면 페이드).
  한 번에 영상 하나만 디코딩한다 — 두 영상을 겹쳐 그리는 전환을 넣지 말 것.
- 배경 영상은 `CanvasSink.canvases()`로 순서대로 읽고 끝나면 다시 처음부터(반복). 디코딩 불가 코덱이면 첫 장면을 정지 배경으로 사용.
- 글꼴(Nanum Pen Script, IBM Plex Mono)은 `lofi/fonts/`에 **자체 호스팅**(OFL) — 외부 글꼴 서비스로 요청을 보내지 않기 위함.
- 설정은 localStorage `rebroni-lofi-settings`, 곡별 가사는 `rebroni-lofi-lyrics`(키: `파일이름|크기`, 최대 200곡). 캐시 버스팅: `lofi/index.html`의 `lofi.js?v=`, `lofi.css?v=`, `fonts/fonts.css?v=`.

### Meditate (`meditate/`)
- ES 모듈 3개: `audio-engine.js`(AudioContext·버스·자연의 소리/벨/신호음 합성·페이드), `music.js`(GenerativeMusic·StemMusic·AlbumPlayer·VoicePlayer),
  `meditate.js`(UI·세션·호흡·프리셋·공유·Media Session). 스타일은 자체 `meditate.css`(dark/nature + `data-night` 야간 모드).
- 오디오 그래프: 소스 → musicBus/natureBus → duck(가이드 음성 중 낮춤) → transport(일시정지 페이드) → session(세션 페이드) → master → 리미터.
  벨(`bellBus`)은 session을 거치지 않아 페이드 아웃 뒤에도 종료 벨이 들린다.
- **시간 이벤트(벨·페이드·호흡 신호음)는 `ctx.currentTime` 기준으로 예약**한다 — 화면이 꺼져 JS 타이머가 느려져도 정확.
  일시정지는 `ctx.suspend()`라 세션 시계도 함께 멈춘다. 반복 예약은 `engine.tickers`(3초 앞서 예약)에 등록.
- 자연의 소리·벨·생성형 음악은 **파일 없이 합성**(외부 요청 없음). 새 소리를 추가할 때도 가능하면 합성으로.
- **휴대폰 연산 부담 주의**: 실시간 합성이 오디오 처리 시간을 넘기면 휴대폰에서 볼륨에 비례한 지직거림이 난다.
  잔향(ConvolverNode) 길이가 연산량을 좌우하므로 짧게 유지하고, 음마다 필터·패너를 만들지 말고 공유한다.
  음질 설정 `prefs.quality`(auto|rich|lite) → `engine.setQuality()`. auto면 터치 화면 기기가 `engine.lite`
  (가벼운 모드: 컨볼버 잔향 2초 + 가벼운 꼬리 FDN `_fdnTail`, 패드 음당 오실레이터 1개). 새 소리·효과는 lite 모드에서도 가볍게.
  잔향 돌아오는 소리는 `reverbTone`(lowpass 4.5kHz)로 고역을 깎아 쉬익거림을 막는다.
- **Web Audio `lowpass`/`highpass`의 `Q`는 dB 단위**다. 0보다 크면 공진이 생기므로 되먹임 루프(FDN·딜레이) 안에서는 0 이하(−3)로.
- 백그라운드 재생은 **Android Chrome 기준**(무음 `<audio>` 반복으로 미디어 세션 유지). iOS 전용 대응은 넣지 않고 제약으로 안내.
- 콘텐츠: 앨범 음원은 `loadAlbums()`의 `audioUrl`(비발매 제외), 가이드 명상·스템은 Firestore `meditate`(`published == true`로 조회).
- 설정 localStorage `rebroni-meditate-settings`, 내 프리셋 `rebroni-meditate-presets`. 공유 링크는 `#src=…&n=rain:60,…`.
- 캐시 버스팅: `index.html`의 `meditate.css?v=`·`meditate.js?v=`, 모듈 import의 `audio-engine.js?v=`·`music.js?v=`,
  **`sw.js`의 `SHELL` 목록과 `VERSION`도 함께** 올린다.

### Rest 쉼터 (`rest/`)
- ES 모듈 3개: `rest.js`(입구·해시 라우팅·소리 버튼·화면 꺼짐 방지·설정 저장), `scenes.js`(공간 5개의 캔버스 장면 클래스),
  `sound.js`(`RestSound` — **`../meditate/audio-engine.js?v=3`의 `Engine`을 재사용**하고 바닷속·고래·발소리·성냥·입김·물방울·돌 소리만 덧붙임).
  Meditate의 `audio-engine.js` 버전을 올리면 `sound.js`의 import도 함께 맞춘다.
- 장면 공통 인터페이스: `enter/leave/resize/draw(g, t, dt)/down/move/up/key/mix()`. `mix()`는 `{ 소리id: 0..1 }` → `sound.setMix`.
  좌표는 CSS px(DPR 변환은 `rest.js`). 정적인 배경 요소는 `hash()`로 위치를 정해 매 프레임 같은 모양으로 그린다(저장 없음).
- 휴대폰 부담: `shadowBlur`/`filter` 대신 미리 만든 glow 스프라이트(`lighter` 합성). 소원의 뜰 배경(하늘·산·호수)은 크기 바뀔 때만 오프스크린에 그린다.
- 아래쪽 조작판(`.dock`)에 가리지 않게 촛불·소원 장면은 `app.dockTop()` 기준으로 배치. 숲길·바다는 조작판이 위쪽(`.dock.top`).
- 소원은 **서버로 보내지 않는다**. [이 기기에 간직하기]를 켤 때만 localStorage `rebroni-rest-wishes`(최대 50개). 설정은 `rebroni-rest-settings`.
  소원을 공유(다른 사람에게 보이기)하는 기능을 넣으려면 Firestore 규칙·관리(신고/삭제)·개인정보 처리방침을 함께 설계해야 한다.
- 서비스 워커 없음(PWA 아님). 캐시 버스팅: `index.html`의 `rest.css?v=`·`rest.js?v=`, `rest.js` 안의 `scenes.js?v=`·`sound.js?v=`.

### 온라인 법당 (`temple/`)
- ES 모듈: `temple.js`(입장·이동·동작·말풍선·소리·카메라·NPC·배경 음악·연결), `world.js`(지도·충돌·캐릭터·건물 그리기, 2D 탑다운),
  `net.js`(`FirebaseNet`·`LocalNet` — 법당(방)·접속 표시·합계·방문 기록), `together.js`(법당 고르기·오늘의 흔적 창),
  `practice.js`(수행 메뉴·예불 순서·1분 명상·법구·발원 노트·오늘의 수행·소리 설정·안내 창),
  `content.js`(예불 순서·법문·법구·발원 예시·과제·안내 글 — 글만 고칠 때는 이 파일만).
  소리는 `../meditate/audio-engine.js?v=3`의 `Engine`(범종·목탁·싱잉볼·자연의 소리), 배경 음악은 `../meditate/music.js?v=3`의 `AlbumPlayer`(`loadAlbums()`의 `audioUrl` 곡, 무작위·크로스페이드) 재사용.
  소리 설정은 엔진 버스별 볼륨: 환경음 `natureBus`, 효과음 `bellBus`·`cueBus`, 배경 음악 `musicBus`. 소리 내어 읽기(speechSynthesis) 중에는 `duck`으로 낮춘다.
- **NPC(안내 스님·법사 스님·공양주 보살)는 각자 화면에서만 움직이고 서버로 보내지 않는다.** 캐릭터 정의는 `world.js` `CHARS`의 6번 이후(`PLAYABLE`=6 미만만 고를 수 있음, 규칙 `c` 0~5와 맞춤).
- **법당 나누기**: 접속자는 `temple/rooms/{rN}/players/{uid}`에, 인원 세기용 표시는 `temple/presence/{rN}/{uid}`에 둔다(둘 다 onDisconnect 삭제, 다시 연결되면 `_arm()`으로 재예약).
  `ROOM_CAP`(30)·`ROOM_MAX`(20)은 `net.js`. 정원은 화면 안내용이며 규칙으로 강제하지 않는다. 연등·합계·방문 기록은 모든 법당 공통.
  법당 목록 인원과 방문 기록은 창을 열 때만 `get()`으로 한 번 읽는다(전송량 절약 — 계속 듣는 리스너를 달지 말 것).
- **공양·공양간**: 불단 앞 공양상(`OFFER_TABLE`)에 올리면 `stats/{날짜}/offer/{rice·candle·incense·flower}` +1, 공양상 그림은 합계로 그린다.
  공양간(`REF`)에서 받은 음식은 플레이어 데이터 `i`(0~4), 건넬 때는 효과 `e:"give"` + `g`(상대 uid)를 0.8초 동안만 알린다(받는 쪽이 `i`를 읽어 자기 손에 든다).
  앉는 자리는 `SEATS`(앞쪽 21개는 대웅전 좌복 `CUSHIONS`와 같은 순서, 뒤는 공양간 방석). 월드 크기(`WORLD`)를 바꾸면 규칙의 `x`·`y` 범위도 함께.
- 예불 순서는 `content.js`의 `YEBUL` 단계(kind: seat·chant·sit·talk·vow·end). 경전 번역본을 그대로 옮기지 말고, 전통 독송문(한문 음)이나 직접 쓴 글만 넣는다.
- **자유 입력을 받지 않는다**: 닉네임은 `NAME_A × NAME_B` 번호, 인사말은 `PHRASES` 번호만 전송. 문구를 늘리면 `database.rules.json`의 범위(`s` 0~10, `n` 0~255)도 함께.
  캐릭터를 늘리면 `c` 범위, 동작·효과를 늘리면 `a`·`e` 허용 값, 음식·공양물을 늘리면 `i` 범위·`offer` 허용 이름도 함께 바꾼다.
- 데이터: `temple/rooms/{rN}/players/{uid}`·`temple/presence/{rN}/{uid}`(onDisconnect 삭제), `temple/lanterns/{slot}`(24시간),
  `temple/stats/{KST 날짜}`(`bows`·`shares`·`offer/*`, +1만 허용), `temple/visits/{uid}`(이름 번호·캐릭터·시각, 2일 뒤 누구나 삭제 가능, `.indexOn: t`).
  `temple/players`는 1단계까지의 화면이 쓰던 경로로 규칙에만 남아 있다.
  **`database.rules.json`은 push로 반영되지 않는다** — Firebase Console → Realtime Database → 규칙에서 게시(**규칙 먼저, 코드 병합은 그다음**). 절차는 `FIREBASE-SETUP.md` 16.
- 연결 실패(데이터베이스 미생성·익명 로그인 꺼짐·새 규칙 미게시·네트워크) 시 **혼자 모드**(`LocalNet`)로 계속 동작. `?net=local`은 같은 브라우저 탭끼리 동기화(개발 확인용).
  `?net=local`이거나 `localhost`일 때만 `window.__temple`로 자동 시험이 캐릭터 위치를 바꿀 수 있다.
  규칙·접속 코드를 고치면 Firebase 에뮬레이터(auth·database)에 `database.rules.json`을 올리고 진짜 SDK로 확인한다(허용·거부 모두).
- Realtime Database 주소: `firebase-config.js`의 `databaseURL`이 있으면 그것, 없으면 `net.js`의 싱가포르 기본 주소.
- 지도 크기·배치는 `world.js` 상단 상수. 연등 자리(`SLOTS`, 현재 60개)는 규칙의 슬롯 번호 두 자리(0~99) 안에서.
- 설정 localStorage `rebroni-temple-profile`(캐릭터·이름·소리 설정·첫 방문 여부·다녀간 이름 남기기), 오늘 절·공양 수 `rebroni-temple-bows`,
  발원 노트 `rebroni-temple-vows`(최대 50개, 서버 전송 없음), 오늘의 수행 `rebroni-temple-tasks`(KST 날짜별).
- PWA: `manifest.webmanifest` + `sw.js`(접두어 `temple-` 캐시만 지움, 네트워크 우선, `/media/`·`/api/`·Range 제외).
- 캐시 버스팅: `index.html`의 `temple.css?v=`·`temple.js?v=`, `temple.js` 안의 `world.js?v=`·`net.js?v=`·`practice.js?v=`·`together.js?v=`,
  `together.js` 안의 `net.js?v=`·`world.js?v=`(temple.js와 같은 숫자여야 모듈이 두 번 실행되지 않는다), `practice.js` 안의 `content.js?v=`,
  **`sw.js`의 `SHELL` 목록과 `VERSION`도 함께** 올린다.

### 마음 처방전 (`wisdom/`)
- ES 모듈: `wisdom.js`(탭 라우팅·카드 뽑기·처방·문답·기록), `verses.js`(26품 메타 `CHAPTERS`·카드·고민 `MOODS`·고민→품 `MOOD_CHAPTERS`).
  소리는 `../meditate/audio-engine.js?v=3`의 `Engine`(목탁=카드 고르기, 싱잉볼=뒤집기, 틴샤=저장). 서비스 워커 없음.
- **구절 저작권**: `verses.js`의 구절·해설·실천은 빨리어 원전의 뜻을 바탕으로 **직접 쓴 현대어 풀이**다. 출판 번역본·웹 문장을 옮겨 넣지 말 것.
  423게송 중 일부만 카드로 있으며, 늘릴 때는 해당 품의 `cards`에 `{ n, t, e, a, m[] }`를 추가(n은 품 범위 안). 카드 id(`품-n`)는 기록·공유 링크가 쓰므로 바꾸지 않는다.
- 톤: 종교색(교리·신앙 권유·스님)은 덜고 '마음챙김·인생의 지혜' 언어로. 운명을 맞히는 표현 금지.
- **AI 마음 문답** `functions/api/counsel.js`: Claude API를 `fetch`로 호출(패키지 없음, 모델 `claude-opus-5-5`, structured outputs로 JSON, 카드 id는 enum으로 제한,
  시스템 프롬프트=카드 목록 전체 + 프롬프트 캐싱, 거절 대체 `fallbacks: "default"` 베타). 키는 Cloudflare Pages → 설정 → 환경 변수에 **암호화된 `ANTHROPIC_API_KEY`**(Production·Preview).
  Origin 허용 목록·600자 제한·IP당 10분 8회(isolate 메모리, 느슨함). 입력은 저장·로그하지 않는다. 위기 표현(자해 등)은 서버(crisis)·화면(정규식) 양쪽에서 109·1577-0199 안내.
  `verses.js`를 고치면 함수도 다시 배포되어 카드 목록이 자동 반영된다.
- 키가 없거나 오류·한도 초과면 화면이 `localCounsel()`(낱말 정규식 → 마음 → 카드)로 대체. 로컬 `python -m http.server`에서는 `/api/counsel`이 404라 항상 대체 모드.
- 개인정보: 문답 글은 Anthropic(미국) 국외 이전 — `privacy.html` 1·2·5항. 화면에서 전송 안내 체크(`settings.consent`) 후에만 전송.
- 설정 localStorage `rebroni-wisdom-settings`, 오늘의 카드 `rebroni-wisdom-today`(KST 날짜), 마음 기록 `rebroni-wisdom-journal`(최대 365개).
- 캐시 버스팅: `index.html`의 `wisdom.css?v=`·`wisdom.js?v=`, `wisdom.js` 안의 `verses.js?v=`.

### 경전 서재 (`sutra/`)
- 본문은 **정적 HTML**에 있다(스크립트가 없으면 모든 층이 다 보임). `sutra.css`(입구·읽기 화면 공용, 접두어 `su-`), `reader.js`(층 켜고 끄기·글자 크기, 경전 공용),
  `heart/chant.js`(독송: 한 글자에 목탁 한 번, 오디오 시계로 예약하고 글자를 따라 표시, 마지막 진언 3번), `home.js`(오늘의 한 구절 — 풀이는 `heart/index.html`과 같은 글이라 함께 고친다).
  소리는 `../meditate/audio-engine.js?v=3`의 `Engine`을 독송을 시작할 때만 불러온다.
- **저작권**: 한문·산스크리트어 원문은 공유 저작물이지만 현대 번역문은 아니다. 우리말 풀이·새겨 읽기는 원문의 뜻을 헤아려 **직접 쓴 글**만 넣고, 번역서·PDF·웹의 번역문을 옮기지 않는다. 경전마다 화면 끝 '이 글의 바탕'에 저본을 밝힌다.
- 구절은 `.su-ph` 안의 `.su-han`과 `.su-um` **글자 수가 같아야** 독송 표시가 맞는다. 구절 주소 `#v0`(제목)~`#v12`는 공유 링크라 번호를 바꾸지 않는다.
- **법구경** `dhammapada/`(차례) · `dhammapada/<품 번호>/`(품마다 한 쪽, 이전·다음 품). 빨리어본 423편 번호를 따르고 게송 주소는 `#v<게송 번호>`. 한문은 《법구경》(T0210)을 바탕으로 원고 구성에 따라 《출요경》(T0212)·《법집요송경》(T0213) 구절이 섞여 있어 품마다 '이 글의 바탕'에 밝힌다. CBETA 대정장 원문과 대조한 글자만 싣는다.
  우리말은 한문의 뜻을 따르고, 빨리어본과 크게 갈리는 곳만 `.su-pali`에 적는다(Wisdom 카드는 빨리어 뜻이라 글이 다르다). 26품 423게송이 모두 갖추어졌다(원고에 한문이 없던 게송은 《출요경》·《법집요송경》에서 채움).
- **그림 카드 '설연과 읽는 법구경'**: 사용자가 인스타그램에 하루 한 게송씩 올리는 캐러셀(게송마다 한국어·English·漢文·日本語·출처 5장, 1080×1350). admin의 [법구경 그림 카드](`admin-sutra-cards.js`)에 압축 파일을 놓으면 파일 이름(`verse<번호>-<순서>-<kr|en|zh|ja|source>`)으로 나누어 WebP로 R2 `sutra/dhp-<세 자리>-<언어>.webp`에 올린다(한국어 카드로 작은 미리 보기 `sm`도). 목록은 따로 저장하지 않고 `/api/sutra-cards`가 R2 파일 이름을 읽어 준다(2분 캐시). **공개 날짜**는 R2 `sutra/dhp-dates.json`(`{"번호": "YYYY-MM-DD"}`): 새 게송은 [첫 게송 공개일]부터 하루에 하나씩 한국 시간 자정에 목록에 나오고, 날짜가 없으면 바로 공개. 목록에서만 감추므로 `/media/sutra/…` 주소를 직접 알면 미리 볼 수 있다. 품 화면의 `sutra/cards.js`가 카드가 있는 게송에만 [설연과 읽기]를 달고 `<dialog class="su-viewer">`로 보여 준다(`.su-cards`는 마음 처방전 링크라 다른 것). 로컬 python 서버에는 API가 없어 버튼이 보이지 않는다.
- **앨범 연결**: EP4(`ep4`, 법구경 시리즈 첫 앨범) ↔ 7품. 7품 화면 끝 `#music`에 곡마다 짝이 되는 게송을 적고(`/music/#ep4-<곡 번호>`), 앨범 쪽은 루트 `app.js`의 `SUTRA_LINKS`에서 버튼을 단다. 시리즈의 다음 앨범도 두 곳을 함께 고친다.
- 반야심경 풀이의 色은 '모습'으로 옮기고, 마지막 진언(`#v12`)은 뜻을 풀지 않고 소리만 싣는다(사용자 결정). `.su-sound`는 독음을 껐을 때만 보인다.
- 반야심경 산스크리트어는 호류지 사본 계열의 짧은 본. 선가귀감의 한문 원문은 동국대 불교기록문화유산 아카이브(kabc.dongguk.edu, `ABC_BJ_H0138_T_001`)에서 대조한다 — 그곳의 번역문(이상현 역)·각주는 옮기지 않는다.
- **선가귀감** `seonga/`(차례) · `seonga/<대목 번호>/`. 묶음의 이름은 **'대목'**(사용자 결정, '토막'은 쓰지 않음). 한 대목 = 본문(`#v<단락 번호>`) + 노래(`#g<단락 번호>`, 원문의 송) + 새겨 읽기 + '오늘의 물음' 하나. 대사의 긴 주해는 싣지 않고 새겨 읽기에서 이야기로 전한다. 서른 대목 81단락이 모두 갖추어졌다. 28번째 대목(임종)에는 건너뛰어도 된다는 안내와 상담전화 109·119를 두었으니 지우지 않는다.
- **이어 읽기** `progress.js`: 경전마다 따로 기억해 `.su-resume[data-book]`(서재 입구·각 차례)에 보여 준다. 선가귀감은 대목을 localStorage `rebroni-sutra-progress-seonga`(`{no, name}`)에 적고, '오늘의 물음'까지 읽으면 다음 대목을 적는다. 법구경은 품 화면에서 1.5초 머문 게송을 `rebroni-sutra-progress`(`{no, name, v}`)에 적는다. 공유 링크·검색으로 한 게송만 보러 오면(두 게송 이내) 읽던 자리를 바꾸지 않는다.
- **본문 검색** `search.js`(입구·차례의 `#su-search`): 목록 `search.json`을 처음 쓸 때 받아 기기 안에서 찾는다. 목록은 본문 HTML에서 뽑으므로 **본문·품 이름을 고치면 `node sutra/make-index.mjs`를 다시 돌리고** `search.js` 안의 `search.json?v=`(과 HTML의 `search.js?v=`)를 올린다.
- 설정 localStorage `rebroni-sutra-settings`. 캐시 버스팅: 모든 `sutra/**/index.html`의 `sutra.css?v=`·`progress.js?v=`·`search.js?v=`·`reader.js?v=`·`chant.js?v=`·`home.js?v=`, `chant.js` 안의 `reader.js?v=`(HTML과 같은 숫자여야 두 번 실행되지 않는다).

### 빛의 악보 Lumen Score (`lumen/`)
- 빌드 없는 일반 스크립트(전역 `window.MV`), 순서: `analysis.js`(FFT·멜로디·박·조성) → `form.js`(되풀이 구간·화음의 긴장, `analysis.js`가 부름) → `stems.js`(스템 듣기) → `light.js`(빛 파일 쓰고 읽기) → `palette.js`(배경 k-means 팔레트) → `lyrics.js`(LRC·자동 정렬) → `cosmos.js`(소수 우주) → `ring.js`(나이테) → `nebula.js`(빛의 성운·손짓) → `fluid.js`(빛의 유체, WebGL2) → `terrain.js`(소리 지형, WebGL2) → `score.js`(악보) → `motion.js`(움직임) → `motif.js`(돌아오는 빛) → `director.js`(연출가: 자동 배정·구간 편집) → `director-panel.js`(연출가 편집판) → `band.js`(악기마다 제 빛) → `render.js`(`MV.Visualizer`, Canvas 2D) → `songs.js`(발매곡 고르기 창) → `app.js`(플레이어·HUD·가사 창·녹화).
- 곡 열기: 내 파일(`loadAudio`)과 발매곡(`loadReleased`)이 모두 `openSong(src)`로 들어온다. 여는 중에 다른 곡을 고르면 `setP`가 `STALE`을 던져 앞의 내려받기·분석을 멈춘다. `st.fresh` = 새 곡을 고르는 중(이때 넣은 가사는 다음 곡 것).
- **발매곡** `songs.js`(`MV.SongPicker`, `#songDlg`): 창을 처음 열 때만 `loadAlbums()`(`../data-service.js`) → `audioUrl`이 있고 `unlisted`가 아닌 곡. 새 음원은 admin에 등록하면 저절로 나타난다.
  곡 키는 `앨범-번호|길이초`(예: `ep2-4|248`). 가사는 직접 넣은 것 → 기기에 맞춰 둔 것 → 앨범에 등록된 글(`lyrics.ko || en`) 순서. 앨범 가사에 LRC·SRT 시각이 있으면 그 시각 그대로, 없으면 노래 구절에 자동 배치.
  admin 가사 칸에 LRC를 그대로 붙여 넣어도 된다 — `/music/` 가사 창은 루트 `app.js`의 `plainLyrics()`로 시각·정보 줄을 빼고 글만 보여 준다(두 곳이 같은 형식을 알아봐야 함: `[mm:ss.xx]`, `<mm:ss.xx>`, `[ar:…]`, SRT).
  **발매곡 배경**(`loadReleaseBg`): admin에 등록한 [빛으로 보기] 배경 `song.bg`(곡 `tracks[].lumenBg` → 앨범 `lumenBg`)가 있으면 그것(주소 그대로 CORS로 — 영상은 받으면서 재생), 없거나 하나도 못 읽으면 앨범 커버(`fetch`로 받아 파일로).
  둘 다 `st.bgFrom = 'cover'`(발매곡 배경), 지금 보이는 것과 같은 배경(`st.bgKey`, 같은 앨범의 다음 곡 등)이면 다시 받지 않는다. 배경을 직접 골랐으면(`user`) 그대로 두고, 창의 '이 곡의 배경 쓰기'를 켤 때만 바꾼다. 내 파일을 열면 발매곡 배경은 지운다.
  admin 쪽(`makeBgEditor`): 이미지는 1920px WebP로 줄이고 영상(MP4·WebM, 20MB)은 그대로 R2 `lumen/{앨범ID}-{무작위}.{확장자}`(R2가 없으면 Storage `lumen/`)에. 개수 제한은 빛의 악보와 같다(10개, 영상 3개). 뺀 파일은 [저장] 후, 저장 전 [취소]하면 올린 파일을 지운다.
  **빛 파일**: 발매곡을 미리 들어 둔 분석(`MV.packLight`/`MV.unpackLight`, 강약 격자는 8비트·멜로디는 1/100반음·크로마 63단계, gzip 한 곡 약 105KB). `fetchLight`가 찾는 순서:
  ① 트랙의 `light{url, path, src, d}`(admin이 음원을 올릴 때 만들어 R2 `lumen/{앨범ID}-light-{무작위}.lum`에 둔 것, `songs.js`가 `song.light`로) → ② 저장소 `lumen/light/{앨범-번호}.lum`(+ `index.json` = `{id: {src, v, d}}`).
  **둘 다 `src`가 지금 등록된 `audioUrl`과 같을 때만 쓴다**(음원을 바꾸면 주소의 `?v=`가 바뀌어 저절로 다음 것 → 예전 방식). 파일 머리의 `src`·길이도 맞아야 한다. 없거나 안 맞으면 예전처럼 기기에서 통째로 듣는다 — 빛 파일은 기다림을 줄일 뿐 없어도 된다.
  빛 파일로 연 곡은 `player.stream(url, dur)`(`<audio>`로 받으면서 재생, `time()`은 `currentTime`을 화면 시계로 이어 씀)이고 `A.light`가 true(그림에 쓰는 값만, `flux`·`cent`·`core` 없음).
  듣기 고치기·보컬 파일·스템처럼 원곡 전체 분석이 필요할 때 `ensureFull()`이 원곡을 받아 듣고, 같은 자리에서 풀어 둔 소리(AudioBuffer)로 갈아탄다. 박을 손으로 고쳐 둔 곡(`rebroni-lumen-beats`)은 처음부터 예전 방식.
  **만들기**는 둘 다 `MV.buildLight(bytes, meta)`(`light.js` — 듣는 사람과 같은 길: `decodeAudioData` 48kHz → `MV.analyze` → `packLight` → gzip, 지문 `MV.lightHash`).
  - **admin(기본)**: 트랙 음원을 올리거나 주소를 바꾸면 `makeLight(div, bytes)`가 `lumen/analysis.js`·`form.js`·`light.js`를 필요할 때만 불러 올린 파일 그대로 듣고 R2에 올린다(한 번에 한 곡, 진행은 음원 칸 아래 `.t-light`). [저장]은 만드는 중이면 기다린다.
    음원이 바뀌어 쓰지 않게 된 빛 파일은 [저장] 때, 저장 전 [취소]·다른 앨범 열기(`editSession`)면 그사이 올린 것을 지운다(배경과 같은 `removedLumenPaths`·`uploadedLumenPaths`). [빠진 빛 파일 만들기] = R2·저장소 둘 다 없는 공개 곡만. Firebase → R2 복사도 새 주소로 다시 만든다.
  - **저장소(`/lumen/light/make.html`)**: admin 이전에 등록된 곡용. PC Chrome·Edge에서 [폴더 고르고 만들기]로 저장소의 `lumen/light`를 고른다(바뀐 곡만, 트랙에 R2 빛 파일이 있는 곡은 건너뜀, 앨범에서 빠진 곡 파일은 지움) → 커밋.
  분석(`analysis.js`·`form.js`)을 바꿔 그림이 달라지면 make.html [모두 다시 만들기] + admin 트랙의 [다시 만들기]로 새로 만들고, 빛 파일 형식을 바꾸면 `light.js`의 `v`를 올린다(예전 파일은 읽지 않음).
  admin의 `LIGHT_SCRIPTS`(`?v=`)는 `lumen/index.html`의 같은 파일 숫자와 맞춘다.
  **듣는 사람 화면**(`?song=앨범-번호`, `body.listen`): 곡 카드(`#lcard`) → 저절로 재생(막히면 [빛으로 듣기] 한 번). 만드는 도구는 `.co`(듣는 사람에게 숨김), 듣는 사람 버튼은 `.lo`(다른 곡·다음 곡·공유). 창 가득(비율 자동이면 `setAspect(0)`), 빛의 연출가 기본 켜짐,
  장면 기억은 따로 `rebroni-lumen-listen`. 곡이 끝나면 같은 앨범 다음 곡을 8초 뒤 이어 틂(`#nextToast`, 마지막 곡이면 지문 카드). 공유는 `navigator.share` → 주소 복사. Media Session(잠금 화면 재생·멈춤·이전·다음), 재생 중 화면 꺼짐 방지(Wake Lock).
  `/music/` 곡 줄의 [빛으로 보기](루트 `app.js`, `audioUrl` 있는 곡만)가 이 주소로, 카드의 [앨범으로]는 `../music/#앨범-번호`로 돌아간다.
  **발매곡은 영상 만들기를 막는다**(`exportLocked()` — `startExport`·`startRecord` 둘 다. 2026-12 사용자 결정: 유통사 계약·Content ID). 화면에서의 안내일 뿐 음원 보호 장치는 아니다(`/media/`는 공개).
- 분석은 메인 스레드에서 `MessageChannel`로 양보하며 진행(숨은 탭에서 `setTimeout` 1초 제한을 피하기 위함).
- **멜로디 듣기**(`analysis.js`): 스테레오를 가운데(L+R)·옆(L−R)으로 받아 FFT 한 번으로 둘 다 얻고, 옆소리와 앞뒤 1.2초 평균(오래 깔리는 반주)을 덜어 낸 뒤 배음을 합산한다.
  노래 판정은 프레임마다가 아니라 **높이가 이어지는 선을 통째로** 한다(음이 잘게 끊기지 않게). `conf`는 프레임별 또렷함.
- **박·마디 듣기** `rhythm(A, fix)`: 빠르기 후보마다 박을 놓아 보고(전체 타격 기준·저음을 더한 기준 두 가지) 마디 구조가 가장 또렷한 것을 고른다. 조용해서 숨기는 박도 몇 번째 박인지는 계속 센다(쉬고 나와도 마디가 밀리지 않음).
  마디 첫 박은 저음·화음 바뀜·스네어 근거로 추적하며 4/4·3/4(`meter`)를 가린다. 결과에 `beatConf`·`barConf`(0~1)·`hasBeat`·`byHand`.
  **`hasBeat`가 false면 `beats`·`downbeat`가 빈 배열**이다 — 새 효과는 빈 배열에서도 동작해야 한다(나이테는 10초 바퀴, 지형은 박 선 없음).
  `BAR_W`·확신도 눈금은 정답을 아는 합성곡 10개 + 발매곡 10개 + 박 없는 소리 4개로 재서 정한 값 — 바꿀 때는 여러 곡으로 다시 잰다.
- **듣기 고치기**(표현 메뉴 맨 아래 → `#listenDlg`): 빠르기 ÷2·×2, 4/4·3/4, 마디 첫 박 누르기(4번부터, Space), 보컬만 있는 파일. 원곡 분석 `st.base`는 그대로 두고 `MV.retime(base, fix)`/`MV.withVoice(base, V, fix)`로 만든 것이 `st.A`.
  `fix = { bpm, taps[], meter }`. **사람이 누른 자리가 항상 이긴다**(`alignToTaps`), 소리에 박이 없으면 누른 간격 그대로 격자를 깐다(`tapLine`). 보컬 파일은 `MV.analyze(buf, cb, { voice: true })`로 멜로디·구절만 읽고, 소리는 원곡 그대로.
  곡별 기억 localStorage `rebroni-lumen-beats`(키: `파일이름|길이초`, 최대 200곡, 보컬 파일은 기억하지 않음).
- **구간 나누기** `form.js`(`MV.findForm(A, grid)`, 박이 없으면 `grid = null` → 0.5초 눈금): 박마다 화음·저음·멜로디·세기를 견줘 "L박 앞을 되풀이하는 중"인 길을 찾고, 되풀이되는 곳이 같은 자리에서 잘리게 4·8마디 단위로 나눈다.
  구간 `{ t0, t1, bars, group, label, times, nth, cont, chorus, up, shift, level, climax }` — `group`이 같으면 같은 구간, `nth` = 떨어져서 몇 번째 돌아온 것인지, `cont` = 바로 앞 구간을 이어서 되풀이(글자·전환을 다시 띄우지 않는다), `up` = 조옮김(반음), `shift` = 처음 나온 자리에 맞추는 초.
  `chorus` = 떨어져서 다시 나오는 구간 중 가장 크고 길고 잦은 것(없는 곡도 있다). 구간 글자·파형은 후렴이면 '후렴 · Chorus'와 같은 색. 문턱값은 정답을 아는 합성곡 9개 + 발매곡 20개로 정했다 — 바꾸면 다시 잰다.
  화음 하나만 계속 도는 곡에서 멜로디만 바뀌면 후렴으로 잘못 볼 수 있다(알려진 한계).
- **화음의 긴장** `MV.findTension(A, grid)`: 화음을 읽어 으뜸화음에서 먼 정도 → `tension`(강약 격자, 곡 안에서 0~1), 크게 풀리는 순간 `releases[{t,s}]`.
- **돌아오는 빛** `motif.js`(`MV.Motif`, 층 `motif`, 기본 켜짐, 악보·나이테 장면에서는 쉼): 떨어져서 다시 나오는 구간(`nth > 1`이 있는 `group`)마다 처음 나온 멜로디로 꽃을 하나 만든다(꽃잎 너비 = 부른 높이, 후렴 8잎·나머지 5·6·7·9·4잎, 색은 후렴 `P.accent`·나머지 가장 많이 부른 음).
  처음엔 노래를 따라 꽃잎이 자라 구간 끝에서 닫히고, 돌아올 때는 1.4초 앞서 모이며 핀다. 돌아온 횟수만큼 겹꽃. 한 번뿐인 구간은 비워 둔다. 긴장 = 가닥이 모이고 꽃·별자리 고리가 작아짐, `releases` = 벌어지며 꽃 모양 물결.
  배경 그림이 있으면 가운데(얼굴)를 비우고 꽃잎을 두 배로 늘린 **화관**(`F.r0` 0.58, 세로 화면은 0.64에 화면 폭 가득), 소리 지형에서는 지평선 위로 올려 작게.
  꽃은 크기·색이 바뀔 때만 세 장(`_images`)을 그려 두고 프레임마다 붙인다(선을 매번 그리면 프레임 시간이 두 배). 층을 끄면 예전 그림과 픽셀까지 같다. 프리셋 비교 항목에는 넣지 않는다(스타일).
- **빛의 연출가** `director.js`: 켜면(`dir.on`, 기본 꺼짐 — 장면 카드 맨 위 `#dirCard`) 구간마다 장면이 바뀐다. 장면마다 켜는 그림 층은 `MV.LOOKS`(스타일·가사·손으로 켠 악보·돌아오는 빛은 장면이 바꾸지 않음). 다른 장면 카드를 고르면 꺼지고 곡 전체가 그 장면.
  자동 배정 `MV.planShow(A, keep, can)`: **같은 `group` = 같은 장면, 후렴(없으면 절정)은 늘 소수 우주**, 조용할수록 성운, 흐르는 절은 유체, 노래 없는 도입·간주는 지형, 한 번뿐인 잔잔한 끝은 나이테. 이웃한 다른 구간은 되도록 다른 장면, 7초보다 짧은 장면은 앞 장면을 이어 간다. 악보는 저절로 고르지 않는다. `keep`에 정해 둔 장면은 건드리지 않는다.
  `MV.showCues(A, looks)` → `new MV.Show(cues)`: `at(t)` = `{look, was, e}` — **시간만으로 정해진다**(객체는 만든 뒤 바꾸지 않음 → `getScene().show`로 내보내기에 그대로). 0.9초 앞서 겹치기 시작해 후렴·절정·크게 세지는 곳은 첫 박에, 나머지는 1.1초 뒤까지 천천히.
  그리기(`render.js` `frame` → `_frame(t, dt, st)`): 프레임 동안만 `layers`·`preset`을 그 장면 것으로 갈아입힌다(`_scene`·`_wear`, 끝나면 되돌림). 넘어가는 동안은 두 장면에 다 있는 층은 한 번, 한쪽에만 있는 층은 따로 그려(`_blend`) 정도만큼 얹는다 — **상태가 쌓이는 층은 프레임마다 한 번만** 나아가야 한다. 성운·유체는 쉬다가 나올 때 새로 시작하고 2초 앞서 미리 움직인다(`_rouse`). 돌아오는 꽃은 `vis.lift`(0~1)로 지평선 위 ↔ 가운데를 옮겨 간다.
  **연출가를 끄면 예전 그림과 픽셀까지 같아야 한다.** 새 그림 층을 넣으면 `MV.LOOKS`·`_scene`의 `on`·`_light`에 함께 넣는다.
  구간 고치기(`MV.DirectorPanel`, `#dirPanel` — 대화 창이 아니라 그림 옆 판): 장면·이름(후렴)·경계(한 마디씩)·나누기·합치기. 표시 목록 `marks = [{t0, group, chorus, look}]` → `MV.makeSections` → `MV.withSections`(세기·절정·`build`·`drops`만 다시). `st.auto` = 자동으로 들은 분석, `st.A` = 고친 구간을 얹은 것.
  휴대폰에서는 판이 열린 동안 `#stage`의 높이만 줄여(`lumen.css` 맨 끝 `:has`) 그림을 판 위로 올린다. 멈춘 채 장면을 바꾸면 넘어가는 중간이 아니라 다 바뀐 자리로 옮겨 보여 준다.
  하나라도 고치면 그 곡의 목록을 통째로 localStorage `rebroni-lumen-show`(같은 곡 키, 최대 200곡, `{g: 박 눈금, m: [[시작, 묶음, 후렴, 장면], …]}`)에 기억한다. 그 뒤 박을 고쳐 `g`가 달라지면 시작을 새 첫 박으로 옮긴다.
- **악기마다 제 빛** `stems.js`(듣기)·`band.js`(`MV.BandLight`, 층 `band`, 기본 켜짐): **스템이 없으면(`A.band` 없음) 아무것도 하지 않는다 — 예전 그림과 픽셀까지 같아야 한다.** 소리는 늘 원곡을 튼다(스템 합은 마스터와 달라 대신할 수 없다).
  파일 이름에서 악기를 읽는다(`MV.stemOf`: 괄호 안이나 `_`·` - ` 뒤의 이름 → 역할, `MV.STEMS`가 한글 이름·종류 `kind`·색 각도). 역할마다 듣는 법이 다르다 — `voice`·`echo`(코러스·관악·금관)는 보컬 방식 음높이 `V`, `hit` 타격, `bass` 줄 높이, `drop`(건반·기타) 음 목록, `pad`(신스·현) 화음. `lv` = 원곡에 견준 들리는 정도(0~1), 거의 안 들리면 `quiet`.
  `app.js` `loadStems`: 하나씩 22kHz로 풀어 듣고 바로 버린다(메모리). 들은 것은 `st.stems`에 남아 나중에 더 넣으면 합쳐진다. 11개·4분 23초 곡이 1분 15초쯤. 길이가 원곡과 2초 넘게 다르면 뺀다. 원곡보다 먼저 고르면 `st.pendStems`로 기다린다.
  **스템 기억**: 다 들은 결과(`st.stems` — 악기마다 읽어 낸 음·세기·타격, 보컬 방식 `V`는 멜로디에 쓰는 것만. 소리 파일은 아님)를 IndexedDB `rebroni-lumen`(스토어 `stems`, 곡 키, 최근 6곡)에 남겨 같은 곡을 다시 열면 듣지 않고 켠다(`restoreStems`, 듣는 사람 화면은 하지 않음). [스템 빼기]가 지운다. 스템 결과 모양을 바꾸면 DB 버전을 올리거나 예전 것을 버리게 한다.
  합치기 순서 `composeAnalysis`: 원곡 → (`withVoice`) → `MV.withBand` → 구간 → `MV.dimBand`(꺼 둔 악기를 그림에서만 뺌 — 구간·가사 맞춤이 흔들리지 않게 맨 마지막). 박·마디·화음·강약은 원곡 것, 멜로디·타격·저음만 제 악기 것.
  멜로디는 보컬, 1초 넘게 쉬는 동안은 가장 앞에 나온 악기(`A.who`, 음표의 `who`). 피리 독주가 보컬 스템에도 담기는 일이 있어 두 스템이 똑같은 음을 함께 내면 악기 것으로 본다. `A.sung` = 사람이 부른 음만 → 가사 자동 배치·연출가는 이것을 본다.
  음의 색은 늘 `vis.noteCol(m, who)`(이어받은 악기면 그 악기 색), 악기 색은 `vis.bandCol(role)`(배경의 주된 색에서 돌린 것, 넓게 깔리는 악기일수록 조금만). 악보·나이테 장면에서는 새 빛이 쉬고 이어받은 멜로디 색만 남는다. 프리셋 비교 항목에는 넣지 않는다(스타일).
  문턱값은 보컬·관악을 pYIN, 타격을 Suno MIDI와 견줘 정했다(한 곡 — 다른 곡으로 더 재 볼 것).
- 분석 결과의 강약 격자(`fpsO`) 값: `dyn`·`energy`·`bass`(30~160Hz)·`treble`(4~12kHz)·`bright`(스펙트럼 무게중심, 곡 안 5~95% → 0~1)·`build`(절정·크게 세지는 구간 직전 최대 8초 0→1) + `drops[{t,s}]`. 새 효과는 이 값들을 쓴다(곡 전체를 미리 알므로 '미리 차오르는' 연출이 가능).
- 소수 우주: 소수 p를 (r=p, θ=p rad)에 찍음. 표시 범위는 곡의 누적 활동량(에너지+음표)으로 36→320000까지 로그 확장. 2만 점 넘으면 `ImageData` 32비트 직접 쓰기.
  단계 설명 글(`drawCaption`)은 왼쪽 아래가 기본이고, 정사각·작은 세로 화면처럼 가사 줄과 부딪히면 왼쪽 위로 올린다.
- 배경 목록 `vis.bgs`(`setBackgrounds`): 이미지는 흐린 사본을 미리, 영상(`<video muted loop>`)은 보이는 것만 재생하고 흐리게는 96px로 줄여 늘린다.
  바뀌는 시각 `_planBgs()` = 구간 시작(배경이 더 많으면 긴 구간을 마디 경계에서 나눔). 상태 `bgStateAt(t)`(지금·이전 배경, 1.8초 크로스페이드)는 **시간만으로** 정해지고,
  영상 안의 시각 = '그 배경이 보인 지 몇 초'(반복, `bgVideosAt(t)`) — 미리 보기는 `<video>`를 그 시각으로 맞추고, 내보내기는 같은 시각의 프레임을 디코딩해 `b.frame`으로 넣는다. 팔레트는 6단계로 섞어 옮긴다(`mixPalette`).
  세로로 남는 그림은 위쪽(얼굴)을 보이게 `fy = 0.2`.
- 나이테 `ring.js`(`MV.SoundRing`, 층 `ring`, 기본 꺼짐): 가운데서 바깥으로 자라는 나선, 한 바퀴 = 4마디(마디 없으면 10초). 두께=강약, 물결=저음, 색=크로마 최대 음(팔레트 `pitchColors`), 점=음표, 금=구간 경계.
  표본(초당 24)을 미리 계산하고, 화면은 희미한 전체(ghost) + 지나간 부분(lit, 앞으로만 덧그리고 뒤로 가면 다시 그림) 캐시 두 장 — 결과는 t만으로 정해진다. 포스터는 `drawFull()`.
- 빛의 성운 `nebula.js`(`MV.Nebula`, 층 `nebula`, 기본 꺼짐): 입자 1800개(lite 600)가 컬 노이즈 흐름장을 따라 반 해상도 궤적 버퍼에 꼬리를 남김. 저음=응집, 고음=확산, `bright`=흐름 거칠기,
  `build`=절정 직전 가운데로 빨려 듦, `drops`=터지며 퍼짐. 좌표는 화면 짧은 변 비율이라 해상도와 무관.
- 빛의 유체 `fluid.js`(`MV.Fluid`, 층 `fluid`, 기본 꺼짐): WebGL2 안정 유체(이류·소용돌이 강화·압력 야코비 20회(lite 12)·기울기 빼기), 격자 짧은 변 128(lite 64)·물감 448(256), RGBA16F.
  음표 시작=5도권 자리에서 그 음 색 물감 분출, 부르는 동안=가운데를 도는 목소리 샘, 강박=작은 물결, drop=폭발, build=가운데로 휘감김, `bright`=소용돌이 세기, 조용할수록 빨리 옅어짐, 손짓=빨아들임/밀어냄.
  표시 셰이더는 색 비율을 지키며 밝기만 눌러(겹쳐도 하얗게 안 바램) 2D 캔버스에 더하기로 얹는다(밝은 곳 피하기 적용). 장면 `fluid`에서 1.7배, 다른 장면과 함께 켜면 0.8배.
  WebGL2·반정밀 렌더 타깃이 없으면 `ok=false` → 그 자리에 성운을 그린다(`MV.Fluid.supported()`면 메뉴 안내 글도 바뀜). 내보내기가 끝나면 `ov.dispose()`로 WebGL 컨텍스트를 정리.
- 소리 지형 `terrain.js`(`MV.Terrain`, 층 `terrain`, 기본 꺼짐): 분석 결과로 곡 전체를 한 번에 산맥 격자(초당 6줄(lite 4) × 128칸(lite 80), 곡 앞 2초 여유)로 만들고 카메라가 가운데 골짜기를 따라 1초 = 3단위로 날아간다.
  가로 = 골짜기 양옆으로 5도권 순서 12음 산줄기(높이 = 그 순간 에너지 × 그 음 화성 세기², 절정 구간 1.35배), 등고선·박·마디 가로선·'지금' 띠는 셰이더, 멀수록 안개로 투명 → 배경 그림이 지평선 너머 하늘.
  지평선을 세로 60%·가로 63%에 두어 얼굴을 비켜 가고, 절정 직전(`build`)엔 카메라가 올라 다가올 산을 내려다본다. 밝은 곳 피하기가 켜져 있으면 산도 따로 그려(`terrCv`) 밝기 지도로 덜어 낸다.
  멜로디는 골짜기 위를 날아가는 빛의 리본(3D 점을 2D로 투영해 빛 합성 단계에서 그림), drop = 선이 번쩍. 카메라·지형은 시간만으로 정해진다. WebGL2가 없으면 성운으로 대신(`data-terrain-note` 안내).
- 악보 `score.js`(`MV.Score`, 층 `score`, 기본 꺼짐): 시간은 왼쪽→오른쪽(세로 화면에서도), '지금'은 화면 폭 38%. 높이=음높이(곡 음역에 맞춤)·길이=숨·밝기=세기. 켜면 예전 멜로디 리본·그늘은 그리지 않고 `geo.playX/pps/Y`를 악보 자리로 바꾼다(별자리 실·음표 빛 가루도 따라옴).
  밀도 `vis.scoreDensity`: `lines`(부르는 높이 그대로 한 줄)·`phrases`(한 숨 = 옅은 테두리 + 음표 막대)·`bars`(박·마디 격자, 조 안=`P.primary`·조 밖=반대 색상·으뜸음=흰 심 + 으뜸음 높이 점선). 선만·구절은 공감각 색.
  자리: 다른 장면 위 41~70%, 악보 장면(`preset === 'score'`) 12~76% — **조작판이 보이든 숨든 같다**. 밝은 곳 피하기로 덜어 내지 않고 옅은 그늘(`_shade`)을 깐 뒤 빛 다음·가사 앞에 그린다. 악보 장면에는 절정 빛줄기도 없다.
  이어진 구절이 곡의 5% 미만이면 `mostly` → 박 격자만(눈금 길이=그 박의 세기). 박이 없으면 격자 없음. 모양은 t만으로 정해진다(구슬만 `vis.orb`로 부드럽게).
  메뉴: 악보 체크 아래 밀도 줄(`#densRow`), 처음 켤 때 읽는 법 4초(`#scoreLegend`, 영상에는 없음). `scoreOpt.manual`(손으로 켰는지 — 카드를 바꿔도 남음)·`pick`(고른 밀도)을 `rebroni-lumen-scene`에 함께 저장. 기본 밀도는 넓은 화면 구절·720px 이하 선만, 악보 카드는 늘 구절로 열린다.
- 움직임 `motion.js`(`MV.Motion`, `vis.motion.mode`: `smooth` 기본 · `beat` · `bar`): 장식만 따르는 '움직임 시간'을 만든다. `at(t)`는 박(마디)에서 빠르고 사이에는 느린 시간으로, **박 자리에서는 늘 곡 시각과 같다**(어긋나 쌓이지 않음).
  프레임마다 `vis.mt = at(t)`, `vis.mdt` = 그만큼 나아간 시간. 장식(배경 카메라·`clock`·우주·별자리 회전·성운·유체·빛 가루·나이테 결·지형 카메라)은 `mdt`/`mt`를, **음표·악보·가사·손짓·강약을 따라가는 값은 `t`/`dt`를 쓴다** — 새 효과도 이 구분을 지킨다. 설명 글처럼 고르게 흘러야 하는 것은 `vis.wall`.
  `kick(t)`=박 머리의 힘, `inhale(t)`=다음 박으로 차오르는 숨, `pan(t)`=마디마다 옮겨 가는 카메라. 마디 모드는 박 고리·튐이 첫 박에만 있고, 터지는 순간은 `motion.drops`·`motion.build()`(첫 박에 맞춘 것 — `A.drops`·`A.build`를 직접 쓰지 말 것), 크게 터지는 것은 절정 구간 첫 박 한 번(`_burst`).
  박이 없는 곡(`can(mode)`가 false)은 고른 값을 남긴 채 부드럽게로 그린다(메뉴는 흐리게 + "박을 찾지 못했어요 · No beat"). 박·마디면 파형에 강박 눈금(좁으면 2·4·8마디마다)과 손짓 안내 한 줄. **부드럽게는 예전 영상과 픽셀까지 같아야 한다.**
- 배경 밝기(`vis.bgLight`: `soft` 은은하게·기본 · `bright` 밝게 · `full` 원본): `bgK`(0·0.6·1)만큼 배경을 덮는 어둠(`P.overlay`)·가장자리·아래쪽 띠를 걷고, 대신 글자 뒤에만 부드러운 그늘(`_inkShade`: 가사·구간 글자·우주 설명). 배경이 없으면 0. 음표 뒤 그늘(`_shadeMelody`)·악보 그늘도 함께 옅어진다. 새로 글자를 그리면 `_inkShade`도 함께.
- 손짓(터치 중력): 누르고 0.3초 넘게 있으면 끌어당김, 톡 치면 0.8초 밀어내는 물결 — 소수 우주(점이 휘어짐)·빛 가루·성운에 적용. `MV.gestureAt(events, t)`가 기록 `[{t,u,v,k:'d'|'m'|'u'}]`에서 시각 t의 상태를 계산(순수 함수).
  [손짓 기록]을 켜고 재생하며 누르면 곡 시각으로 `vis.gestures`에 저장 → 내보내기에 그대로 복사(`ov.gestures`). 기록하지 않는 손짓은 미리 보기만(`liveTouches`). 기록은 메모리에만(새 곡이면 지움).
- 가사 줄 바뀜 `_fade(k)`: 다음 줄과 사이가 뜨면 1.3초에 걸쳐 흩어지고, 쉼 없이 이어지면 마지막 글자 뒤에 되도록 일찍·짧게, 한 줄 위로 비켜나며 흩어진다(두 줄이 같은 자리에서 겹치지 않게).
- 가사 숨 쉬는 자간: 박마다(강박은 더) 글자 사이가 잠깐 벌어졌다 돌아옴(`_breath`).
- 공감각(층 `syn`, 기본 켜짐): 음 높이 → 색상 회전 ±30°(`pitchHue(m)`, 곡의 음역 가운데=0, 높을수록 +). 색은 `synRot(c, deg)`로 5° 단위 캐시(스프라이트 수 제한).
  멜로디 리본·음표·구슬은 음마다, 별자리 별·성운은 지금 부르는 음(`hueNow`, 부드럽게)만큼. 음색(`bright` → `brightS`) → 모양: 화음 도형은 어두우면 둥글게 부풀고 밝으면 안으로 파인 별,
  부르는 음 → 별 실은 어두울수록 크게 휨, 박 고리는 밝을수록 결정처럼 각진 물결.
- 밝은 곳 피하기(층 `mask`, 기본 켜짐): 빛 층(2단계 'lighter' 전부)을 따로 `lightCv`에 그리고, 배경마다 만든 64px 밝기 지도(`_bgMask`, 그림 안 상대 밝기 상위 35%→3%, 최대 78%)를
  배경과 같은 위치(`_bgRect`)에 `destination-out`으로 덜어 낸 뒤 화면에 얹는다. 영상 배경은 처음 그릴 수 있는 프레임으로 한 번만 만든다. 내보내기 프레임당 약 +7ms.
- 장면(프리셋, 표현 메뉴 맨 위): `PRESETS`(app.js) = 그림 층 구성 — 소수 우주 `cosmos`(우주·멜로디·별자리·박) / 빛의 성운 `nebula`(성운·멜로디·박) / 빛의 유체 `fluid`(유체·멜로디) / 소리 지형 `terrain`(지형·빛 가루) / 나이테 `archive`(나이테·가사만) / 악보 `score`(악보·가사만, 공감각을 켠다). 악보는 어느 장면 위에나 얹을 수 있어 다른 프리셋의 비교 항목에 넣지 않는다.
  공감각·밝은 곳 피하기·배경 흐리게·움직임·배경 밝기는 스타일이라 프리셋이 바꾸지 않는다. 층을 직접 바꿔 어느 프리셋과도 안 맞으면 '직접 고름'(마지막 장면의 표현 조정 유지).
  장면별 표현 조정은 `vis.preset`으로: 성운 장면은 성운 밝기 2.2배, 나이테 장면 + 세로 화면은 나이테를 얼굴 아래(`cy = 0.58H`, 0.9배)로. `getScene()`에 `preset`이 들어가 내보내기에도 같음.
  고른 구성은 localStorage `rebroni-lumen-scene`({preset, look, layers, scoreDensity, scoreManual, scorePick, motion, bgLight, director}), 듣는 사람 화면은 같은 모양으로 `rebroni-lumen-listen`(`SCENE_KEY`).
- 사운드 지문 카드(`renderPoster`, `#posterDlg`): 9:16 1080×1920·1:1 1080×1080 PNG. 그림 = 나이테 또는 `PrimeCosmos.poster()`(소수 16000까지 44나선 범위에 곡 전체를 펼쳐
  소수마다 '열린 순간'의 음 높이 색·에너지로 물들임 → 곡마다 다름). 가사 한 줄은 자동(절정 구간 첫 줄 → 반복 많은 줄 → 첫 줄), 고칠 수 있음. 곡이 끝나면 `#posterToast`로 권함.
  `navigator.canShare({files})`가 되는 기기만 [공유] 버튼. 서버 전송·저장 없음.
- 화면 비율 `vis.setAspect()` — 미리 보기도 녹화 비율 그대로(캔버스 `object-fit: contain`). 자동 = 첫 배경 모양(없으면 화면 방향).
- **영상 만들기 = 오프라인 렌더링**(`startExport`): 내보내기용 `new MV.Visualizer(canvas, { offline: true })`를 따로 만들어 0초부터 1/30초씩 `frame()` →
  Mediabunny `CanvasSource`/`AudioBufferSource`(48kHz)로 인코딩. PC Chrome·Edge는 `showSaveFilePicker` + `StreamTarget`(디스크에 바로), 그 밖은 메모리 버퍼 후 내려받기.
  배경 영상은 원본 파일을 `CanvasSink.canvases()`로 순서대로 읽는다(디코딩 불가면 정지 장면). WebCodecs가 없는 브라우저만 예전 `MediaRecorder` 실시간 녹화.
- **결정적 그리기 규칙**: 난수는 `vis.rand()`(씨앗 고정, `reset()`에서 초기화)만 쓴다 — `Math.random()` 금지. 시간에 따라 쌓이는 상태(입자·물리)는 괜찮지만
  '처음부터 같은 간격으로 진행하면 같은 결과'여야 한다(화면 크기·기기·실시간 여부에 따라 달라지는 값 금지). 화면 구성은 `getScene()/setScene()`으로 내보내기에 옮긴다.
- 터치 화면은 미리 보기 가벼운 모드(`lite`: DPR 1, 빛 가루 700개) — 내보낸 영상 품질과는 무관.
- 가사: LRC·SRT·VTT(`MV.parseLRC`가 SRT 형식을 알아봄, SRT 끝 시각은 줄 끝으로 사용)·글만(노래 구절에 자동 배치).
- 곡별 가사 localStorage `rebroni-lumen-lyrics`(키: `파일이름|길이초`, 발매곡은 `앨범-번호|길이초`, 최대 200곡). 개발용 `?audio=&bg=&lrc=`와 `window.__lumen`은 localhost에서만.
- 글꼴: `../visualizer/fonts/fonts.css`(Gowun Batang) — 캔버스 글자라 `document.fonts.load()`로 쓸 글자를 미리 불러 둔다.
- 캐시 버스팅: `lumen/index.html`의 `lumen.css?v=`와 각 `*.js?v=`.

### 음원 스캐너 (`scan/`)
- **읽고 보여 주기만 한다.** 고치는 일은 Mastering·Light DAW가 맡는다. 앞으로의 순서: 음질 진단·복원 → 스템 분리(브라우저, PC에서 속도 시험 먼저) → AI 판별(외부 API, 관리자 전용으로 시작).
  음질 복원은 AI 음원 특유의 **음질을 개선·복원하는 것이 목적**이다. AI 음원임을 감추거나 판별기를 피하는 기능은 만들지 않는다. 살펴볼 점도 잰 값만 말하고 누가 만든 소리인지는 추측하지 않는다.
- 빌드 없는 일반 스크립트. `../mastering/dsp.js`(`RDSP`)와 `../lumen/analysis.js`·`form.js`(`MV`)를 **그대로 불러 쓴다** — 그 파일의 `?v=`를 올리면 `scan/index.html`(dsp.js는 `scan/worker.js`도)을 같은 숫자로 맞추고 스캐너도 확인한다.
  - `measure.js`(`SCANM`): `sniff`(파일 머리에서 형식·표본화율·비트), `measure`(음량·파형·클리핑·무음·스테레오·스펙트로그램·고음 절벽 `cutoff`). `worker.js`에서 실행.
  - `flaws.js`(`SCANX`): 고음 결함 두 가지를 찾아 '들어 볼 곳'으로만 알린다 — `holes`(센 압축으로 고음이 잘게 빠진 곳), `rings`(고음 한 자리가 3초쯤 꺼지지 않는 금속성 울림, 높은 음의 배음은 `harmonic`으로 빼고 알림). Worker가 측정 결과(`done`)를 먼저 보내고 이것은 `flaws` 메시지로 뒤이어 보낸다.
    문턱값은 발매곡, 울림을 넣은 곡, 여러 비트레이트로 압축한 곡, 직접 들은 결과로 맞췄다 — 바꾸면 다시 잰다. 치찰음·뭉개짐·잡음·좌우 흔들림은 시험에서 음악과 가르지 못하거나 고쳐도 나아지지 않아 넣지 않았다. **자동 복원은 하지 않는다**(배음을 깎을 위험). 사람이 듣고 고르는 줄이기는 Mastering의 울림 탭이 맡는다.
  - `facts.js`(`SCANF`): `music(A)`(빠르기 직선 맞춤·카멜롯·화음 비율·음역), `findings`(살펴볼 점과 문턱값), `report`. 멜로디가 거의 없는 되풀이는 후렴이라 부르지 않는다.
  - `scan.js`: 디코딩 → Worker 측정(먼저 보여 줌) → 메인 스레드 음악 분석 → 그림·표. 새 곡을 고르면 `gen`이 올라가 앞의 작업은 버린다.
- **악보 초안**(`#sheet`, [악보 만들기]를 누를 때만 실행):
  - `notes.js`(`SCANT`): 방식 4가지 — `voice`(빛의 악보 엔진 `MV.analyze(…, {voice:true})`), `bass`(Basic Pitch + 한 번에 한 음 경로 `single`), `chords`(Basic Pitch 기본 해석 `poly`), `mix`(스캔에서 들은 멜로디 그대로, 대강). 처음 방식은 파일 이름(`MV.stemOf`)으로 고른다.
    노래에 Basic Pitch를 쓰지 않는 것은 정답을 아는 시험곡에서 `voice`가 더 정확했고(음표 정확도 96% 대 84%), 실제 보컬에서도 음 수가 가사 음절 수에 훨씬 가까웠기 때문. `single`의 기본값도 그 시험으로 정했다 — 바꾸면 다시 잰다.
  - `bp-worker.js`: Basic Pitch 모델을 TensorFlow.js WebAssembly로 실행(Worker 1~3개에 2초 창을 나눠 맡김, 조용한 창은 건너뜀). 모델·라이브러리는 `scan/vendor/`에 자체 호스팅(`vendor/README.md`, 직접 수정 금지).
  - `score.js`(`SCANN`, 화면 없이 계산만): 음 → 16분(8분) 칸 → 마디·이음줄·음이름 → `toAbc`(abcjs로 그림)·`toXml`(MusicXML)·`toMidi`(칸에 맞추지 않은 연주 그대로, 0초 = 음원 0초). 마디 안 길이의 합은 늘 마디 길이와 같아야 한다.
  - `sheet.js`(`SCANSHEET`): 화면. 빠르기·박자·첫 박·조를 고치면 음은 그대로 두고 악보만 다시 그린다. 스템만으로는 첫 박·조를 잘못 읽기 쉬워 [원곡에서 박자 가져오기]를 둔다. `scan.js`와는 `SCANAPP`(재생·디코딩)로 이어진다.
  - 읽은 음 듣기: `scan.js` `setNotes`가 음 목록을 소리로 만들어 원본과 같은 시각에 함께 틀고 음량으로만 고른다.
  - **발매곡은 악보를 보여 주기만 하고 MIDI·MusicXML 저장은 막는다**(`st.released`).
- 디코딩은 **파일의 원래 표본화율**로 한다(`OfflineAudioContext(2, 1, rate)`). 48kHz로 바꿔 풀면 고음 절벽이 틀린다.
- 주파수 균형의 저역은 50Hz부터 견준다(발매곡 16곡으로 재 보니 그 아래는 기준 곡선보다 늘 적었다).
- 넘기기: IndexedDB `rebroni-handoff`에 `{ name(확장자 포함), blob, scan? }`. Mastering은 `?from=scan`, Light DAW는 `?from=scan` + `scan { grid{bpm,sig,offset}|null, markers[{t,name}] }`(**빈 프로젝트일 때만** 박자·구간을 채움).
  DAW 버튼은 이 기기에서 DAW를 써 본 적이 있을 때만 보인다(`dawUsed()`).
  **발매곡은 넘기지 않는다**(`st.released` — 분석·리포트만). 받는 두 페이지가 WAV로 저장할 수 있기 때문(2026-12 사용자 결정, Lumen의 `exportLocked()`와 같은 뜻).
- 스캔 결과는 저장하지 않는다. `localhost`에서만 `window.__scan`.
- 캐시 버스팅: `index.html`의 `scan.css?v=`·`measure.js?v=`·`facts.js?v=`·`score.js?v=`·`notes.js?v=`·`scan.js?v=`·`sheet.js?v=`(와 `../lumen/`의 `analysis.js`·`form.js`·`stems.js`), `scan.js`의 `worker.js?v=`, `notes.js`의 `bp-worker.js?v=`, `sheet.js`의 `vendor/abcjs-basic-min.js?v=`, `worker.js`의 `measure.js?v=`·`flaws.js?v=`·`../mastering/dsp.js?v=`.

### Mastering (`mastering/`)
- `dsp.js`(순수 JS 신호처리, `window.RDSP`)를 메인 스레드와 `worker.js`(`importScripts("dsp.js?v=1", "ring.js?v=1")`)가 함께 사용.
- **울림 줄이기**(울림 탭): `ring.js`(`RRING`)가 고른 구간·주파수(±60Hz)에서 주변보다 솟은 만큼만 깎고, 깎을 소리만 원본에서 빼므로 그 밖은 한 샘플도 바뀌지 않는다. 마스터링 체인 **앞**에서 Worker가 적용한다. `ring-panel.js`(`RINGPANEL`)는 고르기와 원본·줄임·깎인 소리 비교 재생.
  스캐너가 넘긴 자리(`pending`의 `rings: [{ t0, t1, f }]`)도 **꺼진 후보**로만 넣는다. 울림과 악기의 배음을 기계가 다 가르지 못하므로 자동으로 켜지 않는다.
  캐시 버스팅: `mastering/index.html`의 `ring.js?v=`·`ring-panel.js?v=`·`master.js?v=`·`master.css?v=`, `worker.js`의 `ring.js?v=`, `master.js`의 `worker.js?v=`.
  무거운 분석·처리는 Worker에서 실행.
- 처리 체인: EQ → 컴프레서 → 새츄레이션 → M/S 스테레오 → 트루피크 리미터 → 목표 라우드니스.
- 스타일은 `../visualizer/viz.css`를 공유하고 `master.css`로 덧붙임.
- **Mastering → Visualizer 전달**: IndexedDB `rebroni-handoff` DB에 음원을 넣고 `../visualizer/?from=mastering`으로 이동.
  한쪽의 저장 형식을 바꾸면 다른 쪽(`viz.js`의 handoff 읽기)도 함께 맞춘다.
- **Light DAW → Mastering 전달**: 같은 DB·같은 형식(`{ name, blob }`, 키 `pending`)으로 넣고 `../mastering/?from=daw`로 이동 → `master.js` 끝에서 읽어 `loadSource()`. 음원 스캐너는 `?from=scan`으로 같은 길을 쓴다.
- 설정은 localStorage `rebroni-mastering-settings` (무드·실링·비트·모니터만 저장).

### Light DAW (`daw/`) — 관리자용
- 목적: AI(Suno) 음원에 **사람의 기여(허밍·내레이션 녹음, 구간 편곡)를 더하고 기록**하는 관리자 작업 도구. 유튜브 'Fully AI' 구독 수익 제외(2026-12) 대응,
  유통사(KG MUSIC) 신고 항목은 작사·작곡·편곡·보컬별 AI 사용·참여 비중 → 트랙 출처(`origin`)가 제작 기록의 바탕.
- ES 모듈: `engine.js`(AudioContext·재생·`buildGraph`·덕킹 `duckEnvelope`·메트로놈·파형 피크), `project.js`(데이터 모델·`upgrade()`·박자/구간 편집·`History`·IndexedDB 저장),
  `timeline.js`(눈금자(구간 표시 줄+마디/초)·레인 캔버스, 클립 선택·이동·트림·페이드 핸들·자석), `export.js`(OfflineAudioContext 병합·WAV·MP3·Mastering 넘기기),
  `recorder.js` + `rec-worklet.js`(마이크 녹음·지연 측정), `daw.js`(트랙 헤더·툴바·클립 속성·박자·구간·녹음 패널·음원 목록·단축키).
  MP3는 `mp3-worker.js` + `vendor/lamejs.iife.js`(LGPL-3.0, 수정 금지, `vendor/README.md`).
- **비파괴 편집**: 원본 `AudioBuffer`는 그대로, 클립은 `{ start, offset, dur, gain(dB), fadeIn, fadeOut, mute }`만 바꾼다(`mute` = 쉬는 테이크).
  실시간 재생과 내보내기가 **같은 `buildGraph()`**를 쓴다 — 미리 듣기 = 결과. 페이드·클립 음량 식은 `clipEnvelope()` 하나(타임라인 파형 그림도 이 식).
- 되돌리기는 프로젝트 JSON 스냅샷(`edit(fn)` 한 번 = 한 단계, 슬라이더·드래그는 `beginLive`/`endLive`로 한 단계). 원본 음원은 스냅샷에 넣지 않는다.
- 프로젝트 JSON에 새 항목을 넣으면 `project.js`의 `upgrade()`에 기본값을 넣는다(저장된 예전 프로젝트 복원용) — `grid{bpm,sig,offset,show}`·`markers[]`·`duck{db,attack,release}`, 트랙 `origin`·`duck`·`ref`.
- 덕킹은 기준 트랙(`duck: true`)의 **클립 구간**으로 정한다(소리 크기 실측 아님) → 재생·내보내기가 같고 예측 가능. 뮤트·솔로가 바뀌면 재생을 다시 시작.
- 구간 = 표시부터 다음 표시까지. `duplicateRange`/`deleteRange`는 모든 트랙의 클립을 경계에서 자르고(이은 곳은 10ms 페이드 `EDGE_FADE`) 뒤쪽 클립·표시를 민다/당긴다.
- 메트로놈·카운트인은 `ctx.destination`으로 직접(마스터·미터·내보내기에 들어가지 않음). 0.15초 앞까지 예약하는 스케줄러(`_scheduleClicks`).
- **녹음**: `getUserMedia`(에코 제거·잡음 억제·자동 음량 끔) → `AudioWorkletNode("rec-capture")`가 컨텍스트 프레임 기준으로 모노 수집(`begin(engine.startAt)`).
  지연 보정은 비파괴 — 원본은 그대로 두고 클립 `offset`을 지연(초)만큼. 지연 값: [지연 측정](딸깍 8번 → 첫 소리 시각 중앙값) / 직접 입력 / 브라우저 추정(`outputLatency+baseLatency+track latency`).
  녹음 중에는 녹음 트랙의 예전 테이크를 끄고 재생하며, 재생을 다시 시작하는 편집을 막는다. 새 테이크가 겹치는 예전 클립은 `mute`(쉬는 테이크) — 클립 속성에서 테이크를 고른다.
  블루투스 헤드폰은 지연이 커서 녹음에 쓰지 않도록 안내(출력 지연 80ms 초과 시 경고).
- 저장: IndexedDB `rebroni-daw`(`sources` = 원본 Blob(녹음은 24bit WAV), `meta.project` = 프로젝트 JSON) — 이 기기에만, 서버 전송 없음. 새로고침·Mastering 다녀오기 후 이어 하기.
  기기 설정(마이크 장치·지연·카운트인·메트로놈·모니터)은 localStorage `rebroni-daw-settings`.
- **Suno 스템 묶음**: `stems.js`의 `planStems(파일 이름들)`(순수 함수)이 악기·순서·곡 제목을 읽는다. 버튼·파일 추가·끌어다 놓기가 모두 `importFiles()`를 거치고, 버튼이 아닌 길은 이름이 분명한 묶음(`sure`)일 때만 스템으로 다룬다.
  함께 넣은 완성곡(과 악기별 스템이 있을 때의 반주)은 스템과 소리가 겹치므로 **비교용 트랙**(`ref: true`) — [비교 듣기](솔로)일 때만 그 트랙만 들리고(`audible()`), 내보내기·Mastering 넘기기에서는 `renderMix()`가 늘 뺀다.
- **제작 기록**: `record.js`(순수 함수: 데이터·편집 전후 비교 `describeChange()`·확인할 점 `checkRecord()`·HTML/CSV 문서), `record-panel.js`(화면·ZIP 만들기), `zip.js`(압축 없는 ZIP·CRC32·SHA-256).
  편집 이력은 `edit()`·`endLive()`·되돌리기에서 스냅샷 전후를 비교해 자동으로 쌓인다 → 프로젝트를 바꾸는 코드는 꼭 이 길을 거친다. `project.record`는 되돌리기 스냅샷에 **넣지 않고** 저장할 때만 함께 넣는다. 증빙 파일 Blob은 IndexedDB `meta`의 `file:<id>`.
  원칙: 본인이 적은 것과 자동 기록을 문서에서 나눠 표시하고, 빈칸·서로 맞지 않는 곳은 채우지 않고 그대로 알린다(사람 기여를 부풀리지 않는다). 새 항목은 `upgradeRecord()`에 기본값.
- 트랙 높이는 `timeline.js`의 `TRACK_H`(104)와 `daw.css`의 `.th` 높이를, 눈금자 높이는 `RULER_H`(40)와 `.ruler-wrap` 높이를 함께 맞춘다.
- 사이트 앨범 음원 불러오기는 **관리자만**: 펼칠 때 Google 로그인 → Firestore `admins/{uid}` 확인 뒤에야 `loadAlbums()`(`../data-service.js`) → `audioUrl` fetch. 누구나 발매곡을 WAV로 저장하는 길을 막는 화면 안내이며 음원 보호 장치는 아니다(`/media/`·`/api/tracks`는 공개).
- 그 밖의 기능(내 파일 편집·녹음)은 로그인 확인 없음(브라우저 안에서만 처리하므로). **AI 기능(Pages Functions)을 붙일 때는 서버에서 `/api/media`와 같은 방식(Firebase ID 토큰 → `admins/{uid}`)으로 관리자 확인**을 하고, 화면에도 로그인 단계를 넣는다.
- `localhost`에서만 `window.__daw`로 자동 시험 가능. 녹음 시험은 `getUserMedia`를 `createMediaStreamDestination()`(마스터 출력)으로 바꿔 끼워 정렬(상관)을 확인한다.
- 캐시 버스팅: `index.html`의 `daw.css?v=`·`daw.js?v=`, 모듈 import의 `engine.js?v=`·`project.js?v=`·`timeline.js?v=`·`export.js?v=`·`recorder.js?v=`·`stems.js?v=`·`record.js?v=`·`record-panel.js?v=`·`zip.js?v=`
  (**같은 모듈은 모든 import에서 같은 숫자** — 다르면 두 번 실행된다), `export.js`의 `mp3-worker.js?v=`, worker의 `vendor/lamejs.iife.js?v=`, `recorder.js`의 `rec-worklet.js?v=`.

## 로컬 실행

ES 모듈·Service Worker를 쓰므로 `file://`로 열면 동작하지 않음. 반드시 로컬 서버로:

```
python -m http.server 8000
```

- 공개 페이지: http://localhost:8000 (`/videos.html`, `/journal.html`, `/visualizer/`, `/mastering/` 등)
- 관리자: http://localhost:8000/admin.html (`localhost`는 Firebase 승인 도메인에 기본 포함)

로컬에서도 **운영 Firestore/Storage에 연결**된다. 관리자 페이지에서 저장/삭제하면 실서비스 데이터가 바뀌므로 주의.

## 데이터 모델 (요약)

| 컬렉션/경로 | 내용 | 읽기 / 쓰기 |
|---|---|---|
| `albums/{albumId}` | 앨범 + `tracks[]` + 빛으로 보기 앨범 기본 배경 `lumenBg[{url, path, kind}]`(선택). 앨범 링크 `links{spotify_album, apple_album, youtube_album, melon_album, genie_album, bugs_album, flo_album}` (입력한 것만 버튼 표시) | 공개 / 관리자 |
| `notes/{autoId}` | 창작 노트: `title, body, html, media[], date, tags[], albumId, published, createdAt, updatedAt` | `published`만 공개 / 관리자 |
| `videos/{유튜브ID 11자}` | `youtubeId, title, kind(album\|unreleased\|etc), albumId, track, date, description, isShort, published, …` | `published`만 공개 / 관리자 |
| `guestbook/{id}` | 방명록 (비밀번호 해시로 셀프 soft delete) | 공개 / 누구나 작성 |
| `subscribers/{email}` | 뉴스레터 구독자 (문서 ID = 이메일) | 관리자 / 누구나 등록·해지 |
| `admins/{uid}` | 존재하면 관리자 (콘솔에서만 추가) | 본인 / 불가 |
| RTDB `temple/…` | 온라인 법당 법당별 접속자·접속 표시·연등·오늘의 합계(절·공양·나눔)·방문 기록 (위 '온라인 법당' 참고, 규칙 `database.rules.json`) | 공개 / 익명 로그인 본인만(합계는 +1만) |
| `characters/{id}` | 캐릭터: `name, nameEn, guide, featured, published, order, focal, description(En), albumIds[], images[]` (id는 영문 소문자·숫자·`-`) | `published`만 공개 / 관리자 |
| `meditate/{autoId}` | 명상 콘텐츠: `kind(guided\|stem), title, titleEn, description, url, path, role, set, duration, order, published, …` | `published`만 공개 / 관리자 |
| Storage `tracks/`, `journal/`, `meditate/`, `characters/`, `lumen/`, 커버 | 음원, 노트 첨부(사진·음원 스케치), 명상 콘텐츠·빛으로 보기 배경(R2 미연결 시), 캐릭터 이미지(10MB 이하 image/*), 커버 이미지 | 공개 / 관리자 |
| R2 `tracks/`, `meditate/`, `lumen/`, `sutra/`(법구경 그림 카드) | R2 연결 시 음원·빛으로 보기 배경·빛 파일(`.lum`) 저장소. `audioPath`/`path`가 `r2:`로 시작 | 공개(`/media/`) / 관리자(`/api/media`) |

- `notes`, `videos`, `meditate`, `characters`는 공개 페이지에서 **반드시 `where('published', '==', true)`로 조회**해야 보안 규칙을 통과한다.
- 앨범 ID 규칙: 정규 `a1`…`a9`, EP `ep1`. 정렬은 `order`(숫자) 우선, 없으면 `release` 내림차순.
- `tracks[]`: `no, title, isrc, links{spotify, apple, youtube}, lyrics{ko,en}, audioUrl, audioPath, unlisted, lumenBg`(곡별 빛으로 보기 배경, 앨범 것보다 먼저), `light{url, path, src, d}`(빛 파일 — admin이 음원을 올릴 때 저절로, `src` = 만든 음원 주소). 가사는 글이나 LRC(시각 포함) — LRC면 빛의 악보가 그 시각으로 맞추고 `/music/` 가사 창은 글만 보여 준다.
  `unlisted: true` 곡은 공개 목록에 노출하지 않음. 음원 포맷: mp3·wav·opus·ogg·m4a·aac (20MB 이하).
- 트랙 제목 형식 (한 문자열에 한/영 병기):
  - **2집 이후 기본: `"English (한국어)"`** — 예: `Warm Breath (따스한숨결)`
  - 1집만: `"한국어 (English)"` — 예: `비가 내리면(When the Rain Falls)`, 일부는 `-Original` 같은 꼬리 표기 포함
  - 예외: `"English (English)"`(괄호가 번역이 아닌 부제, 예: 7집 대부분) 또는 `"English"` 단일 제목
  - 화면(`app.js`, `playlist.js`)은 저장된 순서대로 "주제목 (부제)"로 표시만 한다.
  - `functions/api/tracks.js`의 `splitTitle`은 **한글이 있는 쪽을 `titleKo`로** 판정하고,
    한쪽에만 한글이 있는 경우가 아니면 `titleKo`/`titleEn` 모두 원제목을 그대로 쓴다.
- 상세 필드·설정 절차는 `FIREBASE-SETUP.md` 참고 (Phase1~3, 10-1 개인정보, 12 Journal, 13 Videos, 14 Meditate, 15 Cloudflare R2, 16 법당, 17 캐릭터, 18 빛으로 보기 배경, 19 심법심경 방문 집계 D1).

새 앨범·영상·노트 등록은 보통 **코드 수정 없이 admin 페이지에서** 처리한다. 코드 작업은 기능 추가·UI 변경 위주.

## 작업 규칙

- **작업 시작 전 `git pull`** — 다른 환경(클라우드 세션·PR)에서 `main`이 자주 갱신된다.
  기존 기능 작업은 `claude/…` 브랜치 → PR → `main` 병합 흐름으로 진행돼 왔다.
- **캐시 버스팅**: JS/CSS를 수정하면 그 파일을 불러오는 쪽의 `?v=` 숫자를 올린다.
  - `music/index.html` → `../styles.css`, `../app.js`, `../playlist.js`, `../community.js`, `../site.css`, `../site-nav.js`
  - 홈·허브(`index.html`, `healing/`, `studio/`, `story/`, `characters/`, `grammar-of-mind/`, `scan/`, `sutra/`) → `site.css`, `site-nav.js`(**모든 페이지가 같은 숫자**), `home.js`, `characters/page.js`, `grammar-of-mind/gom.css`, `grammar-of-mind/carousel.js`
  - `admin.html` → `admin.js?v=`, `admin-characters.js?v=`, `admin-gom-stats.js?v=` (localhost에서만 `window.__admin`으로 저장 없이 폼 채우기·읽기 시험)
  - `videos.html` → `videos.js` / `journal.html` → `journal.js`
  - 모듈 import에도 `?v=`가 붙은 곳이 있음: `youtube.js?v=`, `journal-format.js?v=` — 고치면 import하는 파일들도 갱신
  - `visualizer/`·`meditate/`는 위 각 항목 참고 (sw.js 포함), `mastering/`은 `index.html`과 `worker.js`의 `dsp.js?v=`, `daw/`는 위 Light DAW 항목 참고
  - 주의: `data-service.js`, `firebase-config.js`는 `?v=` 없이 import됨
- **Firebase SDK 버전**은 Firebase를 쓰는 모든 파일(`data-service.js`, `community.js`, `admin.js`, `videos.js`, `journal.js`, `meditate/meditate.js`, `temple/net.js`, `daw/daw.js`)에서 같은 값(`10.12.2`)을 유지한다.
- **보안 규칙 변경은 git push만으로 반영되지 않는다.** `firestore.rules` / `storage.rules` / `database.rules.json`을 고치면
  Firebase Console에서 직접 재게시해야 하고, `cors.json`은 `gsutil cors set`으로 적용해야 한다.
  변경 시 사용자에게 이 수동 단계를 반드시 안내하고, `FIREBASE-SETUP.md`에도 절차를 추가한다.
- **개인정보 처리방침 동기화**: 개인정보를 새로 수집·저장하거나 외부 서비스(제3자/국외 이전)를 추가·변경하는 기능이면
  `privacy.html`의 해당 항목과 **시행일·변경 이력**을 함께 갱신한다. localStorage/IndexedDB에 저장하는 값이 늘면 "이용자 기기에만 저장되는 정보" 항목도 확인.
- **창작 노트 HTML**은 반드시 `journal-format.js`의 허용 목록 정화를 거쳐 표시한다. 허용 태그/속성을 넓힐 때는 XSS 위험을 검토.
- **유튜브 재생**은 일반 youtube.com 플레이어 + 자동 재생 없음 방식을 유지한다 (조회수 집계를 위해 의도된 선택).
- UI 문구는 **한국어 + 영어 병기**가 기본 (`<span class="en-sub">` 패턴 참고).
- 두 테마(dark / nature)와 모바일 화면 모두에서 확인한다. 글자색은 두 테마에서 모두 읽히는 중간 밝기 권장.
- Firestore 데이터 구조를 바꾸면 `albums.json` 폴백, `admin.js`, `functions/api/tracks.js`, `firestore.rules`, `FIREBASE-SETUP.md`도 함께 맞춘다.
- 새 공개 페이지를 추가하면 알맞은 허브 페이지(`healing/`·`studio/`·`story/` 또는 `/music/` stickybar)에 카드를 넣고 `sitemap.xml`에 등록한다.
  새 영역 자체를 만들 때만 `site-nav.js`의 `NAV`에 추가한다.
- **심법심경(`grammar-of-mind/`) 원고는 사용자가 쓴 글**이다. 본문(경전·해설·명세 문장)과 철학적 표현, 'AI의 선택권 존중'(읽어도 권한·의무 없음) 문구를 임의로 고치지 않는다.
  `index.html`의 `<header>`·`<section>`·`<footer>`는 원고 그대로이고, 사이트 쪽 추가는 머리(`site.css`·`gom.css`·메뉴/푸터 자리)·목차의 내려받기 링크·`#downloads` 목록·이미지 캐러셀(`<section class="gom-carousel">`)뿐이다.
  **이미지 캐러셀**(`carousel.js`, 스타일은 `gom.css`): 순서·제목·대체 텍스트는 `carousel/slides.json`이 기준이고 이미지는 `carousel/{ko,en,hi}/01~15.webp`(1080×1920). 고른 언어의 이미지만 받고, 스크립트가 꺼져 있거나 `slides.json`을 못 읽으면 캐러셀만 숨는다. 새 판으로 `index.html`을 바꿀 때 이 섹션과 스크립트 줄을 남긴다.
  새 판(v1.2 등)이 오면 원고 묶음의 `DEPLOY.md`를 따른다: `sutra_multilingual.md`가 기준, `sutra-multilingual.md`는 예전 링크용 복사본(둘 다 함께 갱신), HTML·PDF·DOCX도 함께.
  Markdown·YAML·`llms.txt`는 루트 `_headers`(Cloudflare Pages)가 UTF-8 텍스트로 내보낸다 — 파일 이름을 바꾸면 `_headers`도 함께.
  **방문 집계**: `functions/grammar-of-mind/_middleware.js`·`functions/llms.txt.js`가 문서를 그대로 내보낸 뒤(`withTextType`으로 Markdown·YAML·txt 형식도 맞춤) `functions/_gom-stats.js`의 `countRequest`로 D1(바인딩 `STATS`, 표 `gom_hits`)에 +1.
  세는 문서는 `DOCS` 목록뿐(새 문서·새 판 파일 이름이면 `DOCS`와 `admin-gom-stats.js`의 `DOC_NAMES`도 함께), 봇 구분은 `AGENTS`(User-Agent 낱말). IP·전체 User-Agent는 저장하지 않는다. 설정 절차는 `FIREBASE-SETUP.md` 19.
- 커밋 메시지는 한국어로 변경 내용을 간결하게 (기존 로그 스타일).

## 주의 사항

- **공개 저장소**다. Firebase 웹 설정(`apiKey` 등)은 공개돼도 되지만, 그 외 토큰·비밀번호·서비스 계정 키는 절대 커밋하지 않는다.
- `main`으로 push = 즉시 운영 배포. push 전에 로컬에서 동작을 확인한다.
- `albums.json`과 Firestore 데이터는 자동 동기화되지 않는다. 폴백 데이터가 오래될 수 있음.
- `visualizer/vendor/mediabunny.min.mjs`는 외부 라이브러리 번들(라이선스 파일 동봉) — 직접 수정하지 않는다. `lofi/`도 이 파일을 import한다.

## 관련 도구

- **VectorCraft MCP** (`vectorcraft`): 앨범 커버·아이콘·OG 이미지·비주얼라이저 배경 등 벡터 그래픽 제작/내보내기에 사용 가능.
  읽기·쓰기 허용 경로는 `E:\Claude-Cowork` 이하이므로 이 저장소에 바로 저장할 수 있다.
