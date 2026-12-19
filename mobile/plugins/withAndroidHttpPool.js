const { withMainApplication } = require('expo/config-plugins');

const idleSeconds = 30;
const pingSeconds = 3;
const provider = 'com.facebook.react.modules.network.OkHttpClientProvider';
const marker = '// Vandrouka Android HTTP pool';

function configureApplication(source) {
  // Expo can rerun prebuild on an existing native project, including #14.
  const old = source.indexOf(marker);
  if (old >= 0) {
    const end = source.indexOf('\n    }', old);
    if (end < 0 || !source.startsWith(marker + '\n    ' + provider + '.setOkHttpClientFactory {', old)) {
      throw new Error('Check Android startup before replacing the Vandrouka pool');
    }
    source = source.slice(0, old).trimEnd() + source.slice(end + 6);
  }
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
        .pingInterval(${pingSeconds}L, java.util.concurrent.TimeUnit.SECONDS)
        // HTTP/1.x has no PING. Do not retain unverified idle sockets.
        .addNetworkInterceptor { chain ->
          val request = chain.request()
          val protocol = chain.connection()?.protocol()
          val http1 = protocol == okhttp3.Protocol.HTTP_1_1 || protocol == okhttp3.Protocol.HTTP_1_0
          chain.proceed(if (http1 && request.header("Upgrade") == null)
            request.newBuilder().header("Connection", "close").build() else request)
        }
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
module.exports.pingSeconds = pingSeconds;
