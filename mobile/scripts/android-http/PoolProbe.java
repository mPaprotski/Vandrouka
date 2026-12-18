import java.io.IOException;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Connection;
import okhttp3.ConnectionPool;
import okhttp3.EventListener;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/** Standalone Android smoke test. Only reads the public Minsk catalog. */
public final class PoolProbe extends EventListener {
  private Connection previous;
  private boolean reused;
  private final String mode;

  private PoolProbe(String mode) { this.mode = mode; }

  @Override public void connectionAcquired(Call call, Connection connection) {
    reused = previous == connection;
    previous = connection;
    System.out.println(mode + " protocol=" + connection.protocol() + " reused=" + reused);
  }

  private void run(int seconds) throws InterruptedException {
    OkHttpClient.Builder builder = new OkHttpClient.Builder()
        .eventListener(this).callTimeout(10, TimeUnit.SECONDS);
    if (seconds > 0) builder.connectionPool(new ConnectionPool(5, seconds, TimeUnit.SECONDS));
    OkHttpClient client = builder.build();
    Request request = new Request.Builder().url("https://vandrouka-api.onrender.com/v1/places/47").build();
    int failures = 0;
    for (int i = 0; i < 3; i++) {
      if (i == 2) Thread.sleep(11000);
      long t = System.nanoTime();
      try (Response response = client.newBuilder().build().newCall(request).execute()) {
        if (response.code() != 200 || response.body().bytes().length == 0) throw new IOException("bad response");
        System.out.println(mode + " success ms=" + (System.nanoTime()-t)/1000000);
        if (seconds > 0 && i == 2 && reused) throw new AssertionError("stale connection reused");
      } catch (IOException e) {
        failures++;
        System.out.println(mode + " " + e.getClass().getSimpleName());
      }
    }
    client.connectionPool().evictAll();
    if (seconds > 0 && failures > 0) throw new AssertionError("failed reads: " + failures);
  }

  public static void main(String[] args) throws Exception {
    new PoolProbe("default").run(0);
    new PoolProbe("candidate").run(Integer.parseInt(args[0]));
  }
}
