import { Redirect, useLocalSearchParams } from 'expo-router';

export default function BucketListScreen() {
  const { wish, at } = useLocalSearchParams();
  return <Redirect href={{ pathname: '/diary', params: {
    section: 'bucket',
    ...(typeof wish === 'string' && wish.trim() ? { wish } : {}),
    ...(typeof at === 'string' && at.trim() ? { at } : {}),
  } }} />;
}
