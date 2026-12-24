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
  - **Neo-tree File Explorer** (`<Space>e` / `Ctrl-n`): 디렉터리 트리 탐색(`j`/`k`/`g`/`G`/카운트), 정렬(`o`+`n`/`t`/`m`/`s`/`r`/`o`, `O` 역순), 파일 생성(`a`), 분할 열기(`v`/`s`)
  - **Telescope Fuzzy Finder** (`<Space>ff` / `Ctrl-p`) & **Live Grep** (`<Space>fg` / `<Space>/`): 퍼지 매칭 + 우측 실시간 구문 강조 프리뷰
  - **Which-Key 팝업**: `<Space>` 입력 시 키바인딩 안내
  - **Lualine 상태바**: 모드 배지, 파일 경로, 검색 매치 수 `[i/N]`, 커서 위치 및 스크롤 비율
  - **분할 창**: `:vsp`, `:sp`, `Ctrl-w h/j/k/l/v/s/c`
  - **구문 강조 & 테마**: TS/JS, Python, Rust, Go, Lua, C/C++, Shell, JSON, Markdown · `Monochrome` (기본, `minusmo/nvim_new` 기반) / `Tokyo Night` / `Catppuccin Mocha` / `Gruvbox Dark`

## 설치 (알파)

> **알파 버전입니다.** 중요한 파일은 버전 관리나 백업이 있는 상태에서 편집하세요. 스왑 파일이 없어서 비정상 종료 시 저장하지 않은 내용은 복구할 수 없습니다.

[릴리즈 페이지](https://github.com/minusmo/tvi/releases)에서 macOS 14 이상, Apple Silicon용 압축 파일과 체크섬을 받으세요. Node.js는 필요 없습니다.

```bash
shasum -a 256 -c tui-nvim-<버전>-darwin-arm64.tar.gz.sha256
tar -xzf tui-nvim-<버전>-darwin-arm64.tar.gz
./tui-nvim-<버전>-darwin-arm64/tui-nvim [files...]
```

Apple 공증을 받지 않은 바이너리라서 브라우저로 내려받으면 macOS가 실행을 막습니다. 체크섬을 확인한 뒤 격리 속성을 지우세요.

```bash
xattr -d com.apple.quarantine tui-nvim-<버전>-darwin-arm64/tui-nvim
```

## 파일 저장 규칙

- 줄바꿈(LF/CRLF)과 BOM은 원본 그대로 유지합니다. 파일 끝에 줄바꿈이 없으면 Vim처럼 추가합니다.
- UTF-8이 아니거나 읽을 수 없는 파일은 읽기 전용(`[RO]`)으로 열고, `:w!`로도 덮어쓰지 않습니다.
- 연 뒤에 디스크에서 바뀐 파일은 `:w`를 거부합니다. `:w!`로 덮어쓰거나 `:e!`로 다시 읽으세요.
- `:w <파일>`은 이미 있는 파일을 덮어쓰지 않습니다(`:w! <파일>`). 이름 있는 버퍼에서는 사본만 만들고 원래 파일을 계속 편집합니다.
- 저장하지 않은 버퍼가 남아 있으면 `:q`, `:wq`, `:q!`로 종료되지 않습니다. 모두 저장은 `:wqa`, 모두 버리기는 `:qa!`입니다.

## 알려진 제한

- 검색(`/`)과 치환(`:s`)은 정규식이 아니라 글자 그대로 찾습니다. `*`/`#`도 단어 경계를 구분하지 않습니다.
- 없는 기능: Visual Block(`Ctrl-v`), 매크로, 마크, 이름 있는 레지스터, 줄 자동 넘김(`:set wrap`), LSP, 플러그인, 설정 파일.
- Neovim과 다른 동작: `di(` 같은 괄호 텍스트 오브젝트는 커서가 괄호 안에 있을 때만 동작합니다. `v$`는 줄바꿈을 선택하지 않습니다. `D`는 횟수를 무시합니다. 여는 괄호 뒤에서 Enter를 누르면 자동으로 들여씁니다.
- 분할 창은 최대 3개이고 한 방향으로만 나뉩니다.
- 파일 찾기는 1,500개, Live Grep은 256KB 이하 파일에서 200건까지 찾습니다.

## 소스에서 실행 및 빌드

```bash
npm ci

# Node.js 24+로 직접 실행
node src/main.ts [files...]

# 테스트: 파일 안전성, 유니코드, Neovim과의 동작 비교, 무작위 키 입력
npm test

# scriptc 타입 및 네이티브 컴파일 검사
npm run check

# 단일 네이티브 바이너리 빌드 (~2MB)
npm run build
./tui-nvim [files...]
```

## 릴리즈 만들기

1. `package.json`, `package-lock.json`, `src/version.ts`의 버전을 올리고 `CHANGELOG.md`를 갱신합니다.
2. `npm test && npm run check`
3. `npm run package` → `dist/`에 압축 파일과 SHA-256 체크섬이 생깁니다. 현재 컴퓨터의 플랫폼용으로만 빌드합니다.

## 라이선스

[MIT](LICENSE). 배포용 바이너리에 함께 링크되는 `tui`와 `scriptc` 런타임 등은 각자의 라이선스를 따르며, 전문은 압축 파일의 `licenses/`에 있습니다.
