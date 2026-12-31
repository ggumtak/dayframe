import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ExpoConfig } from 'expo/config';

import release from './release.config.json';

// The release workflow injects these from the git tag (v1.2.3 -> 1.2.3 / 10203).
const version = process.env.APP_VERSION ?? '1.0.0';
const versionCode = Number(process.env.ANDROID_VERSION_CODE ?? 1);

// Over-the-air updates, served by the project's own Supabase (scripts/updates/README.md). The runtime version is
// the native fingerprint, so any change that needs a new APK yields a new runtime and the server never offers it
// an update built for another. Committing certs/certificate.pem switches on code signing; until then updates are
// accepted unsigned, still only over HTTPS from the project's Supabase.
const updatesUrl = release.supabaseUrl.trim().replace(/\/+$/, '') + '/functions/v1/api/v1/updates/manifest';
const signingCertificate = 'certs/certificate.pem';
function codeSigning(): Pick<NonNullable<ExpoConfig['updates']>, 'codeSigningCertificate' | 'codeSigningMetadata'> {
  const file = join(__dirname, signingCertificate);
  if (!existsSync(file)) return {};
  const body = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END/.exec(readFileSync(file, 'utf8'))?.[1];
  if (!body) throw new Error(signingCertificate + ' is not a PEM certificate');
  // Derived from the certificate, so replacing it also changes the fingerprint; publish.mjs signs with this key id.
  const keyid = 'dayframe-' + createHash('sha256').update(Buffer.from(body.replace(/\s+/g, ''), 'base64')).digest('hex').slice(0, 12);
  return { codeSigningCertificate: './' + signingCertificate, codeSigningMetadata: { keyid, alg: 'rsa-v1_5-sha256' } };
}

