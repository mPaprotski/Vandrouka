const { withAppBuildGradle } = require('expo/config-plugins');

// Each tile already has its own gzip stream. Keep random seeks cheap on Android.
module.exports = config => withAppBuildGradle(config, mod => {
  const block = "android { androidResources { noCompress += ['vtiles'] } }";
  if (!mod.modResults.contents.includes(block)) mod.modResults.contents += '\n' + block + '\n';
  const conditional = "if (providers.environmentVariable('VANDROUKA_MAPKIT').orNull == '1') { android { defaultConfig { minSdk 26 } } }";
  if (!mod.modResults.contents.includes(conditional)) mod.modResults.contents += '\n' + conditional + '\n';
  return mod;
});
