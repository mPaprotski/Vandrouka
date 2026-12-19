# Android HTTP regression checks

Expo SDK 58 uses the React Native OkHttp factory for Android fetch. The config plugin
sets a 30-second idle lifetime and a 3-second HTTP/2 PING interval before React startup.
This covers a typical form edit without sending extra API requests. A missed pong
can end the connection, including active streams. PINGs use radio time and battery.
Regular HTTP/1.x requests use Connection: close because these sockets have no HTTP/2
liveness check. Upgrade requests keep their original headers.
It leaves the React cookie jar, HTTP cache, TLS verification, and
application deadlines intact. This affects all clients created by the provider
in this Android app. It does not change WebView, system networking or iOS.


Run these commands from mobile with Java 17+, Maven and installed Node dependencies.

```sh
node --experimental-strip-types --test tests/android-http-pool.test.mjs
work=$(mktemp -d)
mvn -B -q -f scripts/android-http/pom.xml org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath -Dmdep.outputFile="$work/okhttp.cp"
idle=$(node -p "require('./plugins/withAndroidHttpPool').idleSeconds")
ping=$(node -p "require('./plugins/withAndroidHttpPool').pingSeconds")
java -cp "$(cat "$work/okhttp.cp")" scripts/android-http/PoolRegression.java "$idle" "$ping"
```

The loopback server delays responses on connections that were open before the
idle interval. The default pool must time out, the HTTP/1.1 fallback must open a new
connection, and a slow active request must finish. MockWebServer separately checks
HTTP/2 burst reuse, reuse after 21 seconds, expiry and the HTTP request count.
When upgrading SDKs, check the Android release dependency with Gradle
`app:dependencyInsight --configuration releaseRuntimeClasspath --dependency com.squareup.okhttp3:okhttp`
and update pom.xml if needed. Verify the generated MainApplication in a native build.

## Optional USB probe

PoolProbe is a separate process on a connected test device. It reads only public
place 47. It makes six GET requests, does not install an APK or change networking,
and logs the negotiated protocol and actual connection reuse. Run after the
commands above. Set D8 to the path to d8 in your SDK build-tools directory.

```sh
javac --release 11 -cp "$(cat "$work/okhttp.cp")" -d "$work" scripts/android-http/PoolProbe.java
(
  IFS=: read -r -a jars < <(echo "$(cat "$work/okhttp.cp")")
  "$D8" --min-api 29 --output "$work" "$work/PoolProbe.class" "${jars[@]}"
  chmod 444 "$work/classes.dex"
  adb -d push "$work/classes.dex" /data/local/tmp/v14-okhttp.dex
  trap 'adb -d shell rm -f /data/local/tmp/v14-okhttp.dex' EXIT
  adb -d shell "CLASSPATH=/data/local/tmp/v14-okhttp.dex app_process /system/bin PoolProbe $idle $ping"
)
```

Use Bash for the snippet. The second arm expects a healthy HTTP/2 connection to survive a 21-second pause. A probe is not
a substitute for testing the signed APK. In that APK, wait 11 seconds after
searching for Роха, open the place, wait again, and request a 90-minute walk
from central Minsk. Verify receipt of the result with no duplicate submission.
