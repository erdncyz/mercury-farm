# ==============================================================================
# PASSING EXAMPLE TEST — opens the Settings app, taps into a sub-screen,
# verifies it, finishes with PASS (exit 0). The run ends as "Passed" on Builds.
#
# Usage:
#   gem install appium_lib_core
#   appium --address 127.0.0.1 --port 4723        # in another terminal
#   export MERCURY_BASE_URL=... MERCURY_TOKEN=... MERCURY_TYPE=android|ios
#   ruby settings_test_pass.rb
#
# ==============================================================================
# BAŞARILI ÖRNEK TEST — Ayarlar uygulamasını açar, bir alt ekrana (iOS'ta
# "Genel") girer, doğrular ve PASS ile biter (exit 0). Koşum Builds'de "Passed" olur.
#
# Çalıştırma:
#   gem install appium_lib_core
#   appium --address 127.0.0.1 --port 4723        # ayrı bir terminalde
#   export MERCURY_BASE_URL=... MERCURY_TOKEN=... MERCURY_TYPE=android|ios
#   ruby settings_test_pass.rb
require_relative 'appium_session'

run_name = ENV.fetch('MERCURY_RUN', "settings-pass-#{Time.now.strftime('%Y%m%d-%H%M%S')}")

with_mercury_appium_session(run_name: run_name) do |driver, type|
  # Step 1: open Settings on its first page. The test before this one may have left another page open.
  # Adım 1: Ayarlar'ı ilk sayfasında aç. Önceki bir test başka bir sayfayı açık bırakmış olabilir.
  app_id = type == 'ios' ? 'com.apple.Preferences' : 'com.android.settings'
  driver.terminate_app(app_id)
  driver.activate_app(app_id)

  if type == 'ios'

    # Step 2: tap "General" (cihaz diline göre "Genel")
    general = driver.find_element(
      :xpath,
      "//XCUIElementTypeCell[.//XCUIElementTypeStaticText[@name='General' or @name='Genel']]"
    )
    puts 'Settings opened / Ayarlar açıldı'
    general.click
    puts "Tapped 'General' / 'Genel'e tıklandı"

    # Step 3: verify the General screen opened / Adım 3: Genel ekranı doğrula
    driver.find_element(
      :xpath,
      "//XCUIElementTypeNavigationBar[@name='General' or @name='Genel']"
    )
    puts 'General screen verified / Genel ekranı doğrulandı'
  else
    # Step 2: tap the second row of the list (works in any language; the first row is often the account)
    # Adım 2: listenin ikinci satırına dokun (her dilde çalışır; ilk satır çoğunlukla hesaptır)
    row = driver.find_element(:xpath, "(//android.widget.TextView[@resource-id='android:id/title'])[2]")
    puts 'Settings opened / Ayarlar açıldı'
    title = row.text
    first_page = driver.current_activity
    row.click
    puts "Tapped '#{title}' / '#{title}' tıklandı"

    # Step 3: verify that its page opened / Adım 3: sayfasının açıldığını doğrula
    Selenium::WebDriver::Wait.new(timeout: 10).until { driver.current_activity != first_page }
    puts 'Page verified / Sayfa doğrulandı'
  end

  puts ''
  puts '✅ TEST PASSED / TEST BAŞARILI'
end
