# Android HTTP regression checks

Expo SDK 58 uses the React Native OkHttp factory for Android fetch. The config plugin
sets a two-second **idle** lifetime for each client pool before React startup.
It leaves the React cookie jar, HTTP cache, TLS verification, active calls and
application deadlines intact. This affects all clients created by the provider
in this Android app. It does not change WebView, system networking or iOS.
New handshakes after idle periods are an intentional cost.

Run these commands from mobile with Java 17+, Maven and installed Node dependencies.

```sh
node --experimental-strip-types --test tests/android-http-pool.test.mjs
work=$(mktemp -d)
mvn -B -q -f scripts/android-http/pom.xml org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath -Dmdep.outputFile="$work/okhttp.cp"
idle=$(node -p "require('./plugins/withAndroidHttpPool').idleSeconds")
java -cp "$(cat "$work/okhttp.cp")" scripts/android-http/PoolRegression.java "$idle"
```

The loopback server delays responses on connections that were open before the
idle interval. The default pool must time out, the shorter pool must replace the
connection, and a slow active request must finish. This is an HTTP/1.1 fixture.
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
  adb -d shell "CLASSPATH=/data/local/tmp/v14-okhttp.dex app_process /system/bin PoolProbe $idle"
)
```

Use Bash for the snippet. A healthy network may pass both arms. A probe is not
a substitute for testing the signed APK. In that APK, wait 11 seconds after
searching for Роха, open the place, wait again, and request a 90-minute walk
from central Minsk. Verify receipt of the result with no duplicate submission.
