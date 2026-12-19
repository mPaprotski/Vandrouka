import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.ConnectionPool;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.Request;
import okhttp3.Response;

/** JVM loopback fixture. No DNS, credentials, production requests or device needed. */
public final class PoolRegression {
  private static int read(OkHttpClient client, Request request) throws Exception {
    // Expo derives each request from a builder sharing the pool.
    try (Response response = client.newBuilder().build().newCall(request).execute()) {
      if (response.code() != 200) throw new AssertionError(response.code());
      return Integer.parseInt(response.body().string());
    }
  }

  private static void testHttp2(int seconds, int ping) throws Exception {
    try (MockWebServer server = new MockWebServer()) {
      var protocols = java.util.List.of(Protocol.H2_PRIOR_KNOWLEDGE);
      server.setProtocols(protocols);
      server.start();
      var client = new OkHttpClient.Builder().protocols(protocols)
          .connectionPool(new ConnectionPool(5, seconds, TimeUnit.SECONDS))
          .pingInterval(ping, TimeUnit.SECONDS).callTimeout(8, TimeUnit.SECONDS).build();
      var request = new Request.Builder().url(server.url("/")).build();
      try {
        for (int i = 0; i < 4; i++) {
          if (i == 2) Thread.sleep(21000);
          if (i == 3) Thread.sleep((seconds + 1L) * 1000);
          server.enqueue(new MockResponse().setBody("1"));
          read(client, request);
          int sequence = server.takeRequest(1, TimeUnit.SECONDS).getSequenceNumber();
          if (sequence != (i == 3 ? 0 : i)) throw new AssertionError("HTTP/2 sequence " + sequence);
        }
        if (server.getRequestCount() != 4) throw new AssertionError("extra HTTP calls");
        System.out.println("PASS: HTTP/2 burst, form idle reuse, expiry and request count");
      } finally {
        client.connectionPool().evictAll();
      }
    }
  }

  public static void main(String[] args) throws Exception {
    int seconds = Integer.parseInt(args[0]);
    int ping = Integer.parseInt(args[1]);
    if (seconds != 30 || ping != 3) throw new AssertionError("unexpected pool settings");
    testHttp2(seconds, ping);
    AtomicBoolean idle = new AtomicBoolean();
    var oldPorts = new java.util.HashSet<Integer>();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", exchange -> {
      try {
        int port = exchange.getRemoteAddress().getPort();
        if (!idle.get()) oldPorts.add(port);
        // A stale socket remains connected, but its reply never reaches the client in time.
        if (idle.get() && oldPorts.contains(port)) Thread.sleep(2000);
        if (exchange.getRequestURI().getPath().equals("/slow")) Thread.sleep(2500);
        byte[] bytes = Integer.toString(port).getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
      } finally {
        exchange.close();
      }
    });
    server.start();
    String base = "http://127.0.0.1:" + server.getAddress().getPort();
    Request request = new Request.Builder().url(base + "/").build();
    OkHttpClient baseline = new OkHttpClient.Builder().readTimeout(1, TimeUnit.SECONDS).build();
    OkHttpClient candidate = new OkHttpClient.Builder()
        .connectionPool(new ConnectionPool(5, seconds, TimeUnit.SECONDS))
        .pingInterval(ping, TimeUnit.SECONDS)
        .addNetworkInterceptor(chain -> {
          var req = chain.request();
          var protocol = chain.connection().protocol();
          boolean http1 = protocol == Protocol.HTTP_1_1 || protocol == Protocol.HTTP_1_0;
          return chain.proceed(http1 && req.header("Upgrade") == null
              ? req.newBuilder().header("Connection", "close").build() : req);
        })
        .readTimeout(8, TimeUnit.SECONDS).build();
    try {
      read(baseline, request);
      int initial = read(candidate, request);
      if (read(candidate, request) == initial) throw new AssertionError("unverified HTTP/1 reuse");
      Thread.sleep(3000);
      idle.set(true);
      if (read(candidate, request) == initial) throw new AssertionError("idle socket reused");
      try {
        read(baseline, request);
        throw new AssertionError("baseline did not reproduce stale read");
      } catch (SocketTimeoutException expected) {
        System.out.println("Default pool reproduced timeout");
      }
      read(candidate, request.newBuilder().url(base + "/slow").build());
      System.out.println("PASS: HTTP/1 fresh connection after idle, long active response");
    } finally {
      server.stop(0);
      candidate.connectionPool().evictAll();
      baseline.connectionPool().evictAll();
    }
  }
}
