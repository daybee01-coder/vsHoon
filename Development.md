
## 1. 추가개발2 [x]
- D:\project\vscode\DBconn
- 위 경로의 플러그인을 기본 플러그인으로 병합
- 플러그인의 커넥션 설정창이 새창으로 뜨는데 모달형태로 변경

## 2. 추가개발2 [x]
- D:\project\vscode\VSsh
- D:\project\vscode\VSearch
- 위 경로에 있는 플러그인도 동일하게 병합

## 3. 추가개발 [x]
- 윈도우 기본 파일 선택기를 사용하는데 현재 ui와 통일감있게 파일선택기 개발
- D:\project\vscode\Decom 플러그인도 기본 기능으로 병합

## 4. 추가개발 [보류]
- VSsh가 플러그인 상태로 써보니 몇가지 보안점 발생
- 터미널에서 블럭으로 드래그시 복사가 되지않고 우클릭 시 복사가됨 일반 ssh터미널과같이 드래그 또는 블럭 시 복사되고 우클릭으로 붙여넣기 되게해줘
- sftp에서 드레그앤 드랍으로 전송 시 전송 되지않는 버그 존재
- 터미널에서 로그를 tail 걸었을때 일정 라인이 넘어가면 더이상 위로 못올리는 상황 발생하여 보안

## 5. 추가개발 [x]
- vsHoon이 켜져있는동안 각 플로그인 별 모달 위치 이동시, 크기 조절 시 기억후 종료되면 리셋
- VSearch를 ctrl+shift+f로 변경(기존 검색 기능을 대체하는거임)
- 구현 범위·검증 결과·후속 코드 점검: [docs/code-review-2026-09-07.md](docs/code-review-2026-09-07.md)

## 6. 추가개발
- VSsh가 윈도우 탐색기와 드래그앤 드랍으로 파일 업/다운로드
- [x] 탐색기 → 패널: 원격 업로드와 로컬 복사. 실사용 확인 완료. (VSH-0012)
- [ ] 로컬 패널 → 탐색기: 네이티브 드래그. 구현·빌드·검사 완료, 실사용 확인 남음. (VSH-0013)
- [보류] 원격 패널 → 탐색기 직접 드래그.
  - Electron `webContents.startDrag`는 이미 존재하는 실경로(`CF_HDROP`)만 받는다. 원격 파일은
    드래그 시작 시점에 로컬에 없으므로 임시 폴더로 먼저 받아야 하고, 그 사이 사용자가 버튼을
    놓으면 드래그가 성립하지 않는다.
  - 네이티브 SFTP 클라이언트는 Windows 지연 렌더링(`IDataObject`의 `CFSTR_FILEDESCRIPTOR` +
    `CFSTR_FILECONTENTS`)으로 드롭 시점에 내려받는다. Electron은 이 경로를 노출하지 않는다.
  - 대안 후보: 단일 파일 한정 `DownloadURL` + 로컬 HTTP 서버(지연 다운로드, upstream 패치 불필요),
    또는 `IDataObject`를 구현하는 네이티브 애드온(비용 큼).
  - 우회로: 원격 → 로컬 패널로 끌어온 뒤 로컬 패널에서 탐색기로 끌어낸다.
- seam 기록: [docs/upstream-patches.md](docs/upstream-patches.md)의 VSH-0012, VSH-0013


## 7. 추가 개발 [x]
 - [x] 새 창을 누르면 콤팩트 시작 창 표시
 - [x] 프로그램 표시 이름을 `VShoon`에서 `vs Hoon`으로 변경

## 8. 기능 개선
 - 포터블과 설치 성능 차이 존재 유무
 - 로딩, 반응 미묘하게 vscode와 비교하면 느림
 - 전반적인 성능 개선 필요
 - 불필요한 동작이 있는 확인 필요
 - 개선점 바로 처리하지않고 가이드 작성 후 추후 진행할거니 가이드 파일 생성 후 작성
 - [x] 조사 및 가이드 작성: [성능 개선 가이드](docs/performance-improvement-guide.md)
 - [ ] 가이드 기반 성능 측정 및 개선 구현 (진행 중)
   - [x] 1차: SQL 초안 중복 텍스트 조회 제거 및 단위 테스트 — [작업 기록](docs/performance-improvement-01.md)
   - [x] 2차: 파일 선택창 조기 표시·요청 수명·행 리스너 정리 및 단위 테스트 — [작업 기록](docs/performance-improvement-02.md)
   - [x] 3차: VSearch 검색 범위 밖 미저장 문서 조회·전달 제거 — [작업 기록](docs/performance-improvement-03.md)
   - [x] 4차: SFTP 로컬 패널 목록의 stat 동시성 제한 및 단위 테스트 — [작업 기록](docs/performance-improvement-04.md)
   - [x] 5차: 쿼리 보관 목록의 순차 stat 제거 및 단위 테스트 — [작업 기록](docs/performance-improvement-05.md)
   - [x] 6차: JAR 작업의 데이터 보존 테스트 기준선 및 저장 결과 임시 파일 교체 — [작업 기록](docs/performance-improvement-06.md)
   - [ ] 동일 배포판 기준 A/B 측정 및 나머지 개선 후보 검증

## 8. 추가 개발

- 새창으로했을때 시작 워크벤치가 나오는데 왜 실행되는 ide는 기존 창으로 띄우고있어 ide도 새창으로 띄우게해줘
- jar 파일을 인텔리제이처럼 미리 디컴파일해서 폴더 형식처럼 자연스럽게 탐색할수있게해줘
- 재 컴파일하는기능은 유지해줘
- [x] 완료 — [작업 기록](docs/additional-development-08.md)

## 9. 추가 개발

- Decom에 대한 재정의
  1. 자바 소스 수정하지않음으로 자바로 디컴파일해서 자바 파일 생성하지않아도 됨
  2. class파일은 열람할수있어야함
  3. 별도의 동작 없이 jar파일은 폴더 열듯이 펼쳐지며 내부 파일 열람 가능해야함
  4. 내부 파일 수정(텍스트나 내부 lib파일 등)시 매니패스트가 깨지지않게해야함
  5. 내부 파일 수정 시 저장할때 다시 하나의 jar로 만들어져야함
  6. 기존 파일은 별도의 경로에 백업되야함
  7. jar파일은 메인 편집 화면으로 열리는게 아님
- [x] 완료 — [작업 기록](docs/additional-development-09.md)

## 10. 추가 개발

- [x] JAR를 워크스페이스에 마운트하지 않고 IntelliJ처럼 기본 Explorer의 파일 노드 아래에서 바로 펼쳐 보기
- [x] 완료 — [작업 기록](docs/additional-development-10.md)

## 11. DeCom 고도화
1. Jar를 폴더처럼 여는 것 — Virtual File System (VFS)

IntelliJ 플랫폼은 실제 OS 파일시스템 위에 자체 추상화 계층인 VFS(Virtual File System) 를 두고 있어요. 에디터, 프로젝트 트리, 인덱서 등 플랫폼 내부 로직은 전부 이 VFS를 통해서만 파일에 접근하고, 실제 디스크 I/O는 몰라도 돼요.

VirtualFileSystem은 여러 구현체를 가질 수 있는데, 그중 JarFileSystem (요즘은 ArchiveFileSystem을 상속) 이 있어요.
일반 파일은 file:// 프로토콜의 LocalFileSystem을 쓰지만, jar 안의 엔트리는 jar://some.jar!/com/foo/Bar.class 같은 형태의 URL로 표현돼요. !/ 뒤가 jar 내부 경로죠.
JarFileSystem은 내부적으로 java의 java.util.zip.ZipFile / JarFile을 이용해서 jar의 central directory(엔트리 목록)를 읽고, 이를 트리 구조의 VirtualFile 객체들로 매핑해요. 즉 압축을 풀어서 임시 디렉토리에 물리적으로 전개하는 게 아니라, zip 인덱스만 메모리에 캐싱해서 가상의 디렉토리 트리처럼 보여주는 것이에요.
프로젝트 트리(ProjectView)나 파일 선택 다이얼로그는 VirtualFile이 진짜 로컬 파일인지 jar 엔트리인지 신경 안 쓰고 동일한 API(getChildren(), getParent(), getInputStream() 등)로 다루기 때문에 사용자 입장에서는 폴더처럼 자연스럽게 느껴지는 거예요.
2. .class 파일을 "로딩 없이" 여는 것 — 디컴파일러 통합

여기서 "로딩 없이"라고 하신 게 아마 클래스로더를 통해 실제로 JVM에 로드하는 과정 없이 바로 소스처럼 보여준다는 뜻일 텐데, 이것도 별도 메커니즘이에요.

.class 파일을 열면 IntelliJ는 바이트코드를 파싱해서 디컴파일러(기본적으로 FernFlower, JetBrains가 관리하는 fork) 를 통해 즉석에서 Java 소스 형태로 재구성해요.
이건 FileEditorProvider/FileType 확장 메커니즘 덕분에 가능해요. IntelliJ는 파일 확장자·시그니처(.class 매직 넘버 CAFEBABE)를 보고 어떤 에디터로 열지 결정하는데, .class용 에디터 프로바이더가 "바이트코드 → PSI(Program Structure Interface) 트리 → 디컴파일된 텍스트" 파이프라인을 돌려요.
만약 해당 jar에 대응하는 sources jar(-sources.jar)가 있으면 그걸 우선 매핑해서 진짜 원본 소스를 보여주고, 없으면 디컴파일 결과를 보여줘요. 이 자동 매칭도 JarFileSystem 상의 경로 규칙과 라이브러리 설정(OrderRootType.SOURCES)을 이용해서 이뤄져요.
이렇게 만들어진 디컴파일 텍스트도 PSI로 파싱되기 때문에, 실제 소스 파일처럼 문법 하이라이팅, 네비게이션(Go to Declaration), Find Usages까지 다 동작하는 거고요.
정리하면
기능	핵심 구조
jar를 폴더처럼 탐색	VFS 추상화 + JarFileSystem(zip 인덱스만 파싱, 가상 트리 구성)
class 파일을 소스처럼 열람	FileType/EditorProvider 확장 + 바이트코드 디컴파일러(FernFlower) + PSI 통합

