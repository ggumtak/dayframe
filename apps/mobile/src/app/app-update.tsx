import { router } from 'expo-router';
import { Linking, ScrollView } from 'react-native';

import { Button, Header, IconButton, Screen } from '@/components/ui';
import { UpdateCard } from '@/features/update/UpdateCard';
import { env } from '@/lib/env';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

export default function AppUpdate() {
  return (
    <Screen>
      <Header title="앱 업데이트" left={<IconButton name="arrow-left" label="뒤로" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
        <UpdateCard />
        <Button label="업데이트 기록" kind="ghost" icon="external-link" onPress={() => {
          void Linking.openURL('https://github.com/' + env.githubRepo + '/releases')
            .catch(() => showToast('업데이트 기록을 열지 못했습니다.'));
        }} />
      </ScrollView>
    </Screen>
  );
}
