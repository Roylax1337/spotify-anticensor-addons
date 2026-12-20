# Установка

## Windows 11 x64 — сверка по звуку

[Скачайте install.bat](https://github.com/Roylax1337/spotify-anticensor-addons/raw/main/install.bat) и запустите от текущего пользователя. Переустанавливать Spotify вручную не нужно. Если раньше устанавливали AntiCensor через Marketplace, удалите ту копию во избежание конфликта. Для Windows N нужен Media Feature Pack.

Установщик проверяет SHA-256 расширения и модуля. В `%LOCALAPPDATA%\AntiCensorSync` устанавливаются неподписанный `AntiCensorSync.exe` и идентификатор связи `pair.txt`. Ярлык **AntiCensor Sync** в папке автозагрузки запускает модуль при входе в Windows. Ключ `-NoStartup` пропускает создание ярлыка. Без ярлыка модуль после входа нужно запустить вручную.

При установке проверяется ответ модуля по адресу `127.0.0.1:43817`. Он принимает команды только от расширения с идентификатором этой установки. Звуковые данные Spotify остаются в оперативной памяти компьютера. Модуль получает звук через WASAPI для процесса Spotify, без доступа к микрофону и общему миксу. [Подробности](native/README.md).

## Режим совместимости для Windows и macOS

Установка только JS использует таймер плеера и не включает сверку по форме звука.

Если Spotify и Spicetify установлены, достаточно одного [AntiCensor.js](https://github.com/Roylax1337/spotify-anticensor-addons/raw/main/extensions/AntiCensor.js). Узнайте расположение конфигурации командой `spicetify -c`, поместите файл в подпапку `Extensions` её каталога и выполните

```sh
spicetify config extensions AntiCensor.js
spicetify apply
```

Удалите старые копии из Marketplace, чтобы они не конфликтовали с новой версией. Отдельные Badges и Volume не нужны.

## Подробнее об установщике Windows

1. Скачайте [install.bat](https://github.com/Roylax1337/spotify-anticensor-addons/raw/main/install.bat).
2. Запустите двойным щелчком. Установщик работает в текущей учётной записи без обязательного повышения прав.
3. Дождитесь окна «Установка завершена».

Что делает скрипт:

- скачивает обычный Spotify с `download.scdn.co`, проверяет Authenticode-подпись и при необходимости устанавливает десктопный клиент, сохраняя версию из Microsoft Store;
- ставит Spicetify с закреплённого и проверяемого по SHA-256 официального установщика (резерв — winget);
- бэкапит конфиг, прописывает `spotify_path`, `prefs_path` и `extensions`, удаляет из конфигурации и каталога старые отдельные `AntiCensorBadges.js` и `AntiCensorVolume.js`;
- сначала проверяет SHA-256 готового расширения, затем сохраняет предыдущую версию и устанавливает новую;
- при наличии исходных пакетов Spotify выполняет `spicetify auto`, чтобы проверить версию резервной копии и обновить её при необходимости. Для уже модифицированного клиента выполняет `spicetify apply`;
- запускает Spotify один раз после применения. При ошибке применения восстанавливает конфиг и предыдущий файл расширения. Изменения в самом клиенте Spicetify могут потребовать отдельного восстановления.

Нужны Windows 11 x64 и интернет. Установщик работает от текущего пользователя без обязательного UAC. Конфиг сохраняется в `config-xpui.ini.bak-installer`; повторный запуск создаёт отдельную копию с меткой времени.

Отладочные ключи (запуск из PowerShell): `-SkipSpotify`, `-SkipSpicetify`, `-NoLaunch`, `-NoApply`, `-NoPause`.

## Для разработчиков — пересборка из исходников

### 1. Spicetify

Нужен установленный [Spicetify](https://spicetify.app) с рабочим `spicetify apply` и Spotify, к которому он уже применяется (не из Microsoft Store). Если `spicetify --version` не отвечает, сначала настройте Spicetify.

### 2. Файлы

```powershell
git clone https://github.com/Roylax1337/spotify-anticensor-addons
cd spotify-anticensor-addons
```

Без git можно скачать ZIP и распаковать.

### 3. Сборка и установка

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

Скрипт:

1. скачивает манифесты баз, проверяет URL источников и собирает `data/merged.json` + `data/index.json` через временные файлы;
2. скачивает закреплённую по commit и SHA-256 версию AntiCensor, вшивает индекс как сериализованный JSON и добавляет клиентское обновление из источников FcCensor;
3. проверяет данные и целостность сборки, затем записывает новый `AntiCensor.js`;
4. копирует его в `%LOCALAPPDATA%\spicetify\Extensions`;
5. вызывает `spicetify apply` и проверяет код завершения. В Spotify при появлении новых данных показывается постоянный запрос с выбором обновить базу или оставить текущую.

Только пересобрать индекс без установки:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1 -NoInstall
```

Синтаксис JavaScript проверяется через `node --check`, а если Node.js нет — в headless Chromium (Microsoft Edge/Chrome). Если ни одна среда не установлена, сборка выводит предупреждение и продолжает остальные проверки.

### 4. Конфиг

В `%APPDATA%\spicetify\config-xpui.ini`:

```ini
extensions = AntiCensor.js
```

Файлы разделяются вертикальной чертой. Сохраните другие свои расширения. При ручной установке уберите из строки старые `AntiCensorBadges.js` и `AntiCensorVolume.js`.

Если старые Badges и Volume были установлены через Marketplace, удалите их отдельно или установите только объединённый AntiCensor.

### 5. Перезапуск

Полностью закройте Spotify (включая трей) и запустите снова. Расширения подхватываются только при старте.

## Проверка

Найдите трек с цветной меткой **E** и откройте меню профиля → **AntiCensor**. При установке через install.bat проверьте, что включено «Сверять по звуку». После совпадения статус «Синхронизация» сменится на «Подмена». Переключитесь обратно кнопкой **E** рядом с воспроизведением. Если загрузить замену не удалось, звучит Spotify.

## Обновление базы

Автоматически: раз в час при запущенном клиенте. Вручную:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

## Откат

Сначала верните воспроизведение Spotify в окне AntiCensor. Нажмите Win+R, откройте `shell:startup` и удалите ярлык **AntiCensor Sync**. Завершите `AntiCensorSync.exe` в диспетчере задач. Удалите файлы `AntiCensorSync.exe` и `pair.txt` из `%LOCALAPPDATA%\AntiCensorSync`.

Удалите `AntiCensor.js` из каталога `Extensions` рядом с конфигом `spicetify -c`, уберите его из `extensions` в конфиге и выполните `spicetify apply`. Вернуть конфиг из бэкапа: `config-xpui.ini.bak-installer`.

## Если что-то сломалось

- Значков нет: проверьте `window.__AC_INDEX.length` в консоли клиента (DevTools через `--remote-debugging-port=9222`). Ноль — индекс не вшился, повторите `refresh.ps1`.
- Если громкость или звук работают некорректно, проверьте версию Spotify и сообщите о проблеме в issues.
- «Spicetify не видит Spotify»: если стоит версия из Microsoft Store, удалите её и поставьте с spotify.com.

Не помогло — напишите в [Telegram](https://t.me/Kochan29k) или в [issues](https://github.com/Roylax1337/spotify-anticensor-addons/issues) с версией Spotify и текстом ошибки.
