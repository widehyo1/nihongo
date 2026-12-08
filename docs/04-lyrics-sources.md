# 연습용 글 출처: 보컬로이드 가사 데이터베이스 조사

2026-12-08에 조사했다. 연습 글 디렉터리(`~/nihongo-texts`, [03 §4](03-implementation-plan.md#4-설정과-자료-위치))에 넣을 일본어 글의 출처로 보컬로이드 가사 데이터베이스를 찾아보았다.

조사 방법: 처음에는 githits로 VocaDB 소스 코드만 확인했다. 같은 날 실제 API를 호출하고, 나머지 사이트에 직접 접속하고, 이용약관을 읽어 보강했다(§5).

## 1. VocaDB (확인함)

- 사이트: <https://vocadb.net>
- 소스: `github:vocadb/vocadb`, 2026-12-06 커밋 `7ff93c61` 기준
- 성격: 보컬로이드 곡·앨범·아티스트 데이터베이스. 같은 소프트웨어로 UtaiteDB와 TouhouDB도 운영된다고 알려져 있다(소스에서 확인하지 않음).

### 가사 데이터 구조

`VocaDbModel/Domain/Songs/LyricsForSong.cs`와 `VocaDbModel/Mapping/Songs/LyricsForSongMap.cs`(테이블 `LyricsForSongs`)에서 확인했다.

| 필드 | 뜻 |
|---|---|
| `Value` | 가사 본문 |
| `Source`, `URL` | 출처 이름과 출처 URL |
| `TranslationType` | `Original`(원문), `Romanized`(로마자), `Translation`(번역) |
| `CultureCodes` | 언어 코드 목록 |

곡 하나에 가사가 여러 개 붙는다. 일본어 원문만 고르려면 `TranslationType == Original`이면서 언어 코드가 `ja`인 것을 고른다.

### API

| 호출 | 근거 |
|---|---|
| `GET /api/songs/lyrics/{lyricsId}` → 가사 하나 (`LyricsForSongContract`) | `VocaDbWeb/Controllers/Api/SongApiController.cs:410-423` |
| 곡 조회 API에 `fields=Lyrics`를 붙이면 곡의 가사 목록이 함께 온다 | `VocaDbModel/DataContracts/Songs/SongForApiContract.cs:70-74` |

### 로그인 필요 여부

- 가사가 나오려면 `PermissionToken.ViewLyrics` 권한이 있어야 한다. 권한이 없으면 `GetLyrics`는 404를 돌려주고, 곡 조회에서는 가사 목록이 빈 배열로 온다.
- 이 권한은 로그인하지 않은 사용자에게도 항상 주어지는 권한 목록에 들어 있다.
  - 서버: `VocaDbModel/Service/Security/LoginManager.cs:77-81`
  - 화면: `VocaDbWeb/Scripts/Models/LoginManager.ts:77-80`
- 따라서 로그인 없이 가사를 받을 수 있다. 실제 호출로도 확인했다(§5.1).

## 2. 그 밖의 출처 (2026-12-08 접속 확인, §5.2)

| 이름 | 접속 결과 | 받는 방법 |
|---|---|---|
| 初音ミク Wiki (atwiki, `w.atwiki.jp/hmiku`) | 모든 페이지가 403. 자동 접근을 막는다 | 손으로 브라우저에서 복사 |
| Vocaloid Lyrics Wiki (Fandom) | 페이지·`api.php`는 403/410/402로 막힘. **`rest.php`(MediaWiki REST API)는 200** | `GET /rest.php/v1/page/<제목>` → 위키 원문. 가사 표에 일본어 원문 열이 있다. 라이선스 CC BY-SA. 검색은 `search/title`(제목·넘겨주기 제목 앞부분, 로마자)만 쓸 수 있고 `search/page`(본문 검색)는 늘 빈 결과다. 일본어 제목으로는 찾히지 않는다 |
| 歌ネット | 403 | 자동 수집 불가. 약관 원문도 읽지 못함 |
| UtaTen | 200 | 약관: 비영리·개인 **열람**만 허용, 인쇄·복제·전재는 사전 허락 필요 |
| J-Lyric.net | 200 | 약관: 상업 목적 이용(복제 포함) 금지. 개인 복제·자동 수집에 대한 명시 조항은 없음 |

## 3. 저작권과 운용

- 가사는 저작권 자료다. 개인 연습용으로 **저장소 밖** 글 디렉터리에만 두고, 저장소나 공개 장소에 올리지 않는다(`.gitignore`에 `/texts/`가 있다).
- 받아 온 txt 첫 줄에 `# 곡명 / 작곡가`를 넣으면 앱의 제목 규칙([02 §2.1](02-nihongo-long-text-app-design.md#21-위치와-규칙))에 맞는다. 출처 URL은 기록용으로 따로 남긴다.

## 4. 후속 작업 후보

- VocaDB 곡 ID나 검색어를 받아 일본어 원문 가사를 `~/nihongo-texts/vocaloid/<곡명>.txt`로 저장하는 작은 CLI. 받는 순서는 §5.3을 따른다.
- VocaDB 가사의 괄호 읽기 `磊々落々（らいらいらくらく）`를 앱의 루비 표기 `＜＞`로 바꿔 저장한다. 그대로 두면 괄호와 읽기를 쳐야 하는 글자로 보게 된다.

## 5. 확인 결과 (2026-12-08)

### 5.1 VocaDB API 실제 호출

로그인 없이, 일반 User-Agent로 호출했다.

- `GET https://vocadb.net/api/songs?query=千本桜&songTypes=Original&fields=Lyrics&lang=Japanese` → 곡 8394(千本桜 / 黒うさP)와 가사 5개. 그중 `translationType: Original`, `cultureCodes: ["ja"]`인 것이 일본어 원문(id 3637, 출처 KKBOX)이다.
- `GET https://vocadb.net/api/songs/lyrics/3637` → 200 JSON. 필드는 `id, value, source, url, translationType, cultureCodes`. 원문 548자, 36줄.
- 응답에 rate limit 헤더는 없었다. 그래도 한 곡씩 천천히 받는다.
- 커버·리믹스 곡은 가사가 비어 있을 수 있다. 이때는 곡의 `originalVersionId`를 따라가 원곡 가사를 받는다(project-lyricova의 방식, §5.3).
- 검색 결과를 "일본어 가사가 있는 곡"으로 거르는 방법은 찾지 못했다. 옛 공식 데모의 `lyrics=Japanese`, 소스에 있는 `advancedFilters` `Lyrics` 형식 몇 가지를 쿼리 문자열로 넣어 봤지만 결과 수가 같았다(457). 곡마다 `fields=Lyrics`로 받아서 거른다.

### 5.2 나머지 사이트 접속

- 직접 접속(curl)과 웹 가져오기 도구 모두 atwiki, 歌ネット, Fandom 페이지에서 403/402를 받았다. 자동 접근을 막는 것으로 보인다. Fandom `api.php`는 410이고, `rest.php`만 200이다.
- UtaTen 약관(`utaten.com/index/agreement`): 「非営利かつ個人的な目的に限り、歌詞及びその他の管理著作物の閲覧にご利用できますが、それ以外のご利用（印刷、複製、転載、及び改変等）に関しては、各音楽著作権管理団体もしくは弊社の個別書面による事前許諾を必要とします。」
- J-Lyric.net 약관(`j-lyric.net/info/e374.html`): 상업 목적 이용(「使用、再生、複製、複写、販売、再販売など」) 금지. 개인 복제나 자동 수집 조항은 없다.
- 歌ネット는 공식 데이터 서비스(UTA-NET INFORMATION ANALYZER)로 가사 **링크 URL** 목록 CSV를 제공한다고 알려져 있다(웹 검색 결과, 확인 안 함).

### 5.3 VocaDB를 쓰는 공개 저장소 (githits)

| 저장소 | 언어 | 하는 일 | 참고할 점 |
|---|---|---|---|
| `blueset/project-lyricova` (AGPL-3.0) | TypeScript | 가사 관리 앱. VocaDB와 初音ミク Wiki를 가사 출처로 씀 | `GET /api/songs/{id}?fields=Lyrics`, 가사가 없으면 `originalVersionId`로 넘어감(`packages/api/src/controller/LyricsProvidersController.ts`). atwiki는 `#wikibody`의 `h3:contains(歌詞)` 다음 노드를 가사로 파싱 |
| `D221/vocaloid-rate` (AGPL-3.0) | Python | 보컬로이드 곡 평가 앱 | `app/vocadb.py`: 검색 + `fields=Lyrics` |
| `fixator10/Fixator10-Cogs` (MIT) | Python | Discord 봇의 VocaDB 명령 | `vocadb/vocadb.py` |
| `dhkatz/HorizonRadio` (GPL-3.0) | C# | 라디오 메타데이터 플러그인의 VocaDB 가사 제공자 | `VocaDbLyricsProvider.cs` |
| `VocaDB/vocadb` 공식 데모 | HTML/JS | `Docs/API/SongLyricsApiDemo.html` | `lyrics=Japanese` 검색 파라미터는 지금 API에서 효과가 없었다(§5.1) |

공통 순서: 검색(`/api/songs?query=…&songTypes=Original`) → 곡별 `fields=Lyrics` → `translationType == "Original"`이고 `cultureCodes`에 `ja`가 있는 가사 고르기 → 없으면 `originalVersionId`로 다시.

