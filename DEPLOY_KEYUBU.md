# Cevher Akademi — Keyubu VPS (Ubuntu) Kurulum ve Yayınlama Rehberi

Bu rehber, **Cevher Akademi** uygulamasını Keyubu üzerinden aldığınız bir **Ubuntu VPS** sunucusuna sıfırdan kurup **ücretsiz alan adı + ücretsiz HTTPS (SSL)** ile yayına almanız için adım adım ve anlaşılır şekilde hazırlanmıştır.

> **Önemli Not:** Komutlarda geçen `SUNUCU_IP`, `alanadiniz.duckdns.org` ve `GUCLU_OGRETMEN_SIFRENIZ` kısımlarını kendi bilgilerinizle değiştirmeyi unutmayın.

---

## 1. Sunucuya Bağlanma ve İlk Hazırlık

Bilgisayarınızda **PowerShell** (Windows) veya **Terminal** (macOS/Linux) açıp SSH ile bağlanın:

```bash
ssh root@SUNUCU_IP
```

Ardından paketleri güncelleyin ve gerekli temel araçları kurun:

```bash
apt update && apt upgrade -y
apt install -y curl git unzip nano ufw
```

---

## 2. Projeyi Sunucuya Yükleme (3 Farklı Yöntem)

Sunucuda uygulama klasörünü oluşturun:

```bash
mkdir -p /var/www/cevher-akademi
```

### Yöntem A: FileZilla (Görsel Arayüz — Yeni Başlayanlar İçin En Kolayı)
1. Bilgisayarınıza **FileZilla Client** kurun.
2. **Dosya → Site Yöneticisi → Yeni Site** seçin:
   - Protokol: **SFTP - SSH File Transfer Protocol**
   - Sunucu: `SUNUCU_IP` | Port: `22`
   - Kullanıcı: `root` | Şifre: VPS şifreniz
3. Sağ tarafta `/var/www/cevher-akademi` klasörüne girin.
4. Proje dosyalarınızı (`server.js`, `package.json`, `public/`, `data/` vb.) sürükleyip bırakın.
   - **İpucu:** `node_modules` klasörünü **yüklemeyin**; sunucuda `npm install` ile çok daha hızlı ve uyumlu kurulur.
   - Güncelleme yaparken canlı sunucudaki `data/db.json` dosyasının üzerine **yazmayın** (öğrenci puanları/satın almaları silinmesin).

### Yöntem B: SCP Komutu (PowerShell / Terminal)
Proje klasörünün bulunduğu dizinde:

```bash
scp -r server.js package.json package-lock.json public data root@SUNUCU_IP:/var/www/cevher-akademi/
```

*(Eğer `node_modules` istemeden tüm klasörü gönderecekseniz önce `.zip` yapıp gönderip sunucuda `unzip` edebilirsiniz.)*

### Yöntem C: Git ile Çekme
Projeniz bir Git deposundaysa (örneğin GitHub):

```bash
cd /var/www
git clone https://github.com/KULLANICI/REPO_ADI.git cevher-akademi
```

---

## 3. Node.js LTS ve Paketlerin Kurulumu

Ubuntu üzerinde güncel **Node.js 20 LTS** kurulumu:

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
node -v
npm -v
```

Proje klasörüne girip bağımlılıkları yükleyin:

```bash
cd /var/www/cevher-akademi
npm install --production
```

*(Eğer `package.json` içinde `production` dışı gereken bir paket yoksa `npm install` da çalıştırabilirsiniz.)*

---

## 4. `TEACHER_PASS` Ortam Değişkeni ve PM2 ile Sürekli Çalıştırma

Uygulamanın öğretmen paneli şifresini güvenli tutmak için `TEACHER_PASS` ortam değişkenini ayarlayın ve **PM2** ile uygulamanın sunucu yeniden başlasa bile ayakta kalmasını sağlayın.

PM2’yi kurun:

```bash
npm install -g pm2
```

Önerilen yöntem olarak proje dizininde bir `ecosystem.config.cjs` (veya `.js`) oluşturun:

```bash
nano /var/www/cevher-akademi/ecosystem.config.cjs
```

İçine şunu yapıştırıp şifrenizi değiştirin (`Ctrl+O`, `Enter`, `Ctrl+X` ile kaydedin):

```js
module.exports = {
  apps: [
    {
      name: "cevher-akademi",
      script: "server.js",
      cwd: "/var/www/cevher-akademi",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        TEACHER_PASS: "GUCLU_OGRETMEN_SIFRENIZ"
      }
    }
  ]
};
```

> **Alternatif (Tek Satır Başlatma):**
> ```bash
> TEACHER_PASS="GUCLU_OGRETMEN_SIFRENIZ" PORT=3000 pm2 start server.js --name cevher-akademi
> ```
> *Not:* `ecosystem.config.cjs` kullanırsanız `pm2 restart cevher-akademi --update-env` yaptığınızda şifre ayarınız kaybolmaz.

Şimdi uygulamayı başlatın ve sunucu açılışında otomatik çalışması için kaydedin:

```bash
cd /var/www/cevher-akademi
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

