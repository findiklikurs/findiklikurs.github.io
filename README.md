# Cevher 1

Kur’an kursunun çevrimiçi çalışma quizi ve yarışması. Uygulamanın arayüzü, soruları ve oyun akışı `index.html` dosyasında yer alır.

## Bilgisayarında aç

1. Depoyu klonla ya da GitHub’dan ZIP olarak indir.
2. İndirdiğin klasörde `python3 -m http.server 8000 --bind 127.0.0.1` komutunu çalıştır. Kurulum veya derleme gerekmez.
3. Quiz girişini `http://127.0.0.1:8000/`, yarışma ekranını `http://127.0.0.1:8000/?mod=sinav` adresinden kontrol et.

## Değişiklik yap ve paylaş

- `main` öğrenci sitesinin yayın dalıdır. Çalışmaya ayrı bir daldan başla. Örneğin `git switch -c gelistirme/kisa-konu`.
- Quiz girişini ve yarışma bağlantısını telefonda ve bilgisayarda kontrol et. Yarışma kapalıyken başlangıç formu yerine duyuru görünmeli ve **Quize Git** düğmesi quiz girişini açmalı.
- Giriş veya sonuç kaydını deneyeceksen önce `GOOGLE_SHEET_WEBHOOK_URL` değerini yalnızca bir test adresine yönlendir ve örnek öğrenci kayıtları kullan. Gerçek öğrenci adı, kodu, veli bilgisi ve test çıktısını depoya ekleme.
- Değişiklik önerisine (pull request) neyi değiştirdiğini ve nasıl denediğini yaz. Yalnızca Muhammed açıkça yayın onayı verdikten sonra `main` dalıyla birleştir.
