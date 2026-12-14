# Brave Proxy

Brave içinde birden fazla Squid/HTTP proxy profilini saklayıp tek tıkla değiştiren Manifest V3 eklentisi.

## Brave'e yükleme

1. [Releases](https://github.com/minoricin/brave-proxy/releases/latest) sayfasından `brave-proxy-*.zip` dosyasını indirip bir klasöre çıkarın (ya da bu repoyu indirin).
2. Brave'de `brave://extensions` adresini açın, sağ üstten **Geliştirici modu**nu açın.
3. **Paketlenmemiş öğe yükle** seçeneğine basıp çıkardığınız klasörü seçin.
4. Eklenti ayrıntılarında **Gizli modda izin ver** seçeneğini açın.

Klasörü silmeyin veya taşımayın; eklenti doğrudan o klasörden çalışır. Paketlenmemiş yükleme, Brave'in mağaza dışı `.crx` dosyalarına uyguladığı doğrulama kilidine takılmaz.

## Özellikler

- Birden fazla proxy profili: IP/host, port, kullanıcı adı ve parola.
- Profil eklerken proxy host adresinin ülkesi otomatik gösterilir.
- Popup içinden tek tıkla aktif proxy değiştirilebilir veya kapatılabilir.
- Normal ve gizli Brave pencereleri için ayrı aktif profil tutulur.
- Proxy kimlik doğrulaması `webRequestAuthProvider` ile otomatik yapılır.
- Ayar yalnızca eklentinin kurulu olduğu Brave profilini etkiler; Windows sistem proxy'sini ve diğer tarayıcıları değiştirmez.
- Çoklu dil: arayüz Brave'in arayüz dilini izler (Türkçe, İngilizce, Almanca, İspanyolca). Yeni dil dosyaları `_locales/<dil>/messages.json` eklenerek genişletilebilir; `default_locale` İngilizce'dir, eksik anahtarlar İngilizceye düşer.

## Gizli pencere

Eklenti ayrıntılarında **Gizli modda izin ver** açık olmalı. Gizli pencerede popup'ı açıp normal pencereden ayrı bir aktif profil seçebilirsiniz. Gizli pencere izni kapalıysa proxy uygulanmaz.

## Geliştirme kontrolü

```powershell
node test/validate.mjs
node --check background.js
node --check popup.js
```

Geçici bir Brave profiliyle gerçek yükleme ve proxy testi:

```powershell
$env:PROXY_HOST="203.0.113.10"; $env:PROXY_PORT="3128"; $env:PROXY_USER="kullanici"; $env:PROXY_PASS="parola"
node test/smoke.mjs
```

Test; eklentinin yüklendiğini, ülke sorgusunu, proxy ayarının uygulandığını ve sayfa trafiğinin proxy IP'sinden çıktığını doğrular. `PROXY_HOST` verilmezse yalnızca yükleme ve API kontrolü yapılır. Gerçek Brave profilinize dokunmaz.

Dil testleri (popup metinleri ve hata mesajları 4 dilde):

```powershell
node test/i18n.mjs
node test/i18n-errors.mjs
```

## Notlar

- Ülke sorgusu `ipwho.is` servisine proxy host adresini gönderir. Servis kullanılamazsa profil yine kaydedilir ve ülke alanı boş kalır.
- Kullanıcı adı ve parolalar Brave'in `chrome.storage.local` alanında düz metin tutulur. Bu alanı cihazınızdaki Brave profili korur; eklentiye güvenmediğiniz bir kod eklemeyin.
- Bu sürüm HTTP proxy şemasını kullanır; Squid'in HTTP proxy ve HTTPS CONNECT desteğiyle çalışır. SOCKS profilleri bu sürümün kapsamı dışındadır.
- Popup her tıklamada bağlantıyı ayrıca test etmez; hatalı proxy Brave'in ağ hatası olarak görünür. Gerçek bağlantı `test/smoke.mjs` ile doğrulanabilir.
