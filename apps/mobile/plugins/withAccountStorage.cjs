const { withGradleProperties } = require('expo/config-plugins');

// The offline replica and its last shared version both need room for multi-year diaries.
// This is an upper bound, not a reservation of device storage.
module.exports = config => withGradleProperties(config, result => {
  const key = 'AsyncStorage_db_size_in_MB';
  result.modResults = result.modResults.filter(row => row.type !== 'property' || row.key !== key);
  result.modResults.push({ type: 'property', key, value: '128' });
  return result;
});
