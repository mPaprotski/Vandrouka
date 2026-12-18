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
  assert.match(result, /ConnectionPool\(5, 2L, java\.util\.concurrent\.TimeUnit\.SECONDS\)/);
  assert.doesNotMatch(result, /readTimeout|callTimeout|cookieJar|sslSocketFactory|hostnameVerifier/);
});

test('unsupported startup or conflicting factory fails prebuild instead of silently overriding it', () => {
  for (const java of [source.replace('loadReactNative(this)', ''), source.replace('super.onCreate()', ''),
    source + 'OkHttpClientProvider.setOkHttpClientFactory {}']) {
    assert.throws(() => plugin.configureApplication(java), /Check Android startup/);
  }
});
