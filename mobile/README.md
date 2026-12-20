# zNews Android App (`./mobile`)

`https://znews.zlog.pe.kr/`를 감싸는 듀얼 WebView 기반 순수 네이티브 Android(Kotlin + Jetpack Compose + Material 3) 앱입니다.

## 핵심 기능
- **2개의 상시 유지 WebView (하단 탭 전환)**
  - **`zNews` 탭**: `https://znews.zlog.pe.kr/`(피드 및 `/admin`)를 상시 유지해 탭을 오가도 스크롤 위치와 상태가 그대로 보존됩니다.
  - **`뉴스 조회` 탭**: `zNews`에서 외부 기사 링크(`target="_blank"` 포함)를 탭하면 외부 브라우저로 나가지 않고 즉시 `뉴스 조회` 탭에서 열립니다.
- **뉴스 조회 상단 미니 툴바**: 기사 제목·도메인, 뒤로/앞으로, 새로고침, 외부 브라우저 열기, 공유, 상단 진행률 바.
- **자연스러운 뒤로가기**: `뉴스 조회` 탭 히스토리가 끝나면 자동으로 `zNews` 탭으로 복귀합니다.

## APK 빌드 방법

### 1. Debug APK (바로 기기 설치 가능)
```bash
cd mobile
./build-apk.sh debug
```
산출물: `mobile/app/build/outputs/apk/debug/app-debug.apk`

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
