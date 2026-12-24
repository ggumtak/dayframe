import java.nio.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import static java.lang.StrictMath.*;

/** Makes the two bells and pins the four backgrounds, which are recordings (SOURCES.md). Run from apps/mobile with JDK 17+ and exactly one of --write / --check. */
public class GenerateAudio {
  static final int R = 24000;
  static final double tau = 2 * PI;
  static final Path raw = Path.of("modules/meditation-audio/android/src/main/res/raw");
  static double smooth(double f) { return .5 - .5 * cos(PI * f); }
  static byte[] render(double f, double length) {
    int n = (int)(length * R);
    double[] x = new double[n];
    double peak = 0;
    for (int i = 0; i < n; i++) {
      double t = i / (double) R;
      x[i] = (sin(tau*f*t) + .42*sin(tau*(f+1.1)*t) + exp(-2*t)*(.48*sin(tau*f*2.736*t)
        + .18*sin(tau*f*5.42*t))) * exp(-3*t/length) * smooth(min(1,t/.012)) * smooth(min(1,(n-1-i)/(.4*R)));
      peak = max(peak,abs(x[i]));
    }
    double gain = 17400 / peak;
    ByteBuffer bytes = ByteBuffer.allocate(n*2).order(ByteOrder.LITTLE_ENDIAN);
    for (double v : x) bytes.putShort((short)round(v*gain));
    return bytes.array();
  }
  static void verify(Path file, byte[] data, boolean write) throws Exception {
    if (write) Files.write(file,data);
    else if (!Arrays.equals(Files.readAllBytes(file), data)) throw new AssertionError(file);
  }
  static String line(String file, byte[] data) throws Exception {
    return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)) + " " + data.length + " " + file + "\n";
  }
  public static void main(String[] args) throws Exception {
    if (args.length!=1 || !Set.of("--write","--check").contains(args[0])) throw new IllegalArgumentException();
    boolean write = args[0].equals("--write");
    if (write) Files.createDirectories(raw);
    String[] names = {"bell_interval","bell_end"};
    double[] pitches = {523.25,392}, lengths = {2.5,4.5};
    StringBuilder manifest = new StringBuilder();
    for (int i=0; i<names.length; i++) {
      byte[] data = render(pitches[i],lengths[i]);
      String file = names[i]+".pcm";
      verify(raw.resolve(file),data,write);
      manifest.append(line(file,data));
    }
    for (String name : List.of("amb_rain","amb_waves","amb_drone","bgm_dawn"))
      manifest.append(line(name+".ogg",Files.readAllBytes(raw.resolve(name+".ogg"))));
    verify(Path.of("scripts/meditation/audio.sha256"),manifest.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8),write);
    System.out.print(manifest);
  }
}
