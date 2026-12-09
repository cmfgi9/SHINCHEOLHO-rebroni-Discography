# daw/vendor — 외부 라이브러리 (직접 수정하지 않음)

| 파일 | 라이브러리 | 버전 | 라이선스 | 출처 |
|---|---|---|---|---|
| `lamejs.iife.js` | @breezystack/lamejs (LAME MP3 인코더의 JavaScript 이식판) | 1.2.7 | LGPL-3.0 | https://www.npmjs.com/package/@breezystack/lamejs · 원본 https://github.com/zhuker/lamejs · LAME https://lame.sourceforge.io |

- `lamejs.iife.js`는 npm 패키지의 `dist/lamejs.iife.js`를 **수정 없이** 그대로 옮긴 파일이며, `mp3-worker.js`가 별도 파일로 불러 쓴다(LGPL 조건).
- `lamejs.LICENSE.txt`는 패키지에 들어 있는 라이선스 안내 파일이다.
- 버전을 바꿀 때는 `mp3-worker.js`의 `importScripts("vendor/lamejs.iife.js?v=")` 숫자와 `export.js`의 `mp3-worker.js?v=` 숫자를 함께 올린다.
