import java.nio.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import static java.lang.StrictMath.*;

/** Run from apps/mobile with JDK 17+ and exactly one of --write / --check. */
public class GenerateAudio {
  static final int R = 24000;
  static final double tau = 2 * PI;
  static final Path raw = Path.of("modules/meditation-audio/android/src/main/res/raw");
  static int state;
  static double noise() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state / 2147483648.0;
  }
  static double smooth(double f) { return .5 - .5 * cos(PI * f); }
  static double tone(double hz, double t, double length) {
    return sin(tau * round(hz * length) * t / length);
  }
  static byte[] render(int index, double length) {
    int n = (int)(length * R);
    double[] x = new double[n];
    state = 0xfee19a + index;
    double mid = 0, low = 0, high = 0;
    for (int i = 0; i < n + (index < 2 ? R : 0); i++) {
      double t = i / (double) R, a = 0;
      if (index < 2) {
        double white = noise();
        mid += .29 * (white - mid);
        low += .043 * (mid - low);
        high += .84 * (white - high);
        double swell = .59 + .28 * sin(tau * t / 8) + .12 * sin(tau * t / 6 + 1);
        a = index == 0 ? .55 * mid + .22 * high + low : (low * 3 + mid * swell) * swell;
        if (i < R) a *= smooth(t);
        if (i >= n) a *= 1 - smooth(t - length);
      } else if (index == 2) {
        a = .48 * tone(110,t,length) + .18 * tone(110.25,t,length) + .29 * tone(165,t,length)
          + .27 * tone(220,t,length) + .14 * tone(330.125,t,length);
      } else if (index == 3) {
        double[] roots = {146.83, 110, 130.81, 98};
        for (int chord = 0; chord < 4; chord++) {
          double u = (t + length - chord * 12) % length;
          if (u >= 24) continue;
          double h = roots[chord];
          a += smooth(u / 12) * (.44 * tone(h,t,length) + .34 * tone(1.5*h,t,length)
            + .24 * tone(2*h,t,length) + .13 * tone(2.25*h,t,length) + .09 * tone(3*h+.17,t,length));
        }
      } else {
        double f = index == 4 ? 523.25 : 392;
        a = (sin(tau*f*t) + .42*sin(tau*(f+1.1)*t) + exp(-2*t)*(.48*sin(tau*f*2.736*t)
          + .18*sin(tau*f*5.42*t))) * exp(-3*t/length) * smooth(min(1,t/.012)) * smooth(min(1,(n-1-i)/(.4*R)));
      }
      x[i % n] += a;
    }
    if (index == 0) {
      for (int k = 0; k < 1350; k++) {
        int start = (int)(abs(noise())*n);
        double f = 900 + abs(noise()) * 2400;
        for (int j = 0; j < 1200; j++) {
          double t = j / (double)R;
          x[(start+j)%n] += .26 * exp(-120*t) * sin(tau*f*t*(1+3*t)) * smooth(min(1,t/.002));
        }
      }
    }
    double mean = index < 4 ? Arrays.stream(x).average().orElseThrow() : 0;
    double peak = 0, energy = 0;
    for (double v : x) { peak = max(peak,abs(v-mean)); energy += (v-mean)*(v-mean); }
    double gain = index < 4 ? min(13900 / peak, 3050/sqrt(energy/n)) : 17400 / peak;
    ByteBuffer bytes = ByteBuffer.allocate(n*2).order(ByteOrder.LITTLE_ENDIAN);
    for (double v : x) bytes.putShort((short)round((v-mean)*gain));
    if (index < 4) {
      double jump = abs(x[n-1]-x[0]), maxJump = 0;
      for (int i=1;i<n;i++) maxJump = max(maxJump,abs(x[i]-x[i-1]));
      if (jump > maxJump*1.1) throw new AssertionError("seam");
      for (int i=0; i<n; i+=R/4) {
        double sum = 0;
        for (int j=0;j<R/2;j++) sum += pow((x[(i+j)%n]-mean)*gain,2);
        if (sqrt(sum*2/R)<200) throw new AssertionError("silent bed");
      }
    }
    return bytes.array();
  }
  static void verify(Path file, byte[] data, boolean write) throws Exception {
    if (write) Files.write(file,data);
    else if (!Arrays.equals(Files.readAllBytes(file), data)) throw new AssertionError(file);
  }
  public static void main(String[] args) throws Exception {
    if (args.length!=1 || !Set.of("--write","--check").contains(args[0])) throw new IllegalArgumentException();
    boolean write = args[0].equals("--write");
    if (write) Files.createDirectories(raw);
    String[] names = {"amb_rain","amb_waves","amb_drone","bgm_dawn","bell_interval","bell_end"};
    double[] lengths = {20,24,16,48,2.5,4.5};
    StringBuilder manifest = new StringBuilder();
    for (int i=0; i<names.length; i++) {
      byte[] data = render(i,lengths[i]);
      String file = names[i]+".pcm";
      verify(raw.resolve(file),data,write);
      manifest.append(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)))
        .append(" ").append(data.length).append(" ").append(file).append("\n");
    }
    verify(Path.of("scripts/meditation/audio.sha256"),manifest.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8),write);
    System.out.print(manifest);
  }
}