즉, "물리적으로 압축을 풀지 않고 가상 파일시스템으로 흉내내는 것"과 "바이트코드를 실행 가능한 형태로 로드하는 게 아니라 정적으로 파싱해 소스처럼 재구성하는 것", 이 두 축이 결합돼서 자연스러운 경험을 만들어내는 거예요.

- [x] JAR 전체를 풀지 않는 읽기 전용 VFS 탐색 구현
- [x] 중첩 JAR 지연 탐색과 `.class` 선택 디컴파일 구현
- [x] 편집·JAR 재생성·백업 기능 비활성화
- [x] 완료 — [작업 기록](docs/additional-development-11.md)


## 12. DeCom 고도화2
- 라인수 표시
- class파일 내에서 연결된 함수 찾아가기
- jar 내 class 파일 열릴때 디컴파일하는게 아니고 미리 디컴파일해서 캐싱하기
- jar 내 class파일도 캐싱되기에 검색결과에 포함되게
- [x] 구현 가이드 작성: [DeCom 고도화2 구현 가이드](docs/decom-enhancement-02-guide.md)
- [x] A단계: 읽기 전용 소스 문서와 줄 번호
- [x] B단계: 영속 캐시와 백그라운드 사전 디컴파일
- [x] C단계: VSearch 연동과 검색 위치 이동
- [x] D단계: 클래스·메서드 분석과 선언 이동
- [x] 완료 — [작업 기록](docs/additional-development-12.md)
- [x] 후속: 클래스 열기 지연 개선(캐시 적중 빠른 경로, 사용자 요청 선점, 내부 클래스 문서 통합)
- [x] 후속: 새 창 성능 개선 — 클래스마다 CFR를 실행하지 않고 JAR당 한 번 일괄 실행, 완료 마커 재사용,
  재시작 캐시 검증의 전체 JAR 해시 제거. [측정과 구현 기록](docs/additional-development-12.md)
- [x] 후속: 선언 이동 심볼 인덱스 — JAR별 타입 인덱스로 후보 소스만 읽기(1,000 클래스 기준 856ms → 2.5ms).
  [측정과 구현 기록](docs/additional-development-12.md)
- [x] 후속: 디컴파일 작업 시간 제한 — 멈춘 클래스 작업은 큐를 풀고, 아무것도 쓰지 않는 JAR 일괄 실행은
  중단하며 다시 시도하지 않음(`vshoon.decom.decompileTimeoutSec`, 기본 120초)
- [x] 실제 패키지에서 새 창·JAR 펼치기·첫 클래스 열기 체감 재확인

## 13. VSsh 고도화

- [x] vs Hoon 창을 닫으면 창·터미널 세션을 기억하지 않고 종료(SSH·WSL 터미널별 `isTransient` 적용)
- [x] 연결하지 않았을 때 SFTP 패널 숨김
- [x] 서버 파일 열기 시 임시 영역으로 다운로드한 뒤 편집기로 표시
- [x] 편집기를 닫으면 변경 사항과 서버 충돌을 확인한 뒤 업로드 여부 처리
- [x] 편집기로 열 수 없는 파일은 vs Hoon 뷰어·기본 앱·다른 앱 중 선택
- [x] 로컬 패널의 현재 영역을 운영체제 파일 탐색기로 열기
- [x] 활성 SSH/WSL 터미널에서 `cd`로 경로가 바뀌면 SFTP 원격 패널 자동 추적
- [x] 완료 — [작업 기록](docs/additional-development-13.md)

- [x] vs Hoon 창을 닫으면 창·터미널 세션을 기억하지 않고 종료 => 적용되지않음

## 14. 배포·검색 보완

- [x] 포터블 폴더를 옮긴 뒤 작업 표시줄 아이콘이 사라지는 문제 — 시작 메뉴 바로 가기를 새 경로와
  AppUserModelID로 다시 등록(`npm run portable:register -- -PortablePath '<포터블 폴더>'`)
- [x] VSearch 입력 즉시 검색 — 파일 목록·내용 캐시, 이전 검색 즉시 중단, 이어 쓰는 검색어는 직전 결과 안에서 검색
- [x] VSearch JAR 내부 검색 비활성화

## 15. VSsh 고도화
- vs hoon이 열고있는 폴더 탐색기에서 우클릭해서 wsl/ssh로 업로드 기능 추가
- VSsh에서 로컬 탐색기 영역에 vs hoon이 열고있는 탐색기로 이동 기능 추가
- 로컬, 원격 탐색기 컬럼 길이 조절 가능
- 

## 15. VSsh 오류
- [x] sftp 로컬 패널과 원격 패널 간 이동 간섭 — 요청하지 않은 동기 탐색 기능 제거
- [x] 수정 후 해당 확장팩 D:\vs Hoon에 반영

## 16. Spring 실행·디버그 (vshoon-spring)
- IntelliJ/Eclipse처럼 Spring 앱을 버튼으로 실행·디버그·정지·재시작. `launch.json` 직접 편집 불필요
- 디버거는 직접 만들지 않고 `redhat.java` + `vscjava.vscode-java-debug` 위에 얹는다
- [x] Maven `pom.xml` 탐지 — Spring Boot(`@SpringBootApplication` main 클래스)와 레거시 WAR(jetty/tomcat7 Maven 플러그인) 구분
- [x] Spring Boot: main 클래스 직접 실행(Run = noDebug, Debug = java launch)
- [x] 레거시 Spring: `mvn jetty:run`/`tomcat7:run` + JDWP(`MAVEN_OPTS`)로 띄우고 디버거 자동 연결
- [x] 서버 플러그인 없는 WAR도 자동 탐지 — Jetty 전체 좌표 골로 pom.xml 수정 없이 실행(javax → Jetty 9.4, jakarta → Jetty 12)
- [x] 탐색기 하단 Spring 실행 뷰 — 실행 구성 목록, 실행 상태, 실행/디버그/정지/재시작/편집 버튼
- [x] 상태 표시줄 실행 구성 선택 + 실행/디버그, `@SpringBootApplication` 옆 CodeLens
- [x] 실행 구성 편집 모달(프로파일, VM 옵션, 인자, 환경변수, 포트, JAVA_HOME, Maven 골)
- [x] 실행 구성은 워크스페이스 폴더의 `.vscode/vshoon-spring.json`에 저장
- [x] 구현·컴파일·단위 테스트 완료 — [작업 기록](docs/additional-development-16.md)
- [ ] 실제 vs Hoon에서 실사용 확인

## 17. caveman 설치하여 claude code, codex 연결
 - https://github.com/juliusbrussee/caveman#install 참고

