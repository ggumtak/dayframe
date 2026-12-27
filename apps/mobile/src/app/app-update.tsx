import { Linking } from 'react-native';

import { Button, Divider } from '@/components/ui';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { InfoRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { Spot } from '@/features/settings/Spot';
import { UpdateCard } from '@/features/update/UpdateCard';
import { env } from '@/lib/env';
import { showToast } from '@/lib/toast';

/** 앱 업데이트 및 정보: this install's version and running update, the update check, and the release history. */
export default function AppUpdate() {
  const about = useAbout();
  useScreenContext('settings');
  return (
    <SettingsPage title="앱 업데이트 · 정보">
      <UpdateCard />
      <SettingsGroup title="앱 정보" list>
        <InfoRow icon="smartphone" label="버전" value={about.version} />
        <Divider inset={32} />
        <InfoRow icon="package" label="빠른 업데이트" value={about.update} />
      </SettingsGroup>
      <Spot name="업데이트 내역">
        <Button label="업데이트 내역" kind="ghost" icon="external-link" onPress={() => {
          void Linking.openURL('https://github.com/' + env.githubRepo + '/releases')
            .catch(() => showToast('업데이트 내역을 열지 못했어요. 잠시 후 다시 시도해 주세요.', { tone: 'error' }));
        }} />
      </Spot>
    </SettingsPage>
  );
}
