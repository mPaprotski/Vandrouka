const { withMainApplication } = require('expo/config-plugins');

const idleSeconds = 2;
const provider = 'com.facebook.react.modules.network.OkHttpClientProvider';
const marker = '// Vandrouka Android HTTP pool';

function configureApplication(source) {
  if (source.includes(marker)) return source;
  const anchor = 'super.onCreate()';
  const position = source.indexOf(anchor);
  const startup = source.indexOf('loadReactNative(this)');
  if (position < 0 || position !== source.lastIndexOf(anchor) || startup < position ||
      source.includes('setOkHttpClientFactory')) {
    throw new Error('Check Android startup and OkHttp factory before installing the Vandrouka pool');
  }

  // Expo SDK 58 fetch uses OkHttpClientProvider.createClient(context). Configure
  // its factory before the JS runtime starts, not just NetworkingModule.
  return source.replace(anchor, `${anchor}
    ${marker}
    ${provider}.setOkHttpClientFactory {
      ${provider}.createClientBuilder(applicationContext)
        .connectionPool(okhttp3.ConnectionPool(5, ${idleSeconds}L, java.util.concurrent.TimeUnit.SECONDS))
        .build()
    }`);
}

module.exports = function withAndroidHttpPool(config) {
  return withMainApplication(config, mod => {
    if (mod.modResults.language !== 'kt') throw new Error('Expected Kotlin MainApplication');
    mod.modResults.contents = configureApplication(mod.modResults.contents);
    return mod;
  });
};
module.exports.configureApplication = configureApplication;
module.exports.idleSeconds = idleSeconds;
