# scan/vendor — 외부 라이브러리 (직접 고치지 않는다)

[악보 만들기]를 누를 때만 내려받는다.

| 파일 | 출처 | 라이선스 |
|---|---|---|
| `basic-pitch/` | Spotify Basic Pitch 1.0.1 모델 (`@spotify/basic-pitch`) | Apache-2.0 (`basic-pitch/LICENSE`) |
| `tf-core`·`tf-converter`·`tf-backend-wasm`, `*.wasm` | TensorFlow.js 3.21.0 (Google) | Apache-2.0 |
| `abcjs-basic-min.js` | abcjs 6.7.3 | MIT (`abcjs-LICENSE.md`) |

- `sourceMappingURL` 줄만 뺐다. 세 TensorFlow.js 파일은 늘 같은 버전으로 함께 바꾼다.
- 음을 읽어 내는 규칙은 `../notes.js`에 직접 옮겨 썼다(Basic Pitch의 `toMidi.ts`와 같은 규칙).
