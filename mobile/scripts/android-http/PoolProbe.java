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

  private void run(int seconds, int ping) throws InterruptedException {
    OkHttpClient.Builder builder = new OkHttpClient.Builder()
        .eventListener(this).callTimeout(10, TimeUnit.SECONDS);
    if (ping > 0) builder.pingInterval(ping, TimeUnit.SECONDS);
    builder.connectionPool(new ConnectionPool(5, seconds, TimeUnit.SECONDS));
    OkHttpClient client = builder.build();
    Request request = new Request.Builder().url("https://vandrouka-api.onrender.com/v1/places/47").build();
    int failures = 0;
    for (int i = 0; i < 3; i++) {
      if (i == 2) Thread.sleep(21000);
      long t = System.nanoTime();
      try (Response response = client.newBuilder().build().newCall(request).execute()) {
        if (response.code() != 200 || response.body().bytes().length == 0) throw new IOException("bad response");
        System.out.println(mode + " success ms=" + (System.nanoTime()-t)/1000000);
        if (i == 2 && ping == 0 && reused) throw new AssertionError("baseline reused expired socket");
        if (i == 2 && ping > 0 && (!reused || response.protocol() != okhttp3.Protocol.HTTP_2)) {
          throw new AssertionError("expected HTTP/2 reuse after form idle");
        }
      } catch (IOException e) {
        failures++;
        System.out.println(mode + " " + e.getClass().getSimpleName());
      }
    }
    client.connectionPool().evictAll();
    if (seconds > 0 && failures > 0) throw new AssertionError("failed reads: " + failures);
  }

  public static void main(String[] args) throws Exception {
    new PoolProbe("previous").run(2, 0);
    new PoolProbe("candidate").run(Integer.parseInt(args[0]), Integer.parseInt(args[1]));
  }
}
