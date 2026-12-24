package mercury;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** Tiny adb helper / Küçük adb yardımcısı. */
final class Adb {
    private Adb() {}

    /**
     * Android: adb must connect on the MACHINE where Appium runs. adb tells of a failure only in
     * its text, and a device can need a moment after "connect", so wait until it is there.
     *
     * Android: adb, Appium'un çalıştığı MAKİNEDE bağlanmalı. adb hatayı yalnızca metin olarak
     * yazar, cihazın açılması da "connect"ten sonra biraz sürebilir; hazır olana kadar bekle.
     */
    static void connect(String remote) {
        System.out.println(adb("connect", remote));
        for (int i = 0; i < 50; i++) {
            if (adb("-s", remote, "get-state").equals("device")) {
                return;
            }
            pause(200);
        }
        throw new RuntimeException("adb cannot use / adb kullanamıyor: " + remote
            + ". Is ~/.android/adbkey.pub in Settings > Keys > ADB Keys? / Anahtar orada kayıtlı mı?");
    }

    private static String adb(String... args) {
        List<String> command = new ArrayList<>(List.of("adb"));
        command.addAll(List.of(args));
        try {
            Process p = new ProcessBuilder(command).redirectErrorStream(true).start();
            String output = new String(p.getInputStream().readAllBytes()).trim();
            p.waitFor();
            return output;
        }
        catch (IOException e) {
            throw new RuntimeException("adb does not start / adb başlamıyor", e);
        }
        catch (InterruptedException e) {
            throw new RuntimeException(e);
        }
    }

    private static void pause(long millis) {
        try {
            Thread.sleep(millis);
        }
        catch (InterruptedException e) {
            throw new RuntimeException(e);
        }
    }
}