`pm2 startup` komutunun ekranda verdiği **tek satırlık `sudo env ...` komutunu** kopyalayıp çalıştırın.

### Faydalı PM2 Komutları
```bash
pm2 status                         # Durumu gör
pm2 logs cevher-akademi            # Canlı logları izle
pm2 restart cevher-akademi         # Yeniden başlat
pm2 stop cevher-akademi            # Durdur
```

Test için sunucunun kendi içinden yanıt alıp almadığını kontrol edin:

```bash
curl -I http://localhost:3000
```

`HTTP/1.1 200 OK` görüyorsanız uygulama sağlıklı çalışıyor demektir.

---

## 5. Güvenlik Duvarı (UFW) Temel Ayarları

SSH bağlantınızı **kapatmadan önce** mutlaka `22` portuna izin verin:

```bash
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable
ufw status
```

> **Güvenlik İpucu:** Caddy veya Cloudflare Tunnel kullanıyorsanız `3000` portunu dışarıya açmanıza **gerek yoktur**. Doğrudan IP:3000 ile test etmek isterseniz geçici olarak `ufw allow 3000/tcp` açıp sonra `ufw delete allow 3000/tcp` ile kapatabilirsiniz.

---

## 6. Ücretsiz Alan Adı ve Ücretsiz HTTPS / SSL Bağlama

İki harika ücretsiz yöntemden size uygun olanı seçebilirsiniz:

### Seçenek A: DuckDNS + Caddy (Önerilen — Otomatik Let's Encrypt SSL + WebSocket)

