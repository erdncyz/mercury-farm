package mercury;

import io.appium.java_client.AppiumBy;
import io.appium.java_client.android.AndroidDriver;
import io.appium.java_client.ios.IOSDriver;
import org.openqa.selenium.WebElement;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

import static mercury.MercuryClient.env;

/**
 * PASSING EXAMPLE TEST — opens Settings, taps into a sub-screen (iOS: "General"),
 * verifies it, exits 0. The run ends as "Passed" on the Builds page.
 * Usage: appium running on :4723, then
 *   mvn -q compile exec:java -Dexec.mainClass=mercury.SettingsTestPass
 * <p>
 * BAŞARILI ÖRNEK TEST — Ayarlar'ı açar, alt ekrana girer (iOS: "Genel"),
 * doğrular, exit 0 ile biter. Koşum Builds sayfasında "Passed" olur.
 */
public class SettingsTestPass {

    public static void main(String[] args) throws Exception {
        String runName = env("MERCURY_RUN",
            "settings-pass-" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")));

        AppiumSession.withSession(runName, (driver, type) -> {
            // Step 1: open Settings on its first page. The test before this one may have left another page open.
            // Adım 1: Ayarlar'ı ilk sayfasında aç. Önceki bir test başka bir sayfayı açık bırakmış olabilir.
            if ("ios".equals(type)) {
                IOSDriver ios = (IOSDriver) driver;
                ios.terminateApp("com.apple.Preferences");
                ios.activateApp("com.apple.Preferences");

                // Step 2: tap "General" ("Genel" on Turkish devices)
                WebElement general = driver.findElement(AppiumBy.xpath(
                    "//XCUIElementTypeCell[.//XCUIElementTypeStaticText[@name='General' or @name='Genel']]"
                ));
                System.out.println("Settings opened / Ayarlar açıldı");
                general.click();
                System.out.println("Tapped 'General' / 'Genel'e tıklandı");

                // Step 3: verify the General screen / Adım 3: Genel ekranını doğrula
                driver.findElement(AppiumBy.xpath(
                    "//XCUIElementTypeNavigationBar[@name='General' or @name='Genel']"
                ));
                System.out.println("General screen verified / Genel ekranı doğrulandı");
            }
            else {
                AndroidDriver android = (AndroidDriver) driver;
                android.terminateApp("com.android.settings");
                android.activateApp("com.android.settings");

                // Step 2: tap the second row of the list (works in any language; the first row is often the account)
                // Adım 2: listenin ikinci satırına dokun (her dilde çalışır; ilk satır çoğunlukla hesaptır)
                WebElement row = driver.findElement(AppiumBy.xpath(
                    "(//android.widget.TextView[@resource-id='android:id/title'])[2]"
                ));
                System.out.println("Settings opened / Ayarlar açıldı");
                String title = row.getText();
                String firstPage = android.currentActivity();
                row.click();
                System.out.printf("Tapped '%s' / '%s' tıklandı%n", title, title);

                // Step 3: verify that its page opened / Adım 3: sayfasının açıldığını doğrula
                for (int i = 0; firstPage.equals(android.currentActivity()); i++) {
                    if (i == 20) {
                        throw new AssertionError("No other page opened / Başka bir sayfa açılmadı");
                    }
                    Thread.sleep(500);
                }
                System.out.println("Page verified / Sayfa doğrulandı");
            }

            System.out.println();
            System.out.println("✅ TEST PASSED / TEST BAŞARILI");
        });
    }
}
