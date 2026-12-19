import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import plugin from '../plugins/withAndroidHttpPool.js';

const source = `class MainApplication {
  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}`;

test('Android config installs the Expo fetch factory before React startup exactly once', () => {
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url)));
  assert.ok(config.expo.plugins.includes('./plugins/withAndroidHttpPool'));
  const result = plugin.configureApplication(source);
  assert.equal(plugin.configureApplication(result), result);
  assert.equal(result.match(/setOkHttpClientFactory/g)?.length, 1);
  assert.ok(result.indexOf('super.onCreate()') < result.indexOf('setOkHttpClientFactory'));
  assert.ok(result.indexOf('setOkHttpClientFactory') < result.indexOf('loadReactNative(this)'));
  assert.match(result, /OkHttpClientProvider\.createClientBuilder\(applicationContext\)/);
  assert.match(result, /ConnectionPool\(5, 30L, java\.util\.concurrent\.TimeUnit\.SECONDS\)/);
  assert.doesNotMatch(result, /readTimeout|callTimeout|cookieJar|sslSocketFactory|hostnameVerifier/);
});

test('unsupported startup or conflicting factory fails prebuild instead of silently overriding it', () => {
  for (const java of [source.replace('loadReactNative(this)', ''), source.replace('super.onCreate()', ''),
    source + 'OkHttpClientProvider.setOkHttpClientFactory {}']) {
    assert.throws(() => plugin.configureApplication(java), /Check Android startup/);
  }
});

test('HTTP/2 uses bounded transport pings and HTTP/1 fallback preserves upgrades', () => {
  const result = plugin.configureApplication(source);
  assert.match(result, /pingInterval\(3L, java\.util\.concurrent\.TimeUnit\.SECONDS\)/);
  assert.match(result, /HTTP_1_1.*HTTP_1_0/);
  assert.match(result, /http1 && request.header\("Upgrade"\) == null/);
  assert.match(result, /header\("Connection", "close"\)/);
  assert.equal(result.match(/chain\.proceed\(/g)?.length, 1);
  assert.doesNotMatch(result, /retryOnConnectionFailure|newCall|\.execute\(/);
});

test('prebuild replaces the previous two-second factory instead of leaving it installed', () => {
  const old = source.replace('super.onCreate()', `super.onCreate()
    // Vandrouka Android HTTP pool
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(applicationContext)
        .connectionPool(okhttp3.ConnectionPool(5, 2L, java.util.concurrent.TimeUnit.SECONDS))
        .build()
    }`);
  assert.equal(plugin.configureApplication(old), plugin.configureApplication(source));
  assert.throws(() => plugin.configureApplication(source + '// Vandrouka Android HTTP pool'), /Check Android/);
});
