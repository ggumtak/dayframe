import { Redirect } from 'expo-router';

export default function BucketListScreen() {
  return <Redirect href="/diary?section=bucket" />;
}
