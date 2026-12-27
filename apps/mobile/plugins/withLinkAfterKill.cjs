const { withMainActivity } = require('expo/config-plugins');

// Android ended the app in the background and a notification opens it again: the activity comes back with the intent it
// was first started with, and its link arrives right after, before the activity is in front and before anything listens
// (Expo passes no new intent on while it loads). The link is then the one the app starts from, also where a widget has
// started React before. Once the app runs it is told as always, and nothing changes.
const start = 'class MainActivity : ReactActivity() {\n';
const code = `  private var wasInFront = false
  override fun onResume() {
    super.onResume()
    wasInFront = true
  }
  override fun onNewIntent(intent: android.content.Intent) {
    if (intent.data != null && (!wasInFront || reactHost?.currentReactContext == null)) setIntent(intent)
    super.onNewIntent(intent)
  }

`;

module.exports = config => withMainActivity(config, result => {
  const source = result.modResults.contents.replace(/\r\n/g, '\n');
  if (source.includes(code)) return result;
  if (!source.includes(start) || /fun on(NewIntent|Resume)/.test(source)) throw new Error('MainActivity has changed: see plugins/withLinkAfterKill.cjs');
  result.modResults.contents = source.replace(start, start + code);
  return result;
});
