# zNews Android App (`./mobile`)

`https://znews.zlog.pe.kr/`를 감싸는 듀얼 WebView 기반 순수 네이티브 Android(Kotlin + Jetpack Compose + Material 3) 앱입니다.

## 핵심 기능
- **2개의 상시 유지 WebView (하단 탭 전환)**
  - **`zNews` 탭**: `https://znews.zlog.pe.kr/`(피드 및 `/admin`)를 HTTPS 전용으로 상시 유지해 탭을 오가도 스크롤 위치와 로그인 세션 쿠키가 그대로 보존됩니다.
  - **`뉴스 조회` 탭**: `zNews`에서 외부 기사 링크(`target="_blank"` 포함)를 탭하면 외부 브라우저로 나가지 않고 즉시 `뉴스 조회` 탭에서 열립니다.
- **내장 광고·팝업 차단**: 글로벌·국내 언론사 광고 네트워크 차단, 미요청 광고 팝업 차단, 코스메틱 CSS 조기 주입.
- **뉴스 조회 상단 미니 툴바**: 기사 제목·도메인·차단 배지, 뒤로/앞으로, 새로고침, 전체 화면 읽기(하단 탭 숨김), 글자 크기 조절(80%~140%), 광고 차단 토글, 링크 복사, 공유, 외부 브라우저 열기.
- **오프라인 읽기 지원**: 실시간 네트워크 감지(`ConnectivityManager`)로 오프라인 전환 시 WebView/Service Worker 캐시(`LOAD_CACHE_ELSE_NETWORK`)로 자동 전환되며, `zNews` 탭의 PWA 오프라인 저장함·오프라인 리더에서 저장된 기사를 인터넷 없이 바로 읽을 수 있습니다.
- **설정 영속 저장 & 안정성**: 글자 크기·광고 차단 설정을 기기에 저장하고, WebView 렌더러 프로세스 종료 시 자동 복구하며, 실수 종료 방지를 위한 뒤로가기 2회 종료를 지원합니다.

## APK 빌드 방법

### 1. Debug APK (바로 기기 설치 가능)
```bash
cd mobile
./build-apk.sh debug
```
산출물: `mobile/app/build/outputs/apk/debug/app-debug.apk`
*(macOS에 `smb://iptimenas/Media`가 `/Volumes/Media`로 마운트되어 있으면 빌드 완료 시 `/Volumes/Media/Utils/zNews/app-debug.apk`로 자동 복사됩니다.)*

USB 디버깅 연결 후 설치:
```bash
~/Library/Android/sdk/platform-tools/adb install -r app/build/outputs/apk/debug/app-debug.apk
```

### 2. 서명된 Release APK
1. 키스토어 생성 (최초 1회):
   ```bash
   keytool -genkey -v -keystore znews-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias znews
   ```
2. `mobile/keystore.properties` 생성 (Git 추적 제외됨):
   ```properties
   storeFile=znews-release.jks
   storePassword=YOUR_STORE_PASSWORD
   keyAlias=znews
   keyPassword=YOUR_KEY_PASSWORD
   ```
   (또는 환경변수 `KEYSTORE_PATH`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` 사용)
3. 빌드 실행:
   ```bash
   ./build-apk.sh release
   ```
   산출물: `mobile/app/build/outputs/apk/release/app-release.apk`
