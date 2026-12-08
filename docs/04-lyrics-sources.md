# 연습용 글 출처: 보컬로이드 가사 데이터베이스 조사

2026-12-08에 조사했다. 연습 글 디렉터리(`~/nihongo-texts`, [03 §4](03-implementation-plan.md#4-설정과-자료-위치))에 넣을 일본어 글의 출처로 보컬로이드 가사 데이터베이스를 찾아보았다.

조사 방법: 웹 검색은 쓰지 않았다. githits로 VocaDB 소스 코드만 확인했다.
표의 "확인" 칸은 소스나 문서로 확인했는지를 나타낸다.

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
- 따라서 코드상으로는 로그인 없이 가사를 받을 수 있다. **실제 API는 호출해 보지 않았다.**

## 2. 그 밖의 출처 (확인 안 함, 일반 지식 기준)

| 이름 | 특징 | 받는 방법 |
|---|---|---|
| 初音ミク Wiki (atwiki) | 보컬로이드 곡별 가사 페이지가 가장 많은 일본어 위키로 알려져 있다 | API가 없다. HTML을 파싱해야 한다 |
| Vocaloid Lyrics Wiki (Fandom) | 원문, 로마자, 영어 번역을 나란히 싣는다 | MediaWiki API |
| 歌ネット, UtaTen, J-Lyric 등 상용 가사 사이트 | 정식 허락을 받고 가사를 싣는 곳으로 알려져 있다 | 자동 수집은 이용약관 위반일 수 있다 |

## 3. 저작권과 운용

- 가사는 저작권 자료다. 개인 연습용으로 **저장소 밖** 글 디렉터리에만 두고, 저장소나 공개 장소에 올리지 않는다(`.gitignore`에 `/texts/`가 있다).
- 받아 온 txt 첫 줄에 `# 곡명 / 작곡가`를 넣으면 앱의 제목 규칙([02 §2.1](02-nihongo-long-text-app-design.md#21-위치와-규칙))에 맞는다. 출처 URL은 기록용으로 따로 남긴다.

## 4. 후속 작업 후보

- VocaDB 곡 ID나 검색어를 받아 일본어 원문 가사를 `~/nihongo-texts/vocaloid/<곡명>.txt`로 저장하는 작은 CLI. M2(글 디렉터리 읽기) 다음에 붙일 수 있다.
- 먼저 실제 API를 한 번 호출해서 로그인 없이 가사가 오는지 확인한다.
