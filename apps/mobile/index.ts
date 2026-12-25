import './src/lib/temporalStart';
// The background handlers register first, then the last answer to Android's Back, then Expo Router starts the app.
import './src/background';
import './src/backExit';
import 'expo-router/entry';