const config: ExpoConfig = {
  name: 'Dayframe',
  slug: 'dayframe',
  version,
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'dayframe',
  userInterfaceStyle: 'automatic',
  // Android's colorPrimary (otherwise Expo's default navy): the default 블루 accent (src/features/settings/palettes.ts).
  primaryColor: '#3B66F0',
  // Android is the only shipped target; the web build exists for development.
  platforms: ['android', 'web'],
  android: {
    package: 'com.ggumtak.dayframe',
    versionCode,
    adaptiveIcon: {
      // The icon artwork's own background (scripts/icon/checklist.mjs), under the background image.
      backgroundColor: '#0E201C',
      backgroundImage: './assets/images/android-icon-background.png',
      foregroundImage: './assets/images/android-icon-foreground.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    // Lets the in-app updater hand a downloaded APK to the system installer.
    // Timers and the planning cutoff use exact alarms. The guard manifest covers Android 12/12L.
    permissions: [
      'android.permission.REQUEST_INSTALL_PACKAGES',
      'android.permission.USE_EXACT_ALARM',
      'android.permission.POST_PROMOTED_NOTIFICATIONS',
      // The focus timer as a small pill over other apps, once the owner allows 다른 앱 위에 표시.
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
    // Updates download into the app's own cache, so shared storage is never needed.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    predictiveBackGestureEnabled: false,
  },
  web: { output: 'single', favicon: './assets/images/favicon.png' },
  runtimeVersion: { policy: 'fingerprint' },
  // Checks on every cold start without waiting; a downloaded update applies on the next cold start.
  updates: { url: updatesUrl, enabled: true, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0, ...codeSigning() },
  plugins: [
    'expo-router',
    './plugins/withAccountStorage.cjs',
    './plugins/withoutGwpAsan.cjs',
    './plugins/withLinkAfterKill.cjs',
    ['expo-build-properties', {
      android: {
        // Native libraries are stored compressed in the APK (about a third of their size) and unpacked once at
        // install, which makes the download and the in-app update much smaller. They load the same way after.
        useLegacyPackaging: true,
        // The app shows no GIF or WebP through React Native's <Image> (widget previews and launcher icons are
        // Android drawables, decoded by the system), so Fresco's GIF and WebP decoders are left out.
        gifEnabled: false,
        webpEnabled: false,
        // Phonetic-matching tables of commons-codec (pulled in by expo-file-system). R8 already removes the
        // encoder that reads them, so the 128 files (about 0.1 MB) would only sit unused in the APK.
        packagingOptions: { exclude: ['/org/apache/commons/codec/language/bm/**'] },
      },
    }],
    // The splash is the canvas (`background` in src/theme/tokens.ts) of each mode. The theme follows the phone by
    // default, so the first frame the app paints is the same colour and nothing flashes on launch.
    ['expo-splash-screen', {
      backgroundColor: '#F3F4F6',
      image: './assets/images/splash-icon.png',
      imageWidth: 96,
      // No dark image: the logo is the same, and Android falls back to the light drawables at night
      // instead of shipping a second copy at every density.
      dark: { backgroundColor: '#121316' },
    }],
    // The UI is Korean only, so the APK keeps only Korean translations of library strings (AndroidX, Material,
    // React Native) next to the default (English) ones: about 0.7 MB less resources.arsc than all 85 languages.
    ['expo-localization', { supportedLocales: { android: ['ko'] } }],
    ['expo-font', {
      android: {
        // The 다짐's 명조 goes to assets/fonts, where the app, its widget and the lock screen picture all read it
        // (scripts/font/myeongjo.mjs).
        fonts: ['./assets/fonts/DayframeMyeongjo.ttf', {
          fontFamily: 'Pretendard',
          fontDefinitions: [
            { path: './assets/fonts/Pretendard-Regular.otf', weight: 400 },
            { path: './assets/fonts/Pretendard-Medium.otf', weight: 500 },
            { path: './assets/fonts/Pretendard-SemiBold.otf', weight: 600 },
            { path: './assets/fonts/Pretendard-Bold.otf', weight: 700 },
            { path: './assets/fonts/Pretendard-ExtraBold.otf', weight: 800 },
          ],
        }],
      },
    }],
    // The status-bar icon is drawn from the PNG's alpha: a white mark on transparency (scripts/notification-icon.mjs).
    // color: the default 블루 accent (src/features/settings/palettes.ts), as reminders use (features/reminders/notify.ts).
    ['expo-notifications', { icon: './assets/images/notification-icon.png', color: '#3B66F0' }],
    // Keeps the AI 비서 key (Android Keystore) out of Android Auto Backup, where it could not be decrypted anyway.
    'expo-secure-store',
    // previewImage is what the home screen's widget picker shows; redraw with scripts/widget-previews.mjs.
    ['react-native-android-widget', {
      widgets: [{
        name: 'Today', previewImage: './assets/widgets/today.webp', label: '오늘 할 일', description: '오늘 할 일과 지난 할 일을 확인하고 바로 완료할 수 있어요.',
        minWidth: '180dp', minHeight: '110dp', targetCellWidth: 4, targetCellHeight: 2, resizeMode: 'horizontal|vertical',
        // The app redraws the widget whenever tasks change; this only catches the day rolling over.
        updatePeriodMillis: 1800000,
      }, {
        name: 'Upcoming', previewImage: './assets/widgets/upcoming.webp', label: '예정', description: '앞으로 7일 할 일을 날짜별로 한눈에 확인할 수 있어요.',
        minWidth: '180dp', minHeight: '110dp', targetCellWidth: 4, targetCellHeight: 2, resizeMode: 'horizontal|vertical',
        updatePeriodMillis: 1800000,
      }, {
        name: 'Calendar', previewImage: './assets/widgets/calendar.webp', label: '달력', description: '한 달 일정을 달력으로 보고, 날짜를 눌러 바로 확인할 수 있어요.',
        minWidth: '250dp', minHeight: '250dp', targetCellWidth: 4, targetCellHeight: 4, resizeMode: 'horizontal|vertical',
        updatePeriodMillis: 1800000,
      }, {
        name: 'Habits', previewImage: './assets/widgets/habits.webp', label: '습관', description: '오늘 습관을 확인하고, 눌러서 바로 기록할 수 있어요.',
        minWidth: '180dp', minHeight: '110dp', targetCellWidth: 4, targetCellHeight: 2, resizeMode: 'horizontal|vertical',
        updatePeriodMillis: 1800000,
      }, {
        name: 'Focus', previewImage: './assets/widgets/focus.webp', label: '집중', description: '홈 화면에서 15분·25분·50분 집중 타이머를 바로 시작할 수 있어요.',
        minWidth: '110dp', minHeight: '110dp', targetCellWidth: 2, targetCellHeight: 2, resizeMode: 'horizontal|vertical',
        updatePeriodMillis: 1800000,
      }, {
        name: 'QuickAdd', previewImage: './assets/widgets/quickadd.webp', label: '빠른 추가', description: '홈 화면에서 바로 할 일을 추가하고 검색·집중을 열 수 있어요.',
        minWidth: '180dp', minHeight: '40dp', targetCellWidth: 4, targetCellHeight: 1, resizeMode: 'horizontal',
      }, {
        name: 'Resolution', previewImage: './assets/widgets/resolution.webp', label: '다짐', description: '홈 화면에 다짐이 보여요. 저녁에는 하루 한 줄을 남길 수 있어요.',
        // No updatePeriodMillis, which wakes the phone: modules/resolution-wall redraws it at 21:00 and when the day turns.
        minWidth: '180dp', minHeight: '110dp', targetCellWidth: 4, targetCellHeight: 2, resizeMode: 'horizontal|vertical',
      }, {
        name: 'Diary', previewImage: './assets/widgets/diary.webp', label: '관찰일기 쓰기', description: '홈 화면에서 앱을 열지 않고 오늘 관찰일기에 기록을 추가할 수 있어요.',
        minWidth: '110dp', minHeight: '40dp', targetCellWidth: 2, targetCellHeight: 1, resizeMode: 'horizontal',
      }],
    }],
  ],
};

export default config;
