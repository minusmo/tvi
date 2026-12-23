# tui-nvim

Vercel Labs의 [`tui`](https://github.com/vercel-labs/tui)로 순수 TypeScript 구현하고 `scriptc`로 단일 네이티브 바이너리까지 컴파일하는 **LazyVim 스타일 Neovim 에디터**입니다.

## 주요 기능

- **Vim 모달 편집 엔진**
  - 모드: `NORMAL`, `INSERT`, `VISUAL`, `V-LINE`, `REPLACE`, `COMMAND`, `SEARCH`
  - 모션 & 카운트: `h/j/k/l`, `w/W/b/B/e/E`, `0/^/$`, `gg/G/<N>G`, `H/M/L`, `{/}`, `%` (괄호 매칭), `f/F/t/T` + `;`/`,`, `Ctrl-d/u/f/b`, `zz/zt/zb`
  - 오퍼레이터 & 텍스트 오브젝트: `d/c/y/>/<`, `dd/cc/yy/>>/<</D/C/Y/x/X/s/S/J/~/p/P`, `diw/aw`, `ci"/a"`, `ci'/a'`, `ci(/a(`, `ci{/a{`, `ci[/a[`
  - Undo/Redo (`u` / `Ctrl-r`), `.` 반복 실행, 증분 검색 (`/`/`?`/`n`/`N`/`*`/`#`), 치환 (`:s/a/b/g`, `:%s/a/b/gi`)
- **LazyVim 스타일 UI**
  - **Dashboard**: 파일 없이 실행 시 시작 화면 (`[f]` Find Files, `[g]` Live Grep, `[e]` Explorer 등)
  - **Bufferline**: 상단 버퍼 탭바 (수정 표시 `●`, 마우스 클릭 전환, `Tab`/`gt`/`gT`)
  - **Neo-tree File Explorer** (`<Space>e` / `Ctrl-n`): 디렉터리 트리 탐색, 파일 생성(`a`), 분할 열기(`v`/`s`)
  - **Telescope Fuzzy Finder** (`<Space>ff` / `Ctrl-p`) & **Live Grep** (`<Space>fg` / `<Space>/`): 퍼지 매칭 + 우측 실시간 구문 강조 프리뷰
  - **Which-Key 팝업**: `<Space>` 입력 시 키바인딩 안내
  - **Lualine 상태바**: 모드 배지, 파일 경로, 검색 매치 수 `[i/N]`, 커서 위치 및 스크롤 비율
  - **분할 창**: `:vsp`, `:sp`, `Ctrl-w h/j/k/l/v/s/c`
  - **구문 강조 & 테마**: TS/JS, Python, Rust, Go, Lua, C/C++, Shell, JSON, Markdown · `Tokyo Night` / `Catppuccin Mocha` / `Gruvbox Dark`

## 실행 및 네이티브 빌드

```bash
# Node.js 24+로 직접 실행
node src/main.ts [files...]

# 테스트 실행 (createTestApp)
npm test

# scriptc 타입 및 네이티브 컴파일 검사
npm run check

# 단일 네이티브 바이너리 빌드 (~2MB)
npm run build
./tui-nvim [files...]
```