## 18.vs hoon 고도화
 - 메인 화면 구역 파일, ssh, sql 편집기 탭을 그룹 지어 전환기능 추가
 - 현재 메인 편집기에 다 모여있고 열린순서대로 나오기에 많은 파일이 열리면 찾기 힘듬
 - 버튼 형식으로 추가하여 드랍메뉴 넣고 메인, ssh, sql으로 구분 선택 시 해당 편집기만 탭에 표시하고 나머지는 감춤
 - [x] 편집기 제목 도구 모음에 필터 버튼(드롭다운: 모든 편집기 / 메인 편집기 / SSH 터미널 / SQL 편집기), 명령 팔레트 `편집기 탭: …`
 - [x] 선택한 그룹의 탭만 표시, 나머지는 닫지 않고 숨김. 다른 그룹 편집기를 열면 필터가 그 그룹으로 전환
 - [x] 개발 빌드에서 확인 — 드롭다운 선택·명령 팔레트 전환, 탐색기에서 다른 그룹 파일을 열면 필터가 따라감
 - [x] 코어 seam VSH-0017, 타입 검사·단위 테스트·계층 검사 통과 — [패치 장부](docs/upstream-patches.md#vsh-0017--편집기-탭-그룹-필터)
 - [x] 실제 vs Hoon에서 실사용 확인


 ## 19.vs hoon 고도화
 - 좌측 패널 선택시 ssh선택 시 ssh, sftp 패널 노출, 파탐색기 선택 시 탐색기에서 편집기, 디비 선택 시 sql 만 노출되게 변경
 - 하단 패널에서 sftp 패널 사라지는 버그 존재
 - 탐색기 탭에서 파일 우클릭 하여 활성화되어있는 sftp로 파일 업로드 메뉴 추가
 - 탐색기 탭에서 폴더 우클릭 메뉴에 활성화 되어있는 sftp 로컬 패널 위치를 해당 폴더 위치로 이동하는 메뉴 추가
 - ssh 패널에서 ssh 탭 우클릭하여 재접속 메뉴 추가
 - ssh 패널 메인 화면에서 vi 열어서 볼때 드래그 블럭 시 바로 복사 기능 추가(있다고하면 현재 안되고있으니 확인 필요)
 - [x] 사이드바 선택 연동 — 탐색기 → 메인 편집기, VSsh → SSH 터미널 + 하단 SFTP 패널, Database → SQL 편집기 (VSH-0017 확장)
 - [x] SFTP 패널 사라짐 — VSsh 외 터미널(PowerShell, Claude Code 등)로 전환하면 `vssh.connected`가 꺼지던 문제 수정
 - [x] 탐색기 파일 우클릭 **SFTP로 업로드**, 폴더 우클릭 **SFTP 로컬 패널에서 열기**
 - [x] SSH 탭 우클릭 **SSH 다시 연결** — 탭과 화면 기록은 그대로 두고 새 연결로 셸만 다시 연다
 - [x] vi 드래그 복사 — vim이 켜는 마우스 보고 모드를 걸러 드래그가 항상 선택·복사되게 함. 설정 `vssh.terminal.mouseReporting`으로 되돌릴 수 있음
 - [x] 구현·단위 테스트·타입 검사 완료 — [작업 기록](docs/additional-development-19.md)
 - [x] 실제 vs Hoon에서 SSH 서버로 실사용 확인

 ## 20.vs hoon 고도화
 java 소스 내에서 함수 ctrl+클릭으로 점프 안되는 현상
 실시간검색이 느린현상, 사전 캐싱으로 인덱싱 진행 필요, 새롭게 추가되는 파일이나 수정된 파일은 검색 시마다 인덱싱 필요
 - [x] Java 소스 Ctrl+클릭/F12 선언 이동과 소스 인덱스 추가, 같은 파일 이동 즉시 처리
 - [x] 검색창을 열기 전 사전 캐싱, 검색창을 닫아도 인덱스 유지
 - [x] 검색마다 파일 목록·메타데이터 확인, 신규·수정·삭제 파일과 미저장 내용 반영
 - [x] 워크스페이스 변경 시 Java 인덱스 재구성과 후보 파일 읽기 동시 실행 제한
 - [x] 개발 빌드·린트(오류 0)·Java/JAR 48개·검색 17개 테스트 및 Windows 데스크톱 검증 통과
 - 구현 및 검증 기록: [작업 기록](docs/additional-development-20.md)
 - [ ] 사용자 프로젝트에서 물리적인 Ctrl+클릭과 검색 체감 확인


 - [x] 검색창을 열기 전 사전 캐싱, 검색창을 닫아도 인덱스 유지
 => 1. 프로젝트 오픈시 인덱싱 검색창 오픈시하면너무 느림
    2. 인덱싱된 캐시는 해당 프로젝트폴더 내 저장하여 재활용
    3. 해당 프로젝트 내 수정 데이터생성시 즉시 변경
 - [x] Java 소스 Ctrl+클릭/F12 선언 이동과 소스 인덱스 추가, 같은 파일 이동 즉시 처리
 => 동작하지않음

추가
 검색창 오픈 시 배경 검게 처리하는거 제거
 검색창 윈도우 화면 밖으로 이동할수있게 변경

 - [x] 후속: 프로젝트를 열면 타이머 없이 즉시 인덱싱, `.vshoon/cache/vsearch-v1`에 저장해 다음 세션에서 재사용
 - [x] 후속: 파일 생성·수정·저장 알림을 100ms 단위로 반영하고 삭제 시 프로젝트 캐시에서도 제거
 - [x] 후속: 설치된 Java 서버가 시작되지 않아도 내장 선언 이동 유지, Spring 어노테이션과 뒤에 선언된 필드 처리
 - [x] 후속: 실제 renderer Ctrl+클릭/F12 이동과 변경 반영 검증 통과
 - [x] 후속: VSearch를 별도 데스크톱 창으로 열어 검은 모달 배경 제거, IDE 경계 밖 이동 검증 통과


## 21. vs hoon 고도화
- [x] VSsh SFTP 패널에서 `F5`로 로컬·원격 목록을 새로고침한다.
- [x] 파일이나 폴더를 선택하고 `F2`를 누르면 목록 안에서 이름을 바꿀 수 있다. `Enter`로 적용하고 `Esc`로 취소한다.
- [x] SSH·WSL 연결 시 기본 사이드바를 유지한다. `vssh.closeSidebarOnConnect`를 켜면 연결 시 사이드바를 접는다.
- [x] 새 창의 프로젝트 선택기는 호출한 창의 모니터에서 열린다. 프로젝트 선택기에서 여는 Workbench도 선택기가 위치한 모니터를 사용한다.
- [x] 쿼리 결과에서 `Ctrl+A`를 누르면 기존 결과 뒤에 남은 행을 끝까지 이어서 불러온 뒤 전체를 선택한다. 스크롤 자동 조회의 누적 상한은 이 요청에 적용하지 않는다.
- [x] 쿼리 결과의 열 머리글 경계를 드래그해서 너비를 조절할 수 있다. 더블클릭하면 내용에 맞춘 너비로 돌아간다.

- [x] SFTP 로컬·원격 목록의 열 머리글 경계를 드래그해서 너비를 각각 조절한다. 더블클릭하면 기본 너비로 돌아간다.
- [x] 쿼리 결과 그리드에서 스크롤의 70% 지점에 도달하면 다음 묶음을 마지막 행 뒤에 붙인다. 행 제한 설정은 한 번에 가져오는 묶음 크기로 유지한다.
- [x] 쿼리 결과에 복사 구분자 선택을 추가한다. 탭(기본값), 쉼표, 세미콜론, 세로줄을 지원한다.

Windows 개발 빌드에서 SFTP 키 입력과 로컬 파일 이름 변경, 쿼리 결과 선택·열 조절, 보조 모니터의 새 창과 프로젝트 선택기에서 연 Workbench 배치를 확인했다. 관련 단위 테스트 421개와 린트·계층·오프라인 동기화 검사가 통과했다.

추가 변경은 Windows 개발 빌드에서 SFTP 열 너비 조절과 결과 전체 선택·구분자 복사를 검증했다. VSsh와 DBConn 단위 테스트 365개 및 오프라인 동기화 검사가 통과했다.

쿼리 이어 조회는 Windows 개발 빌드에서 테스트 데이터 4,123행으로 검증했다. 스크롤 69%에서 대기, 71%에서 이어 조회, 자동 조회 도중 `Ctrl+A`를 눌렀을 때 중복 요청 없이 남은 행 전체를 선택하는 동작이 통과했다.

## 22. vs hoon 고도화
- [x] SFTP에서 파일·폴더를 같은 패널의 대상 폴더 또는 `..` 행으로 드래그해 이동
- [x] SFTP에서 `Delete` 키와 우클릭 메뉴로 삭제, 우클릭 메뉴로 폴더에 복사·이동
- [x] SFTP 작업 종료 후 목록 자동 새로고침
- [x] DBConn에서 선택한 스키마 객체 이름 전체 복사 및 우클릭으로 일괄 삭제
- [Windows 빌드 및 사용 가이드](docs/additional-development-22.md)

## 23. vs hoon 고도화
- 신규 확장 프로그램 VSMM 개발
 1. 노션 같이 사용할수있는 메모 확장플러그인 개발하여 탑재
 2. 작성된메모는 사용자가 지정한 기본 폴더에 모두 저장
 3. 최초 폴더 지정이없으면 폴더 지정 후 사용 가능
 4. D:\project\HAMAa 에 웹 블러그 기능과 연동 가능성을 염두하여 호환되게 개발

- [x] VSMM 내장 확장, 로컬 Markdown 메모와 블록 편집, HAMAa 블로그 초안 JSON 복사
- [VSMM 사용 가이드](extensions/vshoon-vsmm/README.md)

Windows 개발 빌드에서 첫 폴더 선택, 메모 생성과 블록 추가, 저장 후 다시 열기, 이름 검색, HAMAa 초안 복사를 확인했다. VSMM 단위 테스트 7개와 린트, 오프라인 동기화 검사도 통과했다.

- [x] VSMM 편집기를 BlockNote로 교체하고 활동 표시줄 아이콘 단순화
- [x] 왼쪽 탐색기에서 중첩 폴더와 문서 생성·이름 변경·이동 지원
- [x] 기존 Markdown 메모 호환, 새 BlockNote 원본 저장, Markdown 및 HAMAa 초안 복사 지원

Windows 개발 빌드에서 BlockNote 전환을 검증했다. 탐색기와 편집기가 Workbench에서 전달한 메시지를 수신하도록 수정한 뒤 첫 폴더 선택, 중첩 폴더 생성, 메뉴와 `F2` 이름 변경, 폴더로 끌어 놓기, 저장 후 다시 열기, 기존 Markdown 호환과 HAMAa 초안 복사를 확인했다. 웹뷰 빌드와 타입 검사, VSMM 단위 테스트 7개, 린트가 통과했다.
## 24. vs hoon 고도화
- [x] VSMM 메모 삭제 기능 추가 (우클릭·`Delete` 키·하위 메모 일괄 휴지통 이동 확인)
- [x] 기본적인 키보드 맵핑 키 적용 (사이드바 탐색·생성·이름 변경·삭제·잘라내기/이동·검색·새로고침 및 편집기 단축키)
- [x] 새 메모·하위 메모 시 디폴트 명 `{YYYYMMDD}_{HHmmss}.md` 으로 표시 (중복 시 자동 번호 부여)
- [x] 버그 수정: 인라인 이름 입력 후 포커스 아웃(blur) 시 자동 확정 (빈 값·변경 없음·`Esc` 취소 구분)
- [x] 섹터 구분: `즐겨찾기` / `기본 메모` 두 영역 구성 및 드래그·키보드·더블클릭 초기화 가능한 크기 조절 구분선
- [x] 폴더 기능 삭제 (기존 하위 폴더의 메모 파일은 유지·표시)
- [x] 노션과 같이 메모 하위에 메모를 무한 중첩할 수 있는 계층형 구조 구현 (`.vsmm-meta.json` 기반, `+` 버튼·우클릭·드래그 앤 드롭·`Ctrl+X`/`Ctrl+V`)
- [x] 노션 사이드바 스타일의 미니멀 아이콘 및 UI 다듬기 (검색창·라운드 행·인라인 액션·활동 표시줄 아이콘)
- [x] 상단에 `새 노트` 버튼 생성
- [x] 우클릭 메뉴 및 행 액션에서 `즐겨찾기에 고정` / `즐겨찾기 해제` 기능 추가
- [x] 노트 하이퍼링크 첨부 기능 구현 (`/` 슬래시 메뉴 **노트 링크**, `Ctrl+Shift+L`, 편집기 상단 링크 버튼, 사이드바 우클릭 **노트 링크 복사**, 클릭 시 대상 메모 이동·이름 변경 후에도 UID 유지)
- [x] 상단 `새 노트` 버튼 하위에 `템플릿 변환` 버튼 추가
- [x] `템플릿 변환` 클릭 시 전용 변환 페이지 열기 (`HTML ↔ MD`, `HTML ↔ Text`, `Text ↔ MD`, `Text ↔ 유니코드`, `Text ↔ JSON 객체` 실시간 변환, 방향 전환, 코드/미리보기, 결과 복사, 새 노트로 저장)


## 25. vs hoon 고도화
- [x] 윈도우 하단 실행 아이콘 우클릭 시 기본 영문 `New Window`(`-n`) 항목 제거 (VSH-0020)
- [x] 작업 표시줄 `작업` 메뉴에 **새 창**(`--start-window`, 프로젝트 선택 화면)과 **새 빈 창**(`--new-window --disable-start-window`, 빈 Workbench 창) 항목 등록 (VSH-0002, VSH-0020)
- [x] 포터블 모드(`data/` 존재)에서도 최근 기록 흔적은 남기지 않고 정적 `작업` 점프 목록을 갱신하도록 수정 (고정된 바로가기의 하단 `vs Hoon` 라벨은 Windows 셸 제약으로 변경 불가하므로 `새 빈 창`을 `작업` 항목으로 제공)

## 26. vs hoon 고도화
- [x] 사이드 탭 선택 시 편집기 탭 그룹 필터에 VSMM 추가 (`VSMM 메모` 필터·명령·사이드바 연동, `vshoon.vsmm.*` 및 `.vsmm`/`.vsmm.md` 자동 분류)
- [x] VSMM 정렬 기능 추가 (이름순[숫자→영어→한글 순], 생성일자, 수정일자, 오름차순/내림차순 전환 및 상태 유지)
- [x] VSMM 영문 UI 한글 번역 완비 (내장 확장 언어 팩 `i18n/ko/extensions/vshoon.vshoon-vsmm.i18n.json` 추가 및 `sync:i18n` 반영 — `새 노트`, `즐겨찾기`, `기본 메모`, `템플릿 변환`, `정렬` 등 100% 한글화)
- [x] 메모 리스트 빈 공간 더블 클릭 시 새 메모 생성
- [x] 메모 다중 선택 지원 (`Ctrl+클릭`, `Shift+클릭`, `Shift+방향키`, `Ctrl+A`, 다중 선택 도구 모음 및 일괄 복제·삭제·드래그/붙여넣기 이동·즐겨찾기)
- [x] 메모 선택 후 키보드 단축키 동기화 (`Ctrl+C` 복사, `Ctrl+X` 잘라내기, `Ctrl+V` 복제/이동 붙여넣기, `Ctrl+Shift+V` 최상위 붙여넣기, `Ctrl+D` 복제, `Ctrl+A` 전체 선택, `Delete` 일괄 삭제, `F2` 이름 바꾸기, `Esc` 취소)
- [x] 메모 행의 인라인 아이콘을 즐겨찾기(`★`)와 `⋮`(더보기 메뉴)로 단순화하고 나머지 동작(하위 메모 추가·이름 바꾸기·복제·복사·잘라내기·붙여넣기·노트 링크 복사·Markdown 복사·삭제)을 `⋮` 메뉴 안으로 이동
- [x] HAMAa 연동 메뉴(`HAMAa 블로그 초안으로 복사`) 및 관련 명령 제거

## 27. vs hoon 고도화
- [x] VSMM Markdown(`.md`/`.vsmm`) 기본 형식을 유지하면서 일반 텍스트(`.txt`) 형식 저장·인식·기본 텍스트 편집기(기본 뷰어) 열람 지원 (인라인 `MD`/`TXT` 전환·`.txt` 확장자 입력·`새 텍스트 노트`/`하위 텍스트 메모` 명령·템플릿 변환 텍스트 저장·VSMM 편집기 탭 그룹 분류 연동·한글 번역 완비)
- [x] 작업 표시줄 `[새 창]`(`--start-window`) 실행 시 현재 적용된 Workbench 테마 유지 (열린 Workbench 창의 실시간 테마 클래스 및 전체 `--vscode-*` 색상 팔레트 캡처·영속화, `windowSplash` 누락 시 `workbench.colorTheme` 기반 추론, Windows 제목 표시줄 오버레이 및 첫 페인트 전 CSS 선주입으로 블랙 화면·깜빡임 방지)
- [x] VSsh SSH/WSL 편집기 터미널에서 포커스 아웃(다른 편집기·패널 클릭 또는 다른 앱으로 창 전환) 시 현재 키보드 한/영 IME 상태를 기억하고, 포커스 아웃 중 한/영이 바뀌어도 해당 터미널로 포커스가 돌아오면 기존 한/영 상태로 자동 복원 (Windows `imm32.lib`/`user32.lib` 인프로세스 C++ N-API 네이티브 애드온 `vshoon_win_ime.node`, 외부 셸·자식 프로세스 미생성, 설정 `vssh.terminal.rememberImeState` 제공, VSH-0021)

## 28. vs hoon 버그 패치
- [x] VSMM 메모 이름 변경(인라인 이름 변경 및 H1 제목 자동 동기화) 시 하위 메모가 상단으로 이동하던 문제 수정 (`metaQueue` 안에서 리네임 전 상태로 reconcile 후 원자적으로 `renameNoteInMeta` 반영, Windows 대소문자 변경 허용, `reveal` 조상 펼침 유지)
- [x] MD 문서(`.vsmm`/`.vsmm.md`/`.md`) ↔ TXT 문서(`.txt`) 포맷 변경 지원 (인라인 이름 변경 `MD`/`TXT` 토글 및 `.txt`/`.md` 확장자 입력, `⋮`·우클릭·에디터 타이틀 메뉴의 원클릭 변환, BlockNote/Markdown ↔ 평문 내용 변환과 열린 편집기 탭 자동 전환, 계층·UID·즐겨찾기 보존)
- [x] MD 문서 뷰어(BlockNote)에서 복사/잘라내기 시 클립보드 `text/plain`에 Markdown 문법 대신 시각적 형태(줄바꿈·불릿·번호·체크리스트·중첩 들여쓰기·코드·표 탭 구분)를 유지한 일반 텍스트가 복사되도록 수정 (BlockNote 내부 서식 붙여넣기용 `blocknote/html`·`text/html`은 유지)
- [x] VSMM 메모 첫 줄 제목(Heading) 크기 변경 불가 수정 (`ensureLeadingHeading`·`extractHeadingTitle`·`ensureHeadingTitle`·`replaceHeadingTitle`에서 H1 고정을 해제해 H1~H6 및 토글 제목 전환 허용, 재열람·사이드바 이름 변경·파일명 자동 동기화 시 선택한 제목 레벨 유지)
- [x] VSMM `.txt` 모드에서 클릭을 유지하지 않고도 `F2`로 이름 변경 가능하도록 수정 (사이드바 단일 클릭 시 `preserveFocus: true`로 열어 포커스 유지·더블클릭/Enter로 편집기 포커스, 활성 VSMM `.txt` 편집기에서도 `vshoon.vsmm.activeTextNote` 컨텍스트로 `F2` 이름 바꾸기·명령 팔레트·에디터 타이틀 동작 지원)

- [x] 서로 다른 뎁스·부모에서 동일한 메모 이름 허용 — 디스크 파일명 앞에 고유 접두사(`vsmm_<8-hex>__`)를 부여하고 동일 부모·포맷 내에서만 중복 검사 수행, 사이드바·편집기 탭·창 제목·빠른 열기·Breadcrumbs 등 도구 내 모든 표시 영역에서는 접두사를 제거해 순수 메모 이름만 표시 (기존 접두사 없는 메모 호환 유지, VSH-0022)

## 29. vs hoon 고도화
- [x] VSMM 템플릿 변환 기존 패널 재사용 — 이미 열린 `ConverterView` 패널이 있으면 새 패널을 만들지 않고 기존 패널을 활성화(`reveal`)하고 최신 폴더 상태를 동기화
- [x] VSMM 사이드탭 활성화 시 상단 편집기 탭 막대 숨김 — `VShoonEditorTabFilter.hidesTabBar`와 `MultiEditorTabsControl.visible`/`relayout()` 연동(VSH-0017 확장)으로 상단 탭 높이 0px 숨김, 탐색기·VSsh·DBConn·기타 사이드바 또는 비-VSMM 편집기 열기 시 즉시 복원
- [x] VSMM 메모 새로 만들기 최하단에서 생성 — 루트 새 메모 및 하위 새 메모 인라인 입력 행을 목록 최상단에서 최하단으로 이동하고 입력·오류 영역 자동 스크롤
- [x] VSMM 우클릭 메뉴를 좌측 숨김(`⋮`) 메뉴와 동일하게 통합 — 행 우클릭 시 기본 컨텍스트 메뉴를 막고 `openRowMoreMenu` 팝오버(즐겨찾기 고정/해제, 하위 메모, 이름 변경, 포맷 변환, 복제/복사/잘라내기/붙여넣기, 링크·본문 복사, 삭제)를 커서 위치에 표시, 빈 공간 우클릭도 동일 스타일 팝오버 제공
- [x] vs Hoon 새 창 오픈 지연 원인 분석 및 최적화 (기존 동작·upstream 코어 무침해):
  - 원인 분석: (1) 반복 `새 창` 호출마다 시작 창 `BrowserWindow`를 파괴·재생성(신규 Chromium 렌더러 기동 ~381ms), (2) `BrowserWindow` 생성 전 활성 Workbench에 `executeJavaScript`로 라이브 테마를 동기 대기(최대 400ms 블로킹), (3) 렌더러 부팅 후 `configuration` → `projects` 직렬 IPC 2왕복, (4) Workbench 전환 시 50ms `setInterval` 폴링.
  - 개선: 캐시/스플래시 테마 0ms 동기 적용 + 백그라운드 라이브 테마 비동기 갱신(동일 테마 시 CSS·오버레이 재적용 생략), `AfterWindowOpen` 이후 최근 프로젝트 병렬 프리패치 및 `configuration` 단일 IPC 통합, Workbench 실행 중 시작 창 웜 재사용(`parked`, 마지막 창 닫힘·종료 시 즉시 파괴), `ICodeWindow.onDidSignalReady`/`onDidDestroy` 이벤트 기반 전환.
  - 검증: Windows 개발 빌드 실측 `Ctrl+Shift+N` 시작 창 표시 **381ms → 15~29ms**, 마지막 Workbench 종료 시 `exitCode 0` 정상 종료, `npm run smoke:start-window`·`npm test`(71건)·`npm run test:vsmm`(30건)·`npm run lint`·`npm run layers`·`npm run build`·`npm run sync:check -- --offline` 통과.

## 30. vs hoon 고도화
- 새창에서 폴더 선택하고 열리는데까지 시간이 걸리는지 하얀화면에서 길면 5초정도 대기하고있어 먼가 캐싱하느라고 느린거같은데 화면은 열어주고 캐싱은 백그라운드에서 하게 진행
- 위 사항이 캐싱이안되면 다른방법 찾기
- [x] 원인 분석 및 개선 구현:
  - 원인 분석: (1) 시작 창에서 폴더 선택 즉시 시작 창을 숨기고 새 Workbench `BrowserWindow`를 `show: true`로 바로 표시해 `workbench.desktop.main.js` 로드·서비스 초기화·레이아웃 완성 전까지 빈/하얀 창이 그대로 노출됨, (2) `vshoon-vsearch`와 `vshoon-decom`이 `activationEvents: ["*"]`로 부팅 즉시 활성화되어 `findFiles` 전체 스캔과 `searchWorker` `setImmediate` 디스크 캐싱·Java/JAR 프리로드가 초기 화면 및 확장 호스트 부팅과 경합(`Eager extensions activated` 지연 유발), `vshoon-spring`도 활성화 직후 비제한 병렬 파일 읽기로 자동 탐지 수행.
  - 하얀 화면 제거 (`VSH-0015` 확장): 시작 창에서 여는 새 Workbench 창에 `vshoonDeferShow`를 적용해 `show: false`·`backgroundThrottling: false` 상태로 백그라운드 초기화하고, Workbench 레이아웃 준비(`setReady()`) 시점에 스로틀링을 복구하며 한 번에 표시·포커스한 직후 시작 창을 주차/정리(6초 안전 타임아웃·오류/`focus()` 즉시 표시 포함). 시작 창은 클릭 즉시 `{0} 여는 중...`/`창 여는 중...` 로딩 피드백을 표시하고 중복 클릭을 방지.
  - 부팅 캐싱·인덱싱 백그라운드 분리: `vshoon-vsearch`와 `vshoon-decom`의 `activationEvents`를 `*` → `onStartupFinished`로 전환. `vshoon-vsearch`는 활성화 후 1.5초 유휴 지연 뒤 백그라운드 인덱싱을 시작(검색창 열기·검색 실행 시 즉시 선점)하고 `searchWorker` 예열 슬라이스 사이에 16ms 양보 추가. `vshoon-decom`은 Java 프리로드를 2초 유휴 지연·8개 배치 양보로 분리(Ctrl+클릭/F12 요청 시 즉시 선점)하고 Java 소스가 없는 프로젝트의 JAR 선제 스캔을 생략. `vshoon-spring`은 비대화형 자동 탐지를 1.5초 지연하고 파일 읽기 동시성을 8로 제한.
  - 검증: `npm run typecheck`, `npm run lint`, `npm run layers`, `npm run sync:check -- --offline`, 단위 테스트 160건(`npm test` 71건, `test:vsearch` 17건, `test:decom` 55건, `test:spring` 17건), Windows 개발 빌드 스모크(`smoke:start-window`, `smoke:java-search`), 런타임 검증(새 Workbench `created` 시 `newVisible: false` → `setReady()` `newWindowShow` → 7ms 뒤 `startWindowHide`, `vshoon-vsearch`/`vshoon-decom` 모두 `startup: false, activationEvent: 'onStartupFinished'`) 통과.

## 31. vs hoon 고도화
- vssh sftp 패널에서 새폴더 시 윈도우탐색기처럼 동작(패널안에서 폴더 생성 후 폴더 명 입력 받기)
- 영문 메뉴 한글화
- 모바일에서도 지금 만든 플러그인 vssh vsmm vsconn 을쓸수있는 환경을 만들고싶은데 의견을 제시해봐
- [x] VSsh SFTP 새 폴더 인라인 생성 — 상단 입력창 대신 현재 패널에 `새 폴더`(`새 폴더 (2)`, …)를 즉시 생성하고 목록을 스크롤·선택한 뒤 인라인 이름 입력 모드로 진입(`Enter`/포커스 아웃 시 확정, `Esc` 시 기본 이름 유지, `EEXIST`/중복 충돌 자동 회피)
- [x] 영문 메뉴·UI 한글화 및 언어 팩 캐시 갱신 — 누락된 `vshoonFileDialog`·`uiExtensionPoint`·코어 메뉴 문자열을 `i18n/ko/vshoon.i18n.json`에 추가하고, `vshoon-vssh`·`vshoon-dbconn`·`vshoon-decom`·`vshoon-spring`·`vshoon-ui-sample`·`vshoon-start`의 한국어 언어 팩 번들(`i18n/ko/extensions/*.i18n.json`) 완비 및 `Sessions`→`세션`, `Database`→`데이터베이스` 한글화. `sync:i18n`이 자체 번역 해시를 버전에 포함하고 `seedVShoonLanguagePacks`가 기존 `languagepacks.json`의 구버전/이동 경로 항목을 자동 갱신해 업그레이드 첫 실행부터 즉시 반영
- [x] 검증: `npm run sync:i18n`, `npm run build`, `npm run typecheck`, `npm run lint`, `npm run layers`, `npm run sync:check -- --offline`, `npm run smoke:start-window`, 단위 테스트 546건(`npm test` 72건, `vssh` 21건, `dbconn` 351건, `decom` 55건, `spring` 17건, `vsmm` 30건) 통과
- [보류] 모바일 환경(VSsh·VSMM·DBConn) 구축 아키텍처 및 방식 D-2 웹/PWA 데모 — 소스 격리 보관: `archive/vshoon-hub-demo/` (`ARCHIVE.md`, `mobile-architecture-proposal.md`)


## 32. vs hoon 고도화
- vsmm, vssh, dbconn을 활용하여  PWA 기능을 활용한 웹,모바일,PC x플랫폼 툴 기능 개발(이하 Htools라고 호칭)
- vshoon에서는 Htools라는 명의 확장 프로그램 개발
  Htools 접근 시 사이드패널, 하단패널 숨김, 메인 페이지 하나만표시되며 해당 메인페이지에서 이번에 개발된 Htools화면이 꽉차게 출력, 상단 탭도 감춤
- Htools은 node 기반으로 서버에서 서비스, DB는 별도로 사용하지않음
- blob는 설정 파일에서 지정하게함
- port는 3080을 사용
- vssh, dbconn의 접송정보는 암호화하여 파일로 저장, 접속 시 복호화하여 목록 표시
- vsmm 의 메모는 blob에 저장 및 vshoon에서사용하는 vsmm과 연동 기능 개발
- vshoon에서사용하는 vsmm에서 저장 시 서버에 저장
- vshoon에서사용하는 vsmm 파일을 다른 곳에서 수정할수있어 우클릭메뉴에 새로 읽어오기 기능 추가
- [x] `htools/` Node.js 기반 크로스플랫폼 PWA 서버·클라이언트 개발 (`port: 3080`, DB 미사용, `htools.config.json`의 `blobDir` 지정, `manifest.webmanifest`·`sw.js`·모바일 하단 탭·SSH 모바일 보조 키바·`@xterm/xterm` 로컬 서빙)
- [x] VSsh·DBConn 접속정보 `scrypt + AES-256-GCM` 암호화 파일 저장(`vssh-sessions.enc`, `dbconn-profiles.enc`) 및 마스터 암호 접속 시 메모리 복호화·목록 표시·실시간 SSH/SFTP·MySQL/MariaDB/PostgreSQL/Oracle SQL 실행 지원
- [x] VSMM 메모 Blob 저장(`blobDir/vsmm`, vs Hoon VSMM `.vsmm`/`.vsmm.md`/`.txt`/`.vsmm-meta.json` 100% 호환) 및 REST 동기화 API(`/api/vsmm/*`) 구현
- [x] `extensions/vshoon-htools` 내장 확장 및 `VSH-0017` 확장 — 활동 표시줄 Htools 접근 시 좌/우 사이드바·하단 패널·상단 편집기 탭 막대를 모두 숨기고 메인 페이지에 Htools 화면을 여백 없이 꽉 차게 표시 (`VSH-0005` 빌드 등록, `i18n/ko` 번역 완비)
- [x] `extensions/vshoon-vsmm` ↔ Htools 서버 연동(`vshoon.vsmm.htools.{enabled,serverUrl,apiToken}`) — 메모 저장·생성·이름 변경·포맷 변환·이동·복제·즐겨찾기·삭제 시 서버 Blob 자동 반영
- [x] VSMM 우클릭 메뉴(`⋮`·행 우클릭·빈 공간 우클릭·에디터 타이틀/컨텍스트)에 **새로 읽어오기**(`vshoon.vsmm.reloadNote`) 및 **서버에서 전체 새로 읽어오기**(`vshoon.vsmm.reloadAll`) 추가 — 외부 수정 내용을 즉시 내려받아 로컬 및 열린 BlockNote/`.txt` 편집기에 반영
- [x] 후속 수정: Htools UI·테마·아이콘을 vs Hoon과 동일하게 통일 — 공식 vs Hoon 브랜드 로고(`code-icon.svg`/`vshoon-logo.png`)와 VSMM/VSsh/DBConn 활동 표시줄 SVG 아이콘 그대로 적용, VS Code/vs Hoon `--vscode-*` Dark/Light Modern 토큰 및 임베드 시 vs Hoon 실시간 테마 변수 브릿지(`postMessage`) 구현
- [x] 후속 수정: VSMM 포커스 아웃 → 포커스 인 시 저장된 최신 데이터(서버 연동 시 Htools 서버, 로컬 모드 시 디스크)와 현재 편집 내용이 다르면 자동으로 확인 팝업(**새로 읽어오기** / **현재 내용 유지**)을 띄워 사용자 선택에 따라 반영 (vs Hoon VSMM 및 Htools 웹/모바일 VSMM 모두 적용, 동일 리비전 유지 선택 시 중복 팝업 방지)
- [x] 후속 수정 2 (vs Hoon UI·동작 100% 정합화 및 버그 수정):
  - SSH 터미널 밝은 테마 통일 (`--vscode-terminal-background`/`#ffffff` 배경, `#333333` 전경, Light ANSI 16색 팔레트, `.xterm`/`.xterm-viewport` 배경 강제 연동)
  - 데스크톱/웹 화면에서 모바일 보조 키바(`.mobile-keybar`) 완전 숨김 (`max-width: 768px` 및 `pointer: coarse` 모바일 터치 기기에서만 표시)
  - SFTP를 SSH 터미널 하단 접이식 패널(`#vssh-sftp-panel` + 드래그 스플리터)로 이동 — 미연결 시 자동 숨김, SSH 연결 시 자동 표시, 상단 토글/닫기 버튼 제공
  - 브라우저 네이티브 `alert`/`confirm`/`prompt` 완전 제거(0건) — 모든 확인·입력·편집 대화상자를 vs Hoon 스타일 내부 모달(`openConfirmModal`/`openPromptModal`/`openModal`)로 교체
  - 입력 필드 외부 브라우저 기본 우클릭 메뉴 차단 및 전 화면 vs Hoon 동일 내부 컨텍스트 메뉴 적용 (VSMM 행/빈 공간, VSsh 폴더/세션/빈 공간/터미널 탭/SFTP 행·빈 공간, DBConn 연결/테이블/컬럼/이력/결과 + SSH 터미널 우클릭 붙여넣기·드래그 복사)
  - VSMM 포커스 복귀 시 변경이 없는데도 "새로 읽어오기"가 뜨던 버그 수정 — vs Hoon `notes.ts`(`knownSavedRev`·`pendingSaves`·CRLF/BOM 정규화 비교)와 Htools `app.js`(서버 `rev` 동일 시 즉시 반환 + 줄바꿈 정규화 비교 + 저장 완료 대기) 양쪽 수정
  - 템플릿 변환기를 모달에서 vs Hoon과 동일한 전용 메인 페이지(`#vsmm-converter-stage`) 및 서버 엔진(`htools/server/converter.mjs`, `POST /api/vsmm/convert`)으로 교체 (`HTML ↔ MD`, `HTML ↔ Text`, `Text ↔ MD`, `Text ↔ 유니코드(ASCII 유지)`, `Text ↔ JSON 객체`, 방향 전환·코드/미리보기·복사·새 노트 저장)
  - DBConn을 vs Hoon과 동일하게 개편 (연결·폴더·스키마·테이블/뷰·PK/컬럼 트리, 접이식 쿼리 이력, 다중 SQL 편집기 탭, `Ctrl+Enter`/`Ctrl+Shift+Enter` 실행, 하단 접이식 쿼리 결과 패널·멀티 결과 탭·핀 고정·열 정렬·열 너비 드래그 조절·`Ctrl+A` 행 선택·구분자 복사) 및 VSMM 빈 공간 더블클릭 새 메모·인라인 `MD`/`TXT` 편집·드래그 이동·단축키(`F2`/`Del`/`Ctrl+C/X/V/D`/`F5`)·자동 저장(600ms)·`#vsmm-note/<uid>` 링크 이동 정합화
- [x] 후속 수정 3 (BlockNote WYSIWYG · SFTP 탐색기 · 레이아웃 아이콘 · SSH UX 정합화):
  - VSMM에 vs Hoon과 동일한 **BlockNote** WYSIWYG 편집기 탑재 (`htools/client/vsmm-blocknote.tsx` → `htools/public/vendor/blocknote/vsmm-blocknote.{js,css}`, `# `/` - `/` ** ` 등 Markdown 즉시 반영, `/` 슬래시 메뉴 + 노트 링크 삽입, `.vsmm` BlockNote JSON 무손실 저장, `.txt` 일반 텍스트 분기, 다크/라이트 테마 실시간 동기화)
  - VSsh 세션 목록 단일 클릭 선택 · **더블클릭**(또는 `Enter`) 연결, `SSH 다시 연결` 버튼 제거
  - 우측 상단에 vs Hoon 동일 **[기본 사이드바 전환 (`Ctrl+B`)]** · **[하단 패널 전환 (`Ctrl+J`)]** 레이아웃 아이콘 추가 (단독 웹 타이틀바 및 vs Hoon 임베드 우측 상단 모두 지원, 기존 텍스트 `SFTP 패널`/`결과 패널` 버튼 대체)
  - SFTP 툴바 버튼(상위·이동·새 폴더·업로드·숨김 파일·새로고침·닫기)을 아이콘으로 통일하고 Windows 탐색기 UX 구현 (`..` 상위 폴더 행, 새 폴더 즉시 생성 후 인라인 이름 입력, `F2`/우클릭 인라인 이름 바꾸기, 다중 선택 `Ctrl`/`Shift`/`Ctrl+A`, 내부 드래그 앤 드롭 이동·OS 파일 드래그 앤 드롭 업로드, 컬럼 정렬, `Backspace`/`Enter`/`Delete`/`F5`)
  - SFTP **편집기로 열기**를 모달 대신 VSsh 메인 패널 탭(`#vssh-file-stage`)으로 열고, 미저장 변경 상태에서 탭 닫기 시 3버튼 내부 모달(**저장 후 닫기** / **저장 안 함** / **취소**)로 서버 업로드 여부 확인
  - SSH 터미널 테마를 vs Hoon `terminalColorRegistry` Light/Dark Modern 전체 `--vscode-terminal-*` 토큰 및 ANSI 16색 팔레트와 일치시키고, 드래그 선택 시 즉시 복사(`navigator.clipboard` + HTTP 폴백) · 우클릭 붙여넣기(`contextmenu`) · 선택 영역 `Ctrl+C` 복사 적용
  - SSH 터미널 테마·폰트·하단 검은 바 수정 — `.theme-light`를 `:root`/`body` 모두에 적용하고 `getComputedStyle(document.body)`로 실제 라이트/다크 토큰을 읽도록 수정, `Consolas, "Courier New", monospace`·`lineHeight: 1.0`·`minimumContrastRatio: 4.5` 및 vs Hoon `terminalPrefs` 실시간 전달 적용, `.xterm-host`/`.xterm-viewport`/`.xterm-screen` 배경 통일 및 `ResizeObserver` 자동 리핏으로 하단 검은 여백 제거
  - SFTP 컬럼 너비 드래그 조절(더블클릭 초기화·`localStorage` 저장) 및 초과 텍스트 말줄임(`...`) + 마우스 호버 전체 내용 툴팁(`title`) 적용
  - 전 모듈 사이드 패널 너비 드래그 조절(`.v-splitter`, `localStorage` 저장·더블클릭 초기화) 및 하단 패널(SFTP·DBConn 쿼리 결과) 높이 드래그 조절·영속화 강화
  - 로컬 WSL 브리지(방식 1-1) 구현 — 원격 Htools 웹·vs Hoon 내장 화면에서 내 PC의 로컬 WSL 배포판(`reg.exe`/`wsl.exe -l -q`)을 원클릭으로 연결해 인터랙티브 PTY 터미널 + 하단 SFTP 파일 탐색기 + 메인 패널 편집기를 모두 사용할 수 있도록 구성. vs Hoon 내에서는 `extensions/vshoon-htools/src/localWslBridge.ts`가 `127.0.0.1` 임의 포트 + 256비트 세션 토큰을 자동 기동·`postMessage` 전달해 무설정 연결, 일반 웹 브라우저에서는 `npm run htools:agent`(`htools/agent/wsl-bridge.mjs`, `127.0.0.1:3081`, `~/.vshoon/htools-agent.json` 0600 토큰, `Access-Control-Allow-Private-Network: true` PNA 헤더) 지원
- [x] 후속 수정 4 (SSH 탭 드래그 분할 · 동시 입력 브로드캐스트 · 클립보드 이미지 붙여넣기):
  - SSH/파일 탭 드래그 앤 드롭으로 같은 그룹 내 순서 변경, 다른 분할 그룹으로 이동, 영역 가장자리(좌/우/상/하) 드롭 화면 분할 및 분할 경계 드래그 크기 조절(더블클릭 50:50 초기화, 빈 분할 그룹 자동 병합) 구현 (`htools/public/vsshWorkspace.js`)
  - `Shift+클릭`으로 SSH 탭 동시 입력 활성화 유지 — 활성화된 탭 중 어디서 입력·붙여넣기·보조 키를 실행해도 활성화된 모든 SSH 탭에 동일하게 전달(비활성 탭은 단독 입력 유지, 활성 탭·분할 창 녹색 표시 및 상단 `동시 입력 N` 배지)
  - SSH 탭 및 탭 막대 우클릭 메뉴에 **현재 탭 활성화** / **현재 탭 비활성화**, **전체 활성화** / **전체 비활성화** 및 분할 메뉴(`오른쪽으로 분할`/`아래로 분할`) 추가
  - 클립보드 이미지 붙여넣기 지원 (`Ctrl+V` 네이티브 `paste` + 60ms Clipboard API 폴백, `Ctrl+Shift+V`, `Alt+V`, 우클릭 붙여넣기, 모바일 붙여넣기 버튼, 터미널 OS 파일 드래그 앤 드롭) — 클립보드 이미지를 원격 SSH(SFTP) 또는 로컬 WSL의 `/tmp/htools-clip-*.png`로 자동 업로드하고 DEC Bracketed Paste(`\x1b[200~...\x1b[201~`)로 경로를 전달해 Claude Code·Codex CLI·Gemini CLI 등 AI CLI 환경에서 즉시 이미지 첨부 가능(동시 입력 시 동일 세션 중복 업로드 방지)
- [x] 후속 수정 5 (모달 UX · PWA 설치 · SSH 세션 유지 · SQL Blob 저장/정리):
  - 모달 백그라운드 어두운 오버레이 제거(`background: transparent`), 모달 외부 클릭 시 닫히지 않도록 변경, 모달 헤더 드래그로 위치 이동 및 세션 중 위치 유지(더블클릭 시 가운데 정렬) 구현
  - PWA 설치 및 레이아웃 개선 — `favicon.ico`(16/32/48)·`icon-32.png`·`icon-180.png`·`icon-192.png`·`icon-512.png`(`any`/`maskable` 분리) 및 `manifest.webmanifest`(`display: standalone`, `display_override: ["window-controls-overlay", "standalone"]`)·`sw.js`(`htools-shell-v12`) 완비, 기존 상단 HTML 타이틀바(`#desktop-titlebar`) 제거 후 좌측 활동 표시줄 상단 브랜드 아이콘(`.activity-brand`)·PWA WCO 타이틀 아이콘(`.wco-titlebar`) 배치, 사이드바·하단 패널 전환 버튼을 최하단 상태바(`#desktop-statusbar`)로 이동, Htools 서버 내장 HTTPS/TLS(`tlsCert`/`tlsKey`) 옵션 지원 추가
  - SSH/로컬 WSL 세션 유지 구현 — 서버(`VsshService`) 및 로컬 WSL 브리지(`wsl-bridge.mjs`, `localWslBridge.ts`)가 `terminalId` 단위로 라이브 PTY와 256KB 스크롤백을 유지(연결 해제 시 30분 유예, 명시적 탭 닫기·잠금 시 즉시 종료)하고, 클라이언트는 `sessionStorage`에 열린 탭·분할 레이아웃·동시 입력 상태·SFTP 경로를 보관해 새로고침이나 다른 페이지 이동 후 복귀해도 실행 중이던 SSH/WSL 세션과 화면 기록을 그대로 재연결·복구
  - DBConn SQL 쿼리 페이지를 서버 Blob(`blob/sql/*.sql` + `.sql-meta.json`, `htools/server/sqlStore.mjs`)에 자동 저장·관리하도록 전환(탭 생성·편집·`Ctrl+S` 즉시 저장·이름 바꾸기·복제·삭제)하고, 설정 페이지에 **SQL 쿼리 파일 관리 (Blob)** 카드(파일 목록·용량/빈 파일 요약·빈 파일 정리·7일/30일 이상 정리·선택 삭제·전체 정리) 추가
  - Docker Compose 운영 배포 구성 (`htools/Dockerfile`, `htools/.dockerignore`, `htools/docker-compose.yml`, `/app/Htools/docker-compose.yml`, `/app/Htools/.env.production`) — `ghcr.io/daybee01-coder/htools:latest`, 포트 `3030`, Blob `/data/htools`, `USER node`(UID 1000), `healthcheck` 적용 및 `/app/Htools` 컨테이너 기동 확인(GHCR 푸시는 `write:packages` 스코프 PAT 로그인 후 실행)
- [x] 후속 수정 6 (VSMM 이름바꾸기·포맷 변환 안정화 및 SSH/DB 로컬 브리지 루프백 접속 옵션):
  - VSMM 인라인 이름바꾸기 조기 종료 수정(시작 220ms 포커스 안정화 가드·한글 IME `isComposing` 처리·`keydown` 전파 차단·DOM 분리 시 `blur` 무시·이름바꾸기 중 트리 재렌더 방지) 및 `MD → TXT` 간헐적 오류 수정(변환 전 자동저장 타이머 취소·진행 중 저장 대기·미저장 내용 선반영 후 `dirty` 해제, `blocksToPlainText` 표/구분선 지원 추가)
  - SSH 세션 및 DB 커넥션 입력 모달에 **내 PC(로컬 브리지 127.0.0.1)에서 연결** 체크박스(`useLocalBridge`) 및 `[로컬]` 배지 추가 — 체크된 세션·커넥션은 서버 암호화 볼트에서 접속정보를 받아 내 PC의 `127.0.0.1:3081` 단일 파일 에이전트(`htools-agent.cjs`, `npm --prefix htools run build:agent`로 `ssh2`·`pg`·`mysql2`·`oracledb` Thin 순수 JS 번들)를 통해 SSH·SFTP·클립보드 이미지 업로드·DB 테스트/카탈로그/컬럼/쿼리를 직접 실행
- [x] 후속 수정 7 (하단 SFTP 듀얼 패널 로컬 PC 파일 탐색기 · OS 탐색기 열기 · 양방향 전송 · Cloudflare 바이패스 · VSsh UX 개선):
  - 로컬 브리지(`htools/agent/wsl-bridge.mjs`·`htools-agent.cjs` 및 vs Hoon 내장 `extensions/vshoon-htools/src/localWslBridge.ts`)에 호스트 PC 로컬 파일시스템 API(`/api/local-fs/{list,mkdir,rename,delete,read-text,write-text,download,upload,open-explorer,transfer-to-wsl,transfer-from-wsl,transfer-to-ssh,transfer-from-ssh}`) 추가
  - 데스크톱 하단 SFTP 패널을 **듀얼 패널**(`로컬(내 PC)` 좌측 | `원격(SSH/WSL)` 우측 + 중앙 스플리터·`로컬 패널` 토글 버튼)로 확장(로컬 브리지 연결 시 자동 표시, 모바일/브리지 미연결 시 기존 단일 원격 패널 유지)
  - 로컬 PC 기본 경로를 Windows `D:\`로 고정하고 경로 이동 버튼(`#local-fs-go`, `#sftp-go`, Enter 이동 유지) 및 드라이브 선택 메뉴(`#local-fs-drives`) 제거, 백그라운드 숨김 데몬(`SW_HIDE`) 환경에서도 정상 동작하도록 `Start-Process -WindowStyle Normal`(파일은 `explorer.exe /select`)로 **OS 탐색기에서 열기** 수정
  - 로컬 PC ↔ 원격(로컬 WSL · 루프백 SSH · 서버 경유 SSH) 간 파일·폴더 **양방향 드래그 앤 드롭 및 우클릭 업로드/다운로드** 지원
  - Cloudflare Access 로그인 세션(`Cf-Access-Authenticated-User-Email`·`Cf-Access-Jwt-Assertion`·`CF_Authorization` 만료 검증 + `HTOOLS_CF_ALLOWED_EMAILS`/`HTOOLS_CF_ACCESS_BYPASS` 옵션) 존재 시 마스터 비밀번호 인증 자동 바이패스 및 재기동 유지(`_vault/cf-unlock.key` 0600) 구현
  - VSsh 트리에서 SSH 세션·폴더 **드래그 앤 드롭 폴더 이동**(최상위 드롭·순환 이동 방지 포함, `POST /api/vssh/{sessions,folders}/:id/move`) 추가, 세션 저장 모달에서 인증 방식(`비밀번호` / `OpenSSH 개인키`)에 따라 해당 입력창만 동적 표시, 브라우저 최상단과 앱 상단 사이 구분선(`border-top`) 추가
- [x] 후속 수정 8 (DBConn vs Hoon UI 정합화 · `Ctrl+Space` SQL 자동완성 · VSsh/DBConn 폴더 접기 & 드래그 이동):
  - vs Hoon 공식 DB 방언 SVG 아이콘 24종(`htools/public/icons/dialects/*.svg`, `mysql`/`mariadb`/`postgres`/`oracle` × 연결 상태 `on`/`off` × 환경 `development`/`staging`/`production`)을 Htools DBConn 트리에 그대로 적용
  - DBConn 상단의 활성 연결 선택 및 최대 행 수 선택을 최하단 우측 상태바(`#statusbar-db-controls`, 운영/스테이징 환경 색상 배지 및 방언 아이콘 포함)로 이동하고, 상단 `실행`·`전체 실행` 버튼을 vs Hoon 동일 아이콘(`▶` / `▶▶`)으로 교체
  - DBConn SQL 편집기 `Ctrl+Space` 문맥 인식 자동완성(`htools/public/sqlAutocomplete.js`) 추가 — `FROM`/`JOIN` 테이블·스키마 우선 추천, `별칭.`/`스키마.` 한정 컬럼·테이블 추천, 미캐시 테이블 컬럼 지연 조회, 방언별(MySQL/MariaDB/PostgreSQL/Oracle) 키워드·함수 추천, 캐럿 위치 플로팅 팝업(`Enter`/`Tab`/`↑`/`↓`/`Esc`) 지원
  - VSsh 및 DBConn 사이드바 트리에 **폴더 접기/펼치기**(`localStorage` 영속화, 검색 시 자동 펼침, 하위 항목 수 표시)와 DBConn 커넥션/폴더 **드래그 앤 드롭 폴더 이동**(`POST /api/dbconn/profiles/:id/move`, `POST /api/dbconn/folders/move`, 최상위 이동 및 순환 이동 방지 포함) 추가
- [x] 후속 수정 9 (상태바 재배치·커스텀 피커·다중 SQL 실행·사이드바 스크롤바 정리·WSL 세션 통합·선택 폴더 자동 생성):
  - 좌측 하단 모듈명(`#statusbar-mode`)을 제거하고 그 자리에 DB 연결 정보·최대 행 수 선택을 배치, 기본 `<select>`를 vs Hoon 테마와 일치하는 커스텀 상향 팝오버 메뉴(`#statusbar-picker-menu`, 방언 SVG 아이콘·환경 강조·호스트 정보·체크 표시)로 교체하고 사이드바/하단 패널 전환 버튼을 상태바 최우측으로 이동
  - 다중 SQL 문장 실행 오류 수정(`htools/server/dbExecutor.mjs`의 `splitSqlStatements` 토크나이저 및 단일 커넥션 순차 실행 — 문자열/주석/PostgreSQL `$$...$$` 내부 `;` 무시, 문장별 읽기 전용 가드, 다중 결과 탭 분리 표시, `htools-agent.cjs` 번들 재빌드)
  - 사이드패널 목록(`.sidebar .tree-list`/`.sidebar-scroll`/`.section-scroll`) 스크롤바를 숨겨(`scrollbar-width: none` / `width: 0`) 항목 수 변화 시 UI 가로 어긋남을 제거하고 전역 스크롤바를 6px 둥근 썸으로 정리
  - VSsh의 별도 WSL 버튼을 제거하고 로컬 WSL 배포판을 일반 세션(`sessionType: 'wsl'`)으로 VSsh 목록에 자동 동기화·표시(드래그 앤 드롭 폴더 이동·편집·삭제·새 세션 모달에서 SSH/로컬 WSL 선택 가능)
  - VSsh·DBConn 세션 추가/편집 모달의 폴더 선택 필드를 제거하고, 사이드바에서 선택된 폴더에 바로 생성(미선택 시 최상위 생성)하도록 변경
- [x] 후속 수정 10 (DBConn 연결 상태 일관화·행 압축 수정·전체 DB 객체 트리·다중 선택·DROP·DDL 추출·객체 상세·EXPLAIN·URL/내보내기 — vs Hoon DBConn 완전 정합화):
  - DB 연결 상태 일관화(`state.dbconn.connectedProfileIds` + `sessionStorage` 새로고침 복원 + 우클릭/상태바 `연결 해제`) 및 `.tree-row { flex: none; }` 적용으로 테이블 펼침 시 행·폰트 압축 현상 수정
  - `htools/server/dbExecutor.mjs` 확장(MySQL·MariaDB·PostgreSQL·Oracle 전 방언): 스키마 아래 **테이블 / 뷰 / 인덱스 / 시퀀스 / 함수·프로시저 / 기타 객체(동의어·타입)** 계층 조회, Oracle PK/기본값/코멘트 조회 보강, 객체 상세(`컬럼·인덱스·외래 키·속성·DDL`), 다중 객체 **DDL 추출**(새 SQL 탭/클립보드), 다중 객체 **삭제(`DROP`)**(운영 DB `DROP` 입력 보호 포함), **`EXPLAIN` / `EXPLAIN ANALYZE`** 실행 계획 지원 및 `htools-agent.cjs` 재번들링
  - DBConn 트리 객체 **다중 선택**(`Ctrl+클릭`·`Shift+클릭`·`Delete` 삭제·`Esc` 해제) 및 우클릭 메뉴(상위 200건·상세 보기·`SELECT`/`INSERT` 쿼리 생성·단일/다중 DDL 추출·단일/다중 삭제) 구현
  - 그 외 vs Hoon DBConn 기능 정합화: **URL로 커넥션 추가**(`#db-add-url`) 및 **연결 URL 복사**, SQL 편집기 우클릭 메뉴(`실행`·`전체 실행`·`EXPLAIN`·`EXPLAIN ANALYZE`·`자동완성`·`저장`), 쿼리 결과 **CSV/JSON 내보내기**(`#db-export-result`), 자동완성 뷰·시퀀스·함수/프로시저 지원 확장
- [x] 후속 수정 11 (VSMM 저장 아이콘 · 메인패널 내 메모 창모드 · 사이드패널 검색란 UI 통일):
  - VSMM 편집기 상단 저장 버튼(`#vsmm-save-note`)을 텍스트 버튼에서 아이콘 버튼(`.icon-btn.vsmm-save-icon`, 미저장 시 `.dirty` 강조)으로 변경
  - VSMM 편집 영역을 VSsh와 동일한 **다중 탭 + 드래그 앤 드롭 좌/우/상/하 분단(Split Panes)** 구조(`#vsmm-panes-root`)로 개편하고, 탭·목록 더블클릭 또는 창모드 분리 버튼으로 **뒤쪽 메인 패널(탭/분단)에서 완전 분리**되는 Windows 스타일 **메모 창모드**(`#vsmm-windows-layer`, `#vsmm-windows-stage`, `#vsmm-window-dock`, 최소화 `—`·최대화/복원 `□`/`❐`·닫기 `×`·8방향 크기 조절·하단 작업표시줄·계단식/바둑판 정렬·메인 패널/오른쪽 분단 재도킹) 통합 구현
  - Cloudflare/브라우저 정적 파일 캐시로 UI 변경이 지연 반영되지 않도록 `serveStaticFile`에 `Cache-Control: no-store`·`CDN-Cache-Control: no-store`·`Cloudflare-CDN-Cache-Control: no-store` 및 번들 쿼리 버전(`?v=27`) 적용
  - VSMM(`#vsmm-search`) · VSsh(`#vssh-search`) · DBConn(`#db-search` 신규 추가, 폴더·연결·연결된 스키마/테이블/객체 검색 및 자동 펼침) 3개 모듈 사이드패널 검색란을 단일 `.sidebar-search-box` UI로 통일
  - PWA Window Controls Overlay(`.wco-titlebar`) 활성 시 사이드바·하단 패널 전환 버튼을 최상단 타이틀바 우측(`env(titlebar-area-width)` 내부, `no-drag`)으로 이동하고 하단 중복 버튼·활동 표시줄 중복 로고 숨김 처리
- [x] 검증: `npm --prefix htools run build:agent`(1.9MB `htools-agent.cjs`), `npm run test:htools`(19건, `buildDropObjectSql`·`buildApproximateTableDdl`·읽기 전용 DROP 차단·`splitSqlStatements`·WSL 세션·`sqlAutocomplete` 4건·DBConn/VSsh 이동·Cloudflare Access 바이패스·`/api/local-fs/*`·`SqlStore`·`VsmmStore`·분할/동시입력/이미지 붙여넣기·로컬 WSL PTY 재연결·HTTP E2E 포함), `app.js`·`sqlAutocomplete.js`·`vsshWorkspace.js`·`sw.js`·서버/에이전트 문법·DOM ID 정합성 검사, `npm run sync:check -- --offline`(520개 파일 일치), `/app/Htools` 재빌드·포트 3030 기동 확인 통과 (`vshoon-htools` 확장 컴파일은 `.core` 의존성이 설치된 Windows 환경에서 확인)
- [ ] Windows 데스크톱 vs Hoon 빌드에서 Htools 풀스크린 UI 및 실제 모바일 PWA 설치 체감 확인 
