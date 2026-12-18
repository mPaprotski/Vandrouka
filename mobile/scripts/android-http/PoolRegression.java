import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.ConnectionPool;
import okhttp3.OkHttpClient;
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

  public static void main(String[] args) throws Exception {
    int seconds = Integer.parseInt(args[0]);
    if (seconds <= 0 || seconds >= 10) throw new AssertionError("invalid idle limit");
    AtomicBoolean idle = new AtomicBoolean();
    var oldPorts = new java.util.HashSet<Integer>();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", exchange -> {
      try {
        int port = exchange.getRemoteAddress().getPort();
        if (!idle.get()) oldPorts.add(port);
        // A stale socket remains connected, but its reply never reaches the client in time.
        if (idle.get() && oldPorts.contains(port)) Thread.sleep(2000);
        if (exchange.getRequestURI().getPath().equals("/slow")) Thread.sleep(seconds * 1000L + 500);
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
        .readTimeout(8, TimeUnit.SECONDS).build();
    try {
      read(baseline, request);
      int initial = read(candidate, request);
      if (read(candidate, request) != initial) throw new AssertionError("burst lost reuse");
      Thread.sleep(seconds * 1000L + 1000);
      idle.set(true);
      if (read(candidate, request) == initial) throw new AssertionError("idle socket reused");
      try {
        read(baseline, request);
        throw new AssertionError("baseline did not reproduce stale read");
      } catch (SocketTimeoutException expected) {
        System.out.println("Default pool reproduced timeout");
      }
      read(candidate, request.newBuilder().url(base + "/slow").build());
      System.out.println("PASS: burst reuse, fresh connection after idle, long active response");
    } finally {
      server.stop(0);
      candidate.connectionPool().evictAll();
      baseline.connectionPool().evictAll();
    }
  }
}
