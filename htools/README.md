# Htools

VSMM(메모), VSsh(SSH 터미널·SFTP), DBConn(MySQL/MariaDB/PostgreSQL/Oracle SQL 클라이언트)을 **PWA 기반 웹·모바일·PC 크로스플랫폼**으로 통합 제공하는 Node.js 서버입니다.

## 특징

- **DB 미사용**: 모든 데이터는 설정 파일에서 지정한 `blobDir`에 파일로 저장됩니다.
- **포트 3080**: 기본 서비스 포트는 `3080`입니다(`htools.config.json` 또는 `HTOOLS_PORT`로 변경 가능).
- **접속정보 암호화**: VSsh·DBConn 접속정보와 비밀번호/개인키는 `scrypt + AES-256-GCM`으로 암호화하여 `vssh-sessions.enc`, `dbconn-profiles.enc`에 저장하며, 접속 시 마스터 암호로 복호화해 목록을 표시합니다.
- **VSMM Blob 저장 및 vs Hoon 연동**: VSMM 메모는 `blobDir/vsmm`에 vs Hoon VSMM과 동일한 형식(`.vsmm`, `.vsmm.md`, `.txt`, `.vsmm-meta.json`)으로 저장되며 REST API로 양방향 연동됩니다.
- **PWA 지원**: 모바일/PC 브라우저에서 앱으로 설치해 단독 창(`standalone`)으로 사용할 수 있습니다.

## 설정 (`htools.config.json`)

```json
{
  "port": 3080,
  "host": "0.0.0.0",
  "blobDir": "./blob",
  "vsmmDir": "",
  "vaultDir": "",
  "sessionTtlHours": 72,
  "allowFrameAncestors": "*",
  "allowLocalVsmmSyncWithoutToken": true,
  "dbDefaultMaxRows": 1000
}
```

- `blobDir`: Blob 루트 디렉터리. 기본값 `./blob`.
- `vsmmDir`: 비워두면 `<blobDir>/vsmm` 사용. 기존 vs Hoon VSMM 메모 폴더 경로를 직접 지정할 수도 있습니다.
- `vaultDir`: 비워두면 `<blobDir>/_vault`에 암호화 파일 저장.

## 실행 및 테스트

```bash
cd htools
npm install
npm test
npm start
```

브라우저에서 `http://localhost:3080` (또는 서버 IP `:3080`)으로 접속합니다.
최초 접속 시 마스터 암호를 설정하면 암호화 볼트가 초기화되며, 설정 탭에서 vs Hoon VSMM 연동용 API 토큰을 복사할 수 있습니다.