**Adım 1 — Ücretsiz DuckDNS alt alan adı alın**
1. [https://www.duckdns.org](https://www.duckdns.org) sitesine ücretsiz giriş yapın.
2. İstediğiniz alt alan adını oluşturun (ör. `cevher-akademi` → `cevher-akademi.duckdns.org`).
3. **current ip** alanına Keyubu VPS’inizin genel IP adresini (`SUNUCU_IP`) yazıp **update ip** butonuna basın.
4. *(İsteğe bağlı ama faydalı)* DuckDNS sayfasındaki `token` ile IP değişmese bile düzenli güncelleme bırakabilirsiniz.

**Adım 2 — Caddy’yi kurun (Ubuntu)**
```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update
apt install -y caddy
```

**Adım 3 — Caddyfile yapılandırması (Reverse Proxy + Socket.IO/WebSocket)**
```bash
nano /etc/caddy/Caddyfile
```

Dosyanın içeriğini tamamen aşağıdakiyle değiştirin (`cevher-akademi.duckdns.org` yerine kendi DuckDNS adresinizi yazın):

```caddyfile
cevher-akademi.duckdns.org {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000 {
        # Caddy WebSocket (Socket.IO) yükseltmesini otomatik destekler
        flush_interval -1
    }
}
```

Caddy’yi yeniden yükleyip aktif edin:

```bash
systemctl reload caddy
systemctl enable caddy
systemctl status caddy
```

Birkaç saniye içinde Caddy, **Let's Encrypt üzerinden ücretsiz SSL sertifikanızı otomatik alır ve otomatik yeniler**. Tarayıcıdan `https://cevher-akademi.duckdns.org` adresini açabilirsiniz!

---

### Seçenek B: Cloudflare Tunnel (Port Açmadan, Güvenlik Duvarı Arkasında Bile Çalışır!)

Eğer VPS üzerinde `80`/`443` portlarını açmak istemiyorsanız, NAT VPS kullanıyorsanız veya sunucu IP’nizi gizlemek istiyorsanız **Cloudflare Tunnel** harika bir seçenektir.

**Adım 1 — `cloudflared` kurun**
```bash
curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
dpkg -i cloudflared.deb
cloudflared --version
```

**Adım 2 — Hızlı Test Tüneli (Hesapsız, anında geçici adres)**
Önce hızlıca denemek isterseniz:

```bash
cloudflared tunnel --url http://localhost:3000
```

Ekranda `https://rastgele-kelimeler.trycloudflare.com` şeklinde **ücretsiz HTTPS** bir adres verilir. *(Kalıcı değildir; terminal kapanınca değişir.)*

**Adım 3 — Kalıcı Tünel (Cloudflare Hesabınız ve Alan Adınızla)**
1. [Cloudflare Dashboard](https://one.dash.cloudflare.com) → **Zero Trust → Networks → Tunnels → Create a tunnel** bölümüne girin.
2. **Cloudflared** seçin, tünele `cevher-akademi` adını verin.
3. Ekrandaki `cloudflared service install <TOKEN>` komutunu VPS terminalinde çalıştırın (otomatik servis olarak çalışır ve sunucu yeniden başlasa bile bağlanır).
4. **Public Hostname** sekmesinde:
   - Subdomain / Domain: ör. `akademi.siteniz.com`
   - Service Type: `HTTP`
   - URL: `localhost:3000`
5. Kaydedin. SSL ve WebSocket (Socket.IO) desteği Cloudflare tarafından **ücretsiz ve otomatik** sağlanır!
   *(İpucu: Cloudflare panelinde **Network → WebSockets** ayarının açık olduğundan emin olun.)*

---

## 7. `data/db.json` Dosyasını Düzenli Yedekleme

Öğrencilerin puanları, coin’leri, satın aldıkları avatar eşyaları, günlük soru kayıtları ve özelleştirilmiş sorular `data/db.json` dosyasında tutulur.

### Elle Hızlı Yedek Alma
```bash
mkdir -p /root/cevher-yedek
cp /var/www/cevher-akademi/data/db.json "/root/cevher-yedek/db-$(date +%F_%H-%M).json"
```

### Otomatik Günlük Yedek (Cron — Her Gece 03:30)
Crontab düzenleyicisini açın:

```bash
crontab -e
```

En alt satıra şunu ekleyin (son 30 günün yedeğini saklar):

```cron
30 3 * * * mkdir -p /root/cevher-yedek && cp /var/www/cevher-akademi/data/db.json /root/cevher-yedek/db-$(date +\%F).json && find /root/cevher-yedek -name "db-*.json" -mtime +30 -delete
```

Yedeklerinizi ara sıra **FileZilla** veya **SCP** ile kendi bilgisayarınıza da indirin:

```bash
scp root@SUNUCU_IP:/var/www/cevher-akademi/data/db.json ./db-yedek.json
```

---

## 8. Güncelleme Yaparken Güvenli Adımlar

1. Önce `data/db.json` dosyasını yedekleyin.
2. Yeni kod dosyalarını (`data/db.json` hariç!) yükleyin.
3. Yeni paket eklendiyse `npm install` çalıştırın.
4. `pm2 restart cevher-akademi --update-env` ile yeniden başlatın.

---

## 9. Sorun Giderme Kontrol Listesi (Firewall / UFW & WebSocket / Socket.IO)

Site açılmıyorsa veya canlı yarışma/düello bağlantısı kopuyorsa sırayla kontrol edin:

- [ ] **Uygulama çalışıyor mu?**
  `pm2 status` → `cevher-akademi` karşısında **online** yazmalı.
  Hata varsa: `pm2 logs cevher-akademi --lines 50`
- [ ] **Doğru portta mı dinliyor?**
  `ss -tulpn | grep 3000` (veya `ecosystem.config.cjs` içindeki `PORT` değeri).
- [ ] **Yerel yanıt geliyor mu?**
  `curl -I http://127.0.0.1:3000` → `200 OK` dönmeli.
- [ ] **UFW güvenlik duvarı portları açık mı?**
  `ufw status` → Caddy kullanıyorsanız `22`, `80/tcp`, `443/tcp` **ALLOW** olmalı.
  Keyubu panelinde harici bir firewall/güvenlik duvarı varsa `80` ve `443` portlarına oradan da izin verin.
- [ ] **DNS doğru IP’ye mi gidiyor?**
  `ping -c 2 cevher-akademi.duckdns.org` → `SUNUCU_IP` görünmeli.
- [ ] **SSL sertifikası ve Caddy hatası var mı?**
  `journalctl -u caddy --no-pager -n 50` komutunu kontrol edin.
  Let's Encrypt hız sınırına takılmamak için önce DNS’in `SUNUCU_IP`’ye yönlendiğinden emin olun.
- [ ] **Socket.IO / WebSocket bağlantı sorunu mu var?**
  - Tarayıcıda `F12 → Network → WS` sekmesine bakın; `/socket.io/...` isteği **`101 Switching Protocols`** döndürmelidir.
  - Siteniz **`https://`** ile açılıyorsa istemci de `https://` / `wss://` üzerinden bağlanır (karışık içerik / `http://` engellenir).
  - Caddy kullanıyorsanız `reverse_proxy 127.0.0.1:3000` ayarı WebSocket’i otomatik geçirir.
  - Cloudflare kullanıyorsanız **Network → WebSockets** ayarının **ON** olduğundan emin olun.
  - Nginx kullanmaya karar verirseniz location bloğuna `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;` ve `proxy_set_header Connection "upgrade";` eklemeyi unutmayın.
- [ ] **Tarih/Saat doğru mu?** (SSL doğrulaması için önemli)
  `timedatectl` → `System clock synchronized: yes` olmalı.
- [ ] **Öğretmen şifresi çalışmıyor mu?**
  `pm2 env 0 | grep TEACHER_PASS` ile kontrol edin; değiştirdikten sonra `pm2 restart cevher-akademi --update-env` çalıştırın.
